//! Playlist editing. Playlists belong to a Plex user, so every call runs with
//! the signed-in user's token (never the admin token). Reads stay in `hub.rs`
//! under `/hubs/playlists`.

use actix_web::{HttpRequest, HttpResponse, Responder, delete, post, put, web};
use reqwest::Method;
use serde::Deserialize;

use super::client::PlexClient;
use super::{plex_id, plex_ids};
use crate::http_error::{Error, Result};

fn user_token(req: &HttpRequest) -> String {
    PlexClient::user_token_from_request(req).unwrap_or_default()
}

fn clean_title(title: &str) -> Result<String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 200 {
        return Err(Error::BadRequest(
            "A playlist title needs 1 to 200 characters".to_string(),
        ));
    }
    Ok(title.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatePlaylist {
    title: String,
    rating_keys: Vec<String>,
    #[serde(default)]
    kind: PlaylistKind,
}

/// What a playlist holds. Plex can't mix them.
#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum PlaylistKind {
    #[default]
    Video,
    Audio,
}

/// Create a playlist seeded with the given items. Plex needs at least
/// one item to create a non-smart playlist.
#[post("")]
async fn create_playlist(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<CreatePlaylist>,
) -> Result<impl Responder> {
    let title = clean_title(&body.title)?;
    let keys = plex_ids(&body.rating_keys)?;
    let kind = match body.kind {
        PlaylistKind::Video => "video",
        PlaylistKind::Audio => "audio",
    };
    let uri = plex.library_items_uri(&keys).await?;
    let created = plex
        .send_as_user_method(
            Method::POST,
            "/playlists",
            &user_token(&req),
            &[
                ("type", kind),
                ("title", &title),
                ("smart", "0"),
                ("uri", &uri),
            ],
        )
        .await?;
    let metadata = &created["MediaContainer"]["Metadata"];
    Ok(HttpResponse::Ok().json(metadata.get(0).unwrap_or(metadata)))
}

#[derive(Deserialize)]
struct EditPlaylist {
    title: Option<String>,
    summary: Option<String>,
}

#[put("/{id}")]
async fn edit_playlist(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<EditPlaylist>,
) -> Result<impl Responder> {
    let id = plex_id(&path)?;
    let title = body.title.as_deref().map(clean_title).transpose()?;
    let mut query: Vec<(&str, &str)> = Vec::new();
    if let Some(title) = title.as_deref() {
        query.push(("title", title));
    }
    if let Some(summary) = body.summary.as_deref() {
        query.push(("summary", summary));
    }
    if query.is_empty() {
        return Err(Error::BadRequest("Nothing to change".to_string()));
    }
    plex.send_as_user_method(
        Method::PUT,
        &format!("/playlists/{id}"),
        &user_token(&req),
        &query,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[delete("/{id}")]
async fn delete_playlist(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = plex_id(&path)?;
    plex.send_as_user_method(
        Method::DELETE,
        &format!("/playlists/{id}"),
        &user_token(&req),
        &[],
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddItems {
    rating_keys: Vec<String>,
}

/// Add items to the end of a playlist. A show or season adds its episodes.
#[put("/{id}/items")]
async fn add_items(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<AddItems>,
) -> Result<impl Responder> {
    let id = plex_id(&path)?;
    let keys = plex_ids(&body.rating_keys)?;
    let uri = plex.library_items_uri(&keys).await?;
    plex.send_as_user_method(
        Method::PUT,
        &format!("/playlists/{id}/items"),
        &user_token(&req),
        &[("uri", &uri)],
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Remove one entry, by its `playlistItemID` (not the rating key: the same
/// title can appear in a playlist more than once).
#[delete("/{id}/items/{item_id}")]
async fn remove_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
) -> Result<impl Responder> {
    let (id, item_id) = path.into_inner();
    let (id, item_id) = (plex_id(&id)?, plex_id(&item_id)?);
    plex.send_as_user_method(
        Method::DELETE,
        &format!("/playlists/{id}/items/{item_id}"),
        &user_token(&req),
        &[],
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
struct MoveItem {
    /// `playlistItemID` to place the item after; omit to move it to the top.
    after: Option<String>,
}

#[put("/{id}/items/{item_id}/move")]
async fn move_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Json<MoveItem>,
) -> Result<impl Responder> {
    let (id, item_id) = path.into_inner();
    let (id, item_id) = (plex_id(&id)?, plex_id(&item_id)?);
    let after = body.after.as_deref().map(plex_id).transpose()?;
    let query: Vec<(&str, &str)> = after.map(|a| vec![("after", a)]).unwrap_or_default();
    plex.send_as_user_method(
        Method::PUT,
        &format!("/playlists/{id}/items/{item_id}/move"),
        &user_token(&req),
        &query,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        super::smart::register_playlists(web::scope("/playlists"))
            .service(create_playlist)
            .service(add_items)
            .service(remove_item)
            .service(move_item)
            .service(edit_playlist)
            .service(delete_playlist),
    );
}
