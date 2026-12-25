//! Plex Home profiles: who is in the server owner's Plex Home, and switching
//! the session to one of them, like Plex's own user picker.
//!
//! Only members of that Home may list or switch profiles. The Home's guest
//! account may not: anyone can sign in as the guest, so letting it switch
//! would hand out every profile without a PIN, the owner's included. plex.tv
//! checks the PIN.

use std::sync::OnceLock;
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, get, post, web};
use dashmap::DashMap;
use log::{debug, warn};
use serde::Deserialize;
use serde_json::{Value, json};

use super::plex_auth::extract_xml_attr;
use super::session::{SessionKey, session_cookie};
use crate::http_error::{Error, Result};
use crate::plex::client::PlexClient;
use crate::users::{PlexUser, plex_text};

/// Wrong PINs allowed for one profile before it has to wait.
const PIN_TRIES: u32 = 5;
const PIN_WAIT: Duration = Duration::from_secs(5 * 60);

/// Wrong PINs per profile, and when the first one was.
fn wrong_pins() -> &'static DashMap<i64, (u32, Instant)> {
    static WRONG: OnceLock<DashMap<i64, (u32, Instant)>> = OnceLock::new();
    WRONG.get_or_init(DashMap::new)
}

/// Switch to a Plex Home user with the owner's token. Returns the user's
/// plex.tv token, or None when plex.tv refuses (the PIN is missing or wrong).
pub(super) async fn switch_home_user(
    plex: &PlexClient,
    id: i64,
    pin: Option<&str>,
) -> Result<Option<String>> {
    let mut request = plex
        .plex_tv_post(&format!("/api/home/users/{id}/switch"))
        .header("X-Plex-Token", plex.token());
    if let Some(pin) = pin {
        request = request.query(&[("pin", pin)]);
    }
    let resp = request
        .send()
        .await
        .map_err(|e| Error::UpstreamError(format!("Could not reach plex.tv: {}", e.without_url())))?;
    let status = resp.status();
    if matches!(status.as_u16(), 401 | 403) {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(Error::UpstreamError(format!(
            "plex.tv returned HTTP {} when switching profiles",
            status.as_u16()
        )));
    }
    // This endpoint answers in XML, whatever it is asked for.
    let text = resp
        .text()
        .await
        .map_err(|e| Error::UpstreamError(format!("Could not read plex.tv's answer: {}", e.without_url())))?;
    let token = match serde_json::from_str::<Value>(&text) {
        Ok(v) => plex_text(&v, "authToken").or_else(|| plex_text(&v, "authenticationToken")),
        Err(_) => extract_xml_attr(&text, "authenticationToken")
            .or_else(|| extract_xml_attr(&text, "authToken")),
    };
    token
        .filter(|t| !t.is_empty())
        .map(Some)
        .ok_or_else(|| Error::UpstreamError("plex.tv sent no sign-in for that profile".into()))
}

/// The token a user's requests to the Plex server carry. Anyone but the owner
/// needs a server-specific one from plex.tv's resources API: a friend's
/// plex.tv token doesn't work against the server directly.
pub(super) async fn server_token(plex: &PlexClient, user_id: i64, plex_tv_token: &str) -> Result<String> {
    let owner = {
        let cfg = plex
            .config
            .read()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        cfg.plex.admin_user_id
    };
    if user_id == owner {
        return Ok(plex_tv_token.to_string());
    }
    Ok(match plex.resolve_server_access_token(plex_tv_token).await {
        Some(token) => token,
        None => {
            // Never hand a user the owner's token: it would give them full
            // access to the server.
            warn!("Could not resolve a server access token for user {user_id}; using their plex.tv token");
            plex_tv_token.to_string()
        }
    })
}

fn is(user: &Value, key: &str) -> bool {
    user[key].as_bool().unwrap_or(false) || user[key].as_i64() == Some(1)
}

/// Members of the owner's Plex Home, or an empty list when `viewer` is not
/// one of them or is its guest account.
async fn home_members(plex: &PlexClient, viewer: i64) -> Result<Vec<Value>> {
    let token = plex.token();
    if token.is_empty() {
        return Ok(Vec::new());
    }
    let resp = plex
        .plex_tv_get("/api/v2/home/users")
        .header("X-Plex-Token", &token)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| Error::UpstreamError(format!("Could not reach plex.tv: {}", e.without_url())))?;
    if !resp.status().is_success() {
        return Err(Error::UpstreamError(format!(
            "plex.tv returned HTTP {} for the Plex Home",
            resp.status().as_u16()
        )));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| Error::UpstreamError(format!("Could not read the Plex Home: {}", e.without_url())))?;
    let members: Vec<Value> = body
        .as_array()
        .or_else(|| body["users"].as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|u| u["id"].is_i64() && !is(u, "guest"))
        .collect();
    let allowed = members.iter().any(|u| u["id"].as_i64() == Some(viewer));
    Ok(if allowed { members } else { Vec::new() })
}

