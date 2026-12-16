//! Subtitles for a movie or episode from outside its files: found through the
//! Plex server's own search, or uploaded. Plex keeps them for everyone who
//! watches the title, so adding one needs a permission.

use std::collections::HashSet;
use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, Scope, get, post, web};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use super::stream::{flag, number};
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

/// Subtitle files are small; a full season of text is far below this.
const MAX_BYTES: usize = 2 * 1024 * 1024;
const FORMATS: &[&str] = &["srt", "ass", "ssa", "vtt", "smi"];
/// How long to wait for Plex to add a subtitle, and how often to look.
const WAIT_STEPS: u32 = 20;
const WAIT_STEP: Duration = Duration::from_millis(500);

/// A two-letter language code.
fn check_language(code: &str) -> Result<&str> {
    if code.len() == 2 && code.bytes().all(|b| b.is_ascii_lowercase()) {
        Ok(code)
    } else {
        Err(Error::BadRequest("Choose a language".to_string()))
    }
}

/// The item's files and the ids of their subtitle tracks, read as the viewer
/// so nobody changes a title they can't see.
async fn tracks(plex: &PlexClient, token: &str, id: u64) -> Result<HashSet<(u64, u64)>> {
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), token, &[])
        .await?;
    let item = &body["MediaContainer"]["Metadata"][0];
    if !matches!(item["type"].as_str(), Some("movie" | "episode")) {
        return Err(Error::BadRequest(
            "Only movies and episodes have subtitles".to_string(),
        ));
    }
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    Ok(list(&item["Media"])
        .iter()
        .flat_map(|m| list(&m["Part"]))
        .flat_map(|p| {
            let part = number(&p["id"]).unwrap_or(0);
            list(&p["Stream"])
                .into_iter()
                .filter(|s| number(&s["streamType"]) == Some(3))
                .filter_map(move |s| Some((part, number(&s["id"])?)))
        })
        .collect())
}

/// Wait for the track Plex adds in the background, so the player can switch to
/// it. `null` when it takes longer than that.
async fn added(plex: &PlexClient, token: &str, id: u64, before: &HashSet<(u64, u64)>) -> Result<HttpResponse> {
    for _ in 0..WAIT_STEPS {
        if let Ok(now) = tracks(plex, token, id).await
            && let Some((part, stream)) = now.difference(before).max_by_key(|(_, stream)| *stream)
        {
            return Ok(HttpResponse::Ok().json(json!({ "partId": part, "streamId": stream })));
        }
        tokio::time::sleep(WAIT_STEP).await;
    }
    Ok(HttpResponse::Ok().json(json!({ "partId": null, "streamId": null })))
}

#[derive(Deserialize)]
struct SearchQuery {
    language: String,
    #[serde(default)]
    sdh: bool,
    #[serde(default)]
    forced: bool,
}

/// Search the subtitle services the Plex server uses, best match first.
#[get("/{id}/subtitles")]
async fn search(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<u64>,
    query: web::Query<SearchQuery>,
) -> Result<HttpResponse> {
    require(&req, Permission::SubtitlesAdd).await?;
    let id = path.into_inner();
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    tracks(&plex, &token, id).await?;
    let bit = |on| if on { "1" } else { "0" };
    let request = plex.get(&format!("/library/metadata/{id}/subtitles"))?.query(&[
        ("language", check_language(&query.language)?),
        ("hearingImpaired", bit(query.sdh)),
        ("forced", bit(query.forced)),
    ]);
    let body = plex.send_json(request).await?;
    let found: Vec<Value> = body["MediaContainer"]["Stream"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|s| {
            json!({
                "key": s["key"],
                "title": s["title"],
                "provider": s["providerTitle"],
                "format": s["codec"],
                "downloads": number(&s["score"]),
                "sdh": flag(&s["hearingImpaired"]),
                "forced": flag(&s["forced"]),
                "perfectMatch": flag(&s["perfectMatch"]),
            })
        })
        .collect();
    Ok(HttpResponse::Ok().json(found))
}

#[derive(Deserialize)]
struct DownloadBody {
    /// The `key` of a search result.
    key: String,
}

/// Add a search result to the title.
#[post("/{id}/subtitles/download")]
async fn download(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<u64>,
    body: web::Json<DownloadBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::SubtitlesAdd).await?;
    let id = path.into_inner();
    // Sent with the admin token, so only what a search returns is passed on
    let valid = body
        .key
        .strip_prefix("/library/streams/")
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if !valid {
        return Err(Error::BadRequest("That isn't a search result".to_string()));
    }
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let before = tracks(&plex, &token, id).await?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/subtitles"),
        &[("key", body.key.as_str())],
        None,
    )
    .await?;
    added(&plex, &token, id, &before).await
}

#[derive(Deserialize)]
struct UploadQuery {
    name: String,
    language: String,
    #[serde(default)]
    sdh: bool,
    #[serde(default)]
    forced: bool,
}

/// Add an uploaded subtitle file, sent as the request body.
#[post("/{id}/subtitles/upload")]
async fn upload(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<u64>,
    query: web::Query<UploadQuery>,
    body: web::Bytes,
) -> Result<HttpResponse> {
    require(&req, Permission::SubtitlesAdd).await?;
    let id = path.into_inner();
    let format = query
        .name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_lowercase())
        .filter(|ext| FORMATS.contains(&ext.as_str()))
        .ok_or_else(|| Error::BadRequest(format!("Upload one of these files: {}", FORMATS.join(", "))))?;
    if body.len() > MAX_BYTES {
        return Err(Error::BadRequest("The file is larger than 2 MB".to_string()));
    }
    // UTF-16 files have a byte order mark; any other text has no zero bytes
    let utf16 = body.starts_with(&[0xFF, 0xFE]) || body.starts_with(&[0xFE, 0xFF]);
    if body.is_empty() || (!utf16 && body.contains(&0)) {
        return Err(Error::BadRequest("That isn't a text subtitle file".to_string()));
    }
    let language = check_language(&query.language)?;
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let before = tracks(&plex, &token, id).await?;
    let bit = |on| if on { "1" } else { "0" };
    plex.send_admin(
        Method::POST,
        &format!("/library/metadata/{id}/subtitles"),
        &[
            ("title", query.name.as_str()),
            ("format", format.as_str()),
            ("language", language),
            ("hearingImpaired", bit(query.sdh)),
            ("forced", bit(query.forced)),
        ],
        Some((body.to_vec(), "text/plain".to_string())),
    )
    .await?;
    added(&plex, &token, id, &before).await
}

/// Part of the `/metadata` scope.
pub fn register(scope: Scope) -> Scope {
    scope.service(search).service(download).service(upload)
}
