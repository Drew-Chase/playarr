//! Collection editing. Collections are shared by every user of a library, so
//! these routes are admin-only and run with the admin token. Collection items
//! are read through `/media/{id}/children`, and a library's collections
//! through `/libraries/{key}/collections`.

use actix_web::{HttpRequest, HttpResponse, Responder, delete, get, post, put, web};
use reqwest::Method;
use serde::Deserialize;

use super::client::PlexClient;
use super::{plex_id, plex_ids};
use crate::http_error::{Error, Result};

/// Plex's numeric metadata type for the items a collection holds.
fn collection_item_type(kind: &str) -> Result<&'static str> {
    match kind {
        "movie" => Ok("1"),
        "show" => Ok("2"),
        _ => Err(Error::BadRequest(
            "Collections can hold movies or shows".to_string(),
        )),
    }
}

/// A collection's items, in the collection's own order. Plex evaluates a
/// smart collection's filter here; `/library/metadata/{id}/children` is
/// empty for those. Read with the signed-in user's token, so it shows only
/// what they can see.
#[get("/{id}/items")]
async fn list_items(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = plex_id(&path)?;
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/collections/{id}/children"), &token, &[])
        .await?;
    let items = &body["MediaContainer"]["Metadata"];
    Ok(HttpResponse::Ok().json(if items.is_array() { items.clone() } else { serde_json::json!([]) }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateCollection {
    section_id: String,
    title: String,
    /// "movie" or "show"
    item_type: String,
    rating_keys: Vec<String>,
}

#[post("")]
async fn create_collection(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<CreateCollection>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let section = plex_id(&body.section_id)?;
    let title = body.title.trim();
    if title.is_empty() || title.chars().count() > 200 {
        return Err(Error::BadRequest(
            "A collection title needs 1 to 200 characters".to_string(),
        ));
    }
    let item_type = collection_item_type(&body.item_type)?;
    let keys = plex_ids(&body.rating_keys)?;
    let uri = plex.library_items_uri(&keys).await?;
    let created = plex
        .send_admin(
            Method::POST,
            "/library/collections",
            &[
                ("type", item_type),
                ("title", title),
                ("smart", "0"),
                ("sectionId", section),
                ("uri", &uri),
            ],
            None,
        )
        .await?;
    let metadata = &created["MediaContainer"]["Metadata"];
    Ok(HttpResponse::Ok().json(metadata.get(0).unwrap_or(metadata)))
}

#[delete("/{id}")]
async fn delete_collection(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let id = plex_id(&path)?;
    plex.send_admin(
        Method::DELETE,
        &format!("/library/collections/{id}"),
        &[],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddItems {
    rating_keys: Vec<String>,
}

#[put("/{id}/items")]
async fn add_items(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<AddItems>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let id = plex_id(&path)?;
    let keys = plex_ids(&body.rating_keys)?;
    let uri = plex.library_items_uri(&keys).await?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/collections/{id}/items"),
        &[("uri", &uri)],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Remove an item from a collection, by the item's rating key.
#[delete("/{id}/items/{rating_key}")]
async fn remove_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let (id, key) = path.into_inner();
    let (id, key) = (plex_id(&id)?, plex_id(&key)?);
    plex.send_admin(
        Method::DELETE,
        &format!("/library/collections/{id}/items/{key}"),
        &[],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
struct MoveItem {
    /// Rating key to place the item after; omit to move it to the top.
    after: Option<String>,
}

/// Move an item within a collection. Plex only honours a manual order when the
/// collection's sort is "custom", so this switches the sort first.
#[put("/{id}/items/{rating_key}/move")]
async fn move_item(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Json<MoveItem>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let (id, key) = path.into_inner();
    let (id, key) = (plex_id(&id)?, plex_id(&key)?);
    let after = body.after.as_deref().map(plex_id).transpose()?;
    // collectionSort: 0 = release date, 1 = alphabetical, 2 = custom
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/prefs"),
        &[("collectionSort", "2")],
        None,
    )
    .await?;
    let query: Vec<(&str, &str)> = after.map(|a| vec![("after", a)]).unwrap_or_default();
    plex.send_admin(
        Method::PUT,
        &format!("/library/collections/{id}/items/{key}/move"),
        &query,
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        super::smart::register_collections(web::scope("/collections"))
            .service(create_collection)
            .service(list_items)
            .service(add_items)
            .service(remove_item)
            .service(move_item)
            .service(delete_collection),
    );
}