/// The signed-in user's id. `/api/auth` is outside the session check, so
/// these routes look for themselves.
async fn viewer(req: &HttpRequest) -> Result<i64> {
    let access = crate::users::current(req).await?;
    if access.disabled {
        return Err(Error::Forbidden(crate::users::DISABLED.to_string()));
    }
    Ok(access.user_id)
}

fn name(user: &Value) -> String {
    plex_text(user, "title")
        .or_else(|| plex_text(user, "friendlyName"))
        .or_else(|| plex_text(user, "username"))
        .unwrap_or_else(|| "Plex user".into())
}

/// The profiles the signed-in user can switch to, themselves included.
#[get("/profiles")]
pub async fn list_profiles(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<HttpResponse> {
    let me = viewer(&req).await?;
    let owner = plex.config.read().map(|c| c.plex.admin_user_id).unwrap_or(-1);
    let profiles: Vec<Value> = home_members(&plex, me)
        .await?
        .iter()
        .map(|u| {
            json!({
                "id": u["id"],
                "title": name(u),
                "thumb": u["thumb"].as_str().unwrap_or(""),
                "protected": is(u, "protected"),
                "restricted": is(u, "restricted"),
                "owner": u["id"].as_i64() == Some(owner),
                "current": u["id"].as_i64() == Some(me),
            })
        })
        .collect();
    Ok(HttpResponse::Ok().json(profiles))
}

#[derive(Deserialize)]
struct SwitchBody {
    #[serde(default)]
    pin: Option<String>,
}

/// Sign in as another member of the Plex Home.
#[post("/profiles/{id}/switch")]
pub async fn switch_profile(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    session_key: web::Data<SessionKey>,
    path: web::Path<i64>,
    body: web::Json<SwitchBody>,
) -> Result<HttpResponse> {
    let (id, token, server) = sign_in_as(&req, &plex, path.into_inner(), body.pin.as_deref()).await?;
    // An app switches its device token over instead of getting a cookie.
    if let Some(device) = crate::devices::current_device(&req)
        && let Some(devices) = req.app_data::<web::Data<crate::devices::Devices>>()
    {
        devices.set_session(&device, format!("{id}:{token}:{server}")).await?;
        return Ok(HttpResponse::Ok().json(json!({ "success": true })));
    }
    Ok(HttpResponse::Ok()
        .cookie(session_cookie(&session_key, id, &token, &server))
        .json(json!({ "success": true })))
}

/// Check that the signed-in user may become profile `id` of their Plex
/// Home (with its PIN when it has one) and sign it in. Returns the profile's
/// id, plex.tv token and server token.
pub(crate) async fn sign_in_as(
    req: &HttpRequest,
    plex: &PlexClient,
    id: i64,
    pin: Option<&str>,
) -> Result<(i64, String, String)> {
    let me = viewer(req).await?;
    let members = home_members(plex, me).await?;
    let target = members
        .iter()
        .find(|u| u["id"].as_i64() == Some(id))
        .ok_or_else(|| Error::NotFound("That profile isn't in your Plex Home".into()))?;

    let pin = pin.filter(|p| !p.is_empty());
    if pin.is_some_and(|p| p.len() > 8 || !p.bytes().all(|b| b.is_ascii_digit())) {
        return Err(Error::BadRequest("A PIN has only digits".into()));
    }
    let protected = is(target, "protected");
    if protected && pin.is_none() {
        return Err(Error::BadRequest("This profile needs its PIN".into()));
    }
    let wrong = wrong_pins();
    if protected {
        let mut tries = wrong.entry(id).or_insert((0, Instant::now()));
        if tries.1.elapsed() >= PIN_WAIT {
            *tries = (0, Instant::now());
        }
        if tries.0 >= PIN_TRIES {
            return Err(Error::BadRequest(
                "Too many wrong PINs. Try again in a few minutes.".into(),
            ));
        }
        // Counted before plex.tv is asked, so many guesses at once can't all
        // get past the limit.
        tries.0 += 1;
    }

    let switched = switch_home_user(plex, id, pin).await.inspect_err(|_| {
        // plex.tv never judged this PIN, so it doesn't count
        if protected && let Some(mut tries) = wrong.get_mut(&id) {
            tries.0 = tries.0.saturating_sub(1);
        }
    })?;
    let Some(token) = switched else {
        if protected {
            return Err(Error::BadRequest("That PIN is wrong".into()));
        }
        return Err(Error::UpstreamError(
            "plex.tv refused to switch to that profile".into(),
        ));
    };
    wrong.remove(&id);

    let owner = plex.config.read().map(|c| c.plex.admin_user_id).unwrap_or(-1);
    crate::users::signed_in(
        req,
        PlexUser {
            id,
            uuid: plex_text(target, "uuid"),
            title: name(target),
            username: plex_text(target, "username"),
            email: plex_text(target, "email"),
            thumb: plex_text(target, "thumb"),
            kind: Some(if id == owner { "owner" } else { "home" }),
        },
    )
    .await?;

    let server = server_token(plex, id, &token).await?;
    debug!("User {me} switched to profile {id}");
    Ok((id, token, server))
}
