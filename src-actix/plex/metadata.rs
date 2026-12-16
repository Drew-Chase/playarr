//! Metadata and artwork editing. Edits change the library for every user, so
//! all routes are admin-only and run with the admin token.

use std::collections::{BTreeMap, HashSet};

use actix_web::{HttpRequest, HttpResponse, Responder, get, post, put, web};
use reqwest::Method;
use serde::Deserialize;
use serde_json::Value;

use super::client::PlexClient;
use super::plex_id;
use crate::http_error::{Error, Result};

/// Largest artwork or theme upload accepted (and forwarded to Plex).
const MAX_UPLOAD_BYTES: usize = 20 * 1024 * 1024;

/// Text fields the editor may change. Anything else in a request is rejected,
/// so a client cannot set arbitrary Plex query parameters.
const TEXT_FIELDS: &[&str] = &[
    "title",
    "titleSort",
    "originalTitle",
    "summary",
    "tagline",
    "originallyAvailableAt",
    "year",
    "contentRating",
    "studio",
];

/// Tag fields: request name → key of the tag array in Plex metadata JSON.
const TAG_FIELDS: &[(&str, &str)] = &[
    ("genre", "Genre"),
    ("label", "Label"),
    ("collection", "Collection"),
    ("director", "Director"),
    ("writer", "Writer"),
    ("producer", "Producer"),
    ("country", "Country"),
];

/// Plex's numeric search type for a metadata `type` string.
fn search_type(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "movie" => "1",
        "show" => "2",
        "season" => "3",
        "episode" => "4",
        "artist" => "8",
        "album" => "9",
        "track" => "10",
        "collection" => "18",
        _ => return None,
    })
}

/// Fetch an item's metadata with the admin token.
async fn fetch_item(plex: &PlexClient, id: &str) -> Result<Value> {
    let body = plex
        .send_admin(Method::GET, &format!("/library/metadata/{id}"), &[], None)
        .await?;
    body["MediaContainer"]["Metadata"]
        .get(0)
        .cloned()
        .ok_or_else(|| Error::NotFound(format!("No Plex item with id {id}")))
}

#[derive(Deserialize, Default)]
struct EditMetadata {
    /// New values for text fields (see `TEXT_FIELDS`). An empty string clears the field.
    #[serde(default)]
    fields: BTreeMap<String, String>,
    /// Lock (true) or unlock (false) fields and tag lists, so a metadata refresh
    /// keeps (or may replace) them.
    #[serde(default)]
    locks: BTreeMap<String, bool>,
    /// The complete desired list for each tag field (see `TAG_FIELDS`).
    #[serde(default)]
    tags: BTreeMap<String, Vec<String>>,
}

