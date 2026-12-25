//! Newznab indexers: configured in `config.toml` (API keys redacted), with
//! their capabilities, daily use and health in the database.
//!
//! Searches go to every enabled indexer at once, each with its own timeout;
//! results are merged, duplicates folded together, and each result gets an
//! opaque id. NZBs are fetched on the server by that id, so indexer API keys
//! (which are in the download links) never reach the browser.

pub mod apps;
pub mod endpoints;
pub mod newznab;
pub mod proxy;
pub mod rss;
pub mod stats;

use std::sync::Arc;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use futures_util::future::join_all;
use log::{info, warn};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;

use crate::config::SharedConfig;
use crate::config::models::IndexerConfig;
use crate::db::Db;
use crate::http_error::{Error, Result};
use newznab::{Caps, Query, Release};

/// Back-off after consecutive failures, in minutes (as Prowlarr does).
const BACKOFF_MINUTES: [i64; 8] = [5, 15, 30, 60, 180, 360, 720, 1440];
/// Search results stay grabbable this long.
const RESULT_TTL: Duration = Duration::from_secs(6 * 3600);
const MAX_CACHED_RESULTS: usize = 20_000;

fn today() -> String {
    chrono::Utc::now().format("%Y-%m-%d").to_string()
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// A result kept on the server so it can be grabbed later by id.
#[derive(Clone)]
pub struct Cached {
    pub release: Release,
    pub indexer_id: String,
    pub indexer_name: String,
    at: Instant,
}

/// The newest releases as last read, one feed for each set of indexers and
/// categories asked for.
type Feed = Option<(Instant, Vec<SearchResult>, Vec<IndexerOutcome>)>;
type Feeds = DashMap<(Vec<String>, Vec<u32>), Arc<tokio::sync::Mutex<Feed>>>;

/// The indexers service, shared as `web::Data<Indexers>`.
#[derive(Clone)]
pub struct Indexers {
    pub(crate) config: SharedConfig,
    pub(crate) db: Db,
    pub(crate) http: reqwest::Client,
    feeds: Arc<Feeds>,
    results: Arc<DashMap<String, Cached>>,
}

/// Health and use of one indexer.
#[derive(Debug, Clone, Default, Serialize)]
pub struct IndexerStatus {
    pub id: String,
    pub failures: i64,
    /// Unix time until which it is skipped after failures.
    pub disabled_until: Option<i64>,
    pub last_error: Option<String>,
    pub last_failure_at: Option<i64>,
    pub last_success_at: Option<i64>,
    pub queries_today: i64,
    pub grabs_today: i64,
    pub caps_fetched_at: Option<i64>,
}

/// How one indexer did in a search.
#[derive(Debug, Clone, Serialize)]
pub struct IndexerOutcome {
    pub id: String,
    pub name: String,
    /// ok, error or skipped
    pub status: &'static str,
    pub message: Option<String>,
    pub count: usize,
    pub elapsed_ms: u64,
}

/// What a search is for, which decides the indexers that take part.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    /// Someone is looking at the results.
    Interactive,
    Automatic,
    /// The newest releases.
    Rss,
}

/// A merged search result, as the browser sees it.
#[derive(Debug, Clone, Serialize)]
pub struct SearchResult {
    /// Opaque id to grab it with.
    pub id: String,
    pub indexer_id: String,
    pub indexer: String,
    /// Other indexers that had the same release.
    pub also_on: Vec<String>,
    #[serde(flatten)]
    pub release: Release,
}

impl Indexers {
    pub fn new(config: SharedConfig, db: Db) -> Self {
        Self {
            config,
            db,
            http: reqwest::Client::builder()
                .user_agent(concat!("Playarr/", env!("CARGO_PKG_VERSION")))
                .timeout(Duration::from_secs(120))
                .build()
                .unwrap_or_default(),
            results: Arc::new(DashMap::new()),
            feeds: Arc::default(),
        }
    }

    pub fn list(&self) -> Vec<IndexerConfig> {
        self.config
            .read()
            .map(|c| c.indexers.clone())
            .unwrap_or_default()
    }

    pub fn get(&self, id: &str) -> Result<IndexerConfig> {
        self.list()
            .into_iter()
            .find(|i| i.id == id)
            .ok_or_else(|| Error::NotFound("No such indexer".into()))
    }

