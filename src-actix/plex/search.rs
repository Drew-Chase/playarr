use actix_web::{get, web, HttpResponse, Responder};
use serde::Deserialize;
use serde_json::json;
use crate::http_error::Result;
use crate::plex::client::PlexClient;

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

#[get("")]
async fn search(
    plex: web::Data<PlexClient>,
    query: web::Query<SearchQuery>,
) -> Result<impl Responder> {
    let req = plex
        .get("/hubs/search")?
        .query(&[
            ("query", query.q.as_str()),
            ("limit", "20"),
            ("includeCollections", "1"),
            // Lets the client match results to TMDB titles
            ("includeGuids", "1"),
        ]);
    let body = plex.send_json(req).await?;
    Ok(HttpResponse::Ok().json(&body["MediaContainer"]["Hub"]))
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
    plex: web::Data<PlexClient>,
    query: web::Query<ByTmdbQuery>,
) -> Result<impl Responder> {
    let plex_type = match query.media_type.as_str() {
        "movie" => "movie",
        "tv" => "show",
        _ => return Ok(HttpResponse::BadRequest().json(json!({ "error": "type must be movie or tv" }))),
    };
    let wanted_guid = format!("tmdb://{}", query.tmdb_id);

    let req = plex
        .get("/hubs/search")?
        .query(&[
            ("query", query.title.as_str()),
            ("limit", "30"),
            ("includeGuids", "1"),
        ]);
    let body = plex.send_json(req).await?;

    let rating_key = body["MediaContainer"]["Hub"]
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
        .map(str::to_owned);

    Ok(HttpResponse::Ok().json(json!({ "ratingKey": rating_key })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::scope("/search").service(search).service(by_tmdb));
}
