use actix_web::{get, put, web, HttpRequest, HttpResponse, Responder};
use serde::Deserialize;
use uuid::Uuid;
use crate::http_error::Result;
use crate::plex::client::PlexClient;

#[get("/{id}")]
async fn get_metadata(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex.get_json_as_user(
        &format!("/library/metadata/{}", id),
        &user_token,
        &[("includeMarkers", "1"), ("includeChapters", "1"), ("includeExtras", "1"), ("includeExternalMedia", "1")],
    ).await?;

    let metadata = &body["MediaContainer"]["Metadata"];
    let item = metadata.get(0).unwrap_or(metadata);
    Ok(HttpResponse::Ok().json(item))
}

#[get("/{id}/children")]
async fn get_children(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex.get_json_as_user(&format!("/library/metadata/{}/children", id), &user_token, &[]).await?;
    Ok(HttpResponse::Ok().json(&body["MediaContainer"]["Metadata"]))
}

#[get("/{id}/allLeaves")]
async fn get_all_leaves(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex.get_json_as_user(&format!("/library/metadata/{}/allLeaves", id), &user_token, &[]).await?;
    Ok(HttpResponse::Ok().json(&body["MediaContainer"]["Metadata"]))
}

/// Find the on-deck episode for a specific show or season by searching
/// Plex's continue-watching and on-deck hubs for a matching episode.
#[get("/{id}/onDeck")]
async fn get_on_deck(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();

    // Search continue-watching hub first (partially watched episodes)
    if let Ok(body) = plex
        .get_json_as_user("/hubs/continueWatching", &user_token, &[("X-Plex-Container-Size", "50")])
        .await
    {
        let items = body["MediaContainer"]["Hub"]
            .as_array()
            .and_then(|hubs| hubs.first())
            .and_then(|hub| hub["Metadata"].as_array());
        if let Some(items) = items
            && let Some(ep) = items.iter().find(|item| {
                item["grandparentRatingKey"].as_str() == Some(&*id)
                    || item["parentRatingKey"].as_str() == Some(&*id)
            }) {
                return Ok(HttpResponse::Ok().json(ep));
            }
    }

    // Fall back to on-deck hub (next unwatched episode)
    if let Ok(body) = plex
        .get_json_as_user("/library/onDeck", &user_token, &[("X-Plex-Container-Size", "50")])
        .await
        && let Some(items) = body["MediaContainer"]["Metadata"].as_array()
            && let Some(ep) = items.iter().find(|item| {
                item["grandparentRatingKey"].as_str() == Some(&*id)
                    || item["parentRatingKey"].as_str() == Some(&*id)
            }) {
                return Ok(HttpResponse::Ok().json(ep));
            }

    // No on-deck episode found (all watched or none started)
    Ok(HttpResponse::Ok().json(serde_json::json!(null)))
}

#[get("/{id}/related")]
async fn get_related(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let resp = plex
        .send_as_user(&format!("/library/metadata/{id}/similar"), &user_token, &[])
        .await?;

    if !resp.status().is_success() {
        return Ok(HttpResponse::Ok().json(serde_json::json!([])));
    }

    let body: serde_json::Value = resp.json().await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse Plex JSON response: {}", e))?;
    Ok(HttpResponse::Ok().json(&body["MediaContainer"]["Metadata"]))
}

#[derive(Deserialize)]
struct StreamQuery {
    quality: Option<String>,
    direct_play: Option<bool>,
    direct_stream: Option<bool>,
}