    fn api_url(cfg: &IndexerConfig) -> String {
        let base = cfg.url.trim().trim_end_matches('/');
        let path = cfg.api_path.trim();
        let path = if path.is_empty() { "/api" } else { path };
        format!("{base}/{}", path.trim_start_matches('/'))
    }

    /// One request to an indexer's API. Errors are scrubbed of the key.
    async fn call(
        &self,
        cfg: &IndexerConfig,
        mut query: Vec<(String, String)>,
    ) -> std::result::Result<Vec<u8>, String> {
        if !cfg.api_key.is_empty() {
            query.push(("apikey".into(), cfg.api_key.clone()));
        }
        let timeout = Duration::from_secs(cfg.timeout_secs.clamp(5, 120) as u64);
        let resp = self
            .http
            .get(Self::api_url(cfg))
            .query(&query)
            .timeout(timeout)
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    format!("timed out after {}s", timeout.as_secs())
                } else {
                    crate::http_error::scrub_secrets(&e.to_string())
                }
            })?;
        let status = resp.status();
        let body = resp
            .bytes()
            .await
            .map_err(|e| crate::http_error::scrub_secrets(&e.to_string()))?;
        if !status.is_success() {
            // Many indexers still send a Newznab <error> with the status.
            if let Err(newznab::ParseError::Api(e)) = newznab::parse_results(&body) {
                return Err(e.to_string());
            }
            return Err(format!("HTTP {status}"));
        }
        Ok(body.to_vec())
    }

    /// Fetch and store an indexer's capabilities.
    pub async fn refresh_caps(&self, cfg: &IndexerConfig) -> Result<Caps> {
        let body = self
            .call(cfg, vec![("t".into(), "caps".into())])
            .await
            .map_err(|e| Error::UpstreamError(format!("{}: {e}", cfg.name)))?;
        let caps = newznab::parse_caps(&body)
            .map_err(|e| Error::UpstreamError(format!("{}: {e}", cfg.name)))?;
        let (id, json) = (
            cfg.id.clone(),
            serde_json::to_string(&caps).unwrap_or_default(),
        );
        self.db
            .write(move |c| {
                c.execute(
                    "INSERT INTO indexer_caps (indexer_id, caps, fetched_at) VALUES (?1, ?2, ?3)
                     ON CONFLICT (indexer_id) DO UPDATE SET caps = ?2, fetched_at = ?3",
                    params![id, json, now()],
                )
                .map(|_| ())
            })
            .await?;
        Ok(caps)
    }

    /// Stored capabilities, fetched now when there are none or they are a
    /// week old.
    pub async fn caps(&self, cfg: &IndexerConfig) -> Result<Caps> {
        let id = cfg.id.clone();
        let stored: Option<(String, i64)> = self
            .db
            .read(move |c| {
                c.query_row(
                    "SELECT caps, fetched_at FROM indexer_caps WHERE indexer_id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
            })
            .await?;
        if let Some((json, at)) = &stored
            && now() - at < 7 * 86_400
            && let Ok(caps) = serde_json::from_str(json)
        {
            return Ok(caps);
        }
        match self.refresh_caps(cfg).await {
            Ok(c) => Ok(c),
            // An old copy beats none.
            Err(e) => stored
                .and_then(|(j, _)| serde_json::from_str(&j).ok())
                .ok_or(e),
        }
    }

    pub async fn status(&self) -> Result<Vec<IndexerStatus>> {
        let day = today();
        self.db
            .read(move |c| {
                let mut stmt = c.prepare(
                    "SELECT i.id, COALESCE(h.failures, 0), h.disabled_until, h.last_error, h.last_failure_at,
                            h.last_success_at, COALESCE(u.queries, 0), COALESCE(u.grabs, 0), k.fetched_at
                     FROM (SELECT indexer_id AS id FROM indexer_health
                           UNION SELECT indexer_id FROM indexer_usage WHERE day = ?1
                           UNION SELECT indexer_id FROM indexer_caps) i
                     LEFT JOIN indexer_health h ON h.indexer_id = i.id
                     LEFT JOIN indexer_usage u ON u.indexer_id = i.id AND u.day = ?1
                     LEFT JOIN indexer_caps k ON k.indexer_id = i.id",
                )?;
                stmt.query_map([day], |r| {
                    Ok(IndexerStatus {
                        id: r.get(0)?,
                        failures: r.get(1)?,
                        disabled_until: r.get(2)?,
                        last_error: r.get(3)?,
                        last_failure_at: r.get(4)?,
                        last_success_at: r.get(5)?,
                        queries_today: r.get(6)?,
                        grabs_today: r.get(7)?,
                        caps_fetched_at: r.get(8)?,
                    })
                })?
                .collect()
            })
            .await
    }

    async fn status_of(&self, id: &str) -> IndexerStatus {
        self.status()
            .await
            .ok()
            .and_then(|all| all.into_iter().find(|s| s.id == id))
            .unwrap_or(IndexerStatus {
                id: id.to_string(),
                ..Default::default()
            })
    }

    /// Count a query or grab of an indexer, and how long an answered query
    /// took, and keep track of its health.
    async fn record(
        &self,
        id: &str,
        query: bool,
        grab: bool,
        error: Option<String>,
        elapsed_ms: Option<u64>,
    ) {
        let (id, day, t) = (id.to_string(), today(), now());
        let (ms, answered) = (elapsed_ms.unwrap_or(0) as i64, elapsed_ms.is_some() as i64);
        let result = self
            .db
            .write(move |c| {
                let tx = c.transaction()?;
                tx.execute(
                    "INSERT INTO indexer_usage (indexer_id, day, queries, grabs, failures, response_ms, answered)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT (indexer_id, day) DO UPDATE SET queries = queries + ?3, grabs = grabs + ?4,
                         failures = failures + ?5, response_ms = response_ms + ?6, answered = answered + ?7",
                    params![id, day, query as i64, grab as i64, error.is_some() as i64, ms, answered],
                )?;
                match error {
                    None => {
                        tx.execute(
                            "INSERT INTO indexer_health (indexer_id, failures, last_success_at) VALUES (?1, 0, ?2)
                             ON CONFLICT (indexer_id) DO UPDATE SET failures = 0, disabled_until = NULL, last_success_at = ?2",
                            params![id, t],
                        )?;
                    }
                    Some(err) => {
                        let failures: i64 = tx
                            .query_row("SELECT failures FROM indexer_health WHERE indexer_id = ?1", [&id], |r| r.get(0))
                            .optional()?
                            .unwrap_or(0)
                            + 1;
                        let wait = BACKOFF_MINUTES[(failures as usize - 1).min(BACKOFF_MINUTES.len() - 1)] * 60;
                        // One failure is a blip; back off from the second.
                        let until = (failures >= 2).then_some(t + wait);
                        tx.execute(
                            "INSERT INTO indexer_health (indexer_id, failures, disabled_until, last_error, last_failure_at)
                             VALUES (?1, ?2, ?3, ?4, ?5)
                             ON CONFLICT (indexer_id) DO UPDATE SET failures = ?2, disabled_until = ?3, last_error = ?4, last_failure_at = ?5",
                            params![id, failures, until, err, t],
                        )?;
                    }
                }
                tx.commit()
            })
            .await;
        if let Err(e) = result {
            warn!("Recording indexer use failed: {e}");
        }
    }

    /// Clear an indexer's back-off (after the user fixes it).
    pub async fn reset_health(&self, id: &str) -> Result<()> {
        let id = id.to_string();
        self.db
            .write(move |c| {
                c.execute("UPDATE indexer_health SET failures = 0, disabled_until = NULL WHERE indexer_id = ?1", [id])
                    .map(|_| ())
            })
            .await
    }

    /// Why an indexer can't be used right now, if it can't.
    fn unavailable(cfg: &IndexerConfig, status: &IndexerStatus, grab: bool) -> Option<String> {
        if let Some(until) = status.disabled_until.filter(|u| *u > now()) {
            let mins = (until - now()).div_euclid(60) + 1;
            return Some(format!(
                "paused for {mins} min after {} failures",
                status.failures
            ));
        }
        if grab {
            if let Some(limit) = cfg.grab_limit.filter(|l| status.grabs_today >= *l as i64) {
                return Some(format!("daily grab limit reached ({limit})"));
            }
        } else if let Some(limit) = cfg.api_limit.filter(|l| status.queries_today >= *l as i64) {
            return Some(format!("daily API limit reached ({limit})"));
        }
        None
    }

    async fn search_one(
        &self,
        cfg: IndexerConfig,
        query: Query,
        limit: u32,
    ) -> (IndexerOutcome, Vec<Release>) {
        let started = Instant::now();
        let outcome = |status, message: Option<String>, count| IndexerOutcome {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            status,
            message,
            count,
            elapsed_ms: started.elapsed().as_millis() as u64,
        };
        let status = self.status_of(&cfg.id).await;
        if let Some(why) = Self::unavailable(&cfg, &status, false) {
            return (outcome("skipped", Some(why), 0), Vec::new());
        }
        let caps = match self.caps(&cfg).await {
            Ok(c) => c,
            Err(e) => {
                self.record(&cfg.id, true, false, Some(e.to_string()), None)
                    .await;
                return (outcome("error", Some(e.to_string()), 0), Vec::new());
            }
        };
        let Some(params) = newznab::build_params(&query, &caps, &cfg.categories, limit) else {
            return (
                outcome("skipped", Some("doesn't support this search".into()), 0),
                Vec::new(),
            );
        };
        match self.call(&cfg, params).await {
            Ok(body) => match newznab::parse_results(&body) {
                Ok(releases) => {
                    self.record(
                        &cfg.id,
                        true,
                        false,
                        None,
                        Some(started.elapsed().as_millis() as u64),
                    )
                    .await;
                    (outcome("ok", None, releases.len()), releases)
                }
                Err(e) => {
                    self.record(&cfg.id, true, false, Some(e.to_string()), None)
                        .await;
                    (outcome("error", Some(e.to_string()), 0), Vec::new())
                }
            },
            Err(e) => {
                self.record(&cfg.id, true, false, Some(e.clone()), None)
                    .await;
                (outcome("error", Some(e), 0), Vec::new())
            }
        }
    }

    /// The enabled indexers for a purpose, the preferred ones first.
    fn taking_part(&self, purpose: Purpose) -> Vec<IndexerConfig> {
        let mut indexers = self.list();
        indexers.retain(|i| {
            i.enabled
                && match purpose {
                    Purpose::Interactive => i.enable_interactive,
                    Purpose::Automatic => i.enable_automatic,
                    Purpose::Rss => i.enable_rss,
                }
        });
        indexers.sort_by_key(|i| i.priority);
        indexers
    }

    /// Search every enabled indexer (or the chosen ones) at once, and keep
    /// the results here to grab by id.
    pub async fn search(
        &self,
        query: Query,
        only: Option<Vec<String>>,
        purpose: Purpose,
    ) -> (Vec<SearchResult>, Vec<IndexerOutcome>) {
        let (mut merged, outcomes) = self.gather(query, only, purpose).await;
        for result in &mut merged {
            result.id = uuid::Uuid::new_v4().simple().to_string();
            self.results.insert(
                result.id.clone(),
                Cached {
                    release: result.release.clone(),
                    indexer_id: result.indexer_id.clone(),
                    indexer_name: result.indexer.clone(),
                    at: Instant::now(),
                },
            );
        }
        self.prune();
        (merged, outcomes)
    }

    /// The newest releases of the indexers with RSS on, from memory when they
    /// were read less than `max_age` ago. Sonarr, Radarr and the RSS rules
    /// share these, so each poll doesn't cost the indexers another request.
    async fn latest(
        &self,
        categories: &[u32],
        max_age: Duration,
    ) -> (Vec<SearchResult>, Vec<IndexerOutcome>) {
        let mut categories = categories.to_vec();
        categories.sort_unstable();
        categories.dedup();
        let from: Vec<String> = self
            .taking_part(Purpose::Rss)
            .into_iter()
            .map(|i| i.id)
            .collect();
        let feed = self
            .feeds
            .entry((from, categories.clone()))
            .or_default()
            .clone();
        // Whoever comes second waits for the first one's answer.
        let mut feed = feed.lock().await;
        if let Some((at, results, outcomes)) = feed.as_ref()
            && at.elapsed() < max_age
        {
            return (results.clone(), outcomes.clone());
        }
        let query = Query {
            kind: Some(newznab::SearchKind::Search),
            categories,
            latest: true,
            ..Default::default()
        };
        let (results, outcomes) = self.gather(query, None, Purpose::Rss).await;
        // Keep nothing when an indexer failed, so the next one asks again.
        *feed = outcomes
            .iter()
            .all(|o| o.status != "error")
            .then(|| (Instant::now(), results.clone(), outcomes.clone()));
        drop(feed);
        // Forget feeds nobody reads any more.
        self.feeds.retain(|_, f| {
            f.try_lock().map_or(true, |f| {
                f.as_ref().is_some_and(|(at, ..)| at.elapsed() < RESULT_TTL)
            })
        });
        (results, outcomes)
    }

    /// Search and merge, newest first. The results have no ids yet.
    async fn gather(
        &self,
        query: Query,
        only: Option<Vec<String>>,
        purpose: Purpose,
    ) -> (Vec<SearchResult>, Vec<IndexerOutcome>) {
        let mut indexers = self.taking_part(purpose);
        indexers.retain(|i| only.as_ref().is_none_or(|ids| ids.contains(&i.id)));
        let started = Instant::now();
        let logged = query.clone();
        let runs = indexers
            .iter()
            .cloned()
            .map(|cfg| self.search_one(cfg, query.clone(), 100));
        // Playarr's own header index takes part like an indexer.
        let local = async {
            if only.as_ref().is_some_and(|ids| !ids.iter().any(|i| i == crate::headers::LOCAL_ID)) {
                return None;
            }
            crate::headers::HeaderIndex::new(self.config.clone(), self.db.clone())
                .search(&query, 100)
                .await
        };
        let (mut done, local) = tokio::join!(join_all(runs), local);
        done.extend(local);
        let mut outcomes = Vec::new();
        let mut merged: Vec<SearchResult> = Vec::new();
        for (outcome, releases) in done {
            for release in releases {
                if let Some(existing) = merged
                    .iter_mut()
                    .find(|m| same_release(&m.release, &release))
                {
                    if !existing.also_on.contains(&outcome.name) && existing.indexer != outcome.name
                    {
                        existing.also_on.push(outcome.name.clone());
                    }
                    // Keep whichever knows more.
                    if existing.release.grabs.is_none() {
                        existing.release.grabs = release.grabs;
                    }
                    continue;
                }
                merged.push(SearchResult {
                    id: String::new(),
                    indexer_id: outcome.id.clone(),
                    indexer: outcome.name.clone(),
                    also_on: Vec::new(),
                    release,
                });
            }
            outcomes.push(outcome);
        }
        merged.sort_by_key(|m| std::cmp::Reverse(m.release.published));
        if !outcomes.is_empty() {
            self.log_search(&logged, purpose, &outcomes, merged.len(), started.elapsed())
                .await;
        }
        (merged, outcomes)
    }

    fn prune(&self) {
        self.results.retain(|_, c| c.at.elapsed() < RESULT_TTL);
        if self.results.len() > MAX_CACHED_RESULTS {
            let mut ages: Vec<(String, Instant)> = self
                .results
                .iter()
                .map(|e| (e.key().clone(), e.at))
                .collect();
            ages.sort_by_key(|(_, at)| *at);
            for (id, _) in ages
                .into_iter()
                .take(self.results.len() - MAX_CACHED_RESULTS)
            {
                self.results.remove(&id);
            }
        }
    }

    pub fn cached(&self, id: &str) -> Result<Cached> {
        self.results
            .get(id)
            .map(|c| c.clone())
            .ok_or_else(|| Error::NotFound("That result has expired; search again".into()))
    }

    /// Download a result's NZB on the server, counting it against the
    /// indexer's grab limit.
    pub async fn fetch_nzb(&self, result_id: &str) -> Result<(Cached, Vec<u8>)> {
        let cached = self.cached(result_id)?;
        let data = self
            .fetch_link(
                &cached.indexer_id,
                &cached.release.title,
                &cached.release.link,
            )
            .await?;
        Ok((cached, data))
    }

    async fn fetch_link(&self, indexer_id: &str, title: &str, link: &str) -> Result<Vec<u8>> {
        if indexer_id == crate::headers::LOCAL_ID {
            let (_, data) = crate::headers::HeaderIndex::nzb_for_link(&self.db, link).await?;
            info!("Made the NZB of \"{title}\" from the header index");
            return Ok(data);
        }
        let cfg = self.get(indexer_id)?;
        let status = self.status_of(&cfg.id).await;
        if let Some(why) = Self::unavailable(&cfg, &status, true) {
            return Err(Error::BadRequest(format!("{}: {why}", cfg.name)));
        }
        let fetched = crate::usenet::jobs::fetch_nzb(&self.http, link).await;
        match fetched {
            Ok((data, _)) => {
                self.record(&cfg.id, false, true, None, None).await;
                info!("Fetched NZB \"{title}\" from {}", cfg.name);
                Ok(data)
            }
            // Only that release is gone; the indexer works
            Err(e @ Error::NotFound(_)) => Err(e),
            Err(e) => {
                self.record(&cfg.id, false, false, Some(e.to_string()), None)
                    .await;
                Err(e)
            }
        }
    }

    /// Why nothing can be grabbed from an indexer right now, if so.
    async fn grab_blocked(&self, indexer_id: &str) -> Option<String> {
        let cfg = self.get(indexer_id).ok()?;
        let status = self.status_of(&cfg.id).await;
        Self::unavailable(&cfg, &status, true).map(|why| format!("{}: {why}", cfg.name))
    }

    /// Count a grab handed to Sonarr or Radarr (they fetch the NZB themselves).
    pub async fn count_grab(&self, indexer_id: &str) -> Result<()> {
        if indexer_id == crate::headers::LOCAL_ID {
            return Err(Error::BadRequest(
                "Releases from Playarr's header index go to Playarr's downloader; Sonarr and Radarr find them through the Playarr indexer".into(),
            ));
        }
        let cfg = self.get(indexer_id)?;
        let status = self.status_of(&cfg.id).await;
        if let Some(why) = Self::unavailable(&cfg, &status, true) {
            return Err(Error::BadRequest(format!("{}: {why}", cfg.name)));
        }
        self.record(&cfg.id, false, true, None, None).await;
        Ok(())
    }
}