/// Build the query for `PUT /library/sections/{id}/all` from an edit request
/// and the item's current metadata. Tags are diffed: names not on the item are
/// added, names no longer wanted are removed.
fn build_edit_query(item: &Value, edit: &EditMetadata) -> Result<Vec<(String, String)>> {
    let mut query = Vec::new();

    for (field, value) in &edit.fields {
        if !TEXT_FIELDS.contains(&field.as_str()) {
            return Err(Error::BadRequest(format!(
                "Field {field:?} cannot be edited"
            )));
        }
        if field == "originallyAvailableAt"
            && !value.is_empty()
            && chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").is_err()
        {
            return Err(Error::BadRequest(
                "Release date must be YYYY-MM-DD".to_string(),
            ));
        }
        if field == "year" && !value.is_empty() && value.parse::<u16>().is_err() {
            return Err(Error::BadRequest("Year must be a number".to_string()));
        }
        query.push((format!("{field}.value"), value.clone()));
    }

    for (name, wanted) in &edit.tags {
        let Some((_, json_key)) = TAG_FIELDS.iter().find(|(n, _)| n == name) else {
            return Err(Error::BadRequest(format!(
                "Tag field {name:?} cannot be edited"
            )));
        };
        let current: Vec<String> = item[*json_key]
            .as_array()
            .map(|tags| {
                tags.iter()
                    .filter_map(|t| t["tag"].as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let wanted: Vec<String> = {
            let mut seen = HashSet::new();
            wanted
                .iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty() && seen.insert(t.to_lowercase()))
                .collect()
        };
        let has = |list: &[String], tag: &str| list.iter().any(|t| t.eq_ignore_ascii_case(tag));

        for (i, tag) in wanted.iter().filter(|t| !has(&current, t)).enumerate() {
            query.push((format!("{name}[{i}].tag.tag"), tag.clone()));
        }
        let removed: Vec<&str> = current
            .iter()
            .filter(|t| !has(&wanted, t))
            .map(String::as_str)
            .collect();
        if !removed.is_empty() {
            query.push((format!("{name}[].tag.tag-"), removed.join(",")));
        }
    }

    for (field, locked) in &edit.locks {
        let known = TEXT_FIELDS.contains(&field.as_str())
            || TAG_FIELDS.iter().any(|(n, _)| n == field)
            || matches!(field.as_str(), "thumb" | "art");
        if !known {
            return Err(Error::BadRequest(format!(
                "Field {field:?} cannot be locked"
            )));
        }
        query.push((
            format!("{field}.locked"),
            if *locked { "1" } else { "0" }.to_string(),
        ));
    }

    if query.is_empty() {
        return Err(Error::BadRequest("Nothing to change".to_string()));
    }
    Ok(query)
}

/// Apply an edit through the library section's bulk-edit endpoint, the same
/// one Plex Web uses.
async fn apply_edit(
    plex: &PlexClient,
    id: &str,
    item: &Value,
    query: Vec<(String, String)>,
) -> Result<()> {
    let section = item["librarySectionID"]
        .as_i64()
        .map(|s| s.to_string())
        .or_else(|| item["librarySectionID"].as_str().map(str::to_string))
        .ok_or_else(|| Error::BadRequest("This item is not in a library".to_string()))?;
    let kind = item["type"].as_str().unwrap_or_default();
    let kind = search_type(kind)
        .ok_or_else(|| Error::BadRequest(format!("Cannot edit items of type {kind:?}")))?;

    let mut full: Vec<(&str, &str)> = vec![("type", kind), ("id", id)];
    full.extend(query.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    plex.send_admin(
        Method::PUT,
        &format!("/library/sections/{section}/all"),
        &full,
        None,
    )
    .await?;
    Ok(())
}

#[put("/{id}")]
async fn edit_metadata(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<EditMetadata>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    let item = fetch_item(&plex, id).await?;
    let query = build_edit_query(&item, &body)?;
    apply_edit(&plex, id, &item, query).await?;
    Ok(HttpResponse::Ok().json(fetch_item(&plex, id).await?))
}

/// Artwork kinds: request name → (Plex list/upload path, Plex select path,
/// field to lock after a change).
fn artwork_paths(kind: &str) -> Result<(&'static str, &'static str, Option<&'static str>)> {
    match kind {
        "poster" => Ok(("posters", "poster", Some("thumb"))),
        "art" => Ok(("arts", "art", Some("art"))),
        "logo" => Ok(("clearLogos", "clearLogo", None)),
        "theme" => Ok(("themes", "theme", None)),
        _ => Err(Error::BadRequest(format!("Unknown artwork kind {kind:?}"))),
    }
}

/// After choosing or uploading artwork, lock it so a metadata refresh keeps it.
async fn lock_artwork(plex: &PlexClient, id: &str, lock_field: Option<&str>) -> Result<()> {
    let Some(field) = lock_field else {
        return Ok(());
    };
    let item = fetch_item(plex, id).await?;
    apply_edit(
        plex,
        id,
        &item,
        vec![(format!("{field}.locked"), "1".to_string())],
    )
    .await
}

/// List the artwork Plex has for an item (agent results and uploads), with
/// the selected one marked.
#[get("/{id}/artwork/{kind}")]
async fn list_artwork(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let (id, kind) = path.into_inner();
    let id = plex_id(&id)?;
    let (list, _, _) = artwork_paths(&kind)?;
    let body = plex
        .send_admin(
            Method::GET,
            &format!("/library/metadata/{id}/{list}"),
            &[],
            None,
        )
        .await?;
    let items = &body["MediaContainer"]["Metadata"];
    Ok(HttpResponse::Ok().json(if items.is_array() {
        items.clone()
    } else {
        serde_json::json!([])
    }))
}

#[derive(Deserialize)]
struct PreviewQuery {
    /// The `thumb` (or `key`) of an entry from the artwork list.
    key: String,
    width: Option<u32>,
    height: Option<u32>,
}

/// Whether `key` is something Plex's artwork list hands out for item `id`:
/// a file under that item, an agent/upload reference, or a web address.
fn is_artwork_key(id: &str, key: &str) -> bool {
    if key.is_empty() || key.len() > 2048 || key.chars().any(char::is_control) {
        return false;
    }
    if key.starts_with('/') {
        // A collection's generated poster lives under /library/collections.
        return key.starts_with(&format!("/library/metadata/{id}/"))
            || key.starts_with(&format!("/library/collections/{id}/composite/"));
    }
    reqwest::Url::parse(key)
        .map(|u| matches!(u.scheme(), "https" | "http" | "metadata" | "upload"))
        .unwrap_or(false)
}

/// A resized preview of one artwork option. Admin-only (like the list), and
/// limited to keys that look like Plex artwork for this item, so it cannot be
/// used to make Plex fetch arbitrary URLs for other users.
#[get("/{id}/artwork/{kind}/preview")]
async fn preview_artwork(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    query: web::Query<PreviewQuery>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let (id, kind) = path.into_inner();
    let id = plex_id(&id)?;
    artwork_paths(&kind)?;
    if kind == "theme" || !is_artwork_key(id, &query.key) {
        return Err(Error::BadRequest("Invalid artwork key".to_string()));
    }
    let mut url = reqwest::Url::parse("http://plex.invalid/photo/:/transcode")
        .map_err(|e| color_eyre::eyre::eyre!("{e}"))?;
    url.query_pairs_mut()
        .append_pair("url", &query.key)
        .append_pair("width", &query.width.unwrap_or(300).min(1920).to_string())
        .append_pair("height", &query.height.unwrap_or(450).min(1920).to_string())
        .append_pair("minSize", "1")
        .append_pair("upscale", "1");
    let path = format!("/photo/:/transcode?{}", url.query().unwrap_or_default());
    super::media::proxy_image(&plex, &path).await
}

#[derive(Deserialize)]
struct SelectArtwork {
    /// The `key` of an entry from the artwork list.
    key: String,
}

#[put("/{id}/artwork/{kind}")]
async fn select_artwork(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Json<SelectArtwork>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let (id, kind) = path.into_inner();
    let id = plex_id(&id)?;
    let (_, select, lock) = artwork_paths(&kind)?;
    if body.key.is_empty() || body.key.len() > 2048 || body.key.chars().any(char::is_control) {
        return Err(Error::BadRequest("Invalid artwork key".to_string()));
    }
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/{select}"),
        &[("url", &body.key)],
        None,
    )
    .await?;
    lock_artwork(&plex, id, lock).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
struct ArtworkFromUrl {
    url: String,
}

/// Have Plex download artwork from a web address and select it.
#[post("/{id}/artwork/{kind}/url")]
async fn artwork_from_url(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Json<ArtworkFromUrl>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let (id, kind) = path.into_inner();
    let id = plex_id(&id)?;
    let (list, _, lock) = artwork_paths(&kind)?;
    let url = reqwest::Url::parse(body.url.trim())
        .map_err(|_| Error::BadRequest("Enter a full web address".to_string()))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(Error::BadRequest(
            "Only http and https addresses are supported".to_string(),
        ));
    }
    plex.send_admin(
        Method::POST,
        &format!("/library/metadata/{id}/{list}"),
        &[("url", url.as_str())],
        None,
    )
    .await?;
    lock_artwork(&plex, id, lock).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Upload an image (or, for themes, an audio file) as the request body.
/// Plex selects the uploaded file.
#[post("/{id}/artwork/{kind}/upload")]
async fn upload_artwork(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Bytes,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let (id, kind) = path.into_inner();
    let id = plex_id(&id)?;
    let (list, _, lock) = artwork_paths(&kind)?;
    let content_type = req
        .headers()
        .get("Content-Type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let expected = if kind == "theme" { "audio/" } else { "image/" };
    if !content_type.starts_with(expected) {
        return Err(Error::BadRequest(format!(
            "Upload a file of type {expected}*"
        )));
    }
    if body.is_empty() {
        return Err(Error::BadRequest("The file is empty".to_string()));
    }
    plex.send_admin(
        Method::POST,
        &format!("/library/metadata/{id}/{list}"),
        &[],
        Some((body.to_vec(), content_type)),
    )
    .await?;
    lock_artwork(&plex, id, lock).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    // One scope: actix does not fall through to a second "/metadata" scope.
    let scope = super::subtitles::register(super::maintenance::register_items(
        super::matching::register(web::scope("/metadata")),
    ));
    cfg.service(
        scope
            .app_data(web::PayloadConfig::new(MAX_UPLOAD_BYTES))
            .service(preview_artwork)
            .service(list_artwork)
            .service(select_artwork)
            .service(artwork_from_url)
            .service(upload_artwork)
            .service(edit_metadata),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn edit(
        fields: &[(&str, &str)],
        tags: &[(&str, &[&str])],
        locks: &[(&str, bool)],
    ) -> EditMetadata {
        EditMetadata {
            fields: fields
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            tags: tags
                .iter()
                .map(|(k, v)| (k.to_string(), v.iter().map(|s| s.to_string()).collect()))
                .collect(),
            locks: locks.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
        }
    }

    #[test]
    fn artwork_keys_are_limited_to_the_item_and_known_schemes() {
        assert!(is_artwork_key(
            "55",
            "/library/metadata/55/file?url=upload%3A%2F%2Fposters%2Fabc"
        ));
        assert!(is_artwork_key(
            "55",
            "https://image.tmdb.org/t/p/original/a.jpg"
        ));
        assert!(is_artwork_key(
            "55",
            "metadata://posters/com.plexapp.agents.imdb_abc"
        ));
        assert!(!is_artwork_key("55", "/library/metadata/56/file?url=x"));
        assert!(!is_artwork_key("55", "/:/prefs"));
        assert!(is_artwork_key("55", "/library/collections/55/composite/1700000000"));
        assert!(!is_artwork_key("55", "/library/collections/56/composite/1"));
        assert!(!is_artwork_key("55", "file:///etc/passwd"));
        assert!(!is_artwork_key("55", ""));
    }

    #[test]
    fn tags_are_diffed_against_the_item() {
        let item = json!({ "Genre": [{ "tag": "Drama" }, { "tag": "Comedy" }] });
        let query = build_edit_query(
            &item,
            &edit(
                &[],
                &[("genre", &["drama", "Thriller", "thriller", " "])],
                &[],
            ),
        )
        .unwrap();
        assert_eq!(
            query,
            vec![
                ("genre[0].tag.tag".to_string(), "Thriller".to_string()),
                ("genre[].tag.tag-".to_string(), "Comedy".to_string()),
            ]
        );
    }

    #[test]
    fn text_fields_and_locks_build_plex_params() {
        let query = build_edit_query(
            &json!({}),
            &edit(
                &[("title", "New"), ("summary", "")],
                &[],
                &[("title", true), ("genre", false)],
            ),
        )
        .unwrap();
        assert!(query.contains(&("title.value".to_string(), "New".to_string())));
        assert!(query.contains(&("summary.value".to_string(), String::new())));
        assert!(query.contains(&("title.locked".to_string(), "1".to_string())));
        assert!(query.contains(&("genre.locked".to_string(), "0".to_string())));
    }

    #[test]
    fn unknown_fields_and_bad_values_are_rejected() {
        let item = json!({});
        assert!(build_edit_query(&item, &edit(&[("X-Plex-Token", "x")], &[], &[])).is_err());
        assert!(build_edit_query(&item, &edit(&[], &[("Genre", &["a"])], &[])).is_err());
        assert!(build_edit_query(&item, &edit(&[], &[], &[("ratingKey", true)])).is_err());
        assert!(
            build_edit_query(
                &item,
                &edit(&[("originallyAvailableAt", "2020-13-40")], &[], &[])
            )
            .is_err()
        );
        assert!(build_edit_query(&item, &edit(&[("year", "soon")], &[], &[])).is_err());
        assert!(build_edit_query(&item, &EditMetadata::default()).is_err());
    }
}
