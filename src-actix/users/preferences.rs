//! Per-user preferences stored on the server, so they follow the user across
//! browsers: the order, pins and visibility of libraries in the navigation,
//! the order and visibility of Home rows, saved library views, what the
//! watchlist does on its own and the languages videos start in.
//!
//! Any signed-in user may read and change their own; nobody can touch anyone
//! else's. Each preference is a small JSON object under a known key.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, get, put, web};
use serde_json::{Map, Value};

use super::{Users, current};
use crate::http_error::{Error, Result};

/// The preferences there are. Anything else is refused.
const KEYS: &[&str] = &["navigation", "home", "views", "watchlist", "languages"];
/// Largest value one preference may hold, as JSON.
const MAX_BYTES: usize = 16 * 1024;

fn check_key(key: &str) -> Result<()> {
    if KEYS.contains(&key) {
        Ok(())
    } else {
        Err(Error::BadRequest(format!(
            "There is no preference called {key}"
        )))
    }
}

/// Every preference the signed-in user has saved, by key.
#[get("")]
async fn list(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let user_id = current(&req).await?.user_id;
    let rows: Vec<(String, String)> = users
        .db
        .read(move |c| {
            c.prepare("SELECT key, value FROM user_preferences WHERE user_id = ?1")?
                .query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })
        .await?;
    let out: BTreeMap<String, Value> = rows
        .into_iter()
        .filter(|(key, _)| KEYS.contains(&key.as_str()))
        .filter_map(|(key, value)| Some((key, serde_json::from_str(&value).ok()?)))
        .collect();
    Ok(HttpResponse::Ok().json(out))
}

/// Replace one preference. The body is a JSON object.
#[put("/{key}")]
async fn save(
    req: HttpRequest,
    users: web::Data<Users>,
    key: web::Path<String>,
    body: web::Json<Map<String, Value>>,
) -> Result<HttpResponse> {
    let user_id = current(&req).await?.user_id;
    let key = key.into_inner();
    check_key(&key)?;
    let value =
        serde_json::to_string(&body.into_inner()).map_err(|e| Error::BadRequest(e.to_string()))?;
    if value.len() > MAX_BYTES {
        return Err(Error::BadRequest(format!(
            "A preference can hold at most {} KB",
            MAX_BYTES / 1024
        )));
    }
    let now = chrono::Utc::now().timestamp();
    users
        .db
        .write(move |c| {
            c.execute(
                "INSERT INTO user_preferences (user_id, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                (user_id, &key, &value, now),
            )
        })
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Forget one preference, going back to the defaults.
#[actix_web::delete("/{key}")]
async fn reset(
    req: HttpRequest,
    users: web::Data<Users>,
    key: web::Path<String>,
) -> Result<HttpResponse> {
    let user_id = current(&req).await?.user_id;
    let key = key.into_inner();
    check_key(&key)?;
    users
        .db
        .write(move |c| {
            c.execute(
                "DELETE FROM user_preferences WHERE user_id = ?1 AND key = ?2",
                (user_id, &key),
            )
        })
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/preferences")
            .service(list)
            .service(save)
            .service(reset),
    );
}
