use actix_web::{get, web, HttpRequest, HttpResponse, Responder};
use rand::seq::SliceRandom;
use serde::Deserialize;
use crate::http_error::Result;
use crate::plex::client::PlexClient;

/// The signed-in user's Plex token. Every route here uses it, never the
/// owner's, so people only see the libraries and watched state that are theirs.
fn user_token(req: &HttpRequest) -> String {
    PlexClient::user_token_from_request(req).unwrap_or_default()
}

#[get("")]
async fn list_libraries(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
) -> Result<impl Responder> {
    let body = plex
        .get_json_as_user("/library/sections", &user_token(&req), &[])
        .await?;
    let libraries: Vec<&serde_json::Value> = body["MediaContainer"]["Directory"]
        .as_array()
        .map(|d| d.iter().filter(|s| is_video_library(s)).collect())
        .unwrap_or_default();
    Ok(HttpResponse::Ok().json(libraries))
}

/// The keys of the user's movie and show libraries.
pub(crate) async fn video_section_keys(plex: &PlexClient, token: &str) -> Result<std::collections::HashSet<String>> {
    let body = plex.get_json_as_user("/library/sections", token, &[]).await?;
    Ok(body["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| is_video_library(s))
        .filter_map(|s| match &s["key"] {
            serde_json::Value::String(k) => Some(k.clone()),
            serde_json::Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .collect())
}

/// Keeps the movies, shows, seasons and episodes of `sections`, dropping
/// music, photos and home videos from Plex's server-wide lists.
pub(crate) fn only_video_items(items: &serde_json::Value, sections: &std::collections::HashSet<String>) -> Vec<serde_json::Value> {
    items
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| matches!(m["type"].as_str(), Some("movie" | "show" | "season" | "episode")))
        .filter(|m| match &m["librarySectionID"] {
            serde_json::Value::String(k) => sections.contains(k),
            serde_json::Value::Number(n) => sections.contains(&n.to_string()),
            _ => true,
        })
        .cloned()
        .collect()
}

/// Playarr is for movies and TV shows: music, photo and home video ("Other
/// Videos", a movie or show library without a metadata agent) libraries are
/// left out.
pub(crate) fn is_video_library(section: &serde_json::Value) -> bool {
    let kind = section["type"].as_str().unwrap_or_default();
    let agent = section["agent"].as_str().unwrap_or_default();
    matches!(kind, "movie" | "show")
        && !matches!(agent, "com.plexapp.agents.none" | "tv.plex.agents.none")
}

#[derive(Deserialize)]
struct LibraryItemsQuery {
    start: Option<u32>,
    size: Option<u32>,
    sort: Option<String>,
}

#[get("/{key}/items")]
async fn library_items(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<LibraryItemsQuery>,
) -> Result<impl Responder> {
    let key = super::plex_id(&path)?.to_string();
    let start = query.start.unwrap_or(0).to_string();
    let size = query.size.unwrap_or(50).to_string();

    let mut params = vec![
        ("X-Plex-Container-Start", start.as_str()),
        ("X-Plex-Container-Size", size.as_str()),
    ];
    if let Some(ref sort) = query.sort {
        params.push(("sort", sort.as_str()));
    }

    let body = plex
        .get_json_as_user(&format!("/library/sections/{key}/all"), &user_token(&req), &params)
        .await?;

    let container = &body["MediaContainer"];
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "items": container["Metadata"],
        "totalSize": container["totalSize"],
        "offset": container["offset"],
        "size": container["size"]
    })))
}

#[get("/{key}/recent")]
async fn library_recent(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let key = super::plex_id(&path)?.to_string();
    let body = plex
        .get_json_as_user(
            &format!("/library/sections/{key}/recentlyAdded"),
            &user_token(&req),
            &[("X-Plex-Container-Size", "20")],
        )
        .await?;
    Ok(HttpResponse::Ok().json(&body["MediaContainer"]["Metadata"]))
}

#[get("/{key}/genres")]
async fn library_genres(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let key = super::plex_id(&path)?.to_string();
    let body = plex
        .get_json_as_user(&format!("/library/sections/{key}/genre"), &user_token(&req), &[])
        .await?;
    Ok(HttpResponse::Ok().json(&body["MediaContainer"]["Directory"]))
}

#[derive(Deserialize)]
struct ByGenreQuery {
    genres: String,
    size: Option<u32>,
}

/// Return items for multiple genres in a single request.
/// Query: `?genres=Action,Comedy,Drama&size=20`
#[get("/{key}/by-genre")]
async fn library_by_genre(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<ByGenreQuery>,
) -> Result<impl Responder> {
    let key = super::plex_id(&path)?.to_string();
    let size = query.size.unwrap_or(20).min(50) as usize;
    // Fetch extra items so we can shuffle and still return enough variety
    let fetch_size = (size * 3).min(150).to_string();
    let genre_names: Vec<&str> = query.genres.split(',').take(4).collect();

    let token = user_token(&req);
    let futures: Vec<_> = genre_names.iter().map(|genre| {
        let plex = plex.clone();
        let key = key.clone();
        let fetch_size = fetch_size.clone();
        let genre = genre.to_string();
        let token = token.clone();
        async move {
            let fetched = plex
                .get_json_as_user(
                    &format!("/library/sections/{key}/all"),
                    &token,
                    &[
                        ("genre", genre.as_str()),
                        ("sort", "addedAt:desc"),
                        ("X-Plex-Container-Size", &fetch_size),
                    ],
                )
                .await;
            match fetched {
                Ok(body) => {
                    let items = &body["MediaContainer"]["Metadata"];
                    if let Some(arr) = items.as_array() {
                        let mut shuffled = arr.clone();
                        shuffled.shuffle(&mut rand::rng());
                        shuffled.truncate(size);
                        Some(serde_json::json!({
                            "genre": genre,
                            "items": shuffled
                        }))
                    } else {
                        None
                    }
                }
                Err(_) => None,
            }
        }
    }).collect();

    let results = futures_util::future::join_all(futures).await;
    let groups: Vec<_> = results.into_iter().flatten().collect();

    Ok(HttpResponse::Ok().json(groups))
}

#[get("/{key}/collections")]
async fn library_collections(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let key = super::plex_id(&path)?.to_string();
    let body = plex
        .get_json_as_user(&format!("/library/sections/{key}/collections"), &user_token(&req), &[])
        .await?;
    let items = &body["MediaContainer"]["Metadata"];
    if items.is_null() {
        Ok(HttpResponse::Ok().json(serde_json::json!([])))
    } else {
        Ok(HttpResponse::Ok().json(items))
    }
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        super::browse::register(super::smart::register_libraries(super::maintenance::register_libraries(web::scope("/libraries"))))
            .service(list_libraries)
            .service(library_items)
            .service(library_recent)
            .service(library_genres)
            .service(library_by_genre)
            .service(library_collections),
    );
}