/// Two results are the same release when the titles match (ignoring case and
/// separators) and the sizes are within 1%.
fn same_release(a: &Release, b: &Release) -> bool {
    let norm = |s: &str| {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>()
    };
    if norm(&a.title) != norm(&b.title) {
        return false;
    }
    let (x, y) = (a.size as f64, b.size as f64);
    x == y || (x - y).abs() / x.max(y).max(1.0) < 0.01
}

pub fn configure(cfg: &mut actix_web::web::ServiceConfig) {
    endpoints::configure(cfg);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::RwLock;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const CAPS: &str = r#"<caps><limits max="100" default="100"/><searching><search available="yes" supportedParams="q"/><tv-search available="yes" supportedParams="q,season,ep"/><movie-search available="no"/></searching><categories><category id="5000" name="TV"/></categories></caps>"#;

    fn rss(items: &[(&str, u64)]) -> String {
        let mut x = String::from(
            r#"<rss xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/"><channel>"#,
        );
        for (i, (title, size)) in items.iter().enumerate() {
            x.push_str(&format!(
                r#"<item><title>{title}</title><guid>g{i}</guid><link>https://x/get/{i}?apikey=SECRET</link><pubDate>Mon, 14 Dec 2026 10:0{i}:00 +0000</pubDate><newznab:attr name="size" value="{size}"/></item>"#
            ));
        }
        x.push_str("</channel></rss>");
        x
    }

    fn indexer(id: &str, url: &str, priority: u32) -> IndexerConfig {
        IndexerConfig {
            id: id.into(),
            name: format!("idx-{id}"),
            url: url.into(),
            api_path: "/api".into(),
            api_key: "k".into(),
            categories: vec![],
            priority,
            enabled: true,
            enable_rss: true,
            enable_interactive: true,
            enable_automatic: true,
            api_limit: None,
            grab_limit: None,
            timeout_secs: 5,
        }
    }

    async fn mock(results: &str) -> MockServer {
        let s = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/api"))
            .and(query_param("t", "caps"))
            .respond_with(ResponseTemplate::new(200).set_body_string(CAPS))
            .mount(&s)
            .await;
        Mock::given(method("GET"))
            .and(path("/api"))
            .and(query_param("t", "tvsearch"))
            .respond_with(ResponseTemplate::new(200).set_body_string(results))
            .mount(&s)
            .await;
        s
    }

    #[actix_web::test]
    async fn searches_all_merges_duplicates_and_reports_failures() {
        let a = mock(&rss(&[
            ("Show.S01E01.1080p-GRP", 1000),
            ("Show.S01E01.720p-GRP", 500),
        ]))
        .await;
        let b = mock(&rss(&[("show s01e01 1080p grp", 1005)])).await;
        let broken = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(
                ResponseTemplate::new(200).set_body_string(
                    r#"<error code="100" description="Incorrect user credentials"/>"#,
                ),
            )
            .mount(&broken)
            .await;

        let config = Arc::new(RwLock::new(crate::config::models::AppConfig {
            indexers: vec![
                indexer("a", &a.uri(), 1),
                indexer("b", &b.uri(), 2),
                indexer("c", &broken.uri(), 3),
            ],
            ..Default::default()
        }));
        let ix = Indexers::new(config, Db::open_temporary().unwrap());
        let q = Query {
            q: Some("Show".into()),
            season: Some(1),
            ep: Some(1),
            kind: Some(newznab::SearchKind::Tv),
            ..Default::default()
        };
        let (results, outcomes) = ix.search(q.clone(), None, Purpose::Interactive).await;
        assert_eq!(results.len(), 2, "the 1080p release is merged");
        let hd = results
            .iter()
            .find(|r| r.release.title.contains("1080p"))
            .unwrap();
        assert_eq!(hd.indexer, "idx-a", "the higher-priority indexer keeps it");
        assert_eq!(hd.also_on, vec!["idx-b".to_string()]);
        let c = outcomes.iter().find(|o| o.id == "c").unwrap();
        assert_eq!(c.status, "error");
        assert!(c.message.as_ref().unwrap().contains("API key"));
        assert!(!serde_json::to_string(&results).unwrap().contains("SECRET"));

        // A second failure backs the broken indexer off.
        let (_, outcomes) = ix.search(q.clone(), None, Purpose::Interactive).await;
        assert_eq!(
            outcomes.iter().find(|o| o.id == "c").unwrap().status,
            "error"
        );
        let (_, outcomes) = ix.search(q, None, Purpose::Interactive).await;
        let c = outcomes.iter().find(|o| o.id == "c").unwrap();
        assert_eq!(c.status, "skipped", "{:?}", c.message);
        let status = ix.status().await.unwrap();
        assert_eq!(
            status.iter().find(|s| s.id == "a").unwrap().queries_today,
            3
        );

        // Each search is kept with how every indexer did, and answered
        // queries count toward the response time.
        let (searches, answered, failures): (i64, i64, i64) = ix
            .db
            .read(|c| {
                c.query_row(
                    "SELECT (SELECT COUNT(*) FROM indexer_searches WHERE query = 'Show S01E01' AND results = 2),
                            (SELECT answered FROM indexer_usage WHERE indexer_id = 'a'),
                            (SELECT failures FROM indexer_usage WHERE indexer_id = 'c')",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
            })
            .await
            .unwrap();
        assert_eq!((searches, answered, failures), (3, 3, 2));
    }

    #[actix_web::test]
    async fn api_limits_skip_the_indexer() {
        let a = mock(&rss(&[("X", 1)])).await;
        let mut cfg = indexer("a", &a.uri(), 1);
        cfg.api_limit = Some(1);
        let config = Arc::new(RwLock::new(crate::config::models::AppConfig {
            indexers: vec![cfg],
            ..Default::default()
        }));
        let ix = Indexers::new(config, Db::open_temporary().unwrap());
        let q = Query {
            q: Some("X".into()),
            kind: Some(newznab::SearchKind::Tv),
            ..Default::default()
        };
        assert_eq!(
            ix.search(q.clone(), None, Purpose::Interactive).await.1[0].status,
            "ok"
        );
        let (_, o) = ix.search(q, None, Purpose::Interactive).await;
        assert_eq!(o[0].status, "skipped");
        assert!(o[0].message.as_ref().unwrap().contains("daily API limit"));
    }

    #[test]
    fn same_release_rules() {
        let r = |t: &str, s| Release {
            title: t.into(),
            size: s,
            ..Default::default()
        };
        assert!(same_release(&r("A.B-C", 1000), &r("a b c", 1009)));
        assert!(!same_release(&r("A.B-C", 1000), &r("a b c", 1100)));
        assert!(!same_release(&r("A.B-C", 1000), &r("A.B-D", 1000)));
    }
}
