//! `/api/usenet/...`: the queue, jobs and history, for Playarr's UI.
//! Viewing needs `activity.view`; changing anything needs `downloads.manage`.

use std::collections::HashMap;

use actix_multipart::Multipart;
use actix_web::{HttpRequest, HttpResponse, Responder, delete, get, post, put, web};
use futures_util::StreamExt;
use serde::Deserialize;

use super::Usenet;
use super::jobs::MAX_NZB_BYTES;
use super::queue::NewJob;
use crate::config::models::UsenetPriority;
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

/// Most read of an upload whose sender hasn't shown a key yet.
const MAX_UNTRUSTED: usize = 16 * 1024 * 1024;

/// An uploaded file and the plain form fields of a multipart body.
pub struct Upload {
    pub files: Vec<(Option<String>, Vec<u8>)>,
    pub fields: HashMap<String, String>,
}

/// Read a multipart form: fields with a file name are files, the rest are
/// text fields. `file_fields` names fields that hold an NZB even without a
/// file name (SABnzbd's `name` and `nzbfile`). Until `trusted` says so of the
/// text fields read so far, no more than `MAX_UNTRUSTED` is read.
pub async fn read_multipart(
    mut payload: Multipart,
    file_fields: &[&str],
    trusted: impl Fn(&HashMap<String, String>) -> bool,
) -> Result<Upload> {
    let mut files = Vec::new();
    let mut fields = HashMap::new();
    let mut total = 0usize;
    while let Some(item) = payload.next().await {
        let mut field = item.map_err(|e| Error::BadRequest(format!("Invalid upload: {e}")))?;
        let name = field.name().unwrap_or("").to_string();
        let filename = field
            .content_disposition()
            .and_then(|cd| cd.get_filename())
            .map(str::to_string);
        let limit = if trusted(&fields) {
            MAX_NZB_BYTES * 4
        } else {
            MAX_UNTRUSTED
        };
        let mut data = Vec::new();
        while let Some(chunk) = field.next().await {
            let chunk = chunk.map_err(|e| Error::BadRequest(format!("Invalid upload: {e}")))?;
            total += chunk.len();
            if total > limit {
                return Err(Error::BadRequest("Upload is too large".into()));
            }
            data.extend_from_slice(&chunk);
        }
        if filename.is_some() || file_fields.contains(&name.as_str()) && data.starts_with_xml() {
            files.push((filename, data));
        } else {
            fields.insert(name, String::from_utf8_lossy(&data).into_owned());
        }
    }
    Ok(Upload { files, fields })
}

trait LooksLikeXml {
    fn starts_with_xml(&self) -> bool;
}

impl LooksLikeXml for Vec<u8> {
    fn starts_with_xml(&self) -> bool {
        let trimmed = self
            .iter()
            .position(|b| !b.is_ascii_whitespace())
            .map_or(&[][..], |i| &self[i..]);
        let trimmed = trimmed
            .strip_prefix(&[0xEF, 0xBB, 0xBF][..])
            .unwrap_or(trimmed);
        trimmed.starts_with(b"<")
    }
}

fn parse_priority(value: Option<&str>) -> Option<UsenetPriority> {
    match value?.trim().to_ascii_lowercase().as_str() {
        "low" | "-1" => Some(UsenetPriority::Low),
        "normal" | "0" => Some(UsenetPriority::Normal),
        "high" | "1" => Some(UsenetPriority::High),
        "force" | "2" => Some(UsenetPriority::Force),
        _ => None,
    }
}

#[get("/queue")]
async fn get_queue(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    let (paused, jobs) = usenet.queue_list()?;
    let enabled = usenet.usenet_config().enabled;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "enabled": enabled,
        "paused": paused,
        "hold": usenet.disk.low().or_else(|| usenet.quotas_used_up()),
        "limit": usenet.limit_status(),
        "speed": usenet.current_speed(),
        "jobs": jobs,
    })))
}

#[post("/queue/{action}")]
async fn pause_queue(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    match path.as_str() {
        "pause" => usenet.set_paused(true)?,
        "resume" => usenet.set_paused(false)?,
        _ => return Err(Error::NotFound("Use pause or resume".into())),
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Upload one or more NZBs (multipart, field `file`), with optional
/// `category`, `priority`, `name`, `password` and `paused` fields.
#[post("/jobs/upload")]
async fn upload_jobs(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    payload: Multipart,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    let upload = read_multipart(payload, &["file"], |_| true).await?;
    if upload.files.is_empty() {
        return Err(Error::BadRequest("Choose an NZB file to upload".into()));
    }
    let f = &upload.fields;
    let mut ids = Vec::new();
    let mut errors = Vec::new();
    let single = upload.files.len() == 1;
    for (filename, data) in upload.files {
        let new = NewJob {
            data,
            filename: filename.clone(),
            name: single
                .then(|| f.get("name").cloned())
                .flatten()
                .filter(|n| !n.trim().is_empty()),
            category: f.get("category").cloned(),
            priority: parse_priority(f.get("priority").map(String::as_str)),
            password: f.get("password").cloned().filter(|p| !p.is_empty()),
            paused: f.get("paused").is_some_and(|p| p == "true" || p == "1"),
            source: "upload".into(),
        };
        match usenet.add_job(new).await {
            Ok(id) => ids.push(id),
            Err(e) => errors.push(format!(
                "{}: {}",
                filename.unwrap_or_else(|| "NZB".into()),
                e
            )),
        }
    }
    if ids.is_empty() {
        return Err(Error::BadRequest(errors.join("; ")));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "ids": ids, "errors": errors })))
}