#[get("/{id}/stream")]
async fn get_stream_url(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<StreamQuery>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let (base_url, token) = {
        let cfg = plex.config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        (cfg.plex.url.trim_end_matches('/').to_string(), cfg.plex.token.clone())
    };
    // Use per-session client identifier so each browser tab gets its own
    // Plex transcode session, preventing multi-user conflicts.
    let client_id = plex.playback_client_id(&req);
    let session = Uuid::new_v4().to_string();

    // Read as the viewer: Plex refuses titles they have no access to, so
    // nobody streams from a library that isn't shared with them.
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &user_token, &[])
        .await?;

    let metadata = &body["MediaContainer"]["Metadata"][0];
    let media = &metadata["Media"][0];
    let part = &media["Part"][0];
    let part_key = part["key"].as_str().unwrap_or("");

    let direct_play = query.direct_play.unwrap_or(true);
    let direct_stream = query.direct_stream.unwrap_or(false);

    if direct_play && !direct_stream {
        // Proxy through backend so local Plex IP is never exposed to clients
        let stream_url = format!("/api/media/stream-proxy{}", part_key);
        Ok(HttpResponse::Ok().json(serde_json::json!({
            "url": stream_url,
            "type": "direct",
            "media": media,
            "part": part
        })))
    } else if direct_stream {
        // DirectStream: video passes through untouched, only audio is transcoded
        let media_path = format!("/library/metadata/{}", id);
        let ds_params: Vec<(&str, &str)> = vec![
            ("path", &media_path),
            ("mediaIndex", "0"),
            ("partIndex", "0"),
            ("protocol", "hls"),
            ("directPlay", "0"),
            ("directStream", "1"),
            ("directStreamAudio", "0"),
            ("videoBitrate", "200000"),
            ("autoAdjustQuality", "0"),

            ("subtitleSize", "100"),
            ("audioBoost", "100"),
            // "burn" forces Plex to burn subtitles into the video stream.
            // This works for both bitmap (PGS/VOBSUB) and text (SRT/ASS) subs.
            ("subtitles", "burn"),
            ("location", "lan"),
            ("session", &session),
            ("X-Plex-Token", &token),
            ("X-Plex-Client-Identifier", &client_id),
            ("X-Plex-Product", "Playarr"),
            ("X-Plex-Platform", "Chrome"),
        ];

        // Call the decision endpoint first to bust Plex's cached transcode decision.
        // Without this, switching from a lower-quality transcode (e.g. 480p) to
        // directstream causes Plex to reuse the old quality settings.
        let decision_url = format!(
            "{}/video/:/transcode/universal/decision",
            base_url
        );
        let _ = plex.http
            .get(&decision_url)
            .query(&ds_params)
            .header("Accept", "application/json")
            .send()
            .await;

        let start_url = format!(
            "{}/video/:/transcode/universal/start.m3u8",
            base_url
        );
        let resp = plex.http
            .get(&start_url)
            .query(&ds_params)
            .send()
            .await
            .map_err(|e| color_eyre::eyre::eyre!("DirectStream request failed: {}", e.without_url()))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(color_eyre::eyre::eyre!(
                "Plex directstream returned {}: {}",
                status.as_u16(),
                &body[..body.len().min(200)]
            ).into());
        }

        let m3u8_body = resp.text().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to read m3u8: {}", e.without_url()))?;

        let session_path = m3u8_body.lines()
            .find(|line| !line.starts_with('#') && !line.is_empty())
            .ok_or_else(|| color_eyre::eyre::eyre!("No session URL in m3u8 response"))?;

        // Proxy through backend so local Plex IP is never exposed to clients
        let stream_url = if session_path.starts_with("http") {
            session_path.replace(
                &format!("{}/video/:/transcode/universal/", base_url),
                "/api/media/transcode/",
            )
        } else {
            format!("/api/media/transcode/{}", session_path)
        };

        Ok(HttpResponse::Ok().json(serde_json::json!({
            "url": stream_url,
            "type": "directstream",
            "session": session,
            "media": media,
            "part": part
        })))
    } else {
        // Quality presets: (bitrate in kbps, resolution WxH)
        let (bitrate, resolution) = match query.quality.as_deref() {
            Some("4k") => ("20000", "3840x2160"),
            Some("1080p-high") => ("20000", "1920x1080"),
            Some("1080p-medium") => ("12000", "1920x1080"),
            Some("1080p") | Some("1080") => ("10000", "1920x1080"),
            Some("1080p-low") => ("8000", "1920x1080"),
            Some("720p-high") => ("4000", "1280x720"),
            Some("720p-medium") => ("3000", "1280x720"),
            Some("720p") | Some("720") => ("2000", "1280x720"),
            Some("480p") | Some("480") => ("1500", "720x480"),
            Some("360p") => ("700", "480x360"),
            Some("original") => ("200000", "1920x1080"),
            _ => ("10000", "1920x1080"),
        };

        let height = resolution.split('x').nth(1).unwrap_or("1080");
        let profile_extra = format!(
            "add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
            &name=video.bitrate&value={bitrate}&replace=true)\
            +add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
            &name=video.height&value={height}&replace=true)\
            +append-transcode-target-codec(type=videoProfile&context=streaming\
            &videoCodec=h264&audioCodec=aac&protocol=hls)"
        );

        let media_path = format!("/library/metadata/{}", id);
        let transcode_params: Vec<(&str, &str)> = vec![
            ("hasMDE", "1"),
            ("path", &media_path),
            ("mediaIndex", "0"),
            ("partIndex", "0"),
            ("protocol", "hls"),
            ("fastSeek", "1"),
            ("directPlay", "0"),
            ("directStream", "0"),
            ("directStreamAudio", "0"),
            ("videoResolution", resolution),
            ("videoQuality", "100"),
            ("maxVideoBitrate", bitrate),
            ("autoAdjustQuality", "0"),

            ("subtitleSize", "100"),
            ("audioBoost", "100"),
            // "burn" forces Plex to burn subtitles into the video stream.
            // This works for both bitmap (PGS/VOBSUB) and text (SRT/ASS) subs.
            ("subtitles", "burn"),
            ("mediaBufferSize", "102400"),
            ("location", "lan"),
            ("session", &session),
            ("X-Plex-Client-Profile-Extra", &profile_extra),
            ("X-Plex-Token", &token),
            ("X-Plex-Client-Identifier", &client_id),
            ("X-Plex-Product", "Playarr"),
            ("X-Plex-Platform", "Chrome"),
        ];

        // Step 1: Call the decision endpoint to update the transcode decision.
        // Plex caches transcode decisions per client identifier; without this
        // call, start.m3u8 reuses the old quality settings.
        let decision_url = format!(
            "{}/video/:/transcode/universal/decision",
            base_url
        );
        let _ = plex.http
            .get(&decision_url)
            .query(&transcode_params)
            .header("Accept", "application/json")
            .send()
            .await;

        // Step 2: Request the HLS manifest — Plex now uses the updated decision
        let start_url = format!(
            "{}/video/:/transcode/universal/start.m3u8",
            base_url
        );
        let resp = plex.http
            .get(&start_url)
            .query(&transcode_params)
            .send()
            .await
            .map_err(|e| color_eyre::eyre::eyre!("Transcode request failed: {}", e.without_url()))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(color_eyre::eyre::eyre!(
                "Plex transcode returned {}: {}",
                status.as_u16(),
                &body[..body.len().min(200)]
            ).into());
        }

        let m3u8_body = resp.text().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to read m3u8: {}", e.without_url()))?;

        // Extract session URL from master m3u8 (first non-comment, non-empty line)
        let session_path = m3u8_body.lines()
            .find(|line| !line.starts_with('#') && !line.is_empty())
            .ok_or_else(|| color_eyre::eyre::eyre!("No session URL in m3u8 response"))?;

        // Proxy through backend so local Plex IP is never exposed to clients
        let stream_url = if session_path.starts_with("http") {
            session_path.replace(
                &format!("{}/video/:/transcode/universal/", base_url),
                "/api/media/transcode/",
            )
        } else {
            format!("/api/media/transcode/{}", session_path)
        };

        Ok(HttpResponse::Ok().json(serde_json::json!({
            "url": stream_url,
            "type": "hls",
            "session": session,
            "media": media,
            "part": part
        })))
    }
}

