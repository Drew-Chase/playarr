use actix_web::{get, web, HttpRequest, HttpResponse, Responder};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use crate::http_error::Result;
use crate::plex::client::PlexClient;

fn user_token(req: &HttpRequest) -> String {
    PlexClient::user_token_from_request(req).unwrap_or_default()
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    /// Only this library.
    section: Option<String>,
}

/// The hubs search shows: titles, people, genres, collections and playlists.
const HUBS: &[&str] = &["movie", "show", "episode", "collection", "playlist", "actor", "director", "genre"];

fn in_sections(v: &Value, sections: &HashSet<String>) -> bool {
    match &v["librarySectionID"] {
        Value::String(k) => sections.contains(k),
        Value::Number(n) => sections.contains(&n.to_string()),
        _ => true,
    }
}

/// One search hub, keeping only what comes from movie and show libraries.
fn video_hub(hub: &Value, sections: &HashSet<String>, all_libraries: bool) -> Option<Value> {
    let kind = hub["type"].as_str()?;
    if !HUBS.contains(&kind) {
        return None;
    }
    let mut hub = hub.clone();
    let keep = |list: &Value, f: &dyn Fn(&Value) -> bool| -> Value {
        list.as_array().into_iter().flatten().filter(|v| f(v)).cloned().collect::<Vec<_>>().into()
    };
    match kind {
        "movie" | "show" | "episode" => {
            hub["Metadata"] = super::libraries::only_video_items(&hub["Metadata"], sections).into();
        }
        "collection" => {
            hub["Metadata"] = keep(&hub["Metadata"], &|m| m["type"] == "collection" && in_sections(m, sections));
        }
        // Playlists belong to no library, so a search of one library leaves them out.
        "playlist" if !all_libraries => hub["Metadata"] = json!([]),
        "playlist" => {
            hub["Metadata"] = keep(&hub["Metadata"], &|m| m["playlistType"] == "video");
        }
        // People and genres are tags, listed as directories of their library.
        _ => {
            hub["Directory"] = keep(&hub["Directory"], &|d| in_sections(d, sections));
        }
    }
    let empty = |k: &str| hub[k].as_array().is_none_or(|a| a.is_empty());
    (!(empty("Metadata") && empty("Directory"))).then_some(hub)
}

#[get("")]
async fn search(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<SearchQuery>,
) -> Result<impl Responder> {
    let token = user_token(&req);
    let mut params = vec![
        ("query", query.q.as_str()),
        ("limit", "20"),
        ("includeCollections", "1"),
        // Lets the client match results to TMDB titles
        ("includeGuids", "1"),
    ];
    // Plex's search has no library filter, so one is applied to what it finds.
    let section = query.section.as_deref().map(super::plex_id).transpose()?;
    let (body, mut sections) = futures_util::try_join!(
        plex.get_json_as_user("/hubs/search", &token, &params),
        super::libraries::video_section_keys(&plex, &token),
    )?;
    if let Some(section) = section {
        sections.retain(|k| k == section);
    }
    // Nothing from music, photo or home video libraries.
    let hubs: Vec<Value> = body["MediaContainer"]["Hub"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|h| video_hub(h, &sections, section.is_none()))
        .collect();
    Ok(HttpResponse::Ok().json(hubs))
}

#[derive(Deserialize)]
struct ByTmdbQuery {
    tmdb_id: u64,
    /// `movie` or `tv`
    #[serde(rename = "type")]
    media_type: String,
    title: String,
}

/// Finds the Plex item for a TMDB title by searching its name and matching
/// the item's TMDB guid. Responds `{"ratingKey": null}` when Plex doesn't have it.
#[get("/by-tmdb")]
async fn by_tmdb(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<ByTmdbQuery>,
) -> Result<impl Responder> {
    let plex_type = match query.media_type.as_str() {
        "movie" => "movie",
        "tv" => "show",
        _ => return Ok(HttpResponse::BadRequest().json(json!({ "error": "type must be movie or tv" }))),
    };
    let rating_key = find_by_tmdb(&plex, &user_token(&req), plex_type, query.tmdb_id, &query.title).await?;
    Ok(HttpResponse::Ok().json(json!({ "ratingKey": rating_key })))
}

/// The rating key of a TMDB title in Plex (`plex_type` is `movie` or `show`),
/// as the owner of `token` sees the libraries.
pub async fn find_by_tmdb(
    plex: &PlexClient,
    token: &str,
    plex_type: &str,
    tmdb_id: u64,
    title: &str,
) -> Result<Option<String>> {
    let wanted_guid = format!("tmdb://{tmdb_id}");
    let body = plex
        .get_json_as_user(
            "/hubs/search",
            token,
            &[("query", title), ("limit", "30"), ("includeGuids", "1")],
        )
        .await?;

    Ok(body["MediaContainer"]["Hub"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|hub| hub["Metadata"].as_array())
        .flatten()
        .find(|item| {
            item["type"].as_str() == Some(plex_type)
                && item["Guid"]
                    .as_array()
                    .is_some_and(|guids| guids.iter().any(|g| g["id"].as_str() == Some(wanted_guid.as_str())))
        })
        .and_then(|item| item["ratingKey"].as_str())
        .map(str::to_owned))
}

/// Every TMDB id in the movie and show libraries, mapped to its Plex rating
/// key: `{"movie": {"603": "1234"}, "tv": {...}}`. Lets a page mark many
/// TMDB titles as in-library with one request.
#[get("/library-tmdb")]
async fn library_tmdb(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    let token = user_token(&req);
    let sections = plex.get_json_as_user("/library/sections", &token, &[]).await?;
    let wanted: Vec<(String, &'static str)> = sections["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|dir| super::libraries::is_video_library(dir))
        .filter_map(|dir| {
            let kind = match dir["type"].as_str()? {
                "movie" => "movie",
                "show" => "tv",
                _ => return None,
            };
            Some((dir["key"].as_str()?.to_owned(), kind))
        })
        .collect();

    let fetches = wanted.into_iter().map(|(key, kind)| {
        let plex = plex.clone();
        let token = token.clone();
        async move {
            let body = plex
                .get_json_as_user(&format!("/library/sections/{key}/all"), &token, &[("includeGuids", "1")])
                .await
                .ok()?;
            Some((kind, body))
        }
    });

    let mut movie = serde_json::Map::new();
    let mut tv = serde_json::Map::new();
    for (kind, body) in futures_util::future::join_all(fetches)
        .await
        .into_iter()
        .flatten()
    {
        let target = if kind == "movie" { &mut movie } else { &mut tv };
        for item in body["MediaContainer"]["Metadata"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let Some(rating_key) = item["ratingKey"].as_str() else {
                continue;
            };
            let tmdb = item["Guid"]
                .as_array()
                .into_iter()
                .flatten()
                .find_map(|g| g["id"].as_str()?.strip_prefix("tmdb://").map(str::to_owned));
            if let Some(tmdb) = tmdb {
                target.insert(tmdb, json!(rating_key));
            }
        }
    }

    Ok(HttpResponse::Ok().json(json!({ "movie": movie, "tv": tv })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/search")
            .service(search)
            .service(by_tmdb)
            .service(library_tmdb),
    );
}
