//! Each user's watchlist: movies and shows to watch, whether or not Plex has
//! them yet. Playarr keeps it; the plex.tv watchlist is not read or changed.
//!
//! Any signed-in user has one, except the Home's guest account, which is
//! shared by whoever signs in as the guest.

use std::collections::HashMap;

use actix_web::{HttpRequest, HttpResponse, delete, get, post, web};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::plex::client::PlexClient;
use crate::plex::search::find_by_tmdb;
use crate::users::{self, Users};

/// Most titles one list may hold.
const MAX_ITEMS: i64 = 1000;
/// How long before Plex is searched again for a title it didn't have.
const RECHECK_SECS: i64 = 15 * 60;
/// Most searches one read of the list may make.
const RECHECKS: usize = 8;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: i64,
    /// `movie` or `tv`
    media_type: String,
    tmdb_id: Option<u64>,
    rating_key: Option<String>,
    title: String,
    year: Option<i64>,
    poster: Option<String>,
    added_at: i64,
    /// When Plex was last searched for it; null when Plex couldn't be asked.
    checked_at: Option<i64>,
}

const COLUMNS: &str =
    "id, media_type, tmdb_id, rating_key, title, year, poster, added_at, checked_at";

fn entry(r: &rusqlite::Row<'_>) -> rusqlite::Result<Entry> {
    Ok(Entry {
        id: r.get(0)?,
        media_type: r.get(1)?,
        tmdb_id: r.get::<_, Option<i64>>(2)?.and_then(|n| n.try_into().ok()),
        rating_key: r.get(3)?,
        title: r.get(4)?,
        year: r.get(5)?,
        poster: r.get(6)?,
        added_at: r.get(7)?,
        checked_at: r.get(8)?,
    })
}

fn plex_type(media_type: &str) -> &'static str {
    if media_type == "movie" {
        "movie"
    } else {
        "show"
    }
}

/// The signed-in user, unless it is the shared guest account.
async fn member(req: &HttpRequest, db: &Db) -> Result<i64> {
    let user_id = users::current(req).await?.user_id;
    let guest = db
        .read(move |c| {
            c.query_row(
                "SELECT EXISTS (SELECT 1 FROM users WHERE id = ?1 AND kind = 'guest')",
                [user_id],
                |r| r.get::<_, bool>(0),
            )
        })
        .await?;
    if guest {
        return Err(Error::Forbidden(
            "The guest account has no watchlist".to_string(),
        ));
    }
    Ok(user_id)
}

/// Full metadata of the given items, by rating key, as the user sees them.
/// Items that are gone, or that the user can't see, are left out.
async fn plex_items(plex: &PlexClient, token: &str, keys: &[&str]) -> HashMap<String, Value> {
    let fetches = keys.chunks(50).map(|chunk| async move {
        plex.get_json_as_user(
            &format!("/library/metadata/{}", chunk.join(",")),
            token,
            &[("includeGuids", "1")],
        )
        .await
        .ok()
    });
    futures_util::future::join_all(fetches)
        .await
        .into_iter()
        .flatten()
        .filter_map(|mut body| match body["MediaContainer"]["Metadata"].take() {
            Value::Array(items) => Some(items),
            _ => None,
        })
        .flatten()
        .filter_map(|item| Some((item["ratingKey"].as_str()?.to_owned(), item)))
        .collect()
}

/// The list, newest first. Titles Plex has carry its item as `plex`; the rest
/// are looked for again now and then, so they turn up once they arrive.
#[get("")]
async fn list(
    req: HttpRequest,
    users: web::Data<Users>,
    plex: web::Data<PlexClient>,
) -> Result<HttpResponse> {
    let user_id = member(&req, &users.db).await?;
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let mut entries: Vec<Entry> = users
        .db
        .read(move |c| {
            c.prepare(&format!(
                "SELECT {COLUMNS} FROM watchlist WHERE user_id = ?1 ORDER BY added_at DESC, id DESC"
            ))?
            .query_map([user_id], entry)?
            .collect()
        })
        .await?;

    let keys: Vec<&str> = entries
        .iter()
        .filter_map(|e| e.rating_key.as_deref())
        .collect();
    let mut items = plex_items(&plex, &token, &keys).await;

    let now = chrono::Utc::now().timestamp();
    let mut due: Vec<(usize, u64)> = entries
        .iter()
        .enumerate()
        .filter(|(_, e)| !e.rating_key.as_ref().is_some_and(|k| items.contains_key(k)))
        .filter(|(_, e)| e.checked_at.is_none_or(|at| now - at >= RECHECK_SECS))
        .filter_map(|(i, e)| Some((i, e.tmdb_id?)))
        .collect();
    due.sort_by_key(|&(i, _)| entries[i].checked_at);
    due.truncate(RECHECKS);
    let searches = due.iter().map(|&(i, tmdb_id)| {
        let e = &entries[i];
        let (plex, token) = (&plex, &token);
        async move {
            let found =
                find_by_tmdb(plex, token, plex_type(&e.media_type), tmdb_id, &e.title).await;
            Some((i, found.ok()?))
        }
    });
    let results: Vec<(usize, Option<String>)> = futures_util::future::join_all(searches)
        .await
        .into_iter()
        .flatten()
        .collect();
    if !results.is_empty() {
        let found: Vec<&str> = results
            .iter()
            .filter_map(|(_, key)| key.as_deref())
            .collect();
        items.extend(plex_items(&plex, &token, &found).await);
        let mut updates = Vec::with_capacity(results.len());
        for (i, key) in results {
            let e = &mut entries[i];
            e.checked_at = Some(now);
            if key.is_some() {
                e.rating_key = key;
            }
            updates.push((e.id, e.rating_key.clone()));
        }
        users
            .db
            .write(move |c| {
                for (id, key) in updates {
                    // The same title may already be listed under this key
                    c.execute(
                        "UPDATE OR IGNORE watchlist SET rating_key = ?2, checked_at = ?3 WHERE id = ?1",
                        (id, key, now),
                    )?;
                }
                Ok(())
            })
            .await?;
    }

    let out: Vec<Value> = entries
        .into_iter()
        .map(|e| {
            let item = e.rating_key.as_ref().and_then(|k| items.get(k)).cloned();
            let mut row = serde_json::to_value(&e).unwrap_or_default();
            row["plex"] = item.unwrap_or(Value::Null);
            row
        })
        .collect();
    Ok(HttpResponse::Ok().json(out))
}