#[get("/{id}/bif")]
async fn get_bif(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();

    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &user_token, &[])
        .await?;

    let part_id = body["MediaContainer"]["Metadata"][0]["Media"][0]["Part"][0]["id"]
        .as_i64()
        .ok_or_else(|| color_eyre::eyre::eyre!("No part ID found for media {}", id))?;

    let bif_path = format!("/library/parts/{}/indexes/sd", part_id);
    let req = plex.get_image(&bif_path)?;
    let resp = req.send().await
        .map_err(|e| color_eyre::eyre::eyre!("BIF request failed: {}", e))?;

    if !resp.status().is_success() {
        return Ok(HttpResponse::NotFound().finish());
    }

    let bytes = resp.bytes().await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read BIF data: {}", e))?;

    Ok(HttpResponse::Ok()
        .content_type("application/octet-stream")
        .append_header(("Cache-Control", "public, max-age=86400"))
        .body(bytes))
}

#[get("/{id}/thumb")]
async fn get_thumb(
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    proxy_image(&plex, &format!("/library/metadata/{}/thumb", id)).await
}

#[get("/{id}/art")]
async fn get_art(
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    proxy_image(&plex, &format!("/library/metadata/{}/art", id)).await
}

#[derive(Deserialize)]
struct ImageQuery {
    path: String,
    width: Option<u32>,
    height: Option<u32>,
}

