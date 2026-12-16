//! Who the Plex server is shared with: invite people, choose the libraries
//! they see and stop sharing. Runs against plex.tv with the owner's token, so
//! every route needs `users.manage`.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, delete, get, post, put, web};
use log::warn;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use crate::http_error::{Error, Result};
use crate::users::endpoints::{run_sync, xml_attrs};
use crate::users::{Permission, Users, require};

type Attrs = BTreeMap<String, String>;

/// Every `<tag …>` in `xml` with its attributes and the XML inside it.
fn elements<'a>(xml: &'a str, tag: &str) -> Vec<(Attrs, &'a str)> {
    let close = format!("</{tag}>");
    xml.split(&format!("<{tag} "))
        .skip(1)
        .map(|chunk| {
            let end = chunk.find('>').unwrap_or(chunk.len());
            let head = &chunk[..end];
            let body = if head.ends_with('/') {
                ""
            } else {
                chunk[end..].split(close.as_str()).next().unwrap_or("")
            };
            (xml_attrs(head), body)
        })
        .collect()
}

fn number(a: &Attrs, key: &str) -> Option<i64> {
    a.get(key)?.parse().ok()
}

fn text(a: &Attrs, key: &str) -> Option<String> {
    a.get(key).filter(|v| !v.is_empty()).cloned()
}

fn yes(a: &Attrs, key: &str) -> bool {
    matches!(a.get(key).map(String::as_str), Some("1" | "true"))
}

async fn machine_id(plex: &PlexClient) -> Result<String> {
    plex.get_server_machine_id().await.ok_or_else(|| {
        Error::ServiceUnavailable("Could not read the Plex server's identifier".into())
    })
}

/// Send a request to plex.tv as the owner and return the answer's text.
async fn plex_tv(
    plex: &PlexClient,
    method: Method,
    path: &str,
    query: &[(&str, &str)],
    body: Option<Value>,
) -> Result<String> {
    let token = plex.token();
    if token.is_empty() {
        return Err(Error::ServiceUnavailable("Plex is not set up".into()));
    }
    let mut request = plex
        .plex_tv_request(method, path)
        .header("X-Plex-Token", token)
        .header("Accept", "application/xml")
        .query(query);
    if let Some(body) = body {
        request = request.json(&body);
    }
    let resp = request
        .send()
        .await
        .map_err(|e| Error::UpstreamError(format!("Could not reach plex.tv: {}", e.without_url())))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if status.is_success() {
        return Ok(text);
    }
    // plex.tv says what is wrong in `<error>` or a `status`/`message` attribute
    let reason = text
        .split_once("<error>")
        .and_then(|(_, rest)| rest.split_once("</error>"))
        .map(|(reason, _)| reason.trim().to_string())
        .or_else(|| {
            let start = text.find("<Response")?;
            xml_attrs(text[start..].split('>').next()?).remove("status")
        })
        .filter(|r| !r.is_empty())
        .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
    Err(match status.as_u16() {
        400 | 404 | 409 | 422 => Error::BadRequest(format!("plex.tv refused: {reason}")),
        // Not our session: a 401 here must not look like the user is signed out
        _ => Error::UpstreamError(format!("plex.tv refused: {reason}")),
    })
}

/// The server's libraries with the ids plex.tv knows them by.
async fn libraries(plex: &PlexClient, machine: &str) -> Result<Vec<Value>> {
    let xml = plex_tv(plex, Method::GET, &format!("/api/servers/{machine}"), &[], None).await?;
    Ok(elements(&xml, "Section")
        .iter()
        .filter_map(|(s, _)| {
            Some(json!({
                "id": number(s, "id")?,
                "key": s.get("key"),
                "title": s.get("title"),
                "type": s.get("type"),
            }))
        })
        .collect())
}

fn shares(xml: &str) -> Vec<Value> {
    elements(xml, "SharedServer")
        .iter()
        .filter_map(|(s, body)| {
            // Never pass on `accessToken`, which signs in as that person.
            let shared: Vec<i64> = elements(body, "Section")
                .iter()
                .filter(|(sec, _)| yes(sec, "shared"))
                .filter_map(|(sec, _)| number(sec, "id"))
                .collect();
            Some(json!({
                "id": number(s, "id")?,
                "userId": number(s, "userID"),
                "username": text(s, "username"),
                "email": text(s, "email"),
                "allLibraries": yes(s, "allLibraries"),
                "libraryIds": shared,
            }))
        })
        .collect()
}

fn invites(xml: &str, machine: &str) -> Vec<Value> {
    elements(xml, "Invite")
        .iter()
        .filter(|(i, body)| {
            let servers = elements(body, "Server");
            // Invites to another of the owner's servers are not ours to show.
            yes(i, "server")
                && (servers.is_empty()
                    || servers
                        .iter()
                        .any(|(s, _)| s.get("machineIdentifier").is_none_or(|m| m == machine)))
        })
        .filter_map(|(i, _)| {
            Some(json!({
                // plex.tv uses the email address as the id for people without an account
                "id": text(i, "id").or_else(|| text(i, "email"))?,
                "username": text(i, "username").or_else(|| text(i, "friendlyName")),
                "email": text(i, "email"),
                "thumb": text(i, "thumb"),
                "createdAt": number(i, "createdAt"),
            }))
        })
        .collect()
}

/// People the server is shared with, invites not yet accepted, and the
/// libraries there are to share.
#[get("")]
async fn list(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    let shared_path = format!("/api/servers/{machine}/shared_servers");
    let (libs, shared, pending) = futures_util::future::join3(
        libraries(&plex, &machine),
        plex_tv(&plex, Method::GET, &shared_path, &[], None),
        plex_tv(&plex, Method::GET, "/api/invites/requested", &[], None),
    )
    .await;
    Ok(HttpResponse::Ok().json(json!({
        "libraries": libs?,
        "shares": shares(&shared?),
        "invites": invites(&pending?, &machine),
    })))
}

