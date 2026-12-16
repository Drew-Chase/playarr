//! Picks how a title is delivered to the player: the file as it is, the same
//! video in a new container, or a transcode.
//!
//! Everything is asked for with the viewer's own token. Plex keeps the chosen
//! audio and subtitle track per account, so with the admin token a viewer
//! would hear and see the owner's choices.

use actix_web::{HttpRequest, HttpResponse, Responder, get, web};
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
}

/// Plex writes ids and flags as numbers, strings or booleans.
fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

fn flag(v: &Value) -> bool {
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

/// Start a Plex HLS session and return its playlist, as a path on our proxy.
async fn start_session(plex: &PlexClient, params: &[(&str, String)]) -> Result<String> {
    let base_url = plex.base_url()?;
    // Plex reuses the last decision made for a client, so without asking for a
    // new one first a change of quality or track would have no effect.
    let _ = plex
        .http
        .get(format!("{base_url}/video/:/transcode/universal/decision"))
        .query(params)
        .header("Accept", "application/json")
        .send()
        .await;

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

    let playlist = body
        .lines()
        .find(|line| !line.starts_with('#') && !line.is_empty())
        .ok_or_else(|| color_eyre::eyre::eyre!("No session URL in m3u8 response"))?;
    // Through our proxy, so the address of the Plex server is never exposed
    let prefix = format!("{base_url}/video/:/transcode/universal/");
    Ok(format!(
        "/api/media/transcode/{}",
        playlist.strip_prefix(&prefix).unwrap_or(playlist)
    ))
}

#[get("/{id}/stream")]
pub async fn get_stream_url(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<StreamQuery>,
) -> Result<impl Responder> {
    let id = path.into_inner();

    // Read as the viewer: Plex refuses titles they have no access to, so
    // nobody streams from a library that isn't shared with them.
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &token, &[])
        .await?;
    let (index, media) = version(&body["MediaContainer"]["Metadata"][0], query.version);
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
        ("subtitleSize", "100".into()),
        ("audioBoost", "100".into()),
        // Draws any kind of subtitle, pictures included, into the video
        ("subtitles", "burn".into()),
        ("location", "lan".into()),
        ("session", session.clone()),
        ("X-Plex-Token", token),
        // Each browser tab is a client of its own, so two of them don't end
        // each other's sessions.
        ("X-Plex-Client-Identifier", plex.playback_client_id(&req)),
        ("X-Plex-Product", "Playarr".into()),
        ("X-Plex-Platform", "Chrome".into()),
    ];
    let kind = if direct_play || direct_stream {
        // The video passes through untouched
        params.extend([("directStream", "1".to_string()), ("videoBitrate", "200000".to_string())]);
        "directstream"
    } else {
        let (bitrate, resolution) = preset(query.quality.as_deref());
        let height = resolution.split('x').nth(1).unwrap_or("1080");
        params.extend([
            ("directStream", "0".to_string()),
            ("hasMDE", "1".to_string()),
            ("fastSeek", "1".to_string()),
            ("videoResolution", resolution.to_string()),
            ("videoQuality", "100".to_string()),
            ("maxVideoBitrate", bitrate.to_string()),
            ("mediaBufferSize", "102400".to_string()),
            (
                "X-Plex-Client-Profile-Extra",
                format!(
                    "add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
                    &name=video.bitrate&value={bitrate}&replace=true)\
                    +add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
                    &name=video.height&value={height}&replace=true)\
                    +append-transcode-target-codec(type=videoProfile&context=streaming\
                    &videoCodec=h264&audioCodec=aac&protocol=hls)"
                ),
            ),
        ]);
        "hls"
    };

    let url = start_session(&plex, &params).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "url": url,
        "type": kind,
        "session": session,
        "media": media,
        "part": part
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn versions_are_found_by_id_and_fall_back_to_the_first() {
        let item = json!({ "Media": [{ "id": 5 }, { "id": "9" }] });
        assert_eq!(version(&item, Some(9)).0, 1);
        assert_eq!(version(&item, Some(7)).0, 0);
        assert_eq!(version(&item, None).1["id"], 5);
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
