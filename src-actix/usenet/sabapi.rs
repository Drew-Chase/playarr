//! A SABnzbd-compatible API at `/sabnzbd/api`, so Sonarr, Radarr and
//! Prowlarr can add Playarr as a "SABnzbd" download client unchanged (host
//! and port of Playarr, URL base `/sabnzbd`, Playarr's downloader API key).
//!
//! It sits outside the `/api` session guard (these callers have no Plex
//! cookie) and checks the API key instead. Only JSON output is produced.
//!
//! Supported modes: version, auth, get_config, get_cats, fullstatus,
//! warnings, server_stats, addfile, addurl, queue (with delete, pause,
//! resume, priority), history (with delete), retry, pause, resume,
//! change_cat and switch.

use std::collections::HashMap;

use actix_multipart::Multipart;
use actix_web::http::header::CONTENT_TYPE;
use actix_web::{FromRequest, HttpRequest, HttpResponse, web};
use serde_json::{Value, json};

use super::Usenet;
use super::endpoints::read_multipart;
use super::jobs::QueueJob;
use super::limits::LimitStatus;
use super::queue::{JobStatus, NewJob};
use super::usage::ServerTotals;
use crate::config::models::{LimitUnit, SpeedLimit, UsenetPriority};

/// The SABnzbd version reported; Sonarr and Radarr need 0.7 or newer and
/// enable features by version.
const VERSION: &str = "4.4.1";

fn error(message: &str) -> HttpResponse {
    HttpResponse::Ok().json(json!({ "status": false, "error": message }))
}

fn ok(body: Value) -> HttpResponse {
    HttpResponse::Ok().json(body)
}

/// Compare without leaking how much of the key matched.
pub(crate) fn same_key(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

/// Check the API key among the parameters against the downloader's.
fn check_key(p: &HashMap<String, String>, expected: &str) -> Result<(), &'static str> {
    let key = p
        .get("apikey")
        .or_else(|| p.get("nzbkey"))
        .map(String::as_str)
        .unwrap_or("");
    if key.is_empty() {
        return Err("API Key Required");
    }
    if expected.is_empty() || !same_key(key, expected) {
        return Err("API Key Incorrect");
    }
    Ok(())
}

fn size_text(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut v = bytes as f64;
    let mut u = 0;
    while v >= 1024.0 && u < UNITS.len() - 1 {
        v /= 1024.0;
        u += 1;
    }
    format!("{v:.1} {}", UNITS[u])
}

fn mb(bytes: u64) -> String {
    format!("{:.2}", bytes as f64 / 1024.0 / 1024.0)
}

/// Seconds as SABnzbd's "H:MM:SS".
fn time_left(secs: u64) -> String {
    format!("{}:{:02}:{:02}", secs / 3600, secs / 60 % 60, secs % 60)
}

fn priority_text(p: UsenetPriority) -> &'static str {
    p.label()
}

/// SABnzbd's priority parameter: -100 is "the category's", -2 "paused".
fn parse_priority(value: Option<&String>) -> (Option<UsenetPriority>, bool) {
    match value.and_then(|v| v.trim().parse::<i64>().ok()) {
        Some(-2) => (None, true),
        Some(v) => (UsenetPriority::from_sab(v), false),
        None => (None, false),
    }
}

fn queue_status(s: JobStatus) -> &'static str {
    match s {
        JobStatus::Paused => "Paused",
        JobStatus::Checking => "Checking",
        JobStatus::Downloading => "Downloading",
        _ => "Queued",
    }
}

fn history_status(s: JobStatus) -> &'static str {
    match s {
        JobStatus::Completed => "Completed",
        JobStatus::Failed => "Failed",
        JobStatus::Verifying => "Verifying",
        JobStatus::Repairing => "Repairing",
        JobStatus::Unpacking => "Extracting",
        JobStatus::Moving => "Moving",
        JobStatus::Running => "Running",
        _ => "Queued",
    }
}

/// The limit as a percentage of the line, as SABnzbd reports it.
fn limit_percent(limit: &LimitStatus) -> String {
    if limit.bytes == 0 || limit.line_speed <= 0.0 {
        return "100".into();
    }
    let percent = limit.bytes as f64 / (limit.line_speed * 1024.0 * 1024.0) * 100.0;
    format!("{}", percent.round().clamp(1.0, 100.0))
}

