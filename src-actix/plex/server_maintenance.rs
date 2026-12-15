//! Server-wide Plex maintenance (`/plex/maintenance`): clean bundles, optimize
//! the database, the background activities that show their progress (and
//! cancelling them), and Plex's scheduled Butler tasks. These act on the whole
//! server with the admin token.

use actix_web::{HttpRequest, Responder, delete, get, post, web};
use reqwest::Method;
use serde::Serialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use crate::http_error::{Error, Result};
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

/// An activity uuid as Plex makes them: hex digits and dashes.
fn activity_id(id: &str) -> Result<&str> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(Error::BadRequest("not an activity id".to_string()));
    }
    Ok(id)
}

/// Stop a background activity Plex marked as cancellable.
#[delete("/activities/{uuid}")]
async fn cancel_activity(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    uuid: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let path = format!("/activities/{}", activity_id(&uuid)?);
    plex.send_admin(Method::DELETE, &path, &[], None).await?;
    Ok(web::Json(json!({ "success": true })))
}

/// One of Plex's scheduled maintenance (Butler) tasks.
#[derive(Debug, Serialize, PartialEq)]
pub struct ButlerTask {
    /// Plex's id for the task, e.g. `BackupDatabase`.
    pub name: String,
    pub title: String,
    pub description: String,
    pub enabled: bool,
    /// Runs every this many days.
    pub interval: i64,
    pub randomized: bool,
}

#[derive(Debug, Serialize, PartialEq)]
struct Butler {
    tasks: Vec<ButlerTask>,
    /// The hours (0 to 23, server time) between which Plex runs them.
    start_hour: Option<i64>,
    end_hour: Option<i64>,
}

/// Readable title and description for the Butler tasks Plex leaves untitled.
fn known_task(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match name.strip_prefix("ButlerTask").unwrap_or(name) {
        "AutomaticUpdates" => (
            "Update the server automatically",
            "Install Plex Media Server updates",
        ),
        "BackupDatabase" => (
            "Back up the database",
            "Copy the database to the backup folder",
        ),
        "CleanSupplementalLogFiles" => {
            ("Clean supplemental log files", "Delete old extra log files")
        }
        "GenerateAdMarkers" => ("Detect commercials", "Mark commercials in DVR recordings"),
        "GenerateCreditsMarkers" => (
            "Detect credits",
            "Mark where credits start so players can skip them",
        ),
        "GenerateIntroMarkers" => (
            "Detect intros",
            "Mark TV show intros so players can skip them",
        ),
        "GenerateVoiceActivity" => (
            "Detect voice activity",
            "Find speech in videos, for subtitle features",
        ),
        "CleanOldBundles" => (
            "Remove old bundles",
            "Delete artwork and data no item uses any more",
        ),
        "CleanOldCacheFiles" => (
            "Remove old cache files",
            "Delete cached files Plex no longer needs",
        ),
        "CleanOldTempFiles" => (
            "Remove old temporary files",
            "Delete leftover temporary files",
        ),
        "DeepMediaAnalysis" => (
            "Deep media analysis",
            "Measure bitrates precisely for better streaming decisions",
        ),
        "GarbageCollectBlobs" => (
            "Clean up the database",
            "Remove data blobs nothing refers to",
        ),
        "GarbageCollectLibraryMedia" => (
            "Clean up library media",
            "Remove records of media that is gone",
        ),
        "GenerateChapterThumbs" => (
            "Generate chapter thumbnails",
            "Make images for chapter menus",
        ),
        "GenerateMediaIndexFiles" => (
            "Generate preview thumbnails",
            "Make the seek-bar previews for videos",
        ),
        "LoudnessAnalysis" => (
            "Analyze loudness",
            "Measure audio loudness for volume levelling",
        ),
        "MusicAnalysis" => (
            "Analyze music",
            "Sonic analysis for music mixes and recommendations",
        ),
        "OptimizeDatabase" => (
            "Optimize the database",
            "Compact and reindex the Plex database",
        ),
        "RefreshEpgGuides" => ("Refresh DVR guides", "Download the latest TV guide data"),
        "RefreshLibraries" => ("Scan libraries", "Look for new and removed files"),
        "RefreshLocalMedia" => (
            "Refresh local media assets",
            "Read artwork and subtitles stored next to media",
        ),
        "RefreshPeriodicMetadata" => (
            "Refresh metadata",
            "Update item details from online sources",
        ),
        "UpgradeMediaAnalysis" => (
            "Upgrade media analysis",
            "Re-analyze media analyzed by older Plex versions",
        ),
        _ => return None,
    })
}