/// True if a proxied path has no dot segments, backslashes or encoded
/// separators, so it cannot escape the prefix it is checked against. Paths
/// carrying the admin token must never reach arbitrary Plex endpoints.
fn is_safe_proxy_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    if lower.contains('\\') || lower.contains("%2f") || lower.contains("%5c") {
        return false;
    }
    // URL parsers treat "%2e" as "." when resolving dot segments.
    !lower.split('/').any(|seg| {
        let seg = seg.replace("%2e", ".");
        seg == "." || seg == ".."
    })
}

/// Sources the Plex photo transcoder may fetch: paths on this Plex server,
/// or HTTPS images from Plex's own metadata hosts (cast photos). Anything else
/// would let a client make the Plex server fetch arbitrary URLs.
fn is_allowed_image_source(path: &str) -> bool {
    if path.starts_with('/') {
        return !path.starts_with("//") && is_safe_proxy_path(path);
    }
    let Ok(url) = reqwest::Url::parse(path) else { return false };
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && (host == "plex.tv" || host.ends_with(".plex.tv"))
}

#[get("/image")]
async fn get_image(
    plex: web::Data<PlexClient>,
    query: web::Query<ImageQuery>,
) -> Result<impl Responder> {
    if !is_allowed_image_source(&query.path) {
        return Err(crate::http_error::Error::BadRequest("Invalid image path".to_string()));
    }
    let encoded_url = query.path.replace('%', "%25").replace('&', "%26").replace('?', "%3F").replace('=', "%3D").replace(' ', "%20").replace('#', "%23");
    let mut plex_path = format!("/photo/:/transcode?url={}", encoded_url);
    if let Some(w) = query.width {
        plex_path.push_str(&format!("&width={}", w));
    }
    if let Some(h) = query.height {
        plex_path.push_str(&format!("&height={}", h));
    }
    plex_path.push_str("&minSize=1&upscale=1");
    proxy_image(&plex, &plex_path).await
}

pub(crate) async fn proxy_image(plex: &PlexClient, path: &str) -> Result<HttpResponse> {
    let req = plex.get_image(path)?;
    let resp = req.send().await
        .map_err(|e| color_eyre::eyre::eyre!("Plex image request failed: {}", e))?;

    if !resp.status().is_success() {
        return Ok(HttpResponse::NotFound().finish());
    }

    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();

    let bytes = resp.bytes().await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read image bytes: {}", e))?;

    Ok(HttpResponse::Ok()
        .content_type(content_type)
        .append_header(("Cache-Control", "public, max-age=86400"))
        .body(bytes))
}

/// Where Plex serves the online trailers and clips it lists as extras.
const ONLINE_EXTRAS: &str = "/services/iva/assets/";

