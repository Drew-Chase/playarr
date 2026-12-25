//! Picks how a title is delivered to the player: the file as it is, the same
//! video in a new container, or a transcode.
//!
//! Everything is asked for with the viewer's own token. Plex keeps the chosen
//! audio and subtitle track per account, so with the admin token a viewer
//! would hear and see the owner's choices.

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, Responder, get, web};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use super::client::PlexClient;
use crate::http_error::{Error, Result};

#[derive(Deserialize)]
struct StreamQuery {
    quality: Option<String>,
    direct_play: Option<bool>,
    direct_stream: Option<bool>,
    /// Id of the version (`Media`) to play; the first one without it.
    version: Option<u64>,
    /// Whether the player draws text subtitles itself. They are drawn into the
    /// video for one that doesn't say so.
    text_subtitles: Option<bool>,
    /// Size in percent of subtitles drawn into the video.
    subtitle_size: Option<u16>,
}

/// Plex writes ids and flags as numbers, strings or booleans.
pub(super) fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

pub(super) fn flag(v: &Value) -> bool {
    v.as_bool().unwrap_or_else(|| number(v) == Some(1))
}

/// The wanted version of an item and its position, or the first one when it
/// has no such version (anymore).
pub fn version(metadata: &Value, wanted: Option<u64>) -> (usize, &Value) {
    let index = wanted
        .and_then(|id| {
            metadata["Media"]
                .as_array()?
                .iter()
                .position(|m| number(&m["id"]) == Some(id))
        })
        .unwrap_or(0);
    (index, &metadata["Media"][index])
}

/// Whether a browser playing the file itself would give the viewer the tracks
/// they chose: it plays the first audio track and no subtitles.
fn plays_as_is(part: &Value) -> bool {
    let streams = part["Stream"].as_array().map(Vec::as_slice).unwrap_or_default();
    let of = |kind| streams.iter().filter(move |s| number(&s["streamType"]) == Some(kind));
    let subtitles = of(3).any(|s| flag(&s["selected"]));
    let other_audio = of(2).position(|s| flag(&s["selected"])).is_some_and(|i| i > 0);
    !subtitles && !other_audio
}

/// Where the files of a transcode session are served.
const PROXY: &str = "/api/media/transcode/";
/// Subtitles Plex turns into WebVTT, which the player draws itself. Styled
/// (ASS) and picture (PGS, VobSub) ones would lose what makes them up.
pub(super) const TEXT_SUBTITLES: &[&str] = &["srt", "subrip", "vtt", "webvtt", "mov_text"];
/// Tells Plex the player takes subtitles next to the video.
const WEBVTT_TARGET: &str = "add-transcode-target(type=subtitleProfile&context=streaming\
    &protocol=hls&container=webvtt&subtitleCodec=webvtt)";

/// How the chosen subtitles reach the viewer.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Subtitles {
    None,
    /// As text next to the video.
    Text,
    /// Drawn into the video, which Plex has to transcode for it.
    Burned,
    /// Pictures drawn into the video. Plex can't change their size.
    Picture,
}

impl Subtitles {
    fn chosen(part: &Value) -> Self {
        let selected = part["Stream"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|s| number(&s["streamType"]) == Some(3) && flag(&s["selected"]));
        match selected.map(|s| s["codec"].as_str().unwrap_or_default().to_lowercase()) {
            None => Self::None,
            Some(codec) if TEXT_SUBTITLES.contains(&codec.as_str()) => Self::Text,
            Some(codec) if matches!(codec.as_str(), "ass" | "ssa" | "smi") => Self::Burned,
            Some(_) => Self::Picture,
        }
    }

    fn name(self) -> Option<&'static str> {
        match self {
            Self::None => None,
            Self::Text => Some("text"),
            Self::Burned => Some("burned"),
            Self::Picture => Some("picture"),
        }
    }
}