/// SABnzbd's limit: a percentage, or bytes per second with a K or M.
/// Nothing or 0 means no limit.
fn parse_limit(value: &str) -> Option<SpeedLimit> {
    let value = value.trim().to_uppercase();
    let (number, mbs) = match value.strip_suffix(['K', 'M']) {
        Some(n) if value.ends_with('K') => (n, Some(1.0 / 1024.0)),
        Some(n) => (n, Some(1.0)),
        None => (value.trim_end_matches('%'), None),
    };
    let number: f64 = if number.is_empty() {
        0.0
    } else {
        number.trim().parse().ok()?
    };
    Some(match mbs {
        Some(scale) => SpeedLimit {
            value: number * scale,
            unit: LimitUnit::Mbs,
        },
        None => SpeedLimit {
            value: if number == 0.0 { 100.0 } else { number },
            unit: LimitUnit::Percent,
        },
    })
}

fn queue_slot(j: &QueueJob, index: usize) -> Value {
    let left = j.size.saturating_sub(j.downloaded);
    json!({
        "index": index,
        "nzo_id": j.id,
        "filename": j.name,
        "cat": if j.category.is_empty() { "*" } else { &j.category },
        "priority": priority_text(j.priority),
        "status": queue_status(j.status),
        "mb": mb(j.size),
        "mbleft": mb(left),
        "size": size_text(j.size),
        "sizeleft": size_text(left),
        "percentage": format!("{}", j.progress.floor() as u64),
        "timeleft": time_left(j.eta.unwrap_or(0)),
        "missing": j.missing_articles,
        "has_rating": false,
        "labels": [],
        "script": "None",
        "unpackopts": "3",
        "password": "",
    })
}

impl Usenet {
    fn sab_categories(&self) -> Vec<Value> {
        let cfg = self.usenet_config();
        let mut cats = vec![
            json!({ "name": "*", "order": 0, "pp": "3", "script": "None", "dir": "", "newzbin": "", "priority": 0 }),
        ];
        for (i, c) in cfg.categories.iter().enumerate() {
            let dir = if c.folder.trim().is_empty() {
                c.name.clone()
            } else {
                c.folder.trim().to_string()
            };
            cats.push(json!({
                "name": c.name,
                "order": i + 1,
                "pp": "3",
                "script": if c.script.is_empty() { "None" } else { &c.script },
                "dir": dir,
                "newzbin": "",
                "priority": c.priority.sab_value(),
            }));
        }
        cats
    }

    fn sab_get_config(&self) -> Value {
        let cfg = self.usenet_config();
        let incomplete = super::queue::incomplete_dir(&cfg)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        json!({
            "config": {
                "misc": {
                    "complete_dir": cfg.complete_dir,
                    "download_dir": incomplete,
                    "dirscan_dir": cfg.watch_dir,
                    "enable_tv_sorting": 0,
                    "enable_movie_sorting": 0,
                    "enable_date_sorting": 0,
                    "tv_categories": [],
                    "movie_categories": [],
                    "date_categories": [],
                    "pre_check": 0,
                    "history_retention": "0",
                    "history_retention_option": "all",
                    "history_retention_number": 0,
                    "api_key": "",
                    "nzb_key": "",
                },
                "categories": self.sab_categories(),
                "servers": [],
                "sorters": [],
            }
        })
    }

