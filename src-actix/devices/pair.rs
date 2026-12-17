//! Pairing a TV by QR code.
//!
//! 1. The TV asks for a code (`POST /api/devices/pair`, no sign-in) and shows
//!    it with a QR code of `/pair?code=…`. It also gets a secret it keeps.
//! 2. Someone signed in opens that page on their phone, sees which device
//!    asks, picks who to sign it in as (themselves or a Plex Home profile)
//!    and approves (`POST /api/devices/pair/{code}/approve`).
//! 3. The TV, polling with its code and secret
//!    (`POST /api/devices/pair/status`), gets its device token.
//!
//! Codes live in memory only, work once and expire after a few minutes.
//! Asking for codes is limited per address, and wrong guesses are limited
//! per user (codes) and per code (secrets).

use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, web};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::json;

use super::{Devices, clean_name, clean_platform, now_ms};
use crate::http_error::{Error, Result};
use crate::notifications::{Event, Kind, emit};
use crate::plex::client::PlexClient;
use crate::users::{self, Users};

/// Letters and digits that can't be mistaken for each other on a TV.
const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 8;
const CODE_TTL: Duration = Duration::from_secs(10 * 60);
/// How often the TV should ask whether it was approved.
const POLL_SECONDS: u64 = 3;
/// Codes waiting at once, across everyone.
const MAX_PENDING: usize = 100;
/// Codes one address may ask for per window.
const PER_ADDRESS: u32 = 10;
/// Wrong codes one user may try per window.
const WRONG_CODES: u32 = 10;
/// Wrong secrets before a code is thrown away.
const WRONG_SECRETS: u32 = 5;
pub(super) const WINDOW: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub(super) struct Pairs {
    codes: DashMap<String, Pairing>,
    /// Address → codes asked for, since when.
    asked: DashMap<String, (u32, Instant)>,
    /// User → wrong codes tried, since when.
    wrong: DashMap<i64, (u32, Instant)>,
}

struct Pairing {
    secret: String,
    name: String,
    platform: String,
    created: Instant,
    expires_at: i64,
    wrong_secrets: u32,
    /// The session to sign the TV in as, once approved.
    approved: Option<String>,
}

impl Pairing {
    fn expired(&self) -> bool {
        self.created.elapsed() >= CODE_TTL
    }
}

pub(super) fn random_code() -> String {
    (0..CODE_LEN)
        .map(|_| ALPHABET[rand::random_range(0..ALPHABET.len())] as char)
        .collect()
}

/// A code as typed: any case, with or without the dash or spaces.
pub(super) fn normalize(code: &str) -> String {
    code.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Count one more against `key` in `map`; false when over `limit` this window.
pub(super) fn within<K: std::hash::Hash + Eq>(map: &DashMap<K, (u32, Instant)>, key: K, limit: u32) -> bool {
    let mut entry = map.entry(key).or_insert((0, Instant::now()));
    if entry.1.elapsed() >= WINDOW {
        *entry = (0, Instant::now());
    }
    entry.0 += 1;
    entry.0 <= limit
}

/// Has this user tried too many wrong codes?
fn blocked(map: &DashMap<i64, (u32, Instant)>, user: i64) -> bool {
    map.get(&user)
        .is_some_and(|w| w.1.elapsed() < WINDOW && w.0 >= WRONG_CODES)
}

impl Pairs {
    /// Whether a code is in use for pairing (connect codes must not clash).
    pub(super) fn has(&self, code: &str) -> bool {
        self.codes.contains_key(code)
    }

    fn sweep(&self) {
        self.codes.retain(|_, p| !p.expired());
        self.asked.retain(|_, (_, since)| since.elapsed() < WINDOW);
        self.wrong.retain(|_, (_, since)| since.elapsed() < WINDOW);
    }
}

#[derive(Deserialize)]
struct StartBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    platform: Option<String>,
}