/// Bitrate in kbps and resolution of a quality preset.
fn preset(quality: Option<&str>) -> (&'static str, &'static str) {
    match quality {
        Some("4k") => ("20000", "3840x2160"),
        Some("1080p-high") => ("20000", "1920x1080"),
        Some("1080p-medium") => ("12000", "1920x1080"),
        Some("1080p-low") => ("8000", "1920x1080"),
        Some("720p-high") => ("4000", "1280x720"),
        Some("720p-medium") => ("3000", "1280x720"),
        Some("720p" | "720") => ("2000", "1280x720"),
        Some("480p" | "480") => ("1500", "720x480"),
        Some("360p") => ("700", "480x360"),
        Some("original") => ("200000", "1920x1080"),
        _ => ("10000", "1920x1080"),
    }
}

/// Ask Plex how it would deliver a stream. It reuses the last decision made for
/// a client, so without asking for a new one first a change of quality or
/// track would have no effect.
///
/// Returns false when Plex can't deliver the chosen subtitles this way.
async fn decide(plex: &PlexClient, params: &[(&str, String)]) -> Result<bool> {
    let url = format!("{}/video/:/transcode/universal/decision", plex.base_url()?);
    let answer = async {
        plex.http
            .get(url)
            .query(params)
            .header("Accept", "application/json")
            .send()
            .await
            .ok()?
            .json::<Value>()
            .await
            .ok()
    }
    .await
    .unwrap_or_default();
    let refused = answer["MediaContainer"]["Metadata"][0]["Media"][0]["Part"][0]["Stream"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|s| number(&s["streamType"]) == Some(3) && s["decision"] == "unavailable");
    Ok(!refused)
}

/// Start a Plex HLS session and return its master playlist, with the paths in
/// it leading through our proxy.
async fn start_session(plex: &PlexClient, params: &[(&str, String)]) -> Result<String> {
    let base_url = plex.base_url()?;
    let resp = plex
        .http
        .get(format!("{base_url}/video/:/transcode/universal/start.m3u8"))
        .query(params)
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Plex stream request failed: {}", e.without_url()))?;
    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read m3u8: {}", e.without_url()))?;
    if !status.is_success() {
        let text: String = body.chars().take(200).collect();
        return Err(color_eyre::eyre::eyre!("Plex returned {} for the stream: {text}", status.as_u16()).into());
    }

    // Through our proxy, so the address of the Plex server is never exposed
    Ok(proxied(&body, &format!("{base_url}/video/:/transcode/universal/")))
}

/// Point the paths in a master playlist at our proxy, both the streams (on
/// lines of their own) and the subtitles (in a `URI` attribute).
fn proxied(playlist: &str, prefix: &str) -> String {
    let path = |p: &str| format!("{PROXY}{}", p.strip_prefix(prefix).unwrap_or(p));
    let lines = playlist.lines().map(|line| {
        if line.is_empty() {
            return line.to_string();
        }
        if !line.starts_with('#') {
            return path(line);
        }
        match line.split_once("URI=\"").and_then(|(head, rest)| Some((head, rest.split_once('"')?))) {
            Some((head, (uri, tail))) => format!("{head}URI=\"{}\"{tail}", path(uri)),
            None => line.to_string(),
        }
    });
    lines.collect::<Vec<_>>().join("\n")
}

/// The stream a master playlist leads to.
fn stream_url(playlist: &str) -> Option<&str> {
    playlist.lines().find(|line| !line.starts_with('#') && !line.is_empty())
}

