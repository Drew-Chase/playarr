//! Refresh metadata, analyze media and delete media from disk, for single
//! items (movie, show, season, episode) and whole libraries. All of these act
//! on the shared library with the admin token, so they are admin-only.
//! `register_items` adds routes to the `/metadata` scope and
//! `register_libraries` to the `/libraries` scope, because actix does not fall
//! through to a second scope with the same prefix.

use actix_web::{HttpRequest, Responder, Scope, delete, get, put, web};
use log::info;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::client::PlexClient;
use super::plex_id;
use crate::http_error::{Error, Result};

#[derive(Deserialize)]
struct RefreshQuery {
    /// Replace all metadata instead of filling in what is missing.
    force: Option<bool>,
}

/// Ask Plex to refresh an item's metadata from its agents.
#[put("/{id}/refresh")]
async fn refresh_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<RefreshQuery>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    let force = if query.force.unwrap_or(false) {
        "1"
    } else {
        "0"
    };
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/refresh"),
        &[("force", force)],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Ask Plex to analyze an item's media (streams, bitrate, loudness).
#[put("/{id}/analyze")]
async fn analyze_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/analyze"),
        &[],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct MediaFile {
    path: String,
    size: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct DeletionPreview {
    /// Plex's "Allow media deletion" server setting.
    allowed: bool,
    title: String,
    r#type: String,
    file_count: usize,
    total_size: u64,
    /// The first 200 files; `file_count` counts them all.
    files: Vec<MediaFile>,
}

/// Every part file of the given metadata entries.
pub(crate) fn media_files(items: &[Value]) -> Vec<MediaFile> {
    items
        .iter()
        .flat_map(|m| m["Media"].as_array().into_iter().flatten())
        .flat_map(|media| media["Part"].as_array().into_iter().flatten())
        .filter_map(|part| {
            Some(MediaFile {
                path: part["file"].as_str()?.to_string(),
                size: part["size"].as_u64().unwrap_or(0),
            })
        })
        .collect()
}

fn metadata_list(body: &Value) -> Vec<Value> {
    body.pointer("/MediaContainer/Metadata")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// Whether the server allows deleting media (Settings → Library).
pub(crate) async fn deletion_allowed(plex: &PlexClient) -> Result<bool> {
    let prefs = plex.send_json(plex.get("/:/prefs")?).await?;
    Ok(prefs
        .pointer("/MediaContainer/Setting")
        .and_then(Value::as_array)
        .and_then(|settings| settings.iter().find(|s| s["id"] == "allowMediaDeletion"))
        .map(|s| match &s["value"] {
            Value::Bool(b) => *b,
            Value::String(v) => v == "1" || v == "true",
            Value::Number(n) => n.as_u64() == Some(1),
            _ => false,
        })
        .unwrap_or(false))
}

/// What deleting an item would remove: its files and their total size, and
/// whether the server allows it at all.
#[get("/{id}/deletion")]
async fn deletion_preview(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MediaDelete).await?;
    let id = plex_id(&path)?;
    let item = metadata_list(
        &plex
            .send_json(plex.get(&format!("/library/metadata/{id}"))?)
            .await?,
    )
    .into_iter()
    .next()
    .ok_or_else(|| Error::NotFound("Plex could not find that item".to_string()))?;
    let kind = item["type"].as_str().unwrap_or_default().to_string();
    let files = if matches!(kind.as_str(), "show" | "season") {
        media_files(&metadata_list(
            &plex
                .send_json(plex.get(&format!("/library/metadata/{id}/allLeaves"))?)
                .await?,
        ))
    } else {
        media_files(std::slice::from_ref(&item))
    };
    let total_size = files.iter().map(|f| f.size).sum();
    let file_count = files.len();
    Ok(web::Json(DeletionPreview {
        allowed: deletion_allowed(&plex).await?,
        title: item["title"].as_str().unwrap_or_default().to_string(),
        r#type: kind,
        file_count,
        total_size,
        files: files.into_iter().take(200).collect(),
    }))
}

/// Delete an item and its files from disk. Cannot be undone.
#[delete("/{id}")]
async fn delete_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MediaDelete).await?;
    let id = plex_id(&path)?;
    if !deletion_allowed(&plex).await? {
        return Err(Error::BadRequest(
            "Plex doesn't allow deleting media. Turn on \"Allow media deletion\" in the Plex server's Library settings.".to_string(),
        ));
    }
    plex.send_admin(
        Method::DELETE,
        &format!("/library/metadata/{id}"),
        &[],
        None,
    )
    .await?;
    let user = PlexClient::user_from_request(&req).map(|(uid, _)| uid);
    info!("Plex item {id} and its files deleted by user {user:?}");
    Ok(web::Json(json!({ "success": true })))
}

/// Scan a library's folders for new and removed files; with `force`, also
/// refresh all metadata.
#[put("/{key}/refresh")]
async fn refresh_library(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<RefreshQuery>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::LibrariesManage).await?;
    let key = plex_id(&path)?;
    let force = if query.force.unwrap_or(false) {
        "1"
    } else {
        "0"
    };
    plex.send_admin(
        Method::GET,
        &format!("/library/sections/{key}/refresh"),
        &[("force", force)],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Analyze every item in a library.
#[put("/{key}/analyze")]
async fn analyze_library(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::LibrariesManage).await?;
    let key = plex_id(&path)?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/sections/{key}/analyze"),
        &[],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Delete the items Plex keeps for files that are gone from a library.
#[put("/{key}/empty-trash")]
async fn empty_trash(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::LibrariesManage).await?;
    let key = plex_id(&path)?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/sections/{key}/emptyTrash"),
        &[],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

pub(crate) fn register_items(scope: Scope) -> Scope {
    super::versions::register_items(scope)
        .service(refresh_item)
        .service(analyze_item)
        .service(deletion_preview)
        .service(delete_item)
}

pub(crate) fn register_libraries(scope: Scope) -> Scope {
    super::versions::register_libraries(scope)
        .service(refresh_library)
        .service(analyze_library)
        .service(empty_trash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_files_lists_every_part() {
        let items = vec![
            json!({ "Media": [{ "Part": [
                { "file": "/movies/Heat (1995)/Heat cd1.mkv", "size": 100 },
                { "file": "/movies/Heat (1995)/Heat cd2.mkv", "size": 50 }
            ] }] }),
            json!({ "Media": [{ "Part": [{ "file": "/tv/Show/S01E01.mkv" }] }] }),
            json!({ "title": "no media" }),
        ];
        let files = media_files(&items);
        assert_eq!(files.len(), 3);
        assert_eq!(files[1].size, 50);
        assert_eq!(files[2].size, 0);
    }
}
