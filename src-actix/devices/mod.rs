//! Apps signed in with a device token instead of the browser's cookie.
//!
//! Each app install gets its own random token when it signs in (Plex PIN,
//! `POST /api/auth/pin/{id}/device`) or is paired by QR code (`pair.rs`).
//! It sends the token as `Authorization: Bearer pd_…`. Only a SHA-256 of the
//! token is stored; the row keeps what a session cookie would hold
//! (`user_id:plex_tv_token:server_token`), so everything that reads the
//! session through `auth::session::verified_value` works the same, including
//! permissions and the audit log.
//!
//! Players that can't set headers (a `<video>` element, a native player
//! fetching HLS) ask for a media token (`POST /api/devices/media-token`):
//! signed with the session key, tied to the device and good for a few hours,
//! sent as `?playarr_token=`, and only for reading (GET). Signing a device out
//! ends its media tokens too.

pub mod connect;
pub mod pair;

use std::collections::HashMap;
use std::sync::Arc;

use actix_web::http::Method;
use actix_web::{HttpRequest, HttpResponse, web};
use dashmap::DashMap;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::auth::session::SessionKey;
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

/// Device tokens start with this, so they can be told apart (and found in
/// leaked text).
const TOKEN_PREFIX: &str = "pd_";
/// Signing name of media tokens.
const MEDIA_TOKEN: &str = "playarr-media";
/// The query parameter media tokens travel in. `http_error::scrub_secrets`
/// keeps anything ending in `token=` out of the log.
pub const MEDIA_QUERY: &str = "playarr_token";
const MEDIA_TOKEN_HOURS: i64 = 12;
/// How often "last seen" is written for a busy device.
const TOUCH_EVERY_MS: i64 = 60_000;
const NAME_MAX: usize = 64;
const PLATFORM_MAX: usize = 32;

#[derive(Clone)]
struct Session {
    user_id: i64,
    hash: String,
    /// `user_id:plex_tv_token:server_token`
    value: String,
}

/// The signed-in apps, shared as `web::Data<Devices>`.
#[derive(Clone)]
pub struct Devices {
    db: Db,
    inner: Arc<Inner>,
}

#[derive(Default)]
struct Inner {
    /// Device id → its session.
    by_id: DashMap<String, Session>,
    /// Token hash → device id.
    by_hash: DashMap<String, String>,
    /// Device id → when "last seen" was last written.
    written: DashMap<String, i64>,
    pairs: pair::Pairs,
    connects: connect::Connects,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub user_id: i64,
    pub user_title: Option<String>,
    pub name: String,
    pub platform: String,
    pub created_at: i64,
    pub last_seen: i64,
    /// This is the device making the request.
    pub current: bool,
}

/// A new device and its token, which is shown only this once.
pub struct Issued {
    pub device: Device,
    pub token: String,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn new_token() -> String {
    let bytes: [u8; 32] = rand::random();
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{TOKEN_PREFIX}{hex}")
}

/// A device name as given, trimmed and cut short.
pub(crate) fn clean_name(name: Option<&str>) -> String {
    let name = name
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .unwrap_or("App");
    name.chars()
        .filter(|c| !c.is_control())
        .take(NAME_MAX)
        .collect()
}

/// A platform such as `android`, `ios` or `android-tv`.
pub(crate) fn clean_platform(platform: Option<&str>) -> String {
    let platform: String = platform
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(PLATFORM_MAX)
        .collect();
    if platform.is_empty() {
        "unknown".into()
    } else {
        platform
    }
}

/// The device token of a request, from `Authorization: Bearer`.
fn bearer(req: &HttpRequest) -> Option<&str> {
    let header = req
        .headers()
        .get(actix_web::http::header::AUTHORIZATION)?
        .to_str()
        .ok()?;
    let (scheme, token) = header.split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && token.starts_with(TOKEN_PREFIX)).then_some(token)
}

/// The device id in a media token, if it is genuine and not expired.
fn media_device(req: &HttpRequest, key: &SessionKey) -> Option<String> {
    let query = web::Query::<HashMap<String, String>>::from_query(req.query_string()).ok()?;
    let value = key.unsign(MEDIA_TOKEN, query.get(MEDIA_QUERY)?)?;
    let (id, expires) = value.split_once('.')?;
    (expires.parse::<i64>().ok()? > now_ms()).then(|| id.to_string())
}

/// The session a device token or media token stands for. Called by
/// `auth::session::verified_value` when there is no cookie.
pub(crate) fn session_value(req: &HttpRequest, key: &SessionKey) -> Option<String> {
    let devices = req.app_data::<web::Data<Devices>>()?;
    let id = current_id(req, devices, key)?;
    devices.inner.by_id.get(&id).map(|s| s.value.clone())
}

/// The id of the device making the request, if it is one.
fn current_id(req: &HttpRequest, devices: &Devices, key: &SessionKey) -> Option<String> {
    if let Some(token) = bearer(req) {
        return devices.inner.by_hash.get(&hash(token)).map(|id| id.clone());
    }
    // Players only read. Anything else (making a connect code, approving a
    // TV, switching profile) would turn a short-lived token into a lasting one.
    if !matches!(*req.method(), Method::GET | Method::HEAD) {
        return None;
    }
    media_device(req, key)
}