/// Proxy direct-play streams from Plex, with HTTP range request support.
/// This prevents the local Plex server IP from being exposed to remote clients.
#[get("/stream-proxy/{path:.*}")]
async fn stream_proxy(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let plex_path = format!("/{}", path.into_inner());

    // Only what get_stream_url hands out: media part files, and the online
    // trailers and clips Plex serves through its own service path. No way to
    // climb out of those prefixes to other admin-token endpoints.
    let online_extra = plex_path.starts_with(ONLINE_EXTRAS);
    if !(plex_path.starts_with("/library/parts/") || online_extra) || !is_safe_proxy_path(&plex_path) {
        return Err(crate::http_error::Error::BadRequest("Invalid proxy path".to_string()));
    }

    // Forward Range header for seeking support
    let range = req.headers().get("Range").and_then(|r| r.to_str().ok());
    let ranged = |r: reqwest::RequestBuilder| match range {
        Some(range) => r.header("Range", range),
        None => r,
    };

    let resp = if online_extra {
        // Plex picks the file by these two; nothing else is passed on.
        let wanted = web::Query::<Vec<(String, String)>>::from_query(req.query_string())
            .map(web::Query::into_inner)
            .unwrap_or_default();
        let params: Vec<_> = wanted
            .into_iter()
            .filter(|(k, v)| matches!(k.as_str(), "fmt" | "bitrate") && v.bytes().all(|b| b.is_ascii_digit()))
            .collect();
        let resp = ranged(plex.get_image_no_redirect(&plex_path)?.query(&params)).send().await;
        match resp {
            // Plex sends players on to a CDN. Follow it ourselves, without the token.
            Ok(r) if r.status().is_redirection() => {
                let target = r
                    .headers()
                    .get("location")
                    .and_then(|l| l.to_str().ok())
                    .and_then(|l| r.url().join(l).ok())
                    .filter(|u| u.scheme() == "https")
                    .ok_or_else(|| color_eyre::eyre::eyre!("Plex sent the clip to an unusable address"))?;
                ranged(plex.http.get(target)).send().await
            }
            other => other,
        }
    } else {
        ranged(plex.get_image(&plex_path)?).send().await
    }
    .map_err(|e| color_eyre::eyre::eyre!("Plex stream proxy failed: {}", e.without_url()))?;

    let status = resp.status();
    let mut builder = if status == reqwest::StatusCode::PARTIAL_CONTENT {
        HttpResponse::PartialContent()
    } else if status.is_success() {
        HttpResponse::Ok()
    } else {
        return Err(color_eyre::eyre::eyre!("Plex returned {}", status.as_u16()).into());
    };

    // Forward relevant headers
    for name in ["content-type", "content-length", "content-range", "accept-ranges"] {
        if let Some(val) = resp.headers().get(name)
            && let Ok(val_str) = val.to_str() {
                builder.insert_header((name, val_str.to_string()));
            }
    }

    let bytes = resp.bytes().await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read stream data: {}", e))?;

    Ok(builder.body(bytes))
}

/// Ping the Plex transcode session to keep it alive during pause.
/// Without periodic pings, Plex cleans up idle transcode sessions after a few minutes.
#[get("/transcode-ping/{session_id}")]
async fn transcode_ping(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let session_id = path.into_inner();
    let (base_url, token) = {
        let cfg = plex.config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        (cfg.plex.url.trim_end_matches('/').to_string(), cfg.plex.token.clone())
    };
    let client_id = plex.playback_client_id(&req);

    let ping_url = format!("{}/video/:/transcode/universal/ping", base_url);
    let _ = plex.http
        .get(&ping_url)
        .query(&[("session", &session_id)])
        .header("X-Plex-Token", &token)
        .header("X-Plex-Client-Identifier", &client_id)
        .header("X-Plex-Product", "Playarr")
        .send()
        .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Proxy HLS transcode/directstream requests to Plex.
/// Rewrites absolute Plex URLs in m3u8 playlists to use the proxy,
/// and forwards video segments transparently.
#[get("/transcode/{path:.*}")]
async fn transcode_proxy(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let plex_path = path.into_inner();

    // Only transcode session playlists/segments (what get_stream_url hands
    // out). Without this, "../../library/..." reaches any Plex endpoint with
    // the admin token.
    if !plex_path.starts_with("session/") || !is_safe_proxy_path(&plex_path) {
        return Err(crate::http_error::Error::BadRequest("Invalid transcode path".to_string()));
    }

    let (base_url, token, client_id) = {
        let cfg = plex.config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        (cfg.plex.url.trim_end_matches('/').to_string(), cfg.plex.token.clone(), cfg.plex.client_id.clone())
    };

    let mut url = format!("{}/video/:/transcode/universal/{}", base_url, plex_path);

    // Forward query string if present (some segment requests may include params)
    if let Some(query) = req.uri().query() {
        url.push('?');
        url.push_str(query);
    }

    let resp = plex.http
        .get(&url)
        .header("X-Plex-Token", &token)
        .header("X-Plex-Client-Identifier", &client_id)
        .header("X-Plex-Product", "Playarr")
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Transcode proxy failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        return Err(color_eyre::eyre::eyre!("Plex transcode returned {}", status.as_u16()).into());
    }

    let content_type = resp.headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    if content_type.contains("mpegurl") || plex_path.ends_with(".m3u8") {
        // For m3u8 playlists, rewrite any absolute Plex URLs to use our proxy
        let body = resp.text().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to read m3u8: {}", e.without_url()))?;

        let rewritten = body.replace(
            &format!("{}/video/:/transcode/universal/", base_url),
            "/api/media/transcode/",
        );

        Ok(HttpResponse::Ok()
            .content_type("application/vnd.apple.mpegurl")
            .body(rewritten))
    } else {
        // For video segments, proxy the bytes directly
        let bytes = resp.bytes().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to read transcode data: {}", e))?;

        Ok(HttpResponse::Ok()
            .content_type(content_type)
            .body(bytes))
    }
}

