//! Signed session cookies and the `/api` authentication middleware.
//!
//! The `plex_user_token` cookie holds `{user_id}:{plex_tv_token}:{server_token}`.
//! It is signed (HMAC) with a per-install secret, so the server only trusts
//! cookies it issued itself after a real Plex sign-in. Without the signature a
//! client could claim any user id, including the admin's.

use actix_web::body::{EitherBody, MessageBody};
use actix_web::cookie::{Cookie, CookieJar, Key, SameSite};
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::middleware::Next;
use actix_web::{web, HttpRequest, HttpResponse};

pub const COOKIE_NAME: &str = "plex_user_token";

/// Minimum secret length accepted by `cookie::Key`.
const SECRET_LEN: usize = 64;

/// Key used to sign session cookies, shared as `web::Data<SessionKey>`.
#[derive(Clone)]
pub struct SessionKey(Key);

impl SessionKey {
    /// Build a key from a hex-encoded secret. Returns None if it is missing,
    /// malformed, or shorter than 64 bytes.
    pub fn from_hex(secret: &str) -> Option<Self> {
        let bytes = decode_hex(secret)?;
        (bytes.len() >= SECRET_LEN).then(|| Self(Key::from(&bytes)))
    }

    /// A new random secret, hex-encoded, for storing in the config file.
    pub fn generate_hex() -> String {
        encode_hex(Key::generate().master())
    }

    /// `value` signed with this install's key, for tokens other than the
    /// session cookie. `name` is signed with it (the signature alone doesn't
    /// cover it), so one kind of token can't pass for another.
    pub(crate) fn sign(&self, name: &'static str, value: String) -> String {
        let mut jar = CookieJar::new();
        jar.signed_mut(&self.0).add(Cookie::new(name, format!("{name}|{value}")));
        jar.get(name).map(|c| c.value().to_string()).unwrap_or_default()
    }

    /// The value of a token made by [`Self::sign`] with the same `name`.
    pub(crate) fn unsign(&self, name: &'static str, signed: &str) -> Option<String> {
        let mut jar = CookieJar::new();
        jar.add_original(Cookie::new(name, signed.to_string()));
        let value = jar.signed(&self.0).get(name)?.value().to_string();
        value.strip_prefix(name)?.strip_prefix('|').map(str::to_string)
    }
}

fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn decode_hex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok())
        .collect()
}

/// Build the signed session cookie for a freshly authenticated user.
pub fn session_cookie(key: &SessionKey, user_id: i64, plex_tv_token: &str, server_token: &str) -> Cookie<'static> {
    let cookie = Cookie::build(COOKIE_NAME, format!("{user_id}:{plex_tv_token}:{server_token}"))
        .path("/")
        .http_only(true)
        .same_site(SameSite::Lax)
        .max_age(actix_web::cookie::time::Duration::days(365))
        .finish();
    let mut jar = CookieJar::new();
    jar.signed_mut(&key.0).add(cookie);
    jar.get(COOKIE_NAME).cloned().expect("cookie was just added")
}

/// A cookie that clears the session.
pub fn removal_cookie() -> Cookie<'static> {
    Cookie::build(COOKIE_NAME, "")
        .path("/")
        .http_only(true)
        .same_site(SameSite::Lax)
        .max_age(actix_web::cookie::time::Duration::ZERO)
        .finish()
}

/// The verified session value (`user_id:plex_tv_token:server_token`), or None
/// if there is no cookie, no key is configured, or the signature is invalid.
/// Apps send a device token instead of the cookie (`crate::devices`).
pub fn verified_value(req: &HttpRequest) -> Option<String> {
    let key = req.app_data::<web::Data<SessionKey>>()?;
    if let Some(value) = req.cookie(COOKIE_NAME).and_then(|c| verify(key, c)) {
        return Some(value);
    }
    crate::devices::session_value(req, key)
}

fn verify(key: &SessionKey, cookie: Cookie<'static>) -> Option<String> {
    let mut jar = CookieJar::new();
    jar.add_original(cookie);
    let value = jar.signed(&key.0).get(COOKIE_NAME)?.value().to_string();
    // A session starts with the user id; other signed tokens (`SessionKey::sign`)
    // don't, so they can't be passed off as a session.
    value.split(':').next()?.parse::<i64>().ok()?;
    Some(value)
}

/// Routes under `/api` that work without a session.
fn is_public(path: &str) -> bool {
    const PUBLIC_PREFIXES: &[&str] = &[
        "/api/auth/",  // sign-in flow, current user (returns its own 401), logout
        "/api/setup",  // first-run setup (only usable before the server is configured)
        "/api/status", // health/status page
        "/api/health", // container liveness probe
    ];
    // A TV asking to be paired, and waiting for it (`devices/pair.rs`).
    const PUBLIC_PATHS: &[&str] = &[
        "/api/devices/pair",
        "/api/devices/pair/status",
        // An app trading a code from the web UI for its token (`devices/connect.rs`).
        "/api/devices/connect/redeem",
    ];
    PUBLIC_PREFIXES.iter().any(|p| path.starts_with(p)) || PUBLIC_PATHS.contains(&path)
}

