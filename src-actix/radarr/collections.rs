//! Radarr's TMDB collections: browse them with which movies are in the
//! library and downloaded, monitor one so Radarr adds all of its movies, and
//! search for the ones in the library that have no file yet.
//!
//! Every route needs `arr.manage`: monitoring a collection adds movies
//! without a request.

use std::collections::HashMap;

use actix_web::{HttpRequest, HttpResponse, guard, web};
use log::info;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::arr::{call, forward};
use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::users::{Permission, require};

/// Radarr's minimum availability values.
const AVAILABILITY: [&str; 3] = ["announced", "inCinemas", "released"];

/// A TMDB image at a size fit for a card, instead of the original.
fn poster(images: &Value) -> Option<String> {
    images.as_array()?.iter().find_map(|i| {
        (i["coverType"] == "poster")
            .then(|| i["remoteUrl"].as_str())
            .flatten()
            .map(|u| u.replace("/t/p/original/", "/t/p/w342/"))
    })
}

/// What Playarr needs of one movie in the library.
struct InLibrary {
    id: u64,
    has_file: bool,
    monitored: bool,
}

async fn library(radarr: &RadarrClient) -> Result<HashMap<u64, InLibrary>> {
    let movies = call::<RadarrClient>(radarr.request(Method::GET, "/movie")).await?;
    Ok(movies
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|m| {
                    Some((
                        m["tmdbId"].as_u64()?,
                        InLibrary {
                            id: m["id"].as_u64()?,
                            has_file: m["hasFile"].as_bool().unwrap_or(false),
                            monitored: m["monitored"].as_bool().unwrap_or(false),
                        },
                    ))
                })
                .collect()
        })
        .unwrap_or_default())
}

