//! Playarr's own Usenet index: it reads the headers of chosen newsgroups
//! from a news server, puts the articles of each post together, and makes a
//! release with an NZB of every post that is complete. The releases are
//! searched with the indexers (as "Playarr headers"), so they show up in
//! Indexer search, the RSS rules and the Newznab feed Sonarr and Radarr read.
//!
//! Each run, for every group: new articles since the last run (at most
//! `max_articles_per_run`; a new group starts with its newest
//! `initial_articles`), then older ones back to `backfill_days`. Headers are
//! read with XOVER in chunks and stored as they come, so a run that stops
//! halfway keeps what it read.

pub mod store;
pub mod subject;

use std::sync::{Arc, LazyLock};
use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, guard, web};
use log::{info, warn};
use regex::Regex;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::config::SharedConfig;
use crate::config::models::{HeaderIndexConfig, NewsServerConfig};
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::indexers::IndexerOutcome;
use crate::indexers::newznab::{Query, Release};
use crate::usenet::Usenet;
use crate::usenet::nntp::{NntpConnection, NntpError};
use crate::usenet::queue::NewJob;
use crate::users::{Permission, require};

/// The id and name the index has among the indexers.
pub const LOCAL_ID: &str = "playarr-headers";
pub const LOCAL_NAME: &str = "Playarr headers";
/// Articles asked for with one XOVER.
const CHUNK: u64 = 5_000;

static GROUP_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9][a-z0-9.+_\-]{0,200}$").unwrap());

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn internal(e: impl std::fmt::Display) -> Error {
    Error::InternalError(color_eyre::eyre::eyre!("{e}"))
}

/// A newsgroup that is read, and how far.
#[derive(Debug, Clone, Serialize)]
pub struct Group {
    pub name: String,
    pub enabled: bool,
    pub first_article: Option<u64>,
    pub last_article: Option<u64>,
    pub oldest_post: Option<i64>,
    pub newest_post: Option<i64>,
    pub backfill_done: bool,
    pub headers: u64,
    pub last_run_at: Option<i64>,
    pub last_error: Option<String>,
    pub added_at: i64,
}

fn groups(c: &rusqlite::Connection) -> rusqlite::Result<Vec<Group>> {
    let mut q = c.prepare(
        "SELECT name, enabled, first_article, last_article, oldest_post, newest_post, backfill_done, headers, last_run_at, last_error, added_at
         FROM header_groups ORDER BY name",
    )?;
    q.query_map([], |r| {
        Ok(Group {
            name: r.get(0)?,
            enabled: r.get(1)?,
            first_article: r.get::<_, Option<i64>>(2)?.map(|n| n as u64),
            last_article: r.get::<_, Option<i64>>(3)?.map(|n| n as u64),
            oldest_post: r.get(4)?,
            newest_post: r.get(5)?,
            backfill_done: r.get(6)?,
            headers: r.get::<_, i64>(7)? as u64,
            last_run_at: r.get(8)?,
            last_error: r.get(9)?,
            added_at: r.get(10)?,
        })
    })?
    .collect()
}

/// The service, shared as `web::Data<HeaderIndex>`.
#[derive(Clone)]
pub struct HeaderIndex {
    config: SharedConfig,
    db: Db,
    /// One run at a time.
    busy: Arc<tokio::sync::Mutex<()>>,
}

impl HeaderIndex {
    pub fn new(config: SharedConfig, db: Db) -> Self {
        Self {
            config,
            db,
            busy: Default::default(),
        }
    }

    fn settings(&self) -> HeaderIndexConfig {
        self.config
            .read()
            .map(|c| c.header_index.clone())
            .unwrap_or_default()
    }

    /// The news server headers are read from.
    fn server(&self, cfg: &HeaderIndexConfig) -> std::result::Result<NewsServerConfig, String> {
        let servers = self
            .config
            .read()
            .map(|c| c.usenet.servers.clone())
            .unwrap_or_default();
        let mut on: Vec<NewsServerConfig> = servers.into_iter().filter(|s| s.enabled).collect();
        on.sort_by_key(|s| (s.optional, s.priority));
        if cfg.server_id.is_empty() {
            on.into_iter()
                .next()
                .ok_or_else(|| "Add a news server to the downloader first".to_string())
        } else {
            on.into_iter()
                .find(|s| s.id == cfg.server_id)
                .ok_or_else(|| "The chosen news server is gone or turned off".to_string())
        }
    }

