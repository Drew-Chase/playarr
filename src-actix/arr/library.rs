//! What Sonarr and Radarr hold: the files of a series or movie, renaming
//! them, and changing many series or movies at once.

use actix_web::{HttpRequest, HttpResponse, guard, web};
use log::info;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::{Arr, forward};
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

/// The most files, series or movies one request may change.
const MAX_IDS: usize = 5000;

fn check_ids(ids: &[u64], what: &str) -> Result<()> {
    if ids.is_empty() || ids.len() > MAX_IDS {
        return Err(Error::BadRequest(format!(
            "Choose between 1 and {MAX_IDS} {what}"
        )));
    }
    Ok(())
}

/* Files ─────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OfMedia {
    media_id: u64,
}

/// The files of a series or movie. Shows paths on the server.
async fn list_files<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    query: web::Query<OfMedia>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(
        arr.request(Method::GET, C::FILE)
            .query(&[(C::IMPORT_MEDIA_PARAM, query.media_id)]),
    )
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditFiles {
    ids: Vec<u64>,
    quality: Option<Value>,
    languages: Option<Vec<Value>>,
    release_group: Option<String>,
}

/// Correct what the arr believes about some files; they aren't touched.
/// Whatever is left out stays as it is.
async fn edit_files<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<EditFiles>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let edit = body.into_inner();
    check_ids(&edit.ids, "files")?;
    let mut out = Map::new();
    if let Some(quality) = edit.quality {
        if !quality["quality"]["id"].is_u64() {
            return Err(Error::BadRequest("Unknown quality".to_string()));
        }
        out.insert("quality".into(), quality);
    }
    if let Some(languages) = edit.languages {
        if languages.is_empty() || languages.iter().any(|l| !l["id"].is_i64()) {
            return Err(Error::BadRequest("Choose at least one language".into()));
        }
        out.insert("languages".into(), languages.into());
    }
    if let Some(group) = edit.release_group {
        out.insert("releaseGroup".into(), group.trim().into());
    }
    if out.is_empty() {
        return Err(Error::BadRequest("Nothing to change".to_string()));
    }
    out.insert(C::FILE_IDS.into(), edit.ids.into());
    forward::<C>(
        arr.request(Method::PUT, &format!("{}/editor", C::FILE))
            .json(&out),
    )
    .await
}

#[derive(Deserialize)]
struct Ids {
    ids: Vec<u64>,
}

/// Delete files from disk (into the arr's recycle bin, when it has one).
async fn delete_files<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<Ids>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    check_ids(&body.ids, "files")?;
    info!("{}: deleting {} file(s)", C::NAME, body.ids.len());
    forward::<C>(
        arr.request(Method::DELETE, &format!("{}/bulk", C::FILE))
            .json(&json!({ C::FILE_IDS: body.ids })),
    )
    .await
}

/// The languages files can be marked with.
async fn languages<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/language")).await
}

/* Renaming ──────────────────────────────────────────────────────────────── */

/// Files whose names differ from the naming settings, with their new names.
async fn rename_preview<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    query: web::Query<OfMedia>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(
        arr.request(Method::GET, "/rename")
            .query(&[(C::IMPORT_MEDIA_PARAM, query.media_id)]),
    )
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rename {
    media_id: u64,
    files: Vec<u64>,
}

/// Rename the chosen files; the arr does it in the background.
async fn rename<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<Rename>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    check_ids(&body.files, "files")?;
    forward::<C>(arr.request(Method::POST, "/command").json(&json!({
        "name": "RenameFiles",
        C::IMPORT_MEDIA_PARAM: body.media_id,
        "files": body.files,
    })))
    .await
}

/// What names the given naming settings would make, before saving them.
async fn naming_examples<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<Map<String, Value>>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    // A preview, not a change worth a line in the audit log
    crate::users::mark_logged(&req);
    let params: Vec<(&String, String)> = body
        .iter()
        .filter_map(|(key, value)| {
            Some((
                key,
                match value {
                    Value::String(s) => s.clone(),
                    Value::Bool(_) | Value::Number(_) => value.to_string(),
                    _ => return None,
                },
            ))
        })
        .collect();
    forward::<C>(
        arr.request(Method::GET, "/config/naming/examples")
            .query(&params),
    )
    .await
}