/// A TV asks for a pairing code. No sign-in.
async fn start(
    req: HttpRequest,
    devices: web::Data<Devices>,
    body: web::Json<StartBody>,
) -> Result<HttpResponse> {
    let pairs = &devices.inner.pairs;
    pairs.sweep();
    let address = req
        .connection_info()
        .realip_remote_addr()
        .unwrap_or("unknown")
        .to_string();
    if !within(&pairs.asked, address, PER_ADDRESS) || pairs.codes.len() >= MAX_PENDING {
        return Err(Error::TooManyRequests(
            "Too many pairing codes. Try again in a few minutes.".into(),
        ));
    }
    let mut code = random_code();
    while pairs.codes.contains_key(&code) {
        code = random_code();
    }
    let secret = {
        let bytes: [u8; 24] = rand::random();
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    };
    let expires_at = now_ms() + CODE_TTL.as_millis() as i64;
    let name = clean_name(body.name.as_deref());
    pairs.codes.insert(
        code.clone(),
        Pairing {
            secret: secret.clone(),
            name: name.clone(),
            platform: clean_platform(body.platform.as_deref()),
            created: Instant::now(),
            expires_at,
            wrong_secrets: 0,
            approved: None,
        },
    );
    let info = req.connection_info();
    let url = format!("{}://{}/pair?code={code}", info.scheme(), info.host());
    Ok(HttpResponse::Ok().json(json!({
        "code": code,
        "secret": secret,
        "url": url,
        "expiresAt": expires_at,
        "interval": POLL_SECONDS,
    })))
}

#[derive(Deserialize)]
struct StatusBody {
    code: String,
    secret: String,
}

/// The TV asks whether it was approved. Once it was, it gets its device
/// token, and the code is gone.
async fn status(devices: web::Data<Devices>, body: web::Json<StatusBody>) -> Result<HttpResponse> {
    let pairs = &devices.inner.pairs;
    let code = normalize(&body.code);
    let gone = || Error::NotFound("This pairing code has expired. Ask for a new one.".into());

    let approved = {
        let mut pairing = pairs.codes.get_mut(&code).ok_or_else(gone)?;
        if pairing.expired() {
            drop(pairing);
            pairs.codes.remove(&code);
            return Err(gone());
        }
        if pairing.secret != body.secret {
            pairing.wrong_secrets += 1;
            let spent = pairing.wrong_secrets >= WRONG_SECRETS;
            drop(pairing);
            if spent {
                pairs.codes.remove(&code);
            }
            return Err(gone());
        }
        match &pairing.approved {
            None => {
                return Ok(HttpResponse::Ok().json(json!({
                    "status": "pending",
                    "expiresAt": pairing.expires_at,
                })));
            }
            Some(_) => {}
        }
        drop(pairing);
        // Taking it out makes sure only one poll gets the token.
        pairs.codes.remove(&code).map(|(_, p)| p)
    };
    let Some(pairing) = approved else {
        return Err(gone());
    };
    let session = pairing.approved.unwrap_or_default();
    let issued = devices
        .issue(&pairing.name, &pairing.platform, session)
        .await?;
    Ok(HttpResponse::Ok().json(json!({
        "status": "approved",
        "token": issued.token,
        "device": issued.device,
    })))
}

/// The device behind a code, for the approval page.
async fn show(
    req: HttpRequest,
    devices: web::Data<Devices>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let me = users::current(&req).await?.user_id;
    let pairs = &devices.inner.pairs;
    let code = normalize(&path.into_inner());
    if blocked(&pairs.wrong, me) {
        return Err(Error::TooManyRequests(
            "Too many wrong codes. Try again in a few minutes.".into(),
        ));
    }
    let found = pairs
        .codes
        .get(&code)
        .filter(|p| !p.expired() && p.approved.is_none())
        .map(|p| json!({ "code": code, "name": p.name, "platform": p.platform, "expiresAt": p.expires_at }));
    match found {
        Some(info) => Ok(HttpResponse::Ok().json(info)),
        None => {
            within(&pairs.wrong, me, WRONG_CODES);
            Err(Error::NotFound(
                "No device is waiting with that code. Check the code on the TV.".into(),
            ))
        }
    }
}

