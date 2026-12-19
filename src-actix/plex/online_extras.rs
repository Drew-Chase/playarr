//! Plex's online trailers and clips for any movie or show, found by its TMDB id
//! (`/plex/online-extras`), whether or not it is in the library.
//!
//! Plex's metadata service (metadata.provider.plex.tv) lists the licensed
//! trailers it streams to its own apps as a title's extras: plain MP4 files
//! (H.264 and AAC) on a CDN that answer range requests. The apps play these
//! where a YouTube trailer can't be streamed (YouTube cuts token-less streams
//! off after a minute); the web still plays TMDB's YouTube trailers.
//!
//! The list is read with the server's Plex token; the stream goes through
//! Playarr, which follows Plex's redirect itself so the token never reaches
//! the CDN or the player.

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, get, web};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};

use super::client::PlexClient;
use crate::http_error::{Error, Result};

#[cfg(test)]
thread_local! {
    /// Tests point the metadata service at a mock server.
    pub static PROVIDER_URL: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// Where Plex's metadata service is.
fn provider_base() -> String {
    #[cfg(test)]
    if let Some(url) = PROVIDER_URL.with(|u| u.borrow().clone()) {
        return url;
    }
    "https://metadata.provider.plex.tv".to_string()
}

/// How long a title's list is kept, so the details page and the player don't both ask.
const LIST_TTL: Duration = Duration::from_secs(60 * 60);
/// How long a clip's CDN address is reused for the player's range requests.
const CDN_TTL: Duration = Duration::from_secs(10 * 60);
/// Entries kept in each cache before the stale ones are swept.
const CACHE_SWEEP_AT: usize = 512;

static LISTS: LazyLock<DashMap<String, (Instant, Vec<OnlineExtra>)>> = LazyLock::new(DashMap::new);
static CDN: LazyLock<DashMap<String, (Instant, reqwest::Url)>> = LazyLock::new(DashMap::new);

/// One online trailer or clip.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineExtra {
    /// What to pass to the stream route: `{title id}/{clip id}/{file}`.
    pub key: String,
    pub title: String,
    /// Plex's kind of extra: trailer, behindTheScenes, featurette…
    pub subtype: String,
    /// In milliseconds.
    pub duration: Option<u64>,
    /// An image on Plex's public image host.
    pub thumb: Option<String>,
    /// The file's height ("1080", "720", "sd").
    pub resolution: Option<String>,
}

#[derive(Deserialize)]
struct ListQuery {
    #[serde(rename = "type")]
    kind: String,
}

/// A Plex metadata id or a clip's file name: short, letters, digits and dashes.
fn token_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn sweep<V>(map: &DashMap<String, (Instant, V)>, ttl: Duration) {
    if map.len() >= CACHE_SWEEP_AT {
        map.retain(|_, (at, _)| at.elapsed() < ttl);
    }
}

fn provider_get(
    plex: &PlexClient,
    client: &reqwest::Client,
    path: &str,
) -> reqwest::RequestBuilder {
    client
        .get(format!("{}{}", provider_base(), path))
        .header("X-Plex-Token", plex.token())
        .header("X-Plex-Product", "Playarr")
        .header("X-Plex-Client-Identifier", plex.session_to_client_id(None))
        .header("Accept", "application/json")
}

async fn provider_json(plex: &PlexClient, path: &str) -> Result<serde_json::Value> {
    let resp = provider_get(plex, &plex.http, path)
        .send()
        .await
        .map_err(|e| {
            color_eyre::eyre::eyre!("Plex's metadata service didn't answer: {}", e.without_url())
        })?;
    if !resp.status().is_success() {
        return Err(color_eyre::eyre::eyre!(
            "Plex's metadata service returned {}",
            resp.status().as_u16()
        )
        .into());
    }
    resp.json().await.map_err(|e| {
        color_eyre::eyre::eyre!(
            "Plex's metadata service sent something unreadable: {}",
            e.without_url()
        )
        .into()
    })
}

/// Turn one extra from Plex's list into an [`OnlineExtra`], with its best file.
fn to_extra(m: &serde_json::Value) -> Option<OnlineExtra> {
    // The first file is the best one Plex offers (1080p, then 720p, then SD).
    let (media, part) = m["Media"].as_array()?.iter().find_map(|media| {
        if media["container"].as_str() != Some("mp4") {
            return None;
        }
        let part = media["Part"].as_array()?.first()?["key"].as_str()?;
        Some((media, part))
    })?;
    // /library/metadata/{title}/extras/{clip}/parts/{file}
    let rest = part.strip_prefix("/library/metadata/")?;
    let segs: Vec<&str> = rest.split('/').collect();
    let [title_id, "extras", clip_id, "parts", file] = segs.as_slice() else {
        return None;
    };
    if ![title_id, clip_id, file].iter().all(|s| token_ok(s)) {
        return None;
    }
    Some(OnlineExtra {
        key: format!("{title_id}/{clip_id}/{file}"),
        title: m["title"].as_str().unwrap_or_default().to_string(),
        subtype: m["subtype"].as_str().unwrap_or("trailer").to_string(),
        duration: m["duration"].as_u64(),
        thumb: m["thumb"]
            .as_str()
            .filter(|t| t.starts_with("https://"))
            .map(str::to_string),
        resolution: media["videoResolution"].as_str().map(str::to_string),
    })
}