/// A title to add: a movie or show in Plex by its `ratingKey`, or a TMDB title.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewEntry {
    rating_key: Option<String>,
    media_type: Option<String>,
    tmdb_id: Option<u64>,
    title: Option<String>,
    year: Option<i64>,
    poster: Option<String>,
}

/// TMDB poster paths look like `/abc123.jpg`.
pub(crate) fn is_poster(path: &str) -> bool {
    path.len() <= 100
        && path.strip_prefix('/').is_some_and(|name| {
            !name.is_empty()
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
                && !name.contains("..")
        })
}

/// Add a title. Adding one that is already there changes nothing.
#[post("")]
async fn add(
    req: HttpRequest,
    users: web::Data<Users>,
    plex: web::Data<PlexClient>,
    body: web::Json<NewEntry>,
) -> Result<HttpResponse> {
    let user_id = member(&req, &users.db).await?;
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = body.into_inner();
    let now = chrono::Utc::now().timestamp();

    let new = if let Some(key) = body.rating_key {
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_digit()) {
            return Err(Error::BadRequest("ratingKey must be a number".to_string()));
        }
        let mut answer = plex
            .get_json_as_user(
                &format!("/library/metadata/{key}"),
                &token,
                &[("includeGuids", "1")],
            )
            .await?;
        let item = answer["MediaContainer"]["Metadata"][0].take();
        let media_type = match item["type"].as_str() {
            Some("movie") => "movie",
            Some("show") => "tv",
            _ => {
                return Err(Error::BadRequest(
                    "Only movies and shows can be on the watchlist".to_string(),
                ));
            }
        };
        Entry {
            id: 0,
            media_type: media_type.to_string(),
            tmdb_id: item["Guid"]
                .as_array()
                .into_iter()
                .flatten()
                .find_map(|g| g["id"].as_str()?.strip_prefix("tmdb://")?.parse().ok()),
            rating_key: Some(key),
            title: item["title"].as_str().unwrap_or("Unknown").to_string(),
            year: item["year"].as_i64(),
            poster: None,
            added_at: now,
            checked_at: Some(now),
        }
    } else {
        let (Some(media_type), Some(tmdb_id), Some(title)) = (
            body.media_type.filter(|t| t == "movie" || t == "tv"),
            body.tmdb_id.filter(|&n| n > 0 && i64::try_from(n).is_ok()),
            body.title
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty() && t.len() <= 500),
        ) else {
            return Err(Error::BadRequest(
                "Send a ratingKey, or a mediaType (movie or tv), tmdbId and title".to_string(),
            ));
        };
        let found = find_by_tmdb(&plex, &token, plex_type(&media_type), tmdb_id, &title).await;
        Entry {
            id: 0,
            checked_at: found.is_ok().then_some(now),
            rating_key: found.ok().flatten(),
            media_type,
            tmdb_id: Some(tmdb_id),
            title,
            year: body.year,
            poster: body.poster.filter(|p| is_poster(p)),
            added_at: now,
        }
    };

    let saved = users
        .db
        .write(move |c| {
            let tmdb_id = new.tmdb_id.and_then(|n| i64::try_from(n).ok());
            let there = c
                .prepare(&format!(
                    "SELECT {COLUMNS} FROM watchlist WHERE user_id = ?1
                     AND ((media_type = ?2 AND tmdb_id = ?3) OR rating_key = ?4)"
                ))?
                .query_map((user_id, &new.media_type, tmdb_id, &new.rating_key), entry)?
                .next()
                .transpose()?;
            if there.is_some() {
                return Ok(there);
            }
            let count: i64 =
                c.query_row("SELECT COUNT(*) FROM watchlist WHERE user_id = ?1", [user_id], |r| r.get(0))?;
            if count >= MAX_ITEMS {
                return Ok(None);
            }
            c.execute(
                "INSERT INTO watchlist (user_id, media_type, tmdb_id, rating_key, title, year, poster, added_at, checked_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                (
                    user_id, &new.media_type, tmdb_id, &new.rating_key, &new.title,
                    new.year, &new.poster, new.added_at, new.checked_at,
                ),
            )?;
            Ok(Some(Entry { id: c.last_insert_rowid(), ..new }))
        })
        .await?
        .ok_or_else(|| Error::BadRequest(format!("A watchlist can hold at most {MAX_ITEMS} titles")))?;
    Ok(HttpResponse::Ok().json(saved))
}

/// Take a title off the list.
#[delete("/{id}")]
async fn remove(
    req: HttpRequest,
    users: web::Data<Users>,
    id: web::Path<i64>,
) -> Result<HttpResponse> {
    let user_id = member(&req, &users.db).await?;
    let id = id.into_inner();
    let removed = users
        .db
        .write(move |c| {
            c.execute(
                "DELETE FROM watchlist WHERE id = ?1 AND user_id = ?2",
                (id, user_id),
            )
        })
        .await?;
    if removed == 0 {
        return Err(Error::NotFound(
            "That title isn't on your watchlist".to_string(),
        ));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/watchlist")
            .service(list)
            .service(add)
            .service(remove),
    );
}