#[get("/{id}/stream")]
pub async fn get_stream_url(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<StreamQuery>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;

    // Read as the viewer: Plex refuses titles they have no access to, so
    // nobody streams from a library that isn't shared with them.
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let mut body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &token, &[])
        .await?;
    let item = &mut body["MediaContainer"]["Metadata"][0];
    let index = version(item, query.version).0;
    super::tracks::apply(&req, &plex, &token, &mut item["Media"][index]["Part"][0]).await;
    let media = &item["Media"][index];
    let part = &media["Part"][0];

    let direct_stream = query.direct_stream.unwrap_or(false);
    let direct_play = query.direct_play.unwrap_or(true) && !direct_stream;
    if direct_play && plays_as_is(part) {
        let key = part["key"]
            .as_str()
            .ok_or_else(|| Error::NotFound("This title has no file to play".to_string()))?;
        // Through our proxy, so the address of the Plex server is never exposed
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "url": format!("/api/media/stream-proxy{key}"),
            "type": "direct",
            "media": media,
            "part": part
        })));
    }

    let session = Uuid::new_v4().to_string();
    let mut params: Vec<(&str, String)> = vec![
        ("path", format!("/library/metadata/{id}")),
        ("mediaIndex", index.to_string()),
        ("partIndex", "0".into()),
        ("protocol", "hls".into()),
        ("directPlay", "0".into()),
        ("directStreamAudio", "0".into()),
        ("autoAdjustQuality", "0".into()),
        ("subtitleSize", query.subtitle_size.unwrap_or(100).clamp(50, 250).to_string()),
        ("audioBoost", "100".into()),
        ("hasMDE", "1".into()),
        ("location", "lan".into()),
        ("session", session.clone()),
        ("X-Plex-Token", token.clone()),
        // Each browser tab is a client of its own, so two of them don't end
        // each other's sessions.
        ("X-Plex-Client-Identifier", plex.playback_client_id(&req)),
        ("X-Plex-Product", "Playarr".into()),
        ("X-Plex-Platform", "Chrome".into()),
    ];
    let mut profile: Vec<String> = Vec::new();
    let kind = if direct_play || direct_stream {
        // The video passes through untouched
        params.extend([("directStream", "1".to_string()), ("videoBitrate", "200000".to_string())]);
        "directstream"
    } else {
        let (bitrate, resolution) = preset(query.quality.as_deref());
        let height = resolution.split('x').nth(1).unwrap_or("1080");
        params.extend([
            ("directStream", "0".to_string()),
            ("fastSeek", "1".to_string()),
            ("videoResolution", resolution.to_string()),
            ("videoQuality", "100".to_string()),
            ("maxVideoBitrate", bitrate.to_string()),
            ("mediaBufferSize", "102400".to_string()),
        ]);
        profile.push(format!(
            "add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
            &name=video.bitrate&value={bitrate}&replace=true)\
            +add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
            &name=video.height&value={height}&replace=true)\
            +append-transcode-target-codec(type=videoProfile&context=streaming\
            &videoCodec=h264&audioCodec=aac&protocol=hls)"
        ));
        "hls"
    };

    let with_subtitles = |mode: &str, extra: Option<&str>| {
        let mut params = params.clone();
        params.push(("subtitles", mode.to_string()));
        let profile: Vec<&str> = profile.iter().map(String::as_str).chain(extra).collect();
        if !profile.is_empty() {
            params.push(("X-Plex-Client-Profile-Extra", profile.join("+")));
        }
        params
    };
    let mut subtitles = Subtitles::chosen(part);
    if subtitles == Subtitles::Text && !query.text_subtitles.unwrap_or(false) {
        subtitles = Subtitles::Burned;
    }
    let mut params = with_subtitles("segmented", Some(WEBVTT_TARGET));
    if subtitles != Subtitles::Text || !decide(&plex, &params).await? {
        if subtitles == Subtitles::Text {
            subtitles = Subtitles::Burned;
        }
        params = with_subtitles("burn", None);
        decide(&plex, &params).await?;
    }

    let playlist = start_session(&plex, &params).await?;
    let master = (subtitles == Subtitles::Text).then(|| keep_master(&session, &playlist, &token));
    let url = stream_url(&playlist)
        .ok_or_else(|| color_eyre::eyre::eyre!("No session URL in m3u8 response"))?;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "url": url,
        // Only the master playlist names the subtitles
        "playlist": (subtitles == Subtitles::Text).then_some(&playlist),
        // The same, at an address, for players that load a playlist by URL
        "master": master,
        "subtitles": subtitles.name(),
        "type": kind,
        "session": session,
        "media": media,
        "part": part
    })))
}

/// Master playlists of sessions with text subtitles. A player that can only
/// load a playlist from an address (the Android app) gets it here, since only
/// the master names the subtitles. Each is kept for the viewer who started it.
static MASTERS: LazyLock<DashMap<String, Master>> = LazyLock::new(DashMap::new);
/// Longer than anyone watches one title.
const MASTER_TTL: Duration = Duration::from_secs(12 * 60 * 60);

