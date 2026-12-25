use actix_web::{get, put, web, HttpRequest, HttpResponse, Responder};
use serde::Deserialize;
use crate::http_error::Result;
use crate::plex::client::PlexClient;

#[get("/{id}")]
async fn get_metadata(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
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
    let id = super::plex_id(&path)?;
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
    let id = super::plex_id(&path)?;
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
    let id = super::plex_id(&path)?;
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
                item["grandparentRatingKey"].as_str() == Some(id)
                    || item["parentRatingKey"].as_str() == Some(id)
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
                item["grandparentRatingKey"].as_str() == Some(id)
                    || item["parentRatingKey"].as_str() == Some(id)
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
    let id = super::plex_id(&path)?;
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

/// The other editions of a movie. Plex keeps each edition as an item of its
/// own; they share the movie's guid.
#[get("/{id}/editions")]
async fn get_editions(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<u64>,
) -> Result<impl Responder> {
    let id = path.into_inner().to_string();
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex.get_json_as_user(&format!("/library/metadata/{id}"), &token, &[]).await?;
    let item = &body["MediaContainer"]["Metadata"][0];
    // Only movies have editions, and only matched ones can be told to be the same
    let (Some("movie"), Some(guid)) = (item["type"].as_str(), item["guid"].as_str().filter(|g| g.starts_with("plex://"))) else {
        return Ok(HttpResponse::Ok().json(serde_json::json!([])));
    };
    let found = plex
        .get_json_as_user("/library/all", &token, &[("type", "1"), ("guid", guid)])
        .await?;
    let others: Vec<_> = found["MediaContainer"]["Metadata"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["guid"].as_str() == Some(guid) && m["ratingKey"].as_str().is_some_and(|k| k != id))
        .map(|m| {
            serde_json::json!({
                "ratingKey": m["ratingKey"],
                "title": m["title"],
                "editionTitle": m["editionTitle"],
            })
        })
        .collect();
    Ok(HttpResponse::Ok().json(others))
}

/// `version` is the id of the version (`Media`) being played.
#[derive(Deserialize)]
struct VersionQuery {
    version: Option<u64>,
}

#[get("/{id}/bif")]
async fn get_bif(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<VersionQuery>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;

    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &user_token, &[])
        .await?;

    let part_id = super::stream::version(&body["MediaContainer"]["Metadata"][0], query.version).1["Part"][0]["id"]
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

/// How long a title's part id is remembered for its preview frames.
const PART_TTL: std::time::Duration = std::time::Duration::from_secs(600);

/// Part ids by user, title and version, so a frame every few seconds (Home's
/// watch party cards) costs Plex one image request, not a metadata lookup as
/// well. Per user, because the lookup with their token is what checks they may
/// see the title: frames are fetched with the server's own token.
static PREVIEW_PARTS: std::sync::LazyLock<dashmap::DashMap<(i64, String, Option<u64>), (i64, std::time::Instant)>> =
    std::sync::LazyLock::new(dashmap::DashMap::new);

/// One preview frame of a title, the one nearest `offset` milliseconds in, from
/// the same index Plex makes for the seek bar (`/bif`). 404 when the title has
/// no preview thumbnails. Rounded to 5 s so browsers can cache frames.
#[get("/{id}/preview/{offset}")]
async fn get_preview(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, u64)>,
    query: web::Query<VersionQuery>,
) -> Result<impl Responder> {
    let (id, offset) = path.into_inner();
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(HttpResponse::NotFound().finish());
    }
    let (user_id, _) = PlexClient::user_from_request(&req)
        .ok_or_else(|| crate::http_error::Error::Unauthorized("Not signed in".to_string()))?;
    let key = (user_id, id.clone(), query.version);
    let cached = PREVIEW_PARTS.get(&key).filter(|e| e.1.elapsed() < PART_TTL).map(|e| e.0);
    let part_id = match cached {
        Some(part) => part,
        None => {
            let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
            let body = plex
                .get_json_as_user(&format!("/library/metadata/{id}"), &user_token, &[])
                .await?;
            let Some(part) = super::stream::version(&body["MediaContainer"]["Metadata"][0], query.version).1["Part"][0]["id"].as_i64()
            else {
                return Ok(HttpResponse::NotFound().finish());
            };
            if PREVIEW_PARTS.len() > 256 {
                PREVIEW_PARTS.retain(|_, entry| entry.1.elapsed() < PART_TTL);
            }
            PREVIEW_PARTS.insert(key.clone(), (part, std::time::Instant::now()));
            part
        }
    };
    let offset = offset / 5_000 * 5_000;
    let response = proxy_image(&plex, &format!("/library/parts/{part_id}/indexes/sd/{offset}")).await?;
    // A replaced file gets a new part: look it up again next time rather than
    // answering 404 until the remembered one expires
    if cached.is_some() && response.status() == actix_web::http::StatusCode::NOT_FOUND {
        PREVIEW_PARTS.remove(&key);
    }
    Ok(response)
}