#[derive(Deserialize)]
struct AddUrl {
    url: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    priority: Option<UsenetPriority>,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    paused: bool,
}

#[post("/jobs/url")]
async fn add_url(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    body: web::Json<AddUrl>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    let b = body.into_inner();
    let id = usenet
        .add_url(
            b.url.trim(),
            NewJob {
                name: b.name.filter(|n| !n.trim().is_empty()),
                category: b.category,
                priority: b.priority,
                password: b.password.filter(|p| !p.is_empty()),
                paused: b.paused,
                source: "url".into(),
                ..Default::default()
            },
        )
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "ids": [id] })))
}

#[get("/jobs/{id}")]
async fn get_job(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    Ok(HttpResponse::Ok().json(usenet.job_detail(&path)?))
}

#[post("/jobs/{id}/{action}")]
async fn job_action(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<(String, String)>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    let (id, action) = path.into_inner();
    match action.as_str() {
        "pause" => usenet.pause_job(&id)?,
        "resume" => usenet.resume_job(&id)?,
        _ => return Err(Error::NotFound("Use pause or resume".into())),
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
struct JobUpdate {
    #[serde(default)]
    priority: Option<UsenetPriority>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    password: Option<String>,
}

#[put("/jobs/{id}")]
async fn update_job(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
    body: web::Json<JobUpdate>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    let b = body.into_inner();
    if let Some(p) = b.priority {
        usenet.set_priority(&path, p)?;
    }
    if let Some(c) = b.category {
        usenet.set_category(&path, &c)?;
    }
    if b.name.as_deref().is_some_and(|n| !n.trim().is_empty()) || b.password.is_some() {
        let name = b.name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| {
            usenet
                .lock_queue()
                .ok()
                .and_then(|q| q.get(&path).map(|j| j.name.clone()))
                .unwrap_or_default()
        });
        usenet.rename_job(&path, &name, b.password)?;
    }
    Ok(HttpResponse::Ok().json(usenet.job_detail(&path)?))
}

#[derive(Deserialize)]
struct MoveBody {
    index: usize,
}

#[post("/jobs/{id}/move")]
async fn move_job(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
    body: web::Json<MoveBody>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    let index = usenet.move_job(&path, body.index)?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "index": index })))
}

#[derive(Deserialize)]
struct DeleteQuery {
    #[serde(default)]
    delete_files: bool,
}

#[delete("/jobs/{id}")]
async fn delete_job(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
    query: web::Query<DeleteQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    usenet.delete_job(&path, query.delete_files).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
struct HistoryQuery {
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    search: Option<String>,
    #[serde(default)]
    failed: bool,
    #[serde(default)]
    start: i64,
    #[serde(default)]
    limit: Option<i64>,
}

#[get("/history")]
async fn get_history(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    query: web::Query<HistoryQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    let q = query.into_inner();
    let (items, total) = usenet
        .history(
            q.category.filter(|c| !c.is_empty()),
            q.search.filter(|s| !s.is_empty()),
            q.failed,
            q.start.max(0),
            q.limit.unwrap_or(50).clamp(1, 500),
        )
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "items": items, "total": total })))
}

#[delete("/history/{id}")]
async fn delete_history(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
    query: web::Query<DeleteQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    usenet.delete_history(&path, query.delete_files).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[post("/history/{id}/retry")]
async fn retry_job(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    let id = usenet.retry_job(&path).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "id": id })))
}

/// Speed history, the article cache and each server's transfer: live
/// counters plus the stored daily totals.
#[get("/stats")]
async fn get_stats(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    let totals = usenet.server_totals().await?;
    let servers: Vec<_> = usenet.servers().iter().map(|p| p.status()).collect();
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "speed": usenet.current_speed(),
        "history": usenet.speed.history(),
        "cache_used": usenet.engine.cache_used(),
        "servers": servers,
        "totals": totals,
    })))
}

#[derive(Deserialize)]
struct StatsQuery {
    #[serde(default)]
    days: Option<u32>,
}

/// What each server sent per day, and how often it had what was asked.
#[get("/stats/servers")]
async fn get_server_stats(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    query: web::Query<StatsQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    let days = query.days.unwrap_or(30).clamp(1, 366);
    Ok(HttpResponse::Ok().json(usenet.server_history(days).await?))
}

/// One finished job, with its log.
#[get("/history/{id}")]
async fn get_history_item(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    Ok(HttpResponse::Ok().json(usenet.history_item(&path).await?))
}

/// Post-process again: go on with a failed job's files, or run a finished
/// job's script again.
#[post("/history/{id}/reprocess")]
async fn reprocess_job(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::DownloadsManage).await?;
    usenet.reprocess(&path).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Categories, for the add dialog and the SABnzbd API.
#[get("/categories")]
async fn get_categories(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    Ok(HttpResponse::Ok().json(usenet.usenet_config().categories))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_queue)
        .service(pause_queue)
        .service(upload_jobs)
        .service(add_url)
        .service(get_job)
        .service(move_job)
        .service(job_action)
        .service(update_job)
        .service(delete_job)
        .service(get_history)
        .service(get_history_item)
        .service(delete_history)
        .service(reprocess_job)
        .service(retry_job)
        .service(get_categories)
        .service(get_server_stats)
        .service(get_stats);
}