/* Many at once ──────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditMany {
    ids: Vec<u64>,
    monitored: Option<bool>,
    quality_profile_id: Option<u64>,
    root_folder_path: Option<String>,
    /// Move the files along when the root folder changes.
    #[serde(default)]
    move_files: bool,
    tags: Option<Vec<u64>>,
    /// add, remove or replace.
    apply_tags: Option<String>,
    // Sonarr only
    series_type: Option<String>,
    season_folder: Option<bool>,
    monitor_new_items: Option<String>,
    // Radarr only
    minimum_availability: Option<String>,
}

impl EditMany {
    fn body<C: Arr>(self) -> Result<Value> {
        check_ids(&self.ids, "titles")?;
        let mut out = Map::new();
        let mut put = |key: &str, value: Option<Value>| {
            if let Some(value) = value {
                out.insert(key.to_string(), value);
            }
        };
        put("monitored", self.monitored.map(Into::into));
        put("qualityProfileId", self.quality_profile_id.map(Into::into));
        put("rootFolderPath", self.root_folder_path.map(Into::into));
        put("tags", self.tags.map(Into::into));
        if C::MEDIA == "/series" {
            put("seriesType", self.series_type.map(Into::into));
            put("seasonFolder", self.season_folder.map(Into::into));
            put("monitorNewItems", self.monitor_new_items.map(Into::into));
        } else {
            put(
                "minimumAvailability",
                self.minimum_availability.map(Into::into),
            );
        }
        if out.is_empty() {
            return Err(Error::BadRequest("Nothing to change".to_string()));
        }
        if out.contains_key("tags") {
            let how = self.apply_tags.as_deref().unwrap_or("add");
            if !matches!(how, "add" | "remove" | "replace") {
                return Err(Error::BadRequest(format!("Can't {how:?} tags")));
            }
            out.insert("applyTags".into(), how.into());
        }
        out.insert("moveFiles".into(), self.move_files.into());
        out.insert(C::HISTORY_MEDIA_PARAM.into(), self.ids.into());
        Ok(out.into())
    }
}

/// Change some settings of many series or movies.
async fn edit_many<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<EditMany>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let body = body.into_inner().body::<C>()?;
    forward::<C>(
        arr.request(Method::PUT, &format!("{}/editor", C::MEDIA))
            .json(&body),
    )
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteMany {
    ids: Vec<u64>,
    #[serde(default)]
    delete_files: bool,
    #[serde(default)]
    add_exclusion: bool,
}

async fn delete_many<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<DeleteMany>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    check_ids(&body.ids, "titles")?;
    info!(
        "{}: deleting {} title(s), {} their files",
        C::NAME,
        body.ids.len(),
        if body.delete_files { "with" } else { "keeping" }
    );
    forward::<C>(
        arr.request(Method::DELETE, &format!("{}/editor", C::MEDIA))
            .json(&json!({
                C::HISTORY_MEDIA_PARAM: body.ids,
                "deleteFiles": body.delete_files,
                C::EXCLUSION_PARAM: body.add_exclusion,
            })),
    )
    .await
}

/// Ways to choose which episodes to monitor.
const MONITOR: &[&str] = &[
    "all",
    "future",
    "missing",
    "existing",
    "pilot",
    "firstSeason",
    "lastSeason",
    "recent",
    "monitorSpecials",
    "unmonitorSpecials",
    "none",
];

#[derive(Deserialize)]
struct SeasonPass {
    series: Vec<PassSeries>,
    /// Choose episodes by one of `MONITOR`; without it the seasons given
    /// are switched.
    monitor: Option<String>,
}

#[derive(Deserialize, serde::Serialize)]
struct PassSeries {
    id: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    monitored: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    seasons: Vec<PassSeason>,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PassSeason {
    season_number: u32,
    monitored: bool,
}

/// Choose what is monitored across series and their seasons (Sonarr).
async fn season_pass<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<SeasonPass>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    if body.series.is_empty() || body.series.len() > MAX_IDS {
        return Err(Error::BadRequest("Choose at least one series".to_string()));
    }
    let mut out = json!({ "series": body.series });
    if let Some(monitor) = &body.monitor {
        if !MONITOR.contains(&monitor.as_str()) {
            return Err(Error::BadRequest(format!("Can't monitor {monitor:?}")));
        }
        out["monitoringOptions"] = json!({ "monitor": monitor });
    }
    forward::<C>(arr.request(Method::POST, "/seasonpass").json(&out)).await
}

/* Importing folders ─────────────────────────────────────────────────────── */