#[get("/{id}/thumb")]
async fn get_thumb(
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
    proxy_image(&plex, &format!("/library/metadata/{}/thumb", id)).await
}

#[get("/{id}/art")]
async fn get_art(
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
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
    // Fetched with the owner's token: never pass on anything but a picture.
    if !content_type.to_ascii_lowercase().starts_with("image/") {
        return Ok(HttpResponse::NotFound().finish());
    }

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
    // A player may ask for the whole file from the start and read it while
    // it plays, so the client's 30 s limit would cut playback off.
    let ranged = |r: reqwest::RequestBuilder| {
        let r = r.timeout(std::time::Duration::from_secs(24 * 60 * 60));
        match range {
            Some(range) => r.header("Range", range),
            None => r,
        }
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
    } else if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        HttpResponse::RangeNotSatisfiable()
    } else if status == reqwest::StatusCode::NOT_FOUND {
        return Err(crate::http_error::Error::NotFound("Plex couldn't find this file".into()));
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

    // Chunk by chunk as Plex sends them, never the whole file in memory
    let body = futures_util::stream::unfold(resp, |mut resp| async move {
        match resp.chunk().await {
            Ok(Some(bytes)) => Some((Ok::<_, std::io::Error>(bytes), resp)),
            Ok(None) => None,
            Err(e) => Some((Err(std::io::Error::other(e.without_url())), resp)),
        }
    });
    Ok(builder.streaming(body))
}

/// An item's theme song, read with the viewer's token so it plays only for
/// people who can see the item. Seasons and episodes use their show's.
#[get("/{id}/theme")]
async fn get_theme(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let id = super::plex_id(&path)?;
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &user_token, &[])
        .await?;
    let item = &body["MediaContainer"]["Metadata"][0];
    let theme = ["theme", "parentTheme", "grandparentTheme"]
        .iter()
        .find_map(|k| item[*k].as_str())
        .filter(|t| t.starts_with("/library/metadata/") && is_safe_proxy_path(t))
        .ok_or_else(|| crate::http_error::Error::NotFound("This item has no theme music".into()))?;

    let mut request = plex.get_image(theme)?;
    if let Some(range) = req.headers().get("Range").and_then(|r| r.to_str().ok()) {
        request = request.header("Range", range);
    }
    let resp = request
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Plex theme request failed: {}", e.without_url()))?;
    let mut builder = match resp.status() {
        reqwest::StatusCode::PARTIAL_CONTENT => HttpResponse::PartialContent(),
        s if s.is_success() => HttpResponse::Ok(),
        _ => return Err(crate::http_error::Error::NotFound("Plex couldn't find the theme music".into())),
    };
    for name in ["content-type", "content-length", "content-range", "accept-ranges"] {
        if let Some(val) = resp.headers().get(name).and_then(|v| v.to_str().ok()) {
            builder.insert_header((name, val.to_string()));
        }
    }
    builder.insert_header(("Cache-Control", "private, max-age=86400"));
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read theme music: {}", e))?;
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

    // A slow player reads a segment for longer than the client's 30 s limit,
    // so only the wait for Plex to answer is held to it.
    let request = plex.http
        .get(&url)
        .timeout(std::time::Duration::from_secs(60 * 60))
        .header("X-Plex-Token", &token)
        .header("X-Plex-Client-Identifier", &client_id)
        .header("X-Plex-Product", "Playarr")
        .send();
    let resp = tokio::time::timeout(std::time::Duration::from_secs(30), request)
        .await
        .map_err(|_| color_eyre::eyre::eyre!("Transcode proxy failed: Plex took too long to answer"))?
        .map_err(|e| color_eyre::eyre::eyre!("Transcode proxy failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        // A segment of a session Plex has dropped (after a seek, say) is gone, not a server fault
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(crate::http_error::Error::NotFound("Plex no longer has this part of the stream".to_string()));
        }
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
        // Video segments go on chunk by chunk as Plex sends them
        let mut builder = HttpResponse::Ok();
        builder.content_type(content_type);
        if let Some(length) = resp.content_length() {
            builder.no_chunking(length);
        }
        let body = futures_util::stream::unfold(resp, |mut resp| async move {
            match resp.chunk().await {
                Ok(Some(bytes)) => Some((Ok::<_, std::io::Error>(bytes), resp)),
                Ok(None) => None,
                Err(e) => Some((Err(std::io::Error::other(e.without_url())), resp)),
            }
        });
        Ok(builder.streaming(body))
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

    let resp = builder.query(&query_refs).send().await.map_err(|e| {
        crate::http_error::Error::UpstreamError(format!("Plex request failed: {}", e.without_url()))
    })?;
    if !resp.status().is_success() {
        return Err(crate::http_error::Error::UpstreamError(format!("Plex returned {}", resp.status())));
    }
    super::tracks::remember_pick(&req, part_id, body.audio_stream_id.is_some(), body.subtitle_stream_id.is_some()).await?;

    Ok(HttpResponse::Ok().json(serde_json::json!({"success": true})))
}