/// A movie's or show's online trailers and clips, trailers first.
/// `type` is `movie` or `tv`; an unknown title gives an empty list.
#[get("/{tmdb_id}")]
async fn list(
    plex: web::Data<PlexClient>,
    path: web::Path<u64>,
    query: web::Query<ListQuery>,
) -> Result<HttpResponse> {
    let tmdb_id = path.into_inner();
    let plex_type = match query.kind.as_str() {
        "movie" => 1,
        "tv" => 2,
        _ => return Err(Error::BadRequest("type must be movie or tv".to_string())),
    };
    let cache_key = format!("{}:{tmdb_id}", query.kind);
    if let Some(hit) = LISTS.get(&cache_key)
        && hit.0.elapsed() < LIST_TTL
    {
        return Ok(HttpResponse::Ok().json(&hit.1));
    }

    let matches = provider_json(
        &plex,
        &format!("/library/metadata/matches?type={plex_type}&guid=tmdb://{tmdb_id}"),
    )
    .await?;
    let title_id = matches["MediaContainer"]["Metadata"][0]["ratingKey"]
        .as_str()
        .filter(|id| token_ok(id));
    let mut extras = match title_id {
        Some(id) => {
            let body = provider_json(&plex, &format!("/library/metadata/{id}/extras")).await?;
            body["MediaContainer"]["Metadata"]
                .as_array()
                .map(|all| all.iter().filter_map(to_extra).collect::<Vec<_>>())
                .unwrap_or_default()
        }
        None => Vec::new(),
    };
    // Trailers first, in Plex's order otherwise
    extras.sort_by_key(|e| e.subtype != "trailer");

    sweep(&LISTS, LIST_TTL);
    LISTS.insert(cache_key, (Instant::now(), extras.clone()));
    Ok(HttpResponse::Ok().json(extras))
}

/// Where Plex sends a clip's file: its CDN address, found without handing the CDN the token.
async fn cdn_url(plex: &PlexClient, path: &str) -> Result<reqwest::Url> {
    if let Some(hit) = CDN.get(path)
        && hit.0.elapsed() < CDN_TTL
    {
        return Ok(hit.1.clone());
    }
    let resp = provider_get(plex, plex.no_redirect(), path)
        .header("Range", "bytes=0-0")
        .send()
        .await
        .map_err(|e| {
            color_eyre::eyre::eyre!("Plex's metadata service didn't answer: {}", e.without_url())
        })?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(Error::NotFound("Plex has no such clip".to_string()));
    }
    if !resp.status().is_redirection() {
        return Err(color_eyre::eyre::eyre!(
            "Plex's metadata service returned {} for a clip",
            resp.status().as_u16()
        )
        .into());
    }
    let target = resp
        .headers()
        .get("location")
        .and_then(|l| l.to_str().ok())
        .and_then(|l| resp.url().join(l).ok())
        // Tests answer on plain http
        .filter(|u| u.scheme() == "https" || cfg!(test))
        .ok_or_else(|| color_eyre::eyre::eyre!("Plex sent the clip to an unusable address"))?;
    sweep(&CDN, CDN_TTL);
    CDN.insert(path.to_string(), (Instant::now(), target.clone()));
    Ok(target)
}

/// Play an online trailer or clip by the `key` the list gave, with range requests for seeking.
#[get("/stream/{title_id}/{clip_id}/{file}")]
async fn stream(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String, String)>,
) -> Result<HttpResponse> {
    let (title_id, clip_id, file) = path.into_inner();
    if ![&title_id, &clip_id, &file].iter().all(|s| token_ok(s)) {
        return Err(Error::BadRequest("Invalid clip".to_string()));
    }
    let path = format!("/library/metadata/{title_id}/extras/{clip_id}/parts/{file}");
    let range = req
        .headers()
        .get("Range")
        .and_then(|r| r.to_str().ok())
        .map(str::to_string);

    let fetch = |target: reqwest::Url| {
        // A player may read the whole file as it plays: no 30 s limit
        let r = plex.http.get(target).timeout(Duration::from_secs(60 * 60));
        let r = match &range {
            Some(range) => r.header("Range", range),
            None => r,
        };
        async move { r.send().await }
    };
    let mut resp = fetch(cdn_url(&plex, &path).await?).await;
    // A CDN address from the cache may have expired: ask Plex again once
    if !matches!(&resp, Ok(r) if r.status().is_success()) {
        CDN.remove(&path);
        resp = fetch(cdn_url(&plex, &path).await?).await;
    }
    let resp = resp.map_err(|e| {
        color_eyre::eyre::eyre!("The clip's host didn't answer: {}", e.without_url())
    })?;

    let status = resp.status();
    let mut builder = if status == reqwest::StatusCode::PARTIAL_CONTENT {
        HttpResponse::PartialContent()
    } else if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        HttpResponse::RangeNotSatisfiable()
    } else if status.is_success() {
        HttpResponse::Ok()
    } else {
        return Err(color_eyre::eyre::eyre!("The clip's host returned {}", status.as_u16()).into());
    };
    for name in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
    ] {
        if let Some(val) = resp.headers().get(name).and_then(|v| v.to_str().ok()) {
            builder.insert_header((name, val.to_string()));
        }
    }
    builder.insert_header(("Accept-Ranges", "bytes"));

    // Chunk by chunk, never the whole file in memory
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
    // The stream route first: "stream" would otherwise read as a TMDB id and fail
    cfg.service(
        web::scope("/plex/online-extras")
            .service(stream)
            .service(list),
    );
}