/// The id of the device sending its token with the request. Media tokens
/// don't count: they only open media.
pub(crate) fn current_device(req: &HttpRequest) -> Option<String> {
    let devices = req.app_data::<web::Data<Devices>>()?;
    let id = devices.inner.by_hash.get(&hash(bearer(req)?))?.clone();
    Some(id)
}

impl Devices {
    pub fn new(db: Db) -> Self {
        Self {
            db,
            inner: Arc::new(Inner::default()),
        }
    }

    /// Read every device into memory. Called once at startup.
    pub async fn load(&self) -> Result<usize> {
        let rows = self
            .db
            .read(|c| {
                let mut stmt = c.prepare("SELECT id, user_id, token_hash, session FROM devices")?;
                stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        Session {
                            user_id: r.get(1)?,
                            hash: r.get(2)?,
                            value: r.get(3)?,
                        },
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()
            })
            .await?;
        let count = rows.len();
        for (id, session) in rows {
            self.remember(id, session);
        }
        Ok(count)
    }

    fn remember(&self, id: String, session: Session) {
        self.inner.by_hash.insert(session.hash.clone(), id.clone());
        self.inner.by_id.insert(id, session);
    }

    /// Sign in a new device as `session` (what a cookie would hold).
    pub async fn issue(&self, name: &str, platform: &str, session: String) -> Result<Issued> {
        let user_id = session
            .split(':')
            .next()
            .and_then(|id| id.parse::<i64>().ok())
            .ok_or_else(|| Error::BadRequest("Not signed in".into()))?;
        let id = uuid::Uuid::new_v4().simple().to_string();
        let token = new_token();
        let token_hash = hash(&token);
        let now = now_ms();
        let (name, platform) = (clean_name(Some(name)), clean_platform(Some(platform)));
        {
            let (id, name, platform, token_hash, session) = (
                id.clone(),
                name.clone(),
                platform.clone(),
                token_hash.clone(),
                session.clone(),
            );
            self.db
                .write(move |c| {
                    c.execute(
                        "INSERT INTO devices (id, user_id, name, platform, token_hash, session, created_at, last_seen)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                        params![id, user_id, name, platform, token_hash, session, now],
                    )
                })
                .await?;
        }
        self.remember(
            id.clone(),
            Session {
                user_id,
                hash: token_hash,
                value: session,
            },
        );
        self.inner.written.insert(id.clone(), now);
        Ok(Issued {
            device: Device {
                id,
                user_id,
                user_title: None,
                name,
                platform,
                created_at: now,
                last_seen: now,
                current: false,
            },
            token,
        })
    }

    /// Devices of one user, or of everyone, most recently seen first.
    pub async fn list(&self, user_id: Option<i64>, current: Option<&str>) -> Result<Vec<Device>> {
        let current = current.map(str::to_string);
        self.db
            .read(move |c| {
                let mut stmt = c.prepare(
                    "SELECT d.id, d.user_id, u.title, d.name, d.platform, d.created_at, d.last_seen
                     FROM devices d LEFT JOIN users u ON u.id = d.user_id
                     WHERE ?1 IS NULL OR d.user_id = ?1
                     ORDER BY d.last_seen DESC",
                )?;
                stmt.query_map([user_id], |r| {
                    let id: String = r.get(0)?;
                    Ok(Device {
                        current: current.as_deref() == Some(id.as_str()),
                        id,
                        user_id: r.get(1)?,
                        user_title: r.get(2)?,
                        name: r.get(3)?,
                        platform: r.get(4)?,
                        created_at: r.get(5)?,
                        last_seen: r.get(6)?,
                    })
                })?
                .collect()
            })
            .await
    }

    /// Whose device this is.
    pub fn owner_of(&self, id: &str) -> Option<i64> {
        self.inner.by_id.get(id).map(|s| s.user_id)
    }

    /// Sign a device out. Its token and media tokens stop working at once.
    pub async fn revoke(&self, id: &str) -> Result<bool> {
        let Some((_, session)) = self.inner.by_id.remove(id) else {
            return Ok(false);
        };
        self.inner.by_hash.remove(&session.hash);
        self.inner.written.remove(id);
        let id = id.to_string();
        self.db
            .write(move |c| c.execute("DELETE FROM devices WHERE id = ?1", [id]))
            .await?;
        Ok(true)
    }

    /// Point a device at another session, such as another Plex Home profile.
    pub async fn set_session(&self, id: &str, value: String) -> Result<()> {
        let user_id = value
            .split(':')
            .next()
            .and_then(|v| v.parse::<i64>().ok())
            .ok_or_else(|| Error::BadRequest("Not signed in".into()))?;
        {
            let (id, value) = (id.to_string(), value.clone());
            self.db
                .write(move |c| {
                    c.execute(
                        "UPDATE devices SET user_id = ?2, session = ?3 WHERE id = ?1",
                        params![id, user_id, value],
                    )
                })
                .await?;
        }
        if let Some(mut s) = self.inner.by_id.get_mut(id) {
            s.user_id = user_id;
            s.value = value;
        }
        Ok(())
    }