/// "ProcessAssets" → "Process assets".
fn humanize(name: &str) -> String {
    let name = name.strip_prefix("ButlerTask").unwrap_or(name);
    let mut out = String::new();
    for (i, c) in name.chars().enumerate() {
        if i > 0 && c.is_ascii_uppercase() {
            out.push(' ');
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

fn parse_butler(body: &Value) -> Vec<ButlerTask> {
    let list = body["ButlerTasks"]["ButlerTask"]
        .as_array()
        .or_else(|| body["MediaContainer"]["ButlerTask"].as_array());
    let mut tasks: Vec<ButlerTask> = list
        .map(|l| {
            l.iter()
                .filter(|t| !text(t, "name").is_empty())
                .map(|t| {
                    let name = text(t, "name");
                    let known = known_task(&name);
                    // Plex repeats the name as the title when it has none.
                    let title = Some(text(t, "title")).filter(|s| !s.is_empty() && *s != name);
                    let description = Some(text(t, "description")).filter(|s| !s.is_empty());
                    ButlerTask {
                        title: title
                            .or_else(|| known.map(|k| k.0.to_string()))
                            .unwrap_or_else(|| humanize(&name)),
                        description: description
                            .or_else(|| known.map(|k| k.1.to_string()))
                            .unwrap_or_default(),
                        name,
                        enabled: t["enabled"].as_bool().unwrap_or(false),
                        interval: t["interval"].as_i64().unwrap_or(0),
                        randomized: t["scheduleRandomized"].as_bool().unwrap_or(false),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    tasks.sort_by(|a, b| a.title.cmp(&b.title));
    tasks
}

/// An hour pref (`ButlerStartHour`, `ButlerEndHour`) from `/:/prefs`.
fn pref_hour(prefs: &Value, id: &str) -> Option<i64> {
    prefs["MediaContainer"]["Setting"]
        .as_array()?
        .iter()
        .find(|s| s["id"] == id)
        .and_then(|s| {
            s["value"]
                .as_i64()
                .or_else(|| s["value"].as_str().and_then(|v| v.parse().ok()))
        })
}

/// Plex's scheduled maintenance tasks and the hours they run in.
#[get("/butler")]
async fn butler(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let (tasks, prefs) = tokio::join!(
        plex.send_admin(Method::GET, "/butler", &[], None),
        plex.send_admin(Method::GET, "/:/prefs", &[], None),
    );
    let prefs = prefs.unwrap_or(Value::Null);
    Ok(web::Json(Butler {
        tasks: parse_butler(&tasks?),
        start_hour: pref_hour(&prefs, "ButlerStartHour"),
        end_hour: pref_hour(&prefs, "ButlerEndHour"),
    }))
}

/// Run a Butler task now instead of waiting for its window.
#[post("/butler/{task}")]
async fn run_butler_task(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    task: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    if task.is_empty() || task.len() > 64 || !task.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(Error::BadRequest("not a Butler task".to_string()));
    }
    let path = format!("/butler/{task}");
    plex.send_admin(Method::POST, &path, &[], None).await?;
    Ok(web::Json(json!({ "success": true })))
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
            .service(cancel_activity)
            .service(butler)
            .service(run_butler_task)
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

    #[test]
    fn butler_tasks_are_read_from_plex() {
        let body = json!({"ButlerTasks": {"ButlerTask": [
            {"name": "OptimizeDatabase", "interval": 7, "scheduleRandomized": false, "enabled": true,
             "title": "Optimize Database", "description": "Optimize the database"},
            {"name": "BackupDatabase", "interval": 3, "scheduleRandomized": true, "enabled": false,
             "title": "Backup Database", "description": "Create a backup"},
            {"title": "no name"}
        ]}});
        let tasks = parse_butler(&body);
        assert_eq!(tasks.len(), 2);
        assert_eq!(humanize("ButlerTaskProcessAssets"), "Process assets");
        let untitled = parse_butler(&json!({"ButlerTasks": {"ButlerTask": [
            {"name": "ButlerTaskGenerateIntroMarkers", "title": "ButlerTaskGenerateIntroMarkers", "description": ""}
        ]}}));
        assert_eq!(untitled[0].title, "Detect intros");
        assert!(!untitled[0].description.is_empty());
        assert_eq!(tasks[0].name, "BackupDatabase");
        assert!(tasks[0].randomized && !tasks[0].enabled);
        assert_eq!(tasks[1].interval, 7);
        let prefs = json!({"MediaContainer": {"Setting": [{"id": "ButlerStartHour", "value": 2}, {"id": "ButlerEndHour", "value": "5"}]}});
        assert_eq!(
            (
                pref_hour(&prefs, "ButlerStartHour"),
                pref_hour(&prefs, "ButlerEndHour")
            ),
            (Some(2), Some(5))
        );
    }

    #[test]
    fn activity_ids_are_checked() {
        assert!(activity_id("0f6c1a8e-5b2d-4c1a-9b7e-1234567890ab").is_ok());
        assert!(activity_id("../library").is_err());
        assert!(activity_id("").is_err());
    }
}