    /// Read every group once, then make releases. Returns what was done.
    pub async fn update(&self) -> std::result::Result<String, String> {
        let _busy = self.busy.lock().await;
        let cfg = self.settings();
        let server = self.server(&cfg)?;
        let enabled: Vec<Group> = self
            .db
            .read(groups)
            .await
            .map_err(|e| e.to_string())?
            .into_iter()
            .filter(|g| g.enabled)
            .collect();
        let mut read = 0u64;
        let mut failed = Vec::new();
        if !enabled.is_empty() {
            let mut conn = NntpConnection::connect(&server)
                .await
                .map_err(|e| format!("{}: {e}", server.name))?;
            for g in &enabled {
                match self.update_group(&mut conn, &cfg, g).await {
                    Ok(n) => read += n,
                    Err(e) => {
                        let message = e.to_string();
                        warn!("Reading headers of {} failed: {message}", g.name);
                        let (name, m) = (g.name.clone(), message.clone());
                        let _ = self
                            .db
                            .write(move |c| {
                                c.execute(
                                    "UPDATE header_groups SET last_error = ?2, last_run_at = ?3 WHERE name = ?1",
                                    params![name, m, now()],
                                )
                            })
                            .await;
                        failed.push(format!("{}: {message}", g.name));
                        // A dead connection fails every other group too.
                        if !matches!(e, NntpError::Protocol(_)) {
                            break;
                        }
                    }
                }
            }
            conn.quit().await;
        }
        let made = self
            .db
            .write(move |c| store::make_releases(c, &cfg, now()))
            .await
            .map_err(|e| e.to_string())?;
        let summary = format!(
            "Read {read} headers from {} groups; {} new releases, {} posts dropped",
            enabled.len(),
            made.releases,
            made.dropped
        );
        info!("Header index: {summary}");
        if failed.is_empty() {
            Ok(summary)
        } else {
            Err(format!("{summary}. {}", failed.join("; ")))
        }
    }