/// A collection with its settings and, for each movie, whether it is in the
/// library (`movieId`), downloaded or excluded from lists.
fn shape(c: &Value, library: &HashMap<u64, InLibrary>) -> Value {
    let movies: Vec<Value> = c["movies"]
        .as_array()
        .map(|list| {
            list.iter()
                .map(|m| {
                    let have = m["tmdbId"].as_u64().and_then(|id| library.get(&id));
                    json!({
                        "tmdbId": m["tmdbId"],
                        "title": m["title"],
                        "year": m["year"],
                        "runtime": m["runtime"],
                        "poster": poster(&m["images"]),
                        "isExcluded": m["isExcluded"].as_bool().unwrap_or(false),
                        "movieId": have.map(|h| h.id),
                        "hasFile": have.is_some_and(|h| h.has_file),
                        "monitored": have.is_some_and(|h| h.monitored),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "id": c["id"],
        "title": c["title"],
        "tmdbId": c["tmdbId"],
        "overview": c["overview"],
        "poster": poster(&c["images"]),
        "monitored": c["monitored"],
        "rootFolderPath": c["rootFolderPath"],
        "qualityProfileId": c["qualityProfileId"],
        "minimumAvailability": c["minimumAvailability"],
        "searchOnAdd": c["searchOnAdd"],
        "movies": movies,
    })
}

/// Every collection of the movies Radarr knows.
async fn list(req: HttpRequest, radarr: web::Data<RadarrClient>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let (collections, library) = tokio::try_join!(
        call::<RadarrClient>(radarr.request(Method::GET, "/collection")),
        library(&radarr)
    )?;
    let shaped: Vec<Value> = collections
        .as_array()
        .map(|list| list.iter().map(|c| shape(c, &library)).collect())
        .unwrap_or_default();
    Ok(HttpResponse::Ok().json(shaped))
}

/// The collection settings that may be changed.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    monitored: Option<bool>,
    quality_profile_id: Option<u64>,
    root_folder_path: Option<String>,
    minimum_availability: Option<String>,
    search_on_add: Option<bool>,
}

/// Change a collection's settings. Turning monitoring on has Radarr add the
/// missing movies now rather than at its next collection refresh.
async fn update(
    req: HttpRequest,
    radarr: web::Data<RadarrClient>,
    id: web::Path<u64>,
    body: web::Json<Change>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let id = id.into_inner();
    let change = body.into_inner();
    if let Some(a) = &change.minimum_availability
        && !AVAILABILITY.contains(&a.as_str())
    {
        return Err(Error::BadRequest(format!(
            "minimumAvailability must be one of {}",
            AVAILABILITY.join(", ")
        )));
    }
    let path = format!("/collection/{id}");
    let mut collection = call::<RadarrClient>(radarr.request(Method::GET, &path)).await?;
    let Some(fields) = collection.as_object_mut() else {
        return Err(Error::NotFound(format!("Radarr has no collection {id}")));
    };
    let was_monitored = fields.get("monitored").and_then(Value::as_bool) == Some(true);
    let mut set = |key: &str, value: Option<Value>| {
        if let Some(v) = value {
            fields.insert(key.to_string(), v);
        }
    };
    set("monitored", change.monitored.map(Value::from));
    set(
        "qualityProfileId",
        change.quality_profile_id.map(Value::from),
    );
    set("rootFolderPath", change.root_folder_path.map(Value::from));
    set(
        "minimumAvailability",
        change.minimum_availability.map(Value::from),
    );
    set("searchOnAdd", change.search_on_add.map(Value::from));
    // Radarr answers with the movies too; they aren't sent back.
    fields.remove("movies");
    let saved = call::<RadarrClient>(radarr.request(Method::PUT, &path).json(&collection)).await?;
    if change.monitored == Some(true) && !was_monitored {
        info!("Radarr: monitoring collection {id}, adding its movies");
        refresh(&radarr, Some(id)).await?;
    }
    Ok(HttpResponse::Ok().json(saved))
}

async fn refresh(radarr: &RadarrClient, id: Option<u64>) -> Result<Value> {
    let mut body = Map::new();
    body.insert("name".into(), "RefreshCollections".into());
    if let Some(id) = id {
        body.insert("collectionIds".into(), json!([id]));
    }
    call::<RadarrClient>(radarr.request(Method::POST, "/command").json(&body)).await
}

/// Look every collection up on TMDB again and add the movies of monitored
/// ones.
async fn refresh_all(req: HttpRequest, radarr: web::Data<RadarrClient>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    Ok(HttpResponse::Ok().json(refresh(&radarr, None).await?))
}

/// Search for the collection's movies that are in the library and
/// monitored but not downloaded.
async fn search(
    req: HttpRequest,
    radarr: web::Data<RadarrClient>,
    id: web::Path<u64>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let id = id.into_inner();
    let (collection, library) = tokio::try_join!(
        call::<RadarrClient>(radarr.request(Method::GET, &format!("/collection/{id}"))),
        library(&radarr)
    )?;
    let ids: Vec<u64> = collection["movies"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|m| library.get(&m["tmdbId"].as_u64()?))
                .filter(|m| m.monitored && !m.has_file)
                .map(|m| m.id)
                .collect()
        })
        .unwrap_or_default();
    if ids.is_empty() {
        return Err(Error::BadRequest(
            "No monitored movie of this collection is missing its file".into(),
        ));
    }
    info!("Radarr: searching {} movies of collection {id}", ids.len());
    forward::<RadarrClient>(
        radarr
            .request(Method::POST, "/command")
            .json(&json!({ "name": "MoviesSearch", "movieIds": ids })),
    )
    .await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::resource("/collections").guard(guard::Get()).to(list))
        .service(
            web::resource("/collections/refresh")
                .guard(guard::Post())
                .to(refresh_all),
        )
        .service(
            web::resource("/collections/{id}")
                .guard(guard::Put())
                .to(update),
        )
        .service(
            web::resource("/collections/{id}/search")
                .guard(guard::Post())
                .to(search),
        );
}