/// The chosen libraries, checked: plex.tv reads an empty list as every
/// library, so it is never sent.
async fn checked_libraries(plex: &PlexClient, machine: &str, ids: &[i64]) -> Result<Vec<i64>> {
    if ids.is_empty() {
        return Err(Error::BadRequest("Choose at least one library to share".into()));
    }
    let known: Vec<i64> = libraries(plex, machine)
        .await?
        .iter()
        .filter_map(|l| l["id"].as_i64())
        .collect();
    if let Some(id) = ids.iter().find(|id| !known.contains(id)) {
        return Err(Error::BadRequest(format!("There is no library with id {id}")));
    }
    Ok(ids.to_vec())
}

/// Bring Playarr's users list in step after a change; not worth failing over.
async fn resync(users: &Users, plex: &PlexClient) {
    if let Err(e) = run_sync(users, plex).await {
        warn!("User sync after a sharing change failed: {e}");
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InviteBody {
    /// Email address or Plex username.
    invitee: String,
    library_ids: Vec<i64>,
}

/// Invite someone to the server.
#[post("")]
async fn invite(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    users: web::Data<Users>,
    body: web::Json<InviteBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let invitee = body.invitee.trim();
    if invitee.is_empty() || invitee.chars().count() > 200 || invitee.chars().any(char::is_control) {
        return Err(Error::BadRequest("Enter an email address or Plex username".into()));
    }
    let machine = machine_id(&plex).await?;
    let ids = checked_libraries(&plex, &machine, &body.library_ids).await?;
    plex_tv(
        &plex,
        Method::POST,
        &format!("/api/servers/{machine}/shared_servers"),
        &[],
        Some(json!({
            "server_id": machine,
            "shared_server": { "library_section_ids": ids, "invited_email": invitee },
            "sharing_settings": { "allowSync": "0", "allowCameraUpload": "0", "allowChannels": "0" },
        })),
    )
    .await?;
    resync(&users, &plex).await;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibrariesBody {
    library_ids: Vec<i64>,
}

/// Change which libraries someone can see.
#[put("/{id}")]
async fn update(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<i64>,
    body: web::Json<LibrariesBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    let ids = checked_libraries(&plex, &machine, &body.library_ids).await?;
    plex_tv(
        &plex,
        Method::PUT,
        &format!("/api/servers/{machine}/shared_servers/{path}"),
        &[],
        Some(json!({ "server_id": machine, "shared_server": { "library_section_ids": ids } })),
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Stop sharing the server with someone. They stay a friend on Plex.
#[delete("/{id}")]
async fn remove(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    users: web::Data<Users>,
    path: web::Path<i64>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    plex_tv(
        &plex,
        Method::DELETE,
        &format!("/api/servers/{machine}/shared_servers/{path}"),
        &[],
        None,
    )
    .await?;
    resync(&users, &plex).await;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Take back an invite that has not been accepted.
#[delete("/invites/{id}")]
async fn cancel_invite(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    let xml = plex_tv(&plex, Method::GET, "/api/invites/requested", &[], None).await?;
    let ours = invites(&xml, &machine);
    if !ours.iter().any(|i| i["id"].as_str() == Some(path.as_str())) {
        return Err(Error::NotFound("That invite is gone".into()));
    }
    let all = elements(&xml, "Invite");
    let found = all
        .iter()
        .map(|(a, _)| a)
        .find(|a| text(a, "id").or_else(|| text(a, "email")).as_deref() == Some(path.as_str()))
        .ok_or_else(|| Error::NotFound("That invite is gone".into()))?;
    let flag = |k| if yes(found, k) { "1" } else { "0" };
    // The id can be an email address
    let id: String = path
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    plex_tv(
        &plex,
        Method::DELETE,
        &format!("/api/invites/requested/{id}"),
        &[("friend", flag("friend")), ("home", flag("home")), ("server", flag("server"))],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/shares")
            .service(list)
            .service(invite)
            .service(cancel_invite)
            .service(update)
            .service(remove),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shares_never_carry_access_tokens() {
        let xml = r#"<MediaContainer><SharedServer id="7" userID="42" username="sam" email="sam@example.com" accessToken="secret" allLibraries="0">
            <Section id="101" key="1" title="Movies" type="movie" shared="1"/>
            <Section id="102" key="2" title="TV &amp; more" type="show" shared="0"/>
            </SharedServer><SharedServer id="8" userID="43" username="kim" allLibraries="1"/></MediaContainer>"#;
        let out = shares(xml);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["libraryIds"], json!([101]));
        assert_eq!(out[0]["userId"], 42);
        assert_eq!(out[1]["allLibraries"], true);
        assert!(!serde_json::to_string(&out).unwrap().contains("secret"));
    }

    #[test]
    fn only_invites_to_this_server_are_listed() {
        let xml = r#"<MediaContainer>
            <Invite id="1" email="a@example.com" server="1" friend="1" home="0"><Server machineIdentifier="here"/></Invite>
            <Invite id="2" email="b@example.com" server="1" friend="1" home="0"><Server machineIdentifier="elsewhere"/></Invite>
            <Invite id="3" email="c@example.com" server="0" friend="1" home="0"/>
            <Invite id="" email="new@example.com" server="1" friend="1" home="0"/></MediaContainer>"#;
        let ids: Vec<_> = invites(xml, "here").iter().map(|i| i["id"].clone()).collect();
        assert_eq!(ids, vec![json!("1"), json!("new@example.com")]);
    }
}