#[derive(Deserialize)]
struct CinemaQuery {
    /// How many trailers to play first, 1 to 5.
    count: Option<u8>,
}

/// One trailer or pre-roll video Plex plays before a movie.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct CinemaItem {
    rating_key: String,
    title: String,
    /// "trailer" for cinema trailers, "preroll" for the server's pre-roll videos.
    kind: &'static str,
    duration: u64,
    thumb: Option<String>,
    year: Option<u64>,
}

/// The items Plex queued ahead of the movie it was asked for: cinema trailers
/// and pre-roll videos. Plex picks them by its own cinema trailer settings.
fn cinema_items(queue: &serde_json::Value, movie: &str) -> Vec<CinemaItem> {
    queue["MediaContainer"]["Metadata"]
        .as_array()
        .into_iter()
        .flatten()
        .take_while(|m| super::stream::number(&m["ratingKey"]).map(|k| k.to_string()).as_deref() != Some(movie))
        .filter_map(|m| {
            let rating_key = super::stream::number(&m["ratingKey"])?.to_string();
            let trailer = m["subtype"].as_str() == Some("trailer") || m["extraType"].as_str() == Some("1")
                || super::stream::number(&m["extraType"]) == Some(1);
            Some(CinemaItem {
                rating_key,
                title: m["title"].as_str().unwrap_or_default().to_string(),
                kind: if trailer { "trailer" } else { "preroll" },
                duration: super::stream::number(&m["duration"]).unwrap_or(0),
                thumb: m["thumb"].as_str().map(str::to_string),
                year: super::stream::number(&m["year"]),
            })
        })
        .collect()
}

/// Cinema trailers and pre-roll videos to play before a movie, as the viewer's
/// own Plex client would get them: a play queue that asks for extras first.
#[get("/{id}/cinema")]
async fn get_cinema(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<CinemaQuery>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
    let count = query.count.unwrap_or(2).clamp(1, 5).to_string();
    let uri = plex.library_items_uri(&[id.to_string()]).await?;
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let queue = plex
        .send_as_user_method(
            reqwest::Method::POST,
            "/playQueues",
            &user_token,
            &[("type", "video"), ("uri", &uri), ("extrasPrefixCount", &count), ("continuous", "0"), ("repeat", "0"), ("shuffle", "0")],
        )
        .await?;
    Ok(HttpResponse::Ok().json(cinema_items(&queue, id)))
}

/// A filename safe for `Content-Disposition`: the file's own name, or the
/// title with the container's extension.
fn download_name(file: Option<&str>, title: &str, container: Option<&str>) -> String {
    let base = file
        .and_then(|f| f.rsplit(['/', '\\']).next())
        .filter(|n| !n.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| match container {
            Some(ext) if !ext.is_empty() => format!("{title}.{ext}"),
            _ => title.to_string(),
        });
    base.chars().filter(|c| !c.is_control() && *c != '"').collect::<String>().trim().to_string()
}