struct Master {
    playlist: String,
    token: String,
    at: Instant,
}

/// Keep a master playlist and return the address it can be loaded from.
fn keep_master(session: &str, playlist: &str, token: &str) -> String {
    MASTERS.retain(|_, m| m.at.elapsed() < MASTER_TTL);
    MASTERS.insert(
        session.to_string(),
        Master { playlist: playlist.to_string(), token: token.to_string(), at: Instant::now() },
    );
    format!("/api/media/transcode-master/{session}")
}

/// The master playlist of a session, when this viewer started it.
fn master_for(session: &str, token: &str) -> Option<String> {
    MASTERS
        .get(session)
        .filter(|m| !token.is_empty() && m.token == token && m.at.elapsed() < MASTER_TTL)
        .map(|m| m.playlist.clone())
}

/// The master playlist of a session, for the viewer who started it.
#[get("/transcode-master/{session}")]
pub async fn get_master(req: HttpRequest, path: web::Path<String>) -> Result<impl Responder> {
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let playlist = master_for(&path, &token).ok_or_else(|| Error::NotFound("No such stream".to_string()))?;
    Ok(HttpResponse::Ok()
        .content_type("application/vnd.apple.mpegurl")
        .insert_header(("Cache-Control", "no-store"))
        .body(playlist))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_master_playlist_is_only_given_to_the_viewer_who_started_it() {
        let url = keep_master("s-1", "#EXTM3U\n", "viewer");
        assert_eq!(url, "/api/media/transcode-master/s-1");
        assert_eq!(master_for("s-1", "viewer").as_deref(), Some("#EXTM3U\n"));
        assert_eq!(master_for("s-1", "someone else"), None);
        assert_eq!(master_for("s-1", ""), None);
        assert_eq!(master_for("s-2", "viewer"), None);
    }

    #[test]
    fn versions_are_found_by_id_and_fall_back_to_the_first() {
        let item = json!({ "Media": [{ "id": 5 }, { "id": "9" }] });
        assert_eq!(version(&item, Some(9)).0, 1);
        assert_eq!(version(&item, Some(7)).0, 0);
        assert_eq!(version(&item, None).1["id"], 5);
    }

    #[test]
    fn playlists_lead_through_the_proxy() {
        let master = "#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI=\"session/a/vtt-base/index.m3u8\",NAME=\"x\"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttp://plex/t/session/a/base/index.m3u8";
        let ours = proxied(master, "http://plex/t/");
        assert!(ours.contains("URI=\"/api/media/transcode/session/a/vtt-base/index.m3u8\",NAME=\"x\""));
        assert_eq!(stream_url(&ours), Some("/api/media/transcode/session/a/base/index.m3u8"));
        assert!(!ours.contains("http://plex"));
    }

    #[test]
    fn only_plain_text_subtitles_are_sent_as_text() {
        let part = |codec: &str| json!({ "Stream": [{ "streamType": 3, "codec": codec, "selected": true }] });
        assert_eq!(Subtitles::chosen(&part("srt")), Subtitles::Text);
        assert_eq!(Subtitles::chosen(&part("ass")), Subtitles::Burned);
        assert_eq!(Subtitles::chosen(&part("pgs")), Subtitles::Picture);
        assert_eq!(Subtitles::chosen(&json!({})), Subtitles::None);
    }

    #[test]
    fn a_file_is_played_as_is_only_with_the_tracks_a_browser_plays() {
        let audio = |id: u64, selected: bool| json!({ "id": id, "streamType": 2, "selected": selected });
        let part = |streams: Vec<Value>| json!({ "Stream": streams });
        assert!(plays_as_is(&json!({})));
        assert!(plays_as_is(&part(vec![audio(1, true), audio(2, false), json!({ "streamType": 3 })])));
        assert!(!plays_as_is(&part(vec![audio(1, false), audio(2, true)])));
        assert!(!plays_as_is(&part(vec![audio(1, true), json!({ "streamType": 3, "selected": 1 })])));
    }
}