#[derive(Deserialize)]
struct SetStreamsBody {
    subtitle_stream_id: Option<i64>,
    audio_stream_id: Option<i64>,
}

#[put("/parts/{part_id}/streams")]
async fn set_part_streams(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<i64>,
    body: web::Json<SetStreamsBody>,
) -> Result<impl Responder> {
    let part_id = path.into_inner();
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();

    let mut query: Vec<(&str, String)> = Vec::new();
    if let Some(sid) = body.subtitle_stream_id {
        query.push(("subtitleStreamID", sid.to_string()));
    }
    if let Some(aid) = body.audio_stream_id {
        query.push(("audioStreamID", aid.to_string()));
    }

    let query_refs: Vec<(&str, &str)> = query.iter().map(|(k, v)| (*k, v.as_str())).collect();

    let builder = plex.put_as_user(
        &format!("/library/parts/{}", part_id),
        &user_token,
    )?;

    builder.query(&query_refs).send().await.map_err(|e| {
        crate::http_error::Error::UpstreamError(format!("Plex request failed: {}", e))
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({"success": true})))
}


pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/media")
            .service(get_image)
            .service(stream_proxy)
            .service(transcode_ping)
            .service(transcode_proxy)
            .service(get_stream_url)
            .service(get_bif)
            .service(get_thumb)
            .service(get_art)
            .service(get_children)
            .service(get_all_leaves)
            .service(get_on_deck)
            .service(get_related)
            .service(set_part_streams)
            .service(get_metadata),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_paths_cannot_escape_their_prefix() {
        assert!(is_safe_proxy_path("/library/parts/12/345/Movie..Title (2020).mkv"));
        assert!(is_safe_proxy_path("session/abc-123/base/index.m3u8"));
        for bad in [
            "/library/parts/../../status/sessions",
            "session/../../library/sections",
            "session/%2e%2e/%2E%2E/library",
            "session/.%2e/x",
            "session/./x",
            "session\\..\\x",
            "session%2f..%2fx",
        ] {
            assert!(!is_safe_proxy_path(bad), "{bad} should be rejected");
        }
    }

    #[test]
    fn image_sources_are_limited_to_plex() {
        assert!(is_allowed_image_source("/library/metadata/123/thumb/1699999999"));
        assert!(is_allowed_image_source("https://metadata-static.plex.tv/people/abc.jpg"));
        for bad in [
            "http://192.168.1.1/admin",
            "https://evil.example/x.jpg",
            "https://plex.tv.evil.example/x.jpg",
            "http://metadata-static.plex.tv/x.jpg",
            "//evil.example/x.jpg",
            "/library/../status/sessions",
            "file:///etc/passwd",
        ] {
            assert!(!is_allowed_image_source(bad), "{bad} should be rejected");
        }
    }
}