    /// Note that a device was used, writing it at most once a minute.
    pub fn touch(&self, req: &HttpRequest) {
        let Some(token) = bearer(req) else { return };
        let Some(id) = self.inner.by_hash.get(&hash(token)).map(|id| id.clone()) else {
            return;
        };
        let now = now_ms();
        let due = self
            .inner
            .written
            .get(&id)
            .is_none_or(|at| now - *at >= TOUCH_EVERY_MS);
        if !due {
            return;
        }
        self.inner.written.insert(id.clone(), now);
        let db = self.db.clone();
        actix_web::rt::spawn(async move {
            let _ = db
                .write(move |c| {
                    c.execute(
                        "UPDATE devices SET last_seen = ?2 WHERE id = ?1",
                        params![id, now],
                    )
                })
                .await;
        });
    }

    /// A media token for a device, and when it expires (Unix ms).
    pub fn media_token(&self, key: &SessionKey, id: &str) -> (String, i64) {
        let expires = now_ms() + MEDIA_TOKEN_HOURS * 3_600_000;
        (key.sign(MEDIA_TOKEN, format!("{id}.{expires}")), expires)
    }
}

/* Routes ─────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    all: bool,
}

/// The signed-in user's devices; everyone's with `?all=true` (users.manage).
async fn list(
    req: HttpRequest,
    devices: web::Data<Devices>,
    query: web::Query<ListQuery>,
) -> Result<HttpResponse> {
    let user = if query.all {
        users::require(&req, Permission::UsersManage).await?;
        None
    } else {
        Some(users::current(&req).await?.user_id)
    };
    let current = current_device(&req);
    Ok(HttpResponse::Ok().json(devices.list(user, current.as_deref()).await?))
}

/// Sign a device out: your own, or anyone's with users.manage.
async fn remove(
    req: HttpRequest,
    devices: web::Data<Devices>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let id = path.into_inner();
    let me = users::current(&req).await?.user_id;
    let owner = devices
        .owner_of(&id)
        .ok_or_else(|| Error::NotFound("No such device".into()))?;
    if owner != me {
        users::require(&req, Permission::UsersManage).await?;
    }
    devices.revoke(&id).await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// A short-lived token for players that can't send the device token.
async fn media_token(
    req: HttpRequest,
    devices: web::Data<Devices>,
    key: web::Data<SessionKey>,
) -> Result<HttpResponse> {
    let id = current_device(&req).ok_or_else(|| {
        Error::BadRequest("Only apps signed in with a device token can get a media token".into())
    })?;
    let (token, expires_at) = devices.media_token(&key, &id);
    Ok(HttpResponse::Ok().json(json!({
        "token": token,
        "query": MEDIA_QUERY,
        "expiresAt": expires_at,
    })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/devices")
            .configure(pair::configure)
            .configure(connect::configure)
            .route("", web::get().to(list))
            .route("/media-token", web::post().to(media_token))
            .route("/{id}", web::delete().to(remove)),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_platforms_are_cleaned() {
        assert_eq!(clean_name(None), "App");
        assert_eq!(clean_name(Some("  Living room TV \n")), "Living room TV");
        assert_eq!(clean_name(Some(&"x".repeat(200))).len(), NAME_MAX);
        assert_eq!(clean_platform(Some("Android-TV")), "android-tv");
        assert_eq!(clean_platform(Some("<script>")), "script");
        assert_eq!(clean_platform(None), "unknown");
    }

    #[actix_web::test]
    async fn tokens_are_stored_hashed_and_revoked() {
        let db = Db::open_temporary().unwrap();
        let devices = Devices::new(db.clone());
        let issued = devices
            .issue("Phone", "android", "7:tv:srv".into())
            .await
            .unwrap();
        assert!(issued.token.starts_with(TOKEN_PREFIX));
        assert_eq!(issued.device.user_id, 7);

        let stored: String = db
            .read(|c| c.query_row("SELECT token_hash FROM devices", [], |r| r.get(0)))
            .await
            .unwrap();
        assert_eq!(stored, hash(&issued.token));
        assert_ne!(stored, issued.token);

        // A fresh service finds it again.
        let again = Devices::new(db.clone());
        assert_eq!(again.load().await.unwrap(), 1);
        assert_eq!(again.owner_of(&issued.device.id), Some(7));

        again
            .set_session(&issued.device.id, "8:tv2:srv2".into())
            .await
            .unwrap();
        assert_eq!(again.list(Some(8), None).await.unwrap().len(), 1);
        assert!(again.revoke(&issued.device.id).await.unwrap());
        assert!(!again.revoke(&issued.device.id).await.unwrap());
        assert!(again.list(None, None).await.unwrap().is_empty());
    }
}