#[derive(Deserialize)]
struct ApproveBody {
    /// A Plex Home profile to sign the device in as; yourself when missing.
    #[serde(default)]
    profile: Option<i64>,
    #[serde(default)]
    pin: Option<String>,
}

/// Approve a waiting device, signing it in as yourself or as one of your
/// Plex Home profiles.
async fn approve(
    req: HttpRequest,
    devices: web::Data<Devices>,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<ApproveBody>,
) -> Result<HttpResponse> {
    let me = users::current(&req).await?.user_id;
    let pairs = &devices.inner.pairs;
    let code = normalize(&path.into_inner());
    let missing =
        || Error::NotFound("No device is waiting with that code. Check the code on the TV.".into());
    if blocked(&pairs.wrong, me) {
        return Err(Error::TooManyRequests(
            "Too many wrong codes. Try again in a few minutes.".into(),
        ));
    }
    let waiting = pairs
        .codes
        .get(&code)
        .is_some_and(|p| !p.expired() && p.approved.is_none());
    if !waiting {
        within(&pairs.wrong, me, WRONG_CODES);
        return Err(missing());
    }

    let session = match body.profile.filter(|p| *p != me) {
        Some(profile) => {
            let (id, token, server) =
                crate::auth::profiles::sign_in_as(&req, &plex, profile, body.pin.as_deref())
                    .await?;
            format!("{id}:{token}:{server}")
        }
        None => crate::auth::session::verified_value(&req)
            .ok_or_else(|| Error::Unauthorized("Not signed in".into()))?,
    };
    let as_user: i64 = session
        .split(':')
        .next()
        .and_then(|v| v.parse().ok())
        .unwrap_or(me);

    let (name, platform) = {
        let mut pairing = pairs.codes.get_mut(&code).ok_or_else(missing)?;
        if pairing.expired() || pairing.approved.is_some() {
            return Err(missing());
        }
        pairing.approved = Some(session);
        (pairing.name.clone(), pairing.platform.clone())
    };

    if let Some(users) = req.app_data::<web::Data<Users>>() {
        let detail = if as_user == me {
            format!("{name} ({platform})")
        } else {
            format!("{name} ({platform}) as user {as_user}")
        };
        users
            .log(me, "Paired a device".into(), detail, "devices.pair".into())
            .await;
    }
    emit(
        Event::new(
            Kind::DevicePaired,
            format!("{name} was paired"),
            format!("A {platform} device was signed in by QR code."),
        )
        .data(json!({ "name": name, "platform": platform, "userId": as_user, "approvedBy": me })),
    );
    Ok(HttpResponse::Ok().json(json!({ "success": true, "name": name })))
}

pub(super) fn configure(cfg: &mut web::ServiceConfig) {
    cfg.route("/pair", web::post().to(start))
        .route("/pair/status", web::post().to(status))
        .route("/pair/{code}", web::get().to(show))
        .route("/pair/{code}/approve", web::post().to(approve));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_readable_and_typed_loosely() {
        let code = random_code();
        assert_eq!(code.len(), CODE_LEN);
        assert!(code.bytes().all(|b| ALPHABET.contains(&b)));
        assert!(!code.contains(['0', 'O', '1', 'I']));
        assert_eq!(normalize("abcd-2345"), "ABCD2345");
        assert_eq!(normalize(" ab cd 23 45 "), "ABCD2345");
    }

    #[test]
    fn limits_reset_after_the_window() {
        let map = DashMap::new();
        for _ in 0..3 {
            assert!(within(&map, 1, 3));
        }
        assert!(!within(&map, 1, 3));
        map.insert(1, (99, Instant::now() - WINDOW));
        assert!(within(&map, 1, 3));
    }
}
