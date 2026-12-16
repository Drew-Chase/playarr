//! The versions of an item: merging items into one, splitting them apart and
//! deleting a single version, and the lists of a library's unmatched and
//! duplicate items. Like the rest of `maintenance.rs` these change the library
//! for everyone and use the admin token.

use actix_web::{HttpRequest, Responder, Scope, delete, get, put, web};
use log::info;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use super::maintenance::deletion_allowed;
use super::{plex_id, plex_ids};
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

/// Plex merges whole titles; episodes and tracks follow their show and album.
const MERGEABLE: &[&str] = &["movie", "show", "artist", "album"];

async fn items(plex: &PlexClient, ids: &str) -> Result<Vec<Value>> {
    let body = plex
        .send_admin(Method::GET, &format!("/library/metadata/{ids}"), &[], None)
        .await?;
    Ok(body["MediaContainer"]["Metadata"]
        .as_array()
        .cloned()
        .unwrap_or_default())
}

#[derive(Deserialize)]
struct Merge {
    /// The items that become part of this one.
    ids: Vec<String>,
}

/// Merge other items into this one, which keeps its title and artwork.
#[put("/{id}/merge")]
async fn merge(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<Merge>,
) -> Result<impl Responder> {
    users::require(&req, Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    let mut ids = plex_ids(&body.ids)?;
    ids.sort();
    ids.dedup();
    if ids.iter().any(|i| i == id) || ids.len() > 50 {
        return Err(Error::BadRequest(
            "Pick other items to merge into this one, 50 at most".to_string(),
        ));
    }
    let ids = ids.join(",");
    let found = items(&plex, &format!("{id},{ids}")).await?;
    if found.len() != ids.split(',').count() + 1 {
        return Err(Error::NotFound(
            "One of these items isn't in Plex any more".to_string(),
        ));
    }
    let same = |key: &str| found.iter().all(|i| i[key] == found[0][key]);
    if !same("type") || !same("librarySectionID") {
        return Err(Error::BadRequest(
            "Only items of the same kind, from the same library, can be merged".to_string(),
        ));
    }
    if !found[0]["type"]
        .as_str()
        .is_some_and(|t| MERGEABLE.contains(&t))
    {
        return Err(Error::BadRequest(
            "Only movies, shows, artists and albums can be merged".to_string(),
        ));
    }
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/merge"),
        &[("ids", &ids)],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Make every version of this item an item of its own.
#[put("/{id}/split")]
async fn split(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/split"),
        &[],
        None,
    )
    .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Delete one version of an item and its files from disk. Never the last one:
/// that is deleting the item.
#[delete("/{id}/media/{media}")]
async fn delete_version(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
) -> Result<impl Responder> {
    let access = users::require(&req, Permission::MediaDelete).await?;
    let (id, media) = (plex_id(&path.0)?, plex_id(&path.1)?);
    let item = items(&plex, id)
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| Error::NotFound("Plex could not find that item".to_string()))?;
    let versions = item["Media"].as_array().map_or(&[][..], Vec::as_slice);
    if !versions.iter().any(|m| m["id"].as_u64() == media.parse().ok()) {
        return Err(Error::NotFound(
            "That version isn't in Plex any more".to_string(),
        ));
    }
    if versions.len() < 2 {
        return Err(Error::BadRequest(
            "This is the only version. Delete the item instead".to_string(),
        ));
    }
    if !deletion_allowed(&plex).await? {
        return Err(Error::BadRequest(
            "Plex doesn't allow deleting media. Turn on \"Allow media deletion\" in the Plex server's Library settings.".to_string(),
        ));
    }
    plex.send_admin(
        Method::DELETE,
        &format!("/library/metadata/{id}/media/{media}"),
        &[],
        None,
    )
    .await?;
    info!(
        "Version {media} of Plex item {id} and its files deleted by user {}",
        access.user_id
    );
    Ok(web::Json(json!({ "success": true })))
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Unmatched,
    Duplicates,
}

#[derive(Deserialize)]
struct CleanupQuery {
    kind: Kind,
    #[serde(default)]
    start: usize,
    #[serde(default)]
    size: usize,
}

/// A library's items that Plex couldn't match, or that have several versions.
/// Duplicates in a show library are episodes.
#[get("/{key}/cleanup")]
async fn cleanup(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<CleanupQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::MetadataEdit).await?;
    let key = plex_id(&path)?;
    let sections = plex
        .send_admin(Method::GET, "/library/sections", &[], None)
        .await?;
    let section = sections["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|s| s["key"].as_str() == Some(key))
        .ok_or_else(|| Error::NotFound("There is no such library".to_string()))?;
    let (number, field) = match (section["type"].as_str(), query.kind) {
        (Some("movie"), Kind::Unmatched) => ("1", "unmatched"),
        (Some("movie"), Kind::Duplicates) => ("1", "duplicate"),
        (Some("show"), Kind::Unmatched) => ("2", "unmatched"),
        (Some("show"), Kind::Duplicates) => ("4", "duplicate"),
        _ => {
            return Err(Error::BadRequest(
                "Only movie and show libraries have these lists".to_string(),
            ));
        }
    };
    let body = plex
        .send_admin(
            Method::GET,
            &format!("/library/sections/{key}/all"),
            &[
                ("type", number),
                (field, "1"),
                ("sort", "titleSort"),
                ("includeGuids", "1"),
                ("X-Plex-Container-Start", &query.start.to_string()),
                ("X-Plex-Container-Size", &query.size.min(200).to_string()),
            ],
            None,
        )
        .await?;
    let c = &body["MediaContainer"];
    let items = c["Metadata"].as_array().cloned().unwrap_or_default();
    let total = c["totalSize"].as_u64().or_else(|| c["size"].as_u64());
    Ok(web::Json(
        json!({ "total": total.unwrap_or(items.len() as u64), "items": items }),
    ))
}

pub(crate) fn register_items(scope: Scope) -> Scope {
    scope.service(merge).service(split).service(delete_version)
}

pub(crate) fn register_libraries(scope: Scope) -> Scope {
    scope.service(cleanup)
}