/// The most folders one import may add.
const MAX_IMPORT: usize = 500;

/// Root folders as the arr reports them, with hidden folders (`.Trash-1000`,
/// `.@__thumb`) taken out of each one's unmapped folders.
async fn roots_with_unmapped<C: Arr>(arr: &C) -> Result<Vec<Value>> {
    let roots = super::call::<C>(arr.request(Method::GET, "/rootfolder")).await?;
    let mut roots = match roots {
        Value::Array(roots) => roots,
        _ => Vec::new(),
    };
    for root in &mut roots {
        if let Some(Value::Array(folders)) = root.get_mut("unmappedFolders") {
            folders.retain(|f| {
                f.get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|name| !name.starts_with('.'))
            });
        }
    }
    Ok(roots)
}

/// Each root folder with the folders in it no series or movie uses yet.
async fn unmapped<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let roots = roots_with_unmapped::<C>(&arr).await?;
    Ok(HttpResponse::Ok().json(roots))
}

/// Add series or movies for folders already on disk. Each one must be a
/// folder the arr lists as unmapped, so nothing outside the root folders can
/// be pointed at.
async fn import_folders<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<Vec<Map<String, Value>>>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let items = body.into_inner();
    if items.is_empty() || items.len() > MAX_IMPORT {
        return Err(Error::BadRequest(format!(
            "Choose between 1 and {MAX_IMPORT} folders"
        )));
    }
    let roots = roots_with_unmapped::<C>(&arr).await?;
    let allowed: std::collections::HashSet<&str> = roots
        .iter()
        .filter_map(|r| r.get("unmappedFolders").and_then(Value::as_array))
        .flatten()
        .filter_map(|f| f.get("path").and_then(Value::as_str))
        .collect();
    for item in &items {
        let path = item.get("path").and_then(Value::as_str).unwrap_or_default();
        if !allowed.contains(path) {
            return Err(Error::BadRequest(format!(
                "{path:?} isn't an unmapped folder in a root folder"
            )));
        }
        if !item.get("qualityProfileId").is_some_and(Value::is_u64) {
            return Err(Error::BadRequest(format!(
                "{path:?} needs a quality profile"
            )));
        }
    }
    info!("{}: importing {} existing folder(s)", C::NAME, items.len());
    forward::<C>(
        arr.request(Method::POST, &format!("{}/import", C::MEDIA))
            .json(&items),
    )
    .await
}

pub fn configure<C: Arr>(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/files")
            .route(web::get().to(list_files::<C>))
            .route(web::put().to(edit_files::<C>))
            .route(web::delete().to(delete_files::<C>)),
    )
    .service(
        web::resource("/language")
            .guard(guard::Get())
            .to(languages::<C>),
    )
    .service(
        web::resource("/rename")
            .route(web::get().to(rename_preview::<C>))
            .route(web::post().to(rename::<C>)),
    )
    .service(
        web::resource("/naming/examples")
            .guard(guard::Post())
            .to(naming_examples::<C>),
    )
    .service(
        web::resource("/import")
            .route(web::get().to(unmapped::<C>))
            .route(web::post().to(import_folders::<C>)),
    )
    .service(
        web::resource("/editor")
            .route(web::put().to(edit_many::<C>))
            .route(web::delete().to(delete_many::<C>)),
    );
    if C::MEDIA == "/series" {
        cfg.service(
            web::resource("/seasonpass")
                .guard(guard::Post())
                .to(season_pass::<C>),
        );
    }
}
