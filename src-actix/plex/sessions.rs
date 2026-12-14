//! What is playing on the Plex server right now, for the Activity page and the
//! navigation's now-watching badge. Sessions show every user's viewing, so the
//! route is admin-only and runs with the admin token.

use actix_web::{HttpRequest, Responder, get, post, web};
use log::info;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::client::PlexClient;
use crate::http_error::{Error, Result};

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NowPlaying {
    session_key: String,
    /// The id Plex needs to stop the stream.
    session_id: Option<String>,
    rating_key: String,
    /// The show for an episode, so the client can link to it.
    grandparent_rating_key: Option<String>,
    r#type: String,
    title: String,
    grandparent_title: Option<String>,
    parent_index: Option<i64>,
    index: Option<i64>,
    year: Option<i64>,
    /// Poster path on the Plex server: the show's for an episode.
    thumb: Option<String>,
    duration: i64,
    view_offset: i64,
    /// playing, paused or buffering.
    state: String,
    user: String,
    user_thumb: Option<String>,
    player: String,
    product: Option<String>,
    local: bool,
    /// directplay, copy (direct stream) or transcode.
    decision: String,
    bandwidth_kbps: Option<i64>,
}

fn text(v: &Value, key: &str) -> Option<String> {
    match v.get(key)? {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn int(v: &Value, key: &str) -> Option<i64> {
    match v.get(key)? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// The slim view of one entry of Plex's `/status/sessions`.
pub(crate) fn now_playing(m: &Value) -> Option<NowPlaying> {
    let session = m.get("Session").unwrap_or(&Value::Null);
    let player = m.get("Player").unwrap_or(&Value::Null);
    let user = m.get("User").unwrap_or(&Value::Null);
    let kind = text(m, "type")?;
    let decision = m
        .get("TranscodeSession")
        .map(|t| {
            if text(t, "videoDecision").as_deref() == Some("transcode")
                || text(t, "audioDecision").as_deref() == Some("transcode")
            {
                "transcode"
            } else {
                "copy"
            }
        })
        .unwrap_or("directplay");
    Some(NowPlaying {
        session_key: text(m, "sessionKey").or_else(|| text(session, "id"))?,
        session_id: text(session, "id"),
        rating_key: text(m, "ratingKey")?,
        grandparent_rating_key: text(m, "grandparentRatingKey"),
        thumb: if kind == "episode" {
            text(m, "grandparentThumb").or_else(|| text(m, "thumb"))
        } else {
            text(m, "thumb")
        },
        r#type: kind,
        title: text(m, "title").unwrap_or_default(),
        grandparent_title: text(m, "grandparentTitle"),
        parent_index: int(m, "parentIndex"),
        index: int(m, "index"),
        year: int(m, "year"),
        duration: int(m, "duration").unwrap_or(0),
        view_offset: int(m, "viewOffset").unwrap_or(0),
        state: text(player, "state").unwrap_or_else(|| "playing".to_string()),
        user: text(user, "title").unwrap_or_else(|| "Unknown".to_string()),
        user_thumb: text(user, "thumb"),
        player: text(player, "title")
            .or_else(|| text(player, "product"))
            .unwrap_or_else(|| "Unknown player".to_string()),
        product: text(player, "product"),
        local: player
            .get("local")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        decision: decision.to_string(),
        bandwidth_kbps: int(session, "bandwidth"),
    })
}

/// Everything playing on the server now, longest-running first.
#[get("")]
async fn list_sessions(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    plex.require_admin(&req)?;
    let body = plex.send_json(plex.get("/status/sessions")?).await?;
    let mut sessions: Vec<NowPlaying> = body
        .pointer("/MediaContainer/Metadata")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(now_playing).collect())
        .unwrap_or_default();
    sessions.sort_by_key(|s| std::cmp::Reverse(s.view_offset));
    Ok(web::Json(sessions))
}

#[derive(Deserialize)]
struct Terminate {
    reason: Option<String>,
}

/// Plex session ids are short tokens of letters, digits and dashes.
fn session_id(id: &str) -> Result<&str> {
    if !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Ok(id)
    } else {
        Err(Error::BadRequest("Invalid session id".to_string()))
    }
}

/// Stop a stream, showing the reason to the viewer. Plex only allows this
/// with Plex Pass.
#[post("/{id}/terminate")]
async fn terminate(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: Option<web::Json<Terminate>>,
) -> Result<impl Responder> {
    plex.require_admin(&req)?;
    let id = session_id(&path)?;
    let reason = body
        .and_then(|b| b.into_inner().reason)
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .unwrap_or_else(|| "The server owner stopped this stream.".to_string());
    if reason.len() > 200 || reason.chars().any(char::is_control) {
        return Err(Error::BadRequest(
            "The message must be one line of up to 200 characters".to_string(),
        ));
    }
    plex.send_admin(
        Method::GET,
        "/status/sessions/terminate",
        &[("sessionId", id), ("reason", reason.as_str())],
        None,
    )
    .await
    .map_err(|e| match e {
        Error::UpstreamError(m) if m.contains("HTTP 403") => Error::BadRequest(
            "Plex refused: stopping streams needs Plex Pass on the server".to_string(),
        ),
        other => other,
    })?;
    info!("Plex session {id} stopped by the server owner");
    Ok(web::Json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/sessions")
            .service(list_sessions)
            .service(terminate),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn episodes_use_the_show_poster_and_transcodes_are_flagged() {
        let s = now_playing(&json!({
            "sessionKey": "12", "ratingKey": "900", "grandparentRatingKey": "800", "type": "episode",
            "title": "Pilot", "grandparentTitle": "Severance", "parentIndex": 1, "index": 1,
            "thumb": "/ep.jpg", "grandparentThumb": "/show.jpg", "duration": 3_000_000, "viewOffset": 60_000,
            "User": { "title": "sam", "thumb": "https://plex.tv/users/x/avatar" },
            "Player": { "title": "Living Room", "product": "Plex for LG", "state": "paused", "local": true },
            "Session": { "id": "abc", "bandwidth": 8000 },
            "TranscodeSession": { "videoDecision": "transcode", "audioDecision": "copy" }
        }))
        .unwrap();
        assert_eq!(s.thumb.as_deref(), Some("/show.jpg"));
        assert_eq!(s.decision, "transcode");
        assert_eq!(s.state, "paused");
        assert_eq!(s.user, "sam");
        assert!(s.local);
        assert_eq!(s.bandwidth_kbps, Some(8000));
    }

    #[test]
    fn direct_play_and_missing_fields_have_defaults() {
        let s = now_playing(&json!({
            "sessionKey": "3", "ratingKey": "5", "type": "movie", "title": "Heat", "thumb": "/heat.jpg"
        }))
        .unwrap();
        assert_eq!(s.decision, "directplay");
        assert_eq!(s.state, "playing");
        assert_eq!(s.player, "Unknown player");
        assert_eq!(s.thumb.as_deref(), Some("/heat.jpg"));
        assert!(now_playing(&json!({ "title": "no keys" })).is_none());
    }
}