/// Middleware for the `/api` scope: rejects requests without a valid signed
/// session cookie, except for the public routes above.
pub async fn require_session(
    req: ServiceRequest,
    next: Next<impl MessageBody>,
) -> Result<ServiceResponse<EitherBody<impl MessageBody>>, actix_web::Error> {
    if is_public(req.path()) {
        return next.call(req).await.map(ServiceResponse::map_into_left_body);
    }
    if verified_value(req.request()).is_some() {
        let user = crate::plex::client::PlexClient::user_from_request(req.request()).map(|(id, _)| id);
        let users = req.app_data::<web::Data<crate::users::Users>>().cloned();
        if let (Some(user_id), Some(users)) = (user, users) {
            if users.access(user_id).await.is_ok_and(|a| a.disabled) {
                let mut resp = HttpResponse::Forbidden().json(serde_json::json!({
                    "error": format!("forbidden: {}", crate::users::DISABLED),
                    "status": 403
                }));
                let _ = resp.add_cookie(&removal_cookie());
                return Ok(req.into_response(resp).map_into_right_body());
            }
            users.touch(user_id);
        }
        if let Some(devices) = req.app_data::<web::Data<crate::devices::Devices>>() {
            devices.touch(req.request());
        }
        return next.call(req).await.map(ServiceResponse::map_into_left_body);
    }
    // Drop any stale/forged cookie so the client goes back to sign-in.
    let mut resp = HttpResponse::Unauthorized().json(serde_json::json!({
        "error": "unauthorized: Not signed in",
        "status": 401
    }));
    if req.cookie(COOKIE_NAME).is_some() {
        let _ = resp.add_cookie(&removal_cookie());
    }
    Ok(req.into_response(resp).map_into_right_body())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> SessionKey {
        SessionKey::from_hex(&"ab".repeat(64)).unwrap()
    }

    #[test]
    fn hex_round_trip_and_validation() {
        let secret = SessionKey::generate_hex();
        assert_eq!(secret.len(), 128);
        assert!(SessionKey::from_hex(&secret).is_some());
        assert!(SessionKey::from_hex("").is_none());
        assert!(SessionKey::from_hex(&"ab".repeat(10)).is_none(), "too short");
        assert!(SessionKey::from_hex(&"zz".repeat(64)).is_none(), "not hex");
    }

    #[test]
    fn signed_cookie_verifies_and_forgeries_do_not() {
        let key = key();
        let cookie = session_cookie(&key, 42, "tv", "srv");
        assert_eq!(verify(&key, cookie.clone()).as_deref(), Some("42:tv:srv"));

        // Unsigned value claiming a user id.
        assert!(verify(&key, Cookie::new(COOKIE_NAME, "0:x:x")).is_none());

        // Signed by a different install.
        let other = SessionKey::from_hex(&"cd".repeat(64)).unwrap();
        assert!(verify(&other, cookie.clone()).is_none());

        // Tampered payload with the original signature.
        let sig_len = cookie.value().len() - "42:tv:srv".len();
        let tampered = format!("{}0:tv:srv", &cookie.value()[..sig_len]);
        assert!(verify(&key, Cookie::new(COOKIE_NAME, tampered)).is_none());
    }

    #[test]
    fn signed_tokens_keep_their_kind() {
        let key = key();
        let token = key.sign("media", "abc.123".into());
        assert_eq!(key.unsign("media", &token).as_deref(), Some("abc.123"));
        assert!(key.unsign("other", &token).is_none());
        assert!(key.unsign("media", "abc.123").is_none());
        // Nor as a session cookie.
        assert!(verify(&key, Cookie::new(COOKIE_NAME, token)).is_none());
    }

    #[test]
    fn public_routes() {
        assert!(is_public("/api/auth/pin"));
        assert!(is_public("/api/setup/test/sonarr"));
        assert!(is_public("/api/status"));
        assert!(is_public("/api/health"));
        assert!(!is_public("/api/settings"));
        assert!(!is_public("/api/media/stream-proxy/library/parts/1/file.mkv"));
        assert!(!is_public("/api/authx"));
        assert!(is_public("/api/devices/pair"));
        assert!(is_public("/api/devices/pair/status"));
        assert!(!is_public("/api/devices/pair/ABCD2345/approve"));
        assert!(!is_public("/api/devices"));
    }
}
