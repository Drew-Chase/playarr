use crate::http_error::Result;
use crate::plex::client::PlexClient;
use actix_web::{delete, get, web, HttpRequest, HttpResponse, Responder};
use chrono::Utc;
use super::libraries::{is_video_library, only_video_items, video_section_keys};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Deserialize)]
struct RecommendationParams {
    count: Option<u32>,
    limit: Option<u32>,
}

#[get("/continue-watching")]
async fn continue_watching(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
) -> Result<impl Responder> {
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let (body, sections) = futures_util::try_join!(
        plex.get_json_as_user(
            "/hubs/continueWatching",
            &user_token,
            &[("X-Plex-Container-Size", "20")],
        ),
        video_section_keys(&plex, &user_token),
    )?;
    let first = body["MediaContainer"]["Hub"].as_array().and_then(|a| a.first()).map(|h| &h["Metadata"]);
    Ok(HttpResponse::Ok().json(first.map(|m| only_video_items(m, &sections)).unwrap_or_default()))
}

/// Take a title off the signed-in user's Continue Watching. It stays watched or
/// part-watched; Plex brings it back when they play it again.
#[delete("/continue-watching/{id}")]
async fn remove_from_continue_watching(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    plex.send_as_user_method(
        reqwest::Method::PUT,
        "/actions/removeFromContinueWatching",
        &user_token,
        &[("ratingKey", id)],
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// A server-wide Plex list, without music, photos and home videos.
async fn video_list(req: &HttpRequest, plex: &PlexClient, path: &str) -> Result<HttpResponse> {
    let user_token = PlexClient::user_token_from_request(req).unwrap_or_default();
    let (body, sections) = futures_util::try_join!(
        plex.get_json_as_user(path, &user_token, &[("X-Plex-Container-Size", "20")]),
        video_section_keys(plex, &user_token),
    )?;
    Ok(HttpResponse::Ok().json(only_video_items(&body["MediaContainer"]["Metadata"], &sections)))
}

#[get("/on-deck")]
async fn on_deck(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    video_list(&req, &plex, "/library/onDeck").await
}

#[get("/recently-added")]
async fn recently_added(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    video_list(&req, &plex, "/library/recentlyAdded").await
}

#[get("/recently-aired")]
async fn recently_aired(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();

    let sections_body = plex
        .get_json_as_user("/library/sections", &user_token, &[])
        .await?;

    let show_section_keys: Vec<String> = sections_body["MediaContainer"]["Directory"]
        .as_array()
        .unwrap_or(&Vec::new())
        .iter()
        .filter(|s| s["type"].as_str() == Some("show") && is_video_library(s))
        .filter_map(|s| s["key"].as_str().map(|k| k.to_string()))
        .collect();

    if show_section_keys.is_empty() {
        return Ok(HttpResponse::Ok().json(serde_json::json!([])));
    }

    let cutoff = (Utc::now() - chrono::Duration::days(30))
        .format("%Y-%m-%d")
        .to_string();

    let futures: Vec<_> = show_section_keys
        .iter()
        .map(|key| {
            let plex = plex.clone();
            let user_token = user_token.clone();
            let path = format!("/library/sections/{}/all", key);
            let cutoff = cutoff.clone();
            async move {
                plex.get_json_as_user(
                    &path,
                    &user_token,
                    &[
                        ("type", "4"),
                        ("sort", "originallyAvailableAt:desc"),
                        ("limit", "20"),
                        ("episode.originallyAvailableAt>>=", &cutoff),
                    ],
                )
                .await
            }
        })
        .collect();

    let results = futures_util::future::join_all(futures).await;

    let mut all_episodes: Vec<serde_json::Value> = Vec::new();
    for body in results.into_iter().flatten() {
        if let Some(arr) = body["MediaContainer"]["Metadata"].as_array() {
            all_episodes.extend(arr.iter().cloned());
        }
    }

    all_episodes.sort_by(|a, b| {
        let date_a = a["originallyAvailableAt"].as_str().unwrap_or("");
        let date_b = b["originallyAvailableAt"].as_str().unwrap_or("");
        date_b.cmp(date_a)
    });
    all_episodes.truncate(20);

    Ok(HttpResponse::Ok().json(all_episodes))
}

#[get("/recently-released-movies")]
async fn recently_released_movies(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
) -> Result<impl Responder> {
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();

    let sections_body = plex
        .get_json_as_user("/library/sections", &user_token, &[])
        .await?;

    let movie_section_keys: Vec<String> = sections_body["MediaContainer"]["Directory"]
        .as_array()
        .unwrap_or(&Vec::new())
        .iter()
        .filter(|s| s["type"].as_str() == Some("movie") && is_video_library(s))
        .filter_map(|s| s["key"].as_str().map(|k| k.to_string()))
        .collect();

    if movie_section_keys.is_empty() {
        return Ok(HttpResponse::Ok().json(serde_json::json!([])));
    }

    let cutoff = (Utc::now() - chrono::Duration::days(30))
        .format("%Y-%m-%d")
        .to_string();

    let futures: Vec<_> = movie_section_keys
        .iter()
        .map(|key| {
            let plex = plex.clone();
            let user_token = user_token.clone();
            let path = format!("/library/sections/{}/all", key);
            let cutoff = cutoff.clone();
            async move {
                plex.get_json_as_user(
                    &path,
                    &user_token,
                    &[
                        ("type", "1"),
                        ("sort", "originallyAvailableAt:desc"),
                        ("limit", "20"),
                        ("movie.originallyAvailableAt>>=", &cutoff),
                    ],
                )
                .await
            }
        })
        .collect();

    let results = futures_util::future::join_all(futures).await;

    let mut all_movies: Vec<serde_json::Value> = Vec::new();
    for body in results.into_iter().flatten() {
        if let Some(arr) = body["MediaContainer"]["Metadata"].as_array() {
            all_movies.extend(arr.iter().cloned());
        }
    }

    all_movies.sort_by(|a, b| {
        let date_a = a["originallyAvailableAt"].as_str().unwrap_or("");
        let date_b = b["originallyAvailableAt"].as_str().unwrap_or("");
        date_b.cmp(date_a)
    });
    all_movies.truncate(20);

    Ok(HttpResponse::Ok().json(all_movies))
}

/// Fields of a similar title that only a details page shows. Plex puts the
/// whole cast on every item (about 15 KB each), and a row of cards never reads it.
const DETAIL_ONLY_FIELDS: [&str; 6] = [
    "Role",
    "Writer",
    "Producer",
    "Director",
    "Country",
    "CommonSenseMedia",
];

/// Cap a row of similar titles at `limit` and drop the fields cards don't use.
/// Plex's `/similar` ignores the container size and returns every match it has.
fn slim_similar(items: &mut Vec<serde_json::Value>, limit: usize) {
    items.truncate(limit);
    for item in items.iter_mut() {
        if let Some(fields) = item.as_object_mut() {
            for key in DETAIL_ONLY_FIELDS {
                fields.remove(key);
            }
        }
    }
}

/// Build "Because You Watched X" recommendations from the user's watch history.
/// Fetches similar items for up to `count` sources and returns up to `limit` items per row.
///
/// Query params:
/// - `count` — max number of recommendation rows (default 5)
/// - `limit` — max items per row (default 20)
#[get("/recommendations")]
async fn recommendations(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<RecommendationParams>,
) -> Result<impl Responder> {
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let max_rows = query.count.unwrap_or(5).min(20) as usize;
    let items_per_row = query.limit.unwrap_or(20).min(50) as usize;

    // Fetch multiple sources of watch history concurrently
    let (cw_result, od_result, rv_result) = futures_util::future::join3(
        plex.get_json_as_user(
            "/hubs/continueWatching",
            &user_token,
            &[("X-Plex-Container-Size", "30")],
        ),
        plex.get_json_as_user(
            "/library/onDeck",
            &user_token,
            &[("X-Plex-Container-Size", "30")],
        ),
        plex.get_json_as_user(
            "/library/recentlyViewed",
            &user_token,
            &[("X-Plex-Container-Size", "50")],
        ),
    )
    .await;

    // Collect all items from all sources
    let mut all_items: Vec<serde_json::Value> = Vec::new();

    if let Ok(ref body) = cw_result {
        let hubs = &body["MediaContainer"]["Hub"];
        if let Some(arr) = hubs
            .as_array()
            .and_then(|a| a.first())
            .and_then(|hub| hub["Metadata"].as_array())
        {
            all_items.extend(arr.iter().cloned());
        }
    }
    if let Ok(ref body) = od_result
        && let Some(arr) = body["MediaContainer"]["Metadata"].as_array()
    {
        all_items.extend(arr.iter().cloned());
    }
    if let Ok(ref body) = rv_result
        && let Some(arr) = body["MediaContainer"]["Metadata"].as_array()
    {
        all_items.extend(arr.iter().cloned());
    }

    if all_items.is_empty() {
        return Ok(HttpResponse::Ok().json(serde_json::json!([])));
    }

    // Collect unique sources (movies and shows), deduplicated, up to max_rows total
    let mut all_sources: Vec<(String, String)> = Vec::new();
    let mut seen = HashSet::new();

    for item in &all_items {
        if all_sources.len() >= max_rows {
            break;
        }
        let item_type = item["type"].as_str().unwrap_or("");
        let (id, title) = match item_type {
            "movie" => (
                item["ratingKey"].as_str().unwrap_or("").to_string(),
                item["title"].as_str().unwrap_or("Unknown").to_string(),
            ),
            "episode" => (
                item["grandparentRatingKey"]
                    .as_str()
                    .unwrap_or("")
                    .to_string(),
                item["grandparentTitle"]
                    .as_str()
                    .unwrap_or("Unknown")
                    .to_string(),
            ),
            "show" => (
                item["ratingKey"].as_str().unwrap_or("").to_string(),
                item["title"].as_str().unwrap_or("Unknown").to_string(),
            ),
            _ => continue,
        };
        if !id.is_empty() && seen.insert(id.clone()) {
            all_sources.push((id, title));
        }
    }

    let container_size = items_per_row.to_string();
    let futures: Vec<_> = all_sources
        .iter()
        .map(|(id, title)| {
            let plex = plex.clone();
            let id = id.clone();
            let title = title.clone();
            let container_size = container_size.clone();
            let user_token = user_token.clone();
            async move {
                let mut body = plex
                    .get_json_as_user(
                        &format!("/library/metadata/{id}/similar"),
                        &user_token,
                        &[
                            ("X-Plex-Container-Start", "0"),
                            ("X-Plex-Container-Size", &container_size),
                        ],
                    )
                    .await
                    .ok()?;
                let items = body["MediaContainer"]["Metadata"].as_array_mut()?;
                if items.is_empty() {
                    return None;
                }
                slim_similar(items, items_per_row);
                Some(serde_json::json!({
                    "title": format!("Because You Watched {}", title),
                    "items": std::mem::take(items)
                }))
            }
        })
        .collect();

    let results = futures_util::future::join_all(futures).await;
    let recommendations: Vec<_> = results.into_iter().flatten().collect();

    Ok(HttpResponse::Ok().json(recommendations))
}

#[derive(serde::Deserialize)]
struct PlaylistsQuery {
    /// Only playlists holding items from this library section.
    section: Option<String>,
}

#[get("/playlists")]
async fn playlists(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<PlaylistsQuery>,
) -> Result<impl Responder> {
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let mut params = vec![("playlistType", "video"), ("X-Plex-Container-Size", "200")];
    if let Some(section) = query.section.as_deref() {
        params.push(("sectionID", super::plex_id(section)?));
    }
    let body = plex.get_json_as_user("/playlists", &user_token, &params).await?;
    let items = &body["MediaContainer"]["Metadata"];
    if items.is_null() {
        Ok(HttpResponse::Ok().json(serde_json::json!([])))
    } else {
        Ok(HttpResponse::Ok().json(items))
    }
}

#[get("/playlists/{id}")]
async fn playlist_metadata(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/playlists/{}", id), &user_token, &[])
        .await?;
    let metadata = &body["MediaContainer"]["Metadata"];
    let item = metadata.get(0).unwrap_or(metadata);
    Ok(HttpResponse::Ok().json(item))
}

#[get("/playlists/{id}/items")]
async fn playlist_items(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = super::plex_id(&path)?;
    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/playlists/{}/items", id), &user_token, &[])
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
        web::scope("/hubs")
            .service(continue_watching)
            .service(remove_from_continue_watching)
            .service(on_deck)
            .service(recently_added)
            .service(recently_aired)
            .service(recently_released_movies)
            .service(recommendations)
            .service(playlist_metadata)
            .service(playlist_items)
            .service(playlists),
    );
}

#[cfg(test)]
mod tests {
    use super::slim_similar;
    use serde_json::json;

    #[test]
    fn similar_rows_are_capped_and_lose_the_cast() {
        let mut items: Vec<_> = (0..200)
            .map(|i| {
                json!({
                    "ratingKey": i.to_string(),
                    "title": "A",
                    "thumb": "/t",
                    "Media": [{"videoResolution": "1080"}],
                    "Genre": [{"tag": "Drama"}],
                    "Role": [{"tag": "Someone"}],
                    "Writer": [{"tag": "Someone"}],
                    "Director": [{"tag": "Someone"}],
                })
            })
            .collect();
        slim_similar(&mut items, 20);
        assert_eq!(items.len(), 20);
        assert_eq!(items[19]["ratingKey"], "19");
        for key in ["Role", "Writer", "Director"] {
            assert!(items[0].get(key).is_none(), "{key} should be gone");
        }
        for key in ["ratingKey", "title", "thumb", "Media", "Genre"] {
            assert!(items[0].get(key).is_some(), "{key} should stay");
        }
    }
}