    /// Read one group's new and older articles. Returns how many headers.
    async fn update_group(
        &self,
        conn: &mut NntpConnection,
        cfg: &HeaderIndexConfig,
        g: &Group,
    ) -> std::result::Result<u64, NntpError> {
        let (_, low, high) = conn.group(&g.name).await?;
        let mut read = 0;
        // A server that renumbered starts over.
        let last = g.last_article.filter(|l| *l <= high);
        let start = match last {
            Some(l) => l + 1,
            None => high
                .saturating_sub(cfg.initial_articles.max(1) - 1)
                .max(low),
        };
        let end = high.min(start.saturating_add(cfg.max_articles_per_run.max(1) - 1));
        let mut from = start;
        while from <= end && high > 0 {
            let to = (from + CHUNK - 1).min(end);
            read += self.read_chunk(conn, &g.name, from, to, false).await?;
            from = to + 1;
        }
        let done = self.db.read({
            let name = g.name.clone();
            move |c| {
                c.query_row(
                    "SELECT first_article, backfill_done FROM header_groups WHERE name = ?1",
                    [name],
                    |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, bool>(1)?)),
                )
                .optional()
            }
        });
        let Ok(Some((Some(first), backfilled))) = done.await else {
            return Ok(read);
        };
        if cfg.backfill_days > 0 && !backfilled {
            let oldest_wanted = now() - cfg.backfill_days as i64 * 86_400;
            let stop = (first as u64).saturating_sub(cfg.backfill_per_run).max(low);
            let mut to = (first as u64).saturating_sub(1);
            while to >= stop && to > 0 {
                let from = to.saturating_sub(CHUNK - 1).max(stop);
                read += self.read_chunk(conn, &g.name, from, to, true).await?;
                let (oldest, name) = (oldest_wanted, g.name.clone());
                let reached = self
                    .db
                    .read(move |c| {
                        c.query_row(
                            "SELECT coalesce(oldest_post, 0) FROM header_groups WHERE name = ?1",
                            [name],
                            |r| r.get::<_, i64>(0),
                        )
                    })
                    .await
                    .map(|o| o > 0 && o <= oldest)
                    .unwrap_or(false);
                if reached || from <= low {
                    let name = g.name.clone();
                    let _ = self
                        .db
                        .write(move |c| {
                            c.execute(
                                "UPDATE header_groups SET backfill_done = 1 WHERE name = ?1",
                                [name],
                            )
                        })
                        .await;
                    break;
                }
                to = from - 1;
            }
        }
        let name = g.name.clone();
        let _ = self
            .db
            .write(move |c| {
                c.execute(
                    "UPDATE header_groups SET last_error = NULL, last_run_at = ?2 WHERE name = ?1",
                    params![name, now()],
                )
            })
            .await;
        Ok(read)
    }

    /// XOVER `from..=to` and store it, moving the group's range out to it.
    async fn read_chunk(
        &self,
        conn: &mut NntpConnection,
        group: &str,
        from: u64,
        to: u64,
        older: bool,
    ) -> std::result::Result<u64, NntpError> {
        let block = conn.xover(from, to).await?;
        let headers = store::parse_overview(&block, now());
        let count = headers.len() as u64;
        let oldest = headers.iter().map(|h| h.posted).min();
        let newest = headers.iter().map(|h| h.posted).max();
        let group = group.to_string();
        let stored = self
            .db
            .write(move |c| {
                let tx = c.transaction()?;
                store::ingest(&tx, &group, &headers, now())?;
                let (first, last) = if older { (Some(from as i64), None) } else { (None, Some(to as i64)) };
                tx.execute(
                    "UPDATE header_groups SET
                        first_article = CASE WHEN ?2 IS NOT NULL THEN ?2 ELSE coalesce(first_article, ?6) END,
                        last_article = coalesce(?3, last_article),
                        oldest_post = CASE WHEN ?4 IS NULL THEN oldest_post ELSE min(coalesce(oldest_post, ?4), ?4) END,
                        newest_post = CASE WHEN ?5 IS NULL THEN newest_post ELSE max(coalesce(newest_post, ?5), ?5) END,
                        headers = headers + ?7
                     WHERE name = ?1",
                    params![group, first, last, oldest, newest, from as i64, count as i64],
                )?;
                tx.commit()
            })
            .await;
        stored.map_err(|e| NntpError::Protocol(format!("storing headers failed: {e}")))?;
        Ok(count)
    }

    /// Search the releases, as one of the indexers. `None` when the index
    /// is off.
    pub async fn search(
        &self,
        query: &Query,
        limit: u32,
    ) -> Option<(IndexerOutcome, Vec<Release>)> {
        if !self.settings().enabled {
            return None;
        }
        let started = std::time::Instant::now();
        let find = store::Find::from(query);
        let found = self.db.read(move |c| store::find(c, &find, limit, 0)).await;
        let outcome = |status, message: Option<String>, count| IndexerOutcome {
            id: LOCAL_ID.into(),
            name: LOCAL_NAME.into(),
            status,
            message,
            count,
            elapsed_ms: started.elapsed().as_millis() as u64,
        };
        Some(match found {
            Ok((_, rows)) => (
                outcome("ok", None, rows.len()),
                rows.iter().map(|r| r.to_release()).collect(),
            ),
            Err(e) => (outcome("error", Some(e.to_string()), 0), Vec::new()),
        })
    }

    /// A release's name and NZB, from an indexer result's link.
    pub async fn nzb_for_link(db: &Db, link: &str) -> Result<(String, Vec<u8>)> {
        let id: i64 = link
            .strip_prefix(store::LINK_PREFIX)
            .and_then(|id| id.parse().ok())
            .ok_or_else(|| Error::NotFound("No such release".into()))?;
        Self::nzb(db, id).await
    }

    async fn nzb(db: &Db, id: i64) -> Result<(String, Vec<u8>)> {
        let (name, gz) = db
            .write(move |c| store::take_nzb(c, id))
            .await?
            .ok_or_else(|| Error::NotFound("No such release".into()))?;
        let data = store::gunzip(&gz).map_err(internal)?;
        Ok((name, data))
    }

    /// Keep the task going for as long as the server runs.
    pub async fn run(self) {
        let task = task();
        task.set_off(!self.settings().enabled);
        task.wait(Duration::from_secs(120)).await;
        loop {
            let cfg = self.settings();
            task.set_off(!cfg.enabled);
            if cfg.enabled {
                let mut run = task.start();
                match self.update().await {
                    Ok(summary) => task.note(summary),
                    Err(e) => run.fail(e),
                }
            }
            task.wait(Duration::from_secs(
                cfg.every_minutes.clamp(5, 1440) as u64 * 60,
            ))
            .await;
        }
    }
}

