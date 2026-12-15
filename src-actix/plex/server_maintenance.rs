//! Server-wide Plex maintenance (`/plex/maintenance`): clean bundles, optimize
//! the database, and the background activities that show their progress.
//! These act on the whole server with the admin token.

use actix_web::{HttpRequest, Responder, get, post, web};
use reqwest::Method;
use serde::Serialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use crate::http_error::Result;
use crate::users::{self, Permission};

/// One thing the Plex server is doing in the background.
#[derive(Debug, Serialize, PartialEq)]
pub struct Activity {
    pub uuid: String,
    /// Plex's activity type, e.g. `library.update.section`.
    pub r#type: String,
    pub title: String,
    pub subtitle: String,
    /// 0 to 100; -1 when Plex doesn't know.
    pub progress: i64,
    pub cancellable: bool,
    /// The library it concerns, when it concerns one.
    pub library_key: Option<String>,
}

fn text(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

/// Plex's `/activities` answer as a list.
pub fn parse_activities(body: &Value) -> Vec<Activity> {
    body["MediaContainer"]["Activity"]
        .as_array()
        .map(|list| {
            list.iter()
                .map(|a| Activity {
                    uuid: text(a, "uuid"),
                    r#type: text(a, "type"),
                    title: text(a, "title"),
                    subtitle: text(a, "subtitle"),
                    progress: a["progress"]
                        .as_i64()
                        .or_else(|| a["progress"].as_f64().map(|p| p as i64))
                        .unwrap_or(-1),
                    cancellable: a["cancellable"].as_bool().unwrap_or(false),
                    library_key: Some(text(&a["Context"], "librarySectionID"))
                        .filter(|k| !k.is_empty()),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// What the Plex server is doing now: scans, refreshes, analysis, database
/// optimization and more, with progress.
#[get("/activities")]
async fn activities(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let body = plex
        .send_admin(Method::GET, "/activities", &[], None)
        .await?;
    Ok(web::Json(parse_activities(&body)))
}

/// Delete metadata bundles (artwork and other downloaded data) that no item
/// uses any more.
#[post("/clean-bundles")]
async fn clean_bundles(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    plex.send_admin(Method::PUT, "/library/clean/bundles", &[], None)
        .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Compact and reindex the Plex database. Plex runs it in the background and
/// may be slow to answer while it does.
#[post("/optimize")]
async fn optimize(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    plex.send_admin(Method::PUT, "/library/optimize", &[("async", "1")], None)
        .await?;
    Ok(web::Json(json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/maintenance")
            .service(activities)
            .service(clean_bundles)
            .service(optimize),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activities_are_read_from_plex() {
        let body = json!({"MediaContainer": {"size": 2, "Activity": [
            {"uuid": "a1", "type": "library.update.section", "cancellable": false, "userID": 1,
             "title": "Scanning Movies", "subtitle": "Dune", "progress": 45, "Context": {"librarySectionID": "3"}},
            {"uuid": "a2", "type": "database.optimize", "cancellable": true, "title": "Optimizing database", "subtitle": ""}
        ]}});
        let list = parse_activities(&body);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].progress, 45);
        assert_eq!(list[0].library_key.as_deref(), Some("3"));
        assert_eq!(list[1].progress, -1);
        assert_eq!(list[1].library_key, None);
        assert!(parse_activities(&json!({"MediaContainer": {"size": 0}})).is_empty());
    }
}
