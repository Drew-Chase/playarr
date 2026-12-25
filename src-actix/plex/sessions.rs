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
    /// Everything the "more info" panel shows.
    details: StreamDetails,
}

/// The player, connection, media and per-stream playback decisions of one
/// session, like Plex's dashboard shows them.
#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StreamDetails {
    device: Option<String>,
    platform: Option<String>,
    platform_version: Option<String>,
    product_version: Option<String>,
    /// The player's address as the server sees it.
    address: Option<String>,
    /// The player's public address, for remote streams.
    public_address: Option<String>,
    /// lan or wan.
    location: Option<String>,
    secure: Option<bool>,
    relayed: Option<bool>,
    container: Option<String>,
    /// Kbps of the file (or of the transcode, when transcoding).
    media_bitrate: Option<i64>,
    video: Option<StreamInfo>,
    audio: Option<StreamInfo>,
    subtitle: Option<StreamInfo>,
    transcode: Option<TranscodeInfo>,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StreamInfo {
    /// Plex's own label, for example "1080p (H.264)" or "English (AAC 5.1)".
    title: String,
    /// directplay, copy (direct stream), transcode or burn (subtitles).
    decision: String,
    /// What the player receives when it differs: "720p (H.264)".
    target: Option<String>,
    /// Plain facts that explain a transcode, such as "HEVC → H.264".
    reasons: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TranscodeInfo {
    /// How many times faster than real time the transcoder runs.
    speed: Option<f64>,
    /// Plex pauses the transcoder once it is far enough ahead.
    throttled: bool,
    progress: Option<f64>,
    container: Option<String>,
    protocol: Option<String>,
    /// Hardware used to decode and encode, for example "Intel (VAAPI)".
    hw_decoding: Option<String>,
    hw_encoding: Option<String>,
    hw_full_pipeline: bool,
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

fn flag(v: &Value, key: &str) -> Option<bool> {
    match v.get(key)? {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => Some(n.as_i64() != Some(0)),
        Value::String(s) => Some(s == "1" || s == "true"),
        _ => None,
    }
}

fn float(v: &Value, key: &str) -> Option<f64> {
    match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn codec_name(codec: &str) -> String {
    match codec.to_ascii_lowercase().as_str() {
        "h264" => "H.264".to_string(),
        "hevc" | "h265" => "HEVC".to_string(),
        "mpeg2video" => "MPEG-2".to_string(),
        "eac3" => "EAC3".to_string(),
        "truehd" => "TrueHD".to_string(),
        "dca" | "dts" => "DTS".to_string(),
        other => other.to_uppercase(),
    }
}

fn resolution(height: i64) -> String {
    match height {
        h if h >= 2000 => "4K".to_string(),
        h if h > 0 => format!(
            "{}p",
            if h > 1000 {
                1080
            } else if h > 700 {
                720
            } else {
                h
            }
        ),
        _ => "SD".to_string(),
    }
}

/// The selected stream of a type (1 video, 2 audio, 3 subtitle) of the part
/// being played.
fn stream(m: &Value, kind: i64) -> Option<&Value> {
    let media = m.get("Media")?.as_array()?;
    let media = media
        .iter()
        .find(|x| flag(x, "selected") == Some(true))
        .or_else(|| media.first())?;
    let part = media.get("Part")?.as_array()?;
    let part = part
        .iter()
        .find(|x| flag(x, "selected") == Some(true))
        .or_else(|| part.first())?;
    let streams = part.get("Stream")?.as_array()?;
    let mut of_kind = streams
        .iter()
        .filter(|s| int(s, "streamType") == Some(kind));
    let first = of_kind.clone().next();
    of_kind
        .find(|s| flag(s, "selected") == Some(true))
        .or(first)
}

fn stream_info(m: &Value, kind: i64, transcode: Option<&Value>) -> Option<StreamInfo> {
    let s = stream(m, kind)?;
    let title = text(s, "displayTitle")
        .or_else(|| text(s, "extendedDisplayTitle"))
        .or_else(|| text(s, "codec").map(|c| codec_name(&c)))
        .unwrap_or_else(|| "Unknown".to_string());
    let session_decision = transcode.and_then(|t| {
        text(
            t,
            match kind {
                1 => "videoDecision",
                2 => "audioDecision",
                _ => "subtitleDecision",
            },
        )
    });
    let decision = text(s, "decision")
        .or(session_decision)
        .unwrap_or_else(|| "directplay".to_string());
    let mut info = StreamInfo {
        title,
        decision: decision.clone(),
        target: None,
        reasons: Vec::new(),
    };
    let Some(t) = transcode else {
        return Some(info);
    };
    match (kind, decision.as_str()) {
        (1, "transcode") => {
            let from = text(t, "sourceVideoCodec").or_else(|| text(s, "codec"));
            let to = text(t, "videoCodec");
            let height = int(t, "height");
            info.target = to.as_ref().map(|c| match height {
                Some(h) => format!("{} ({})", resolution(h), codec_name(c)),
                None => codec_name(c),
            });
            if let (Some(f), Some(t)) = (&from, &to)
                && !f.eq_ignore_ascii_case(t)
            {
                info.reasons.push(format!(
                    "The player needs {} instead of {}",
                    codec_name(t),
                    codec_name(f)
                ));
            }
            if let (Some(source), Some(target)) = (int(s, "height"), height)
                && target < source
            {
                info.reasons.push(format!(
                    "Quality lowered from {} to {} (player setting or bandwidth)",
                    resolution(source),
                    resolution(target)
                ));
            }
            if stream(m, 3)
                .and_then(|sub| text(sub, "decision"))
                .as_deref()
                == Some("burn")
            {
                info.reasons
                    .push("Subtitles are burned into the picture".to_string());
            }
        }
        (2, "transcode") => {
            let from = text(t, "sourceAudioCodec").or_else(|| text(s, "codec"));
            let to = text(t, "audioCodec");
            let channels = int(t, "audioChannelCount");
            info.target = to.as_ref().map(|c| match channels {
                Some(n) => format!(
                    "{} {}",
                    codec_name(c),
                    if n == 6 {
                        "5.1".to_string()
                    } else if n == 8 {
                        "7.1".to_string()
                    } else if n == 2 {
                        "Stereo".to_string()
                    } else {
                        format!("{n} ch")
                    }
                ),
                None => codec_name(c),
            });
            if let (Some(f), Some(t)) = (&from, &to)
                && !f.eq_ignore_ascii_case(t)
            {
                info.reasons.push(format!(
                    "The player needs {} instead of {}",
                    codec_name(t),
                    codec_name(f)
                ));
            }
            if let (Some(source), Some(target)) = (int(s, "channels"), channels)
                && target < source
            {
                info.reasons
                    .push(format!("Mixed down from {source} to {target} channels"));
            }
        }
        (1 | 2, "copy") => info.reasons.push(format!(
            "Repackaged into {} without re-encoding",
            text(t, "container")
                .unwrap_or_else(|| "a new container".to_string())
                .to_uppercase()
        )),
        (3, "burn") => info
            .reasons
            .push("The player can't show this subtitle format".to_string()),
        _ => {}
    }
    Some(info)
}

fn hardware(t: &Value, key: &str, title_key: &str) -> Option<String> {
    text(t, title_key).or_else(|| text(t, key))
}

fn details(m: &Value) -> StreamDetails {
    let session = m.get("Session").unwrap_or(&Value::Null);
    let player = m.get("Player").unwrap_or(&Value::Null);
    let transcode = m.get("TranscodeSession");
    let media = m.get("Media").and_then(Value::as_array).and_then(|a| {
        a.iter()
            .find(|x| flag(x, "selected") == Some(true))
            .or_else(|| a.first())
    });
    StreamDetails {
        device: text(player, "device").or_else(|| text(player, "model")),
        platform: text(player, "platform"),
        platform_version: text(player, "platformVersion"),
        product_version: text(player, "version"),
        address: text(player, "address"),
        public_address: text(player, "remotePublicAddress"),
        location: text(session, "location"),
        secure: flag(player, "secure"),
        relayed: flag(player, "relayed"),
        container: media
            .and_then(|x| text(x, "container"))
            .map(|c| c.to_uppercase()),
        media_bitrate: media.and_then(|x| int(x, "bitrate")),
        video: stream_info(m, 1, transcode),
        audio: stream_info(m, 2, transcode),
        subtitle: stream_info(m, 3, transcode),
        transcode: transcode.map(|t| TranscodeInfo {
            speed: float(t, "speed"),
            throttled: flag(t, "throttled").unwrap_or(false),
            progress: float(t, "progress"),
            container: text(t, "container").map(|c| c.to_uppercase()),
            protocol: text(t, "protocol"),
            hw_decoding: hardware(t, "transcodeHwDecoding", "transcodeHwDecodingTitle"),
            hw_encoding: hardware(t, "transcodeHwEncoding", "transcodeHwEncodingTitle"),
            hw_full_pipeline: flag(t, "transcodeHwFullPipeline").unwrap_or(false),
        }),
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
        details: details(m),
    })
}

/// Everything playing on the server now, longest-running first.
#[get("")]
async fn list_sessions(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::DashboardView).await?;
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
    crate::users::require(&req, crate::users::Permission::StreamsTerminate).await?;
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RoomSummary {
    id: uuid::Uuid,
    name: Option<String>,
    host: String,
    media_id: String,
    media_title: Option<String>,
    status: crate::watch_party::room::RoomStatus,
    position_ms: u64,
    duration_ms: u64,
    participants: Vec<RoomMember>,
    created_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RoomMember {
    user_id: i64,
    username: String,
    thumb: String,
}

/// Playarr's watch party rooms, to show beside the Plex sessions.
#[get("/rooms")]
async fn list_rooms(
    req: HttpRequest,
    rooms: web::Data<crate::watch_party::room::RoomManager>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::DashboardView).await?;
    let now = crate::watch_party::room::now_ms();
    // Copy each room out before building the reply; never hold a DashMap
    // guard longer than that.
    let mut list: Vec<RoomSummary> = rooms
        .rooms
        .iter()
        // A room everyone has left is only kept for reconnects
        .filter(|r| !r.participants.is_empty())
        .map(|r| RoomSummary {
            id: r.id,
            name: r.name.clone(),
            host: r.host_username.clone(),
            media_id: r.media_id.clone(),
            media_title: r.media_title.clone(),
            status: r.status.clone(),
            position_ms: r.current_position_ms(now),
            duration_ms: r.duration_ms,
            participants: r
                .participants
                .iter()
                .map(|p| RoomMember {
                    user_id: p.user_id,
                    username: p.username.clone(),
                    thumb: p.thumb.clone(),
                })
                .collect(),
            created_at: r.created_at,
        })
        .collect();
    list.sort_by_key(|r| std::cmp::Reverse(r.created_at));
    Ok(web::Json(list))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/sessions")
            .service(list_rooms)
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
    fn details_describe_each_stream_and_why_it_transcodes() {
        let s = now_playing(&json!({
            "sessionKey": "1", "ratingKey": "2", "type": "movie", "title": "Heat",
            "Player": { "address": "10.0.0.5", "remotePublicAddress": "203.0.113.9", "device": "iPhone",
                        "platform": "iOS", "platformVersion": "18.1", "secure": true, "relayed": false, "local": false },
            "Session": { "id": "s", "bandwidth": 3000, "location": "wan" },
            "Media": [{ "selected": true, "container": "mkv", "bitrate": 9000, "Part": [{ "Stream": [
                { "streamType": 1, "displayTitle": "4K (HEVC Main 10)", "codec": "hevc", "height": 2160, "decision": "transcode" },
                { "streamType": 2, "displayTitle": "English (TrueHD 7.1)", "codec": "truehd", "channels": 8, "selected": true, "decision": "transcode" },
                { "streamType": 3, "displayTitle": "English (PGS)", "codec": "pgs", "selected": true, "decision": "burn" }
            ]}]}],
            "TranscodeSession": { "videoDecision": "transcode", "audioDecision": "transcode", "sourceVideoCodec": "hevc",
                "videoCodec": "h264", "height": 1080, "sourceAudioCodec": "truehd", "audioCodec": "aac", "audioChannelCount": 2,
                "speed": 1.8, "throttled": true, "container": "mpegts", "protocol": "hls",
                "transcodeHwDecodingTitle": "Intel (VAAPI)", "transcodeHwEncoding": "vaapi", "transcodeHwFullPipeline": true }
        }))
        .unwrap();
        let d = &s.details;
        assert_eq!(d.public_address.as_deref(), Some("203.0.113.9"));
        assert_eq!(d.location.as_deref(), Some("wan"));
        assert_eq!(d.container.as_deref(), Some("MKV"));
        let video = d.video.as_ref().unwrap();
        assert_eq!(video.title, "4K (HEVC Main 10)");
        assert_eq!(video.target.as_deref(), Some("1080p (H.264)"));
        assert_eq!(video.reasons.len(), 3, "{:?}", video.reasons);
        let audio = d.audio.as_ref().unwrap();
        assert_eq!(audio.target.as_deref(), Some("AAC Stereo"));
        assert!(audio.reasons.iter().any(|r| r.contains("8 to 2")));
        assert_eq!(d.subtitle.as_ref().unwrap().decision, "burn");
        let t = d.transcode.as_ref().unwrap();
        assert!(t.throttled && t.hw_full_pipeline);
        assert_eq!(t.hw_decoding.as_deref(), Some("Intel (VAAPI)"));
        assert_eq!(t.hw_encoding.as_deref(), Some("vaapi"));
        assert_eq!(t.speed, Some(1.8));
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