fn task() -> Arc<crate::tasks::Task> {
    crate::tasks::register(
        "header-index",
        "Usenet header indexing",
        "Reads new headers from the chosen newsgroups and makes releases of the posts that are complete",
        true,
    )
}

/* Routes ─────────────────────────────────────────────────────────────────── */

#[derive(Serialize)]
struct ServerChoice {
    id: String,
    name: String,
}

#[derive(Serialize)]
struct Overview {
    settings: HeaderIndexConfig,
    servers: Vec<ServerChoice>,
    /// Why nothing can be read, when so.
    problem: Option<String>,
    groups: Vec<Group>,
    stats: store::Stats,
}

async fn overview(req: HttpRequest, ix: web::Data<HeaderIndex>) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let settings = ix.settings();
    let servers = ix
        .config
        .read()
        .map(|c| {
            c.usenet
                .servers
                .iter()
                .filter(|s| s.enabled)
                .map(|s| ServerChoice {
                    id: s.id.clone(),
                    name: s.name.clone(),
                })
                .collect()
        })
        .unwrap_or_default();
    let problem = ix.server(&settings).err();
    let (groups, stats) = ix.db.read(|c| Ok((groups(c)?, store::stats(c)?))).await?;
    Ok(HttpResponse::Ok().json(Overview {
        settings,
        servers,
        problem,
        groups,
        stats,
    }))
}