    fn sab_queue(&self, p: &HashMap<String, String>) -> Value {
        let Ok((paused, jobs)) = self.queue_list() else {
            return json!({ "queue": { "slots": [] } });
        };
        let cat = p
            .get("cat")
            .or_else(|| p.get("category"))
            .filter(|c| !c.is_empty() && *c != "*");
        let search = p
            .get("search")
            .map(|s| s.to_lowercase())
            .filter(|s| !s.is_empty());
        let ids: Option<Vec<&str>> = p.get("nzo_ids").map(|v| v.split(',').collect());
        let visible: Vec<&QueueJob> = jobs
            .iter()
            .filter(|j| !j.status.is_post_processing())
            .filter(|j| cat.is_none_or(|c| j.category.eq_ignore_ascii_case(c)))
            .filter(|j| {
                search
                    .as_ref()
                    .is_none_or(|s| j.name.to_lowercase().contains(s))
            })
            .filter(|j| ids.as_ref().is_none_or(|ids| ids.contains(&j.id.as_str())))
            .collect();
        let start = p
            .get("start")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0usize);
        let limit = p
            .get("limit")
            .and_then(|s| s.parse().ok())
            .filter(|l| *l > 0)
            .unwrap_or(usize::MAX);
        let total: u64 = visible.iter().map(|j| j.size).sum();
        let left: u64 = visible
            .iter()
            .map(|j| j.size.saturating_sub(j.downloaded))
            .sum();
        let speed = self.current_speed();
        let slots: Vec<Value> = visible
            .iter()
            .enumerate()
            .skip(start)
            .take(limit)
            .map(|(i, j)| queue_slot(j, i))
            .collect();
        let speed_limit = self.limit_status();
        let downloading = visible.iter().any(|j| j.status == JobStatus::Downloading);
        json!({
            "queue": {
                "status": if paused { "Paused" } else if downloading { "Downloading" } else { "Idle" },
                "paused": paused,
                "speed": format!("{} ", size_text(speed).replace(" B", "").replace(".0", "")),
                "kbpersec": format!("{:.2}", speed as f64 / 1024.0),
                "speedlimit": limit_percent(&speed_limit),
                "speedlimit_abs": if speed_limit.bytes > 0 { speed_limit.bytes.to_string() } else { String::new() },
                "mb": mb(total),
                "mbleft": mb(left),
                "size": size_text(total),
                "sizeleft": size_text(left),
                "noofslots": slots.len(),
                "noofslots_total": visible.len(),
                "start": start,
                "limit": if limit == usize::MAX { 0 } else { limit },
                "timeleft": time_left(left.checked_div(speed).unwrap_or(0)),
                "version": VERSION,
                "slots": slots,
            }
        })
    }

    async fn sab_history(&self, p: &HashMap<String, String>) -> Value {
        let cat = p
            .get("cat")
            .or_else(|| p.get("category"))
            .filter(|c| !c.is_empty() && *c != "*")
            .cloned();
        let search = p.get("search").filter(|s| !s.is_empty()).cloned();
        let failed_only = p.get("failed_only").is_some_and(|v| v == "1");
        let start = p.get("start").and_then(|s| s.parse().ok()).unwrap_or(0i64);
        let limit = p
            .get("limit")
            .and_then(|s| s.parse().ok())
            .filter(|l| *l > 0)
            .unwrap_or(1000i64);

        // Jobs being post-processed show at the top of the history, as in SABnzbd.
        let mut slots: Vec<Value> = Vec::new();
        if start == 0
            && !failed_only
            && let Ok(q) = self.queue.lock()
        {
            for j in q.jobs.iter().filter(|j| j.status.is_post_processing()) {
                if cat
                    .as_ref()
                    .is_some_and(|c| !j.category.eq_ignore_ascii_case(c))
                {
                    continue;
                }
                slots.push(json!({
                    "nzo_id": j.id,
                    "name": j.name,
                    "nzb_name": format!("{}.nzb", j.name),
                    "category": if j.category.is_empty() { "*" } else { &j.category },
                    "status": history_status(j.status),
                    "fail_message": "",
                    "storage": "",
                    "path": j.work_dir.to_string_lossy(),
                    "bytes": j.total_bytes(),
                    "size": size_text(j.total_bytes()),
                    "download_time": j.download_secs,
                    "postproc_time": 0,
                    "completed": 0,
                    "stage_log": [],
                    "script": "None",
                    "url": "",
                }));
            }
        }
        let (items, total) = self
            .history(cat, search, failed_only, start, limit)
            .await
            .unwrap_or_default();
        let mut total_bytes = 0u64;
        for h in &items {
            total_bytes += h.downloaded.max(0) as u64;
            slots.push(json!({
                "nzo_id": h.id,
                "name": h.name,
                "nzb_name": format!("{}.nzb", h.name),
                "category": if h.category.is_empty() { "*" } else { &h.category },
                "status": history_status(h.status),
                "fail_message": h.fail_message.clone().unwrap_or_default(),
                "storage": h.storage.clone().unwrap_or_default(),
                "path": h.work_dir,
                "bytes": h.downloaded,
                "size": size_text(h.downloaded.max(0) as u64),
                "download_time": h.download_secs,
                "postproc_time": 0,
                "completed": h.completed_at.unwrap_or(0),
                "stage_log": h.post_log.iter().map(|s| json!({ "name": s.stage, "actions": [s.message] })).collect::<Vec<_>>(),
                "script": "None",
                "url": "",
            }));
        }
        json!({
            "history": {
                "noofslots": total as usize + slots.len() - items.len(),
                "total_size": size_text(total_bytes),
                "slots": slots,
            }
        })
    }

    async fn sab_add(
        &self,
        p: &HashMap<String, String>,
        files: Vec<(Option<String>, Vec<u8>)>,
        url: Option<&str>,
    ) -> HttpResponse {
        let (priority, paused) = parse_priority(p.get("priority"));
        let base = NewJob {
            name: p.get("nzbname").filter(|n| !n.trim().is_empty()).cloned(),
            category: p.get("cat").cloned(),
            priority,
            password: p.get("password").filter(|v| !v.is_empty()).cloned(),
            paused,
            source: "api".into(),
            ..Default::default()
        };
        let mut ids = Vec::new();
        if let Some(url) = url {
            match self.add_url(url, base).await {
                Ok(id) => ids.push(id),
                Err(e) => return error(&e.to_string()),
            }
        } else {
            if files.is_empty() {
                return error("No NZB file was sent");
            }
            for (filename, data) in files {
                let new = NewJob {
                    data,
                    filename,
                    ..base.clone()
                };
                match self.add_job(new).await {
                    Ok(id) => ids.push(id),
                    Err(e) => return error(&e.to_string()),
                }
            }
        }
        ok(json!({ "status": true, "nzo_ids": ids }))
    }

    async fn sab_dispatch(
        &self,
        p: HashMap<String, String>,
        files: Vec<(Option<String>, Vec<u8>)>,
    ) -> HttpResponse {
        let cfg = self.usenet_config();
        let mode = p.get("mode").map(String::as_str).unwrap_or("");
        if mode == "version" {
            return ok(json!({ "version": VERSION }));
        }
        if !cfg.enabled {
            return error("Playarr's downloader is turned off");
        }
        if let Err(e) = check_key(&p, &cfg.api_key) {
            return error(e);
        }
        let name = p.get("name").map(String::as_str).unwrap_or("");
        let value = p.get("value").cloned().unwrap_or_default();
        let value2 = p.get("value2").cloned().unwrap_or_default();
        let del_files = p.get("del_files").is_some_and(|v| v == "1");
        let ids = || {
            value
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect::<Vec<_>>()
        };

        match mode {
            "auth" => ok(json!({ "auth": "apikey" })),
            "get_config" => ok(self.sab_get_config()),
            "get_cats" => {
                let mut cats = vec!["*".to_string()];
                cats.extend(cfg.categories.iter().map(|c| c.name.clone()));
                ok(json!({ "categories": cats }))
            }
            "fullstatus" | "status" => {
                let paused = self.queue_list().map(|(p, _)| p).unwrap_or(false);
                ok(json!({ "status": {
                    "version": VERSION,
                    "paused": paused,
                    "completedir": cfg.complete_dir,
                    "downloaddir": super::queue::incomplete_dir(&cfg).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
                    "speed": self.current_speed(),
                    "servers": [],
                    "warnings": [],
                }}))
            }
            "warnings" => ok(json!({ "warnings": [] })),
            "config" if name == "speedlimit" => {
                match parse_limit(&value).map(|l| self.set_limit(l)) {
                    Some(Ok(())) => ok(json!({ "status": true })),
                    Some(Err(e)) => error(&e.to_string()),
                    None => error("Not a speed limit"),
                }
            }
            "server_stats" => {
                let totals = self.server_totals().await.unwrap_or_default();
                let shape = |t: &[&ServerTotals]| {
                    json!({
                        "total": t.iter().map(|t| t.total).sum::<i64>(),
                        "month": t.iter().map(|t| t.month).sum::<i64>(),
                        "week": t.iter().map(|t| t.week).sum::<i64>(),
                        "day": t.iter().map(|t| t.today).sum::<i64>(),
                    })
                };
                let mut out = shape(&totals.iter().collect::<Vec<_>>());
                out["servers"] = cfg
                    .servers
                    .iter()
                    .filter_map(|s| {
                        let t = totals.iter().find(|t| t.server_id == s.id)?;
                        Some((s.name.clone(), shape(&[t])))
                    })
                    .collect::<serde_json::Map<String, Value>>()
                    .into();
                ok(out)
            }
            "addfile" => self.sab_add(&p, files, None).await,
            "addurl" => {
                if name.is_empty() {
                    return error("No URL given");
                }
                self.sab_add(&p, files, Some(name)).await
            }
            "pause" => {
                let _ = self.set_paused(true);
                ok(json!({ "status": true }))
            }
            "resume" => {
                let _ = self.set_paused(false);
                ok(json!({ "status": true }))
            }
            "queue" => match name {
                "" => ok(self.sab_queue(&p)),
                "delete" => {
                    let targets = if value == "all" {
                        self.queue_list()
                            .map(|(_, j)| {
                                j.into_iter()
                                    .filter(|j| !j.status.is_post_processing())
                                    .map(|j| j.id)
                                    .collect()
                            })
                            .unwrap_or_default()
                    } else {
                        ids()
                    };
                    let mut removed = Vec::new();
                    for id in targets {
                        if self.delete_job(&id, del_files).await.is_ok() {
                            removed.push(id);
                        }
                    }
                    ok(json!({ "status": !removed.is_empty(), "nzo_ids": removed }))
                }
                "pause" | "resume" => {
                    let mut done = Vec::new();
                    for id in ids() {
                        let r = if name == "pause" {
                            self.pause_job(&id)
                        } else {
                            self.resume_job(&id)
                        };
                        if r.is_ok() {
                            done.push(id);
                        }
                    }
                    ok(json!({ "status": !done.is_empty(), "nzo_ids": done }))
                }
                "priority" => {
                    let (prio, paused) = parse_priority(Some(&value2));
                    let mut position = -1i64;
                    for id in ids() {
                        if paused {
                            let _ = self.pause_job(&id);
                        } else if let Some(p) = prio
                            && self.set_priority(&id, p).is_ok()
                        {
                            position = self
                                .queue_list()
                                .ok()
                                .and_then(|(_, j)| j.iter().position(|x| x.id == id))
                                .map_or(-1, |i| i as i64);
                        }
                    }
                    ok(json!({ "position": position }))
                }
                "rename" => {
                    let password = p.get("password").cloned();
                    match self.rename_job(&value, &value2, password) {
                        Ok(()) => ok(json!({ "status": true })),
                        Err(e) => error(&e.to_string()),
                    }
                }
                _ => error("Not implemented"),
            },
            "history" => match name {
                "" => ok(self.sab_history(&p).await),
                "delete" => {
                    let targets: Vec<String> = if value == "all"
                        || value == "failed"
                        || value == "completed"
                    {
                        let failed = value == "failed";
                        let (items, _) = self
                            .history(None, None, failed, 0, 100_000)
                            .await
                            .unwrap_or_default();
                        items
                            .into_iter()
                            .filter(|h| value != "completed" || h.status == JobStatus::Completed)
                            .map(|h| h.id)
                            .collect()
                    } else {
                        ids()
                    };
                    let mut any = false;
                    for id in targets {
                        any |= self.delete_history(&id, del_files).await.is_ok();
                    }
                    ok(json!({ "status": any }))
                }
                _ => error("Not implemented"),
            },
            "retry" => match self.retry_job(&value).await {
                Ok(id) => ok(json!({ "status": true, "nzo_id": id })),
                Err(e) => error(&e.to_string()),
            },
            "change_cat" => match self.set_category(&value, &value2) {
                Ok(()) => ok(json!({ "status": true })),
                Err(e) => error(&e.to_string()),
            },
            "switch" => {
                let index = value2.parse::<usize>().unwrap_or(0);
                match self.move_job(&value, index) {
                    Ok(pos) => {
                        let prio = self
                            .lock_queue()
                            .ok()
                            .and_then(|q| q.get(&value).map(|j| j.priority.sab_value()))
                            .unwrap_or(0);
                        ok(json!({ "result": { "position": pos, "priority": prio } }))
                    }
                    Err(e) => error(&e.to_string()),
                }
            }
            _ => error("Not implemented"),
        }
    }
}