/// `attachment` with an ASCII fallback and the full name, percent-encoded.
fn content_disposition(name: &str) -> String {
    let ascii: String = name.chars().map(|c| if c.is_ascii() && c != '\\' { c } else { '_' }).collect();
    let encoded: String = name
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

/// The original file of one part of an item, streamed through as it arrives.
/// Asked for with the viewer's own token and Plex's `download=1`, so Plex
/// decides who may download: the owner, and friends it allows downloads for.
#[get("/{id}/download/{part}")]
async fn download_part(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
) -> Result<HttpResponse> {
    let (id, part_id) = path.into_inner();
    let id = super::plex_id(&id)?;
    let part_id = super::plex_id(&part_id)?;
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex.get_json_as_user(&format!("/library/metadata/{id}"), &user_token, &[]).await?;
    let item = &body["MediaContainer"]["Metadata"][0];
    let (media, part) = item["Media"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|m| {
            let part = m["Part"].as_array()?.iter().find(|p| {
                super::stream::number(&p["id"]).map(|n| n.to_string()).as_deref() == Some(part_id)
            })?;
            Some((m, part))
        })
        .ok_or_else(|| crate::http_error::Error::NotFound("That file isn't part of this item".into()))?;
    let key = part["key"]
        .as_str()
        .filter(|k| k.starts_with("/library/parts/") && is_safe_proxy_path(k))
        .ok_or_else(|| crate::http_error::Error::NotFound("Plex has no file for this part".into()))?;
    let name = download_name(
        part["file"].as_str(),
        item["title"].as_str().unwrap_or("download"),
        part["container"].as_str().or(media["container"].as_str()),
    );

    // A whole film takes longer than the client's usual 30 seconds
    let mut request = plex
        .get_as_user(key, &user_token)?
        .query(&[("download", "1")])
        .timeout(std::time::Duration::from_secs(24 * 60 * 60));
    if let Some(range) = req.headers().get("Range").and_then(|r| r.to_str().ok()) {
        request = request.header("Range", range);
    }
    let resp = request
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Plex download request failed: {}", e.without_url()))?;
    let mut builder = match resp.status() {
        reqwest::StatusCode::PARTIAL_CONTENT => HttpResponse::PartialContent(),
        s if s.is_success() => HttpResponse::Ok(),
        reqwest::StatusCode::UNAUTHORIZED | reqwest::StatusCode::FORBIDDEN => {
            return Err(crate::http_error::Error::Forbidden("Plex doesn't allow you to download from this server".into()));
        }
        reqwest::StatusCode::RANGE_NOT_SATISFIABLE => HttpResponse::RangeNotSatisfiable(),
        s => return Err(crate::http_error::Error::UpstreamError(format!("Plex couldn't send the file (HTTP {})", s.as_u16()))),
    };
    for name in ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"] {
        if let Some(val) = resp.headers().get(name).and_then(|v| v.to_str().ok()) {
            builder.insert_header((name, val.to_string()));
        }
    }
    builder.insert_header(("Content-Disposition", content_disposition(&name)));
    builder.insert_header(("Cache-Control", "private, no-store"));
    // Chunk by chunk as Plex sends them, never the whole file in memory
    let body = futures_util::stream::unfold(resp, |mut resp| async move {
        match resp.chunk().await {
            Ok(Some(bytes)) => Some((Ok::<_, std::io::Error>(bytes), resp)),
            Ok(None) => None,
            Err(e) => Some((Err(std::io::Error::other(e.without_url())), resp)),
        }
    });
    Ok(builder.streaming(body))
}


pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/media")
            .service(get_image)
            .service(stream_proxy)
            .service(transcode_ping)
            .service(super::stream::get_master)
            .service(transcode_proxy)
            .service(super::stream::get_stream_url)
            .service(get_bif)
            .service(get_preview)
            .service(get_editions)
            .service(get_thumb)
            .service(get_art)
            .service(get_theme)
            .service(get_cinema)
            .service(download_part)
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
    fn downloads_keep_the_files_own_name() {
        assert_eq!(download_name(Some("/mnt/Movies/Heat (1995)/Heat (1995).mkv"), "Heat", Some("mkv")), "Heat (1995).mkv");
        assert_eq!(download_name(Some(r"D:\TV\Show\S01E01.mp4"), "Pilot", None), "S01E01.mp4");
        assert_eq!(download_name(None, "Heat", Some("mkv")), "Heat.mkv");
        assert_eq!(download_name(Some("/a/b\"c\n.mkv"), "x", None), "bc.mkv");
        assert_eq!(
            content_disposition("Amélie (2001).mkv"),
            "attachment; filename=\"Am_lie (2001).mkv\"; filename*=UTF-8''Am%C3%A9lie%20%282001%29.mkv"
        );
    }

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