async fn save_settings(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    body: web::Json<HeaderIndexConfig>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let mut s = body.into_inner();
    s.every_minutes = s.every_minutes.clamp(5, 1440);
    s.initial_articles = s.initial_articles.clamp(100, 5_000_000);
    s.max_articles_per_run = s.max_articles_per_run.clamp(1_000, 10_000_000);
    s.backfill_days = s.backfill_days.min(3650);
    s.backfill_per_run = s.backfill_per_run.clamp(1_000, 10_000_000);
    s.min_completion = s.min_completion.clamp(50, 100);
    s.min_size_mb = s.min_size_mb.min(100_000);
    // Saved under the lock, so saves can't overlap or land out of order.
    {
        let mut cfg = ix.config.write().map_err(|_| internal("config lock"))?;
        cfg.header_index = s.clone();
        crate::config::save_config(&cfg).map_err(internal)?;
    }
    task().set_off(!s.enabled);
    Ok(HttpResponse::Ok().json(s))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewGroup {
    name: String,
}

async fn add_group(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    body: web::Json<NewGroup>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let name = body.name.trim().to_lowercase();
    if !GROUP_NAME.is_match(&name) {
        return Err(Error::BadRequest(
            "That isn't a newsgroup name, like alt.binaries.example".into(),
        ));
    }
    let added = ix
        .db
        .write({
            let name = name.clone();
            move |c| {
                c.execute(
                    "INSERT INTO header_groups (name, added_at) VALUES (?1, ?2) ON CONFLICT (name) DO NOTHING",
                    params![name, now()],
                )
            }
        })
        .await?;
    if added == 0 {
        return Err(Error::Conflict(format!("{name} is on the list already")));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "name": name })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GroupChange {
    enabled: bool,
}

async fn change_group(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    name: web::Path<String>,
    body: web::Json<GroupChange>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let (name, enabled) = (name.into_inner(), body.enabled);
    let changed = ix
        .db
        .write(move |c| {
            c.execute(
                "UPDATE header_groups SET enabled = ?2 WHERE name = ?1",
                params![name, enabled],
            )
        })
        .await?;
    if changed == 0 {
        return Err(Error::NotFound("No such newsgroup".into()));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Stop reading a group, and forget its unfinished posts. Its releases stay.
async fn remove_group(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    name: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let _busy = ix.busy.lock().await;
    let name = name.into_inner();
    let removed = ix
        .db
        .write(move |c| {
            let tx = c.transaction()?;
            tx.execute(
                "DELETE FROM header_collections WHERE group_name = ?1",
                [&name],
            )?;
            let n = tx.execute("DELETE FROM header_groups WHERE name = ?1", [&name])?;
            tx.commit()?;
            Ok(n)
        })
        .await?;
    if removed == 0 {
        return Err(Error::NotFound("No such newsgroup".into()));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseQuery {
    q: Option<String>,
    /// 2000 (movies), 5000 (TV), 8000 (other) or one of their subcategories.
    category: Option<u32>,
    page: Option<u32>,
    page_size: Option<u32>,
}

#[derive(Serialize)]
struct ReleasePage {
    total: u64,
    releases: Vec<store::ReleaseRow>,
}

async fn releases(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    q: web::Query<ReleaseQuery>,
) -> Result<HttpResponse> {
    require(&req, Permission::IndexersSearch).await?;
    let q = q.into_inner();
    let size = q.page_size.unwrap_or(50).clamp(1, 200);
    let offset = q.page.unwrap_or(1).max(1).saturating_sub(1) * size;
    let find = store::Find {
        text: q.q.filter(|t| !t.trim().is_empty()),
        categories: q.category.into_iter().collect(),
        ..Default::default()
    };
    let (total, releases) = ix
        .db
        .read(move |c| store::find(c, &find, size, offset))
        .await?;
    Ok(HttpResponse::Ok().json(ReleasePage { total, releases }))
}

fn file_name(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_graphic() && !"\"\\/:*?<>|;%".contains(c) || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

async fn download_nzb(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    id: web::Path<i64>,
) -> Result<HttpResponse> {
    require(&req, Permission::IndexersSearch).await?;
    let (name, data) = HeaderIndex::nzb(&ix.db, id.into_inner()).await?;
    Ok(HttpResponse::Ok()
        .content_type("application/x-nzb")
        .insert_header((
            actix_web::http::header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}.nzb\"", file_name(&name)),
        ))
        .body(data))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct GrabBody {
    category: Option<String>,
    #[serde(default)]
    paused: bool,
}

/// Send a release to Playarr's downloader.
async fn grab(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    usenet: web::Data<Usenet>,
    id: web::Path<i64>,
    body: Option<web::Json<GrabBody>>,
) -> Result<HttpResponse> {
    require(&req, Permission::IndexersSearch).await?;
    require(&req, Permission::DownloadsManage).await?;
    let body = body.map(|b| b.into_inner()).unwrap_or_default();
    let (name, data) = HeaderIndex::nzb(&ix.db, id.into_inner()).await?;
    let job_id = usenet
        .add_job(NewJob {
            data,
            filename: None,
            name: Some(name.clone()),
            category: body.category,
            priority: None,
            password: None,
            paused: body.paused,
            source: "indexer".into(),
        })
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "job_id": job_id,
        "message": format!("Added \"{name}\" to the downloader"),
    })))
}

async fn delete_release(
    req: HttpRequest,
    ix: web::Data<HeaderIndex>,
    id: web::Path<i64>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let id = id.into_inner();
    let n = ix
        .db
        .write(move |c| c.execute("DELETE FROM header_releases WHERE id = ?1", [id]))
        .await?;
    if n == 0 {
        return Err(Error::NotFound("No such release".into()));
    }
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/header-index")
            .guard(guard::Get())
            .to(overview),
    )
    .service(
        web::resource("/header-index/settings")
            .guard(guard::Put())
            .to(save_settings),
    )
    .service(
        web::resource("/header-index/groups")
            .guard(guard::Post())
            .to(add_group),
    )
    .service(
        web::resource("/header-index/groups/{name}")
            .route(web::put().to(change_group))
            .route(web::delete().to(remove_group)),
    )
    .service(
        web::resource("/header-index/releases")
            .guard(guard::Get())
            .to(releases),
    )
    .service(
        web::resource("/header-index/releases/{id}")
            .guard(guard::Delete())
            .to(delete_release),
    )
    .service(
        web::resource("/header-index/releases/{id}/nzb")
            .guard(guard::Get())
            .to(download_nzb),
    )
    .service(
        web::resource("/header-index/releases/{id}/grab")
            .guard(guard::Post())
            .to(grab),
    );
}