/// GET or POST `/sabnzbd/api`. Parameters come from the query string and,
/// for POST, from a urlencoded or multipart body (where `name`/`nzbfile`
/// carries the NZB for `addfile`).
async fn sab_api(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    payload: web::Payload,
) -> HttpResponse {
    let mut params: HashMap<String, String> =
        web::Query::<HashMap<String, String>>::from_query(req.query_string())
            .map(|q| q.into_inner())
            .unwrap_or_default();
    let mut files = Vec::new();
    let content_type = req
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if req.method() == actix_web::http::Method::POST {
        let mut payload = payload.into_inner();
        if content_type.starts_with("multipart/form-data") {
            // Before reading the upload; a key among its fields is checked as
            // soon as it is read
            let cfg = usenet.usenet_config();
            let known = check_key(&params, &cfg.api_key);
            if let Err(e) = known
                && (params.contains_key("apikey") || params.contains_key("nzbkey"))
            {
                return error(e);
            }
            let trusted = |fields: &HashMap<String, String>| {
                known.is_ok() || check_key(fields, &cfg.api_key).is_ok()
            };
            let multipart = match Multipart::from_request(&req, &mut payload).await {
                Ok(m) => m,
                Err(e) => return error(&format!("Invalid upload: {e}")),
            };
            match read_multipart(multipart, &["name", "nzbfile"], trusted).await {
                Ok(upload) => {
                    files = upload.files;
                    for (k, v) in upload.fields {
                        params.entry(k).or_insert(v);
                    }
                }
                Err(e) => return error(&e.to_string()),
            }
        } else if content_type.starts_with("application/x-www-form-urlencoded") {
            let bytes = match web::Bytes::from_request(&req, &mut payload).await {
                Ok(b) => b,
                Err(e) => return error(&e.to_string()),
            };
            let text = String::from_utf8_lossy(&bytes);
            if let Ok(form) = web::Query::<HashMap<String, String>>::from_query(&text) {
                for (k, v) in form.into_inner() {
                    params.entry(k).or_insert(v);
                }
            }
        }
    }
    usenet.sab_dispatch(params, files).await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource(["/sabnzbd/api", "/sabnzbd/api/"])
            // Of urlencoded bodies, which carry no files
            .app_data(web::PayloadConfig::new(1024 * 1024))
            .route(web::get().to(sab_api))
            .route(web::post().to(sab_api)),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::{App, test as http};

    #[test]
    fn speed_limits_in_sabnzbds_forms() {
        let is = |text: &str, value: f64, unit: LimitUnit| {
            assert_eq!(parse_limit(text), Some(SpeedLimit { value, unit }), "{text}");
        };
        is("50", 50.0, LimitUnit::Percent);
        is("0", 100.0, LimitUnit::Percent);
        is("", 100.0, LimitUnit::Percent);
        is("4M", 4.0, LimitUnit::Mbs);
        is("512k", 0.5, LimitUnit::Mbs);
        assert_eq!(parse_limit("fast"), None);
    }

    #[test]
    fn formats() {
        assert_eq!(time_left(3725), "1:02:05");
        assert_eq!(size_text(1536), "1.5 KB");
        assert_eq!(mb(1024 * 1024 * 3 / 2), "1.50");
        assert!(same_key("abc", "abc"));
        assert!(!same_key("abc", "abd"));
        assert!(!same_key("abc", "ab"));
        assert_eq!(parse_priority(Some(&"-2".to_string())), (None, true));
        assert_eq!(parse_priority(Some(&"-100".to_string())), (None, false));
        assert_eq!(
            parse_priority(Some(&"1".to_string())),
            (Some(UsenetPriority::High), false)
        );
    }

    #[actix_web::test]
    async fn uploads_need_the_key_before_they_are_read() {
        let h = crate::usenet::tests::harness(vec![], |c| c.api_key = "k3y".into()).await;
        let app = http::init_service(
            App::new()
                .app_data(web::Data::new(h.usenet.clone()))
                .configure(configure),
        )
        .await;
        let nzb = String::from_utf8(crate::usenet::nzb::build(
            &[("ep.mkv", vec![("e1@x", 100)])],
            None,
        ))
        .unwrap();
        let part = |disposition: &str, body: &str| {
            format!("--XyZ\r\nContent-Disposition: form-data; {disposition}\r\n\r\n{body}\r\n")
        };
        let file = |body: &str| part("name=\"name\"; filename=\"a.nzb\"", body);
        let post = |query: &str, body: String| {
            http::TestRequest::post()
                .uri(&format!("/sabnzbd/api?mode=addfile&output=json{query}"))
                .insert_header((CONTENT_TYPE, "multipart/form-data; boundary=XyZ"))
                .set_payload(body + "--XyZ--\r\n")
                .to_request()
        };
        // Not even looked at with a wrong key
        let v: Value =
            http::call_and_read_body_json(&app, post("&apikey=bad", "garbage".into())).await;
        assert_eq!(v["error"], "API Key Incorrect");
        let huge = " ".repeat(17 * 1024 * 1024);
        let v: Value = http::call_and_read_body_json(&app, post("", file(&huge))).await;
        assert!(v["error"].as_str().unwrap().contains("too large"), "{v}");
        let v: Value = http::call_and_read_body_json(&app, post("", file(&nzb))).await;
        assert_eq!(v["error"], "API Key Required");
        // The key may be a field of the form
        let body = part("name=\"apikey\"", "k3y") + &file(&(nzb + &huge));
        let v: Value = http::call_and_read_body_json(&app, post("", body)).await;
        assert_eq!(v["status"], true, "{v}");
    }

    /// Talks to the API the way Sonarr's SABnzbd client does.
    #[actix_web::test]
    async fn sonarr_style_round_trip() {
        let h = crate::usenet::tests::harness(vec![], |c| {
            c.api_key = "k3y".into();
            c.categories.push(crate::config::models::UsenetCategory {
                name: "tv".into(),
                priority: UsenetPriority::Normal,
                folder: String::new(),
                script: String::new(),
            });
        })
        .await;
        let app = http::init_service(
            App::new()
                .app_data(web::Data::new(h.usenet.clone()))
                .configure(configure),
        )
        .await;
        let get = |q: &str| {
            http::TestRequest::get()
                .uri(&format!("/sabnzbd/api?output=json&{q}"))
                .to_request()
        };

        let v: Value = http::call_and_read_body_json(&app, get("mode=version")).await;
        assert_eq!(v["version"], VERSION);
        let v: Value =
            http::call_and_read_body_json(&app, get("mode=get_config&apikey=wrong")).await;
        assert_eq!(v["error"], "API Key Incorrect");
        let v: Value = http::call_and_read_body_json(&app, get("mode=get_config&apikey=k3y")).await;
        assert_eq!(v["config"]["categories"][1]["name"], "tv");
        assert_eq!(v["config"]["categories"][1]["dir"], "tv");

        // addfile: multipart with the NZB in the "name" field.
        let nzb = crate::usenet::nzb::build(&[("ep.mkv", vec![("e1@x", 100)])], None);
        let boundary = "XyZ";
        let mut body = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"name\"; filename=\"Show.S01E01.nzb\"\r\nContent-Type: application/x-nzb\r\n\r\n"
        )
        .into_bytes();
        body.extend_from_slice(&nzb);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        let req = http::TestRequest::post()
            .uri("/sabnzbd/api?mode=addfile&cat=tv&priority=-100&apikey=k3y&output=json")
            .insert_header((
                CONTENT_TYPE,
                format!("multipart/form-data; boundary={boundary}"),
            ))
            .set_payload(body)
            .to_request();
        let v: Value = http::call_and_read_body_json(&app, req).await;
        assert_eq!(v["status"], true, "{v}");
        let id = v["nzo_ids"][0].as_str().unwrap().to_string();

        let v: Value =
            http::call_and_read_body_json(&app, get("mode=queue&start=0&limit=0&apikey=k3y")).await;
        let slot = &v["queue"]["slots"][0];
        assert_eq!(slot["nzo_id"], id.as_str());
        assert_eq!(slot["cat"], "tv");
        assert_eq!(slot["filename"], "Show.S01E01");

        let v: Value = http::call_and_read_body_json(
            &app,
            get(&format!("mode=queue&name=pause&value={id}&apikey=k3y")),
        )
        .await;
        assert_eq!(v["status"], true);
        let v: Value = http::call_and_read_body_json(&app, get("mode=queue&apikey=k3y")).await;
        assert_eq!(v["queue"]["slots"][0]["status"], "Paused");

        let v: Value = http::call_and_read_body_json(
            &app,
            get(&format!(
                "mode=queue&name=delete&del_files=1&value={id}&apikey=k3y"
            )),
        )
        .await;
        assert_eq!(v["nzo_ids"][0], id.as_str());
        let v: Value = http::call_and_read_body_json(
            &app,
            get("mode=history&start=0&limit=60&category=tv&apikey=k3y"),
        )
        .await;
        assert_eq!(v["history"]["slots"].as_array().unwrap().len(), 0);
    }
}
