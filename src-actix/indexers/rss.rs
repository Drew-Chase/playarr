//! RSS sync: reads the indexers' newest releases on a schedule and sends what
//! matches a rule to the downloader (`/api/indexers/rss`).
//!
//! Each release is handled once, by the first rule that matches it. A new or
//! changed rule only acts on releases that appear after it: those already in
//! the feed are listed as skipped, to download by hand.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, get, post, put, web};
use chrono::Utc;
use log::{info, warn};
use regex::{Regex, RegexBuilder};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Notify;

use super::{IndexerOutcome, Indexers, SearchResult, now};
use crate::config::models::{RssConfig, RssRule};
use crate::config::save_config;
use crate::http_error::{Error, Result};
use crate::usenet::Usenet;
use crate::usenet::queue::NewJob;
use crate::users::{self, Permission};

/// How often a release that couldn't be fetched is tried again.
const MAX_ATTEMPTS: i64 = 3;
/// Handled releases are remembered this long (downloaded ones a year, for
/// "once per episode").
const KEEP_HANDLED: i64 = 30 * 86_400;
const KEEP_GRABBED: i64 = 365 * 86_400;
/// How old the feed may be for a preview.
const PREVIEW_AGE: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Default, Serialize)]
struct LastRun {
    /// Unix time it finished.
    at: Option<i64>,
    next_at: Option<i64>,
    running: bool,
    checked: usize,
    grabbed: usize,
    indexers: Vec<IndexerOutcome>,
}

/// The RSS service, shared as `web::Data<Rss>`.
#[derive(Clone)]
pub struct Rss {
    indexers: Indexers,
    usenet: Usenet,
    last: Arc<Mutex<LastRun>>,
    wake: Arc<Notify>,
    /// One sync at a time.
    running: Arc<tokio::sync::Mutex<()>>,
}

/// A rule ready to test releases.
struct Matcher {
    rule: RssRule,
    wanted: Option<Regex>,
    unwanted: Option<Regex>,
}

fn pattern(text: &str, what: &str) -> Result<Option<Regex>> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    RegexBuilder::new(text)
        .case_insensitive(true)
        .size_limit(1 << 20)
        .build()
        .map(Some)
        .map_err(|e| {
            // The last line says what is wrong; the rest draws a pointer.
            let text = e.to_string();
            let why = text.lines().last().unwrap_or_default();
            Error::BadRequest(format!(
                "{what}: {}",
                why.trim_start_matches("error: ").trim()
            ))
        })
}

impl Matcher {
    fn new(rule: RssRule) -> Result<Self> {
        Ok(Self {
            wanted: pattern(&rule.must_match, "Must match")?,
            unwanted: pattern(&rule.must_not_match, "Must not match")?,
            rule,
        })
    }

    fn matches(&self, r: &SearchResult) -> bool {
        let mb = r.release.size as f64 / 1024.0 / 1024.0;
        let rule = &self.rule;
        (rule.indexers.is_empty() || rule.indexers.contains(&r.indexer_id))
            && (rule.categories.is_empty()
                || r.release
                    .categories
                    .iter()
                    .any(|c| in_categories(*c, &rule.categories)))
            && rule.min_size_mb.is_none_or(|min| mb >= min as f64)
            && rule.max_size_mb.is_none_or(|max| mb <= max as f64)
            && self
                .wanted
                .as_ref()
                .is_none_or(|w| w.is_match(&r.release.title))
            && !self
                .unwanted
                .as_ref()
                .is_some_and(|w| w.is_match(&r.release.title))
    }
}

/// "5000" also stands for everything below it, such as 5040.
fn in_categories(category: u32, wanted: &[u32]) -> bool {
    wanted
        .iter()
        .any(|w| *w == category || (w % 1000 == 0 && category / 1000 == w / 1000))
}

/// What a release is of: the episode, the movie and year, or else its whole
/// title. The same thing in another quality or from another group is equal.
fn subject(title: &str) -> String {
    use std::sync::LazyLock;
    static EPISODE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^(.+?)[ ._\-\[(]+(s\d{1,4}[ ._-]?e\d{1,4}(?:[ ._-]?e\d{1,4})*|\d{1,2}x\d{2,3}|(?:19|20)\d\d[ ._-]\d\d[ ._-]\d\d|s\d{1,4})\b")
            .expect("a valid pattern")
    });
    static MOVIE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(.+?)[ ._\-\[(]+((?:19|20)\d\d)\b").expect("a valid pattern")
    });
    let norm = |s: &str| -> String {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect()
    };
    match EPISODE.captures(title).or_else(|| MOVIE.captures(title)) {
        Some(c) => format!("{} {}", norm(&c[1]), norm(&c[2])),
        None => norm(title),
    }
}

/// What a rule looks for, to notice when that changes.
fn criteria(rule: &RssRule) -> String {
    json!([
        rule.indexers,
        rule.categories,
        rule.must_match,
        rule.must_not_match,
        rule.min_size_mb,
        rule.max_size_mb
    ])
    .to_string()
}

#[derive(Clone, Copy, PartialEq)]
enum Outcome {
    Grabbed,
    Failed,
    /// The indexer can't be asked now, which doesn't count as a try.
    Waiting,
    Duplicate,
    /// It was in the feed before the rule was.
    Skipped,
}

impl Outcome {
    fn text(self) -> &'static str {
        match self {
            Self::Grabbed => "grabbed",
            Self::Failed | Self::Waiting => "failed",
            Self::Duplicate => "duplicate",
            Self::Skipped => "skipped",
        }
    }
}

impl Rss {
    pub fn new(indexers: Indexers, usenet: Usenet) -> Self {
        Self {
            indexers,
            usenet,
            last: Arc::default(),
            wake: Arc::default(),
            running: Arc::default(),
        }
    }

    fn config(&self) -> RssConfig {
        self.indexers
            .config
            .read()
            .map(|c| c.rss.clone())
            .unwrap_or_default()
    }

    fn last(&self) -> LastRun {
        self.last.lock().map(|l| l.clone()).unwrap_or_default()
    }

    fn update_last(&self, change: impl FnOnce(&mut LastRun)) {
        if let Ok(mut last) = self.last.lock() {
            change(&mut last);
        }
    }

    /// Sync on the schedule, for as long as the server runs.
    pub async fn run(self) {
        // Let the rest start first.
        tokio::time::sleep(Duration::from_secs(20)).await;
        let task = crate::tasks::register(
            "rss-sync",
            "RSS sync",
            "Reads the indexers' newest releases and downloads what the RSS rules match",
            true,
        );
        loop {
            let cfg = self.config();
            if !cfg.enabled || cfg.rules.iter().all(|r| !r.enabled) {
                self.update_last(|l| l.next_at = None);
                task.set_off(true);
                self.wake.notified().await;
                task.set_off(false);
                continue;
            }
            let interval = cfg.interval_minutes.clamp(10, 1440) as i64 * 60;
            let due = self.last().at.map_or(now(), |at| at + interval);
            self.update_last(|l| l.next_at = Some(due));
            task.set_next(Some(due));
            let wait = Duration::from_secs((due - now()).max(0) as u64);
            let sync = tokio::select! {
                _ = tokio::time::sleep(wait) => true,
                // Run now, from the task list
                _ = task.woken() => true,
                // The settings changed, or someone started a sync.
                _ = self.wake.notified() => false,
            };
            if sync {
                let mut run = task.start();
                if let Err(e) = self.sync().await {
                    warn!("RSS sync failed: {e}");
                    run.fail(e);
                }
            }
        }
    }

    /// The newest releases in the categories some rules ask for.
    async fn feed(
        &self,
        rules: &[&RssRule],
        max_age: Duration,
    ) -> (Vec<SearchResult>, Vec<IndexerOutcome>) {
        // One request per indexer for each set of categories: asking for all
        // of them together would let busy ones push the others off the page.
        let mut sets: Vec<Vec<u32>> = Vec::new();
        for rule in rules {
            let mut set = rule.categories.clone();
            set.sort_unstable();
            set.dedup();
            if !sets.contains(&set) {
                sets.push(set);
            }
        }
        let mut seen = HashSet::new();
        let (mut releases, mut outcomes) = (Vec::new(), Vec::<IndexerOutcome>::new());
        for set in sets {
            let (found, done) = self.indexers.latest(&set, max_age).await;
            for mut r in found {
                r.id = super::proxy::release_id(&r);
                if seen.insert(r.id.clone()) {
                    releases.push(r);
                }
            }
            for o in done {
                match outcomes.iter_mut().find(|x| x.id == o.id) {
                    Some(x) if x.status == "ok" && o.status != "ok" => *x = o,
                    Some(x) => x.count += o.count,
                    None => outcomes.push(o),
                }
            }
        }
        (releases, outcomes)
    }

    /// Read the feeds and act on what is new.
    async fn sync(&self) -> Result<()> {
        let _one = self.running.lock().await;
        self.update_last(|l| l.running = true);
        let result = self.sync_now().await;
        self.update_last(|l| {
            l.running = false;
            // Also after a failure, or it would try again at once.
            l.at = Some(now());
        });
        result
    }

    async fn sync_now(&self) -> Result<()> {
        let cfg = self.config();
        let mut rules = Vec::new();
        for rule in cfg.rules.iter().filter(|r| r.enabled) {
            match Matcher::new(rule.clone()) {
                Ok(m) => rules.push(m),
                Err(e) => warn!("The RSS rule \"{}\" is skipped: {e}", rule.name),
            }
        }
        // Sonarr and Radarr share these feeds; a run still gets new ones.
        let age = Duration::from_secs(cfg.interval_minutes.clamp(10, 1440) as u64 * 30);
        let wanted: Vec<&RssRule> = rules.iter().map(|m| &m.rule).collect();
        let (releases, outcomes) = self.feed(&wanted, age).await;
        let answered = outcomes.iter().any(|o| o.status == "ok");

        let known: HashMap<String, String> = self
            .indexers
            .db
            .read(|c| {
                c.prepare("SELECT id, criteria FROM rss_rules")?
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect()
            })
            .await?;
        let mut grabbed = 0;
        for r in &releases {
            let Some(m) = rules.iter().find(|m| m.matches(r)) else {
                continue;
            };
            let key = subject(&r.release.title);
            if !self.wants(&r.id).await? {
                continue;
            }
            let is_new = known.get(&m.rule.id) != Some(&criteria(&m.rule));
            let (outcome, message, job) = if is_new {
                (
                    Outcome::Skipped,
                    Some("In the feed before the rule".to_string()),
                    None,
                )
            } else if m.rule.once && self.has_grabbed(&key, &m.rule.id).await? {
                (
                    Outcome::Duplicate,
                    Some("Already got it in another release".into()),
                    None,
                )
            } else {
                self.grab(r, &m.rule).await
            };
            if outcome == Outcome::Grabbed {
                grabbed += 1;
            }
            self.record(r, &m.rule, &key, outcome, message, job).await?;
        }
        // A rule counts as known once an indexer answered for it.
        if answered {
            let rows: Vec<(String, String)> = rules
                .iter()
                .map(|m| (m.rule.id.clone(), criteria(&m.rule)))
                .collect();
            let all: HashSet<String> = cfg.rules.iter().map(|r| r.id.clone()).collect();
            self.indexers
                .db
                .write(move |c| {
                    let tx = c.transaction()?;
                    for (id, criteria) in &rows {
                        tx.execute(
                            "INSERT INTO rss_rules (id, criteria) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET criteria = ?2",
                            params![id, criteria],
                        )?;
                    }
                    let gone: Vec<String> = tx
                        .prepare("SELECT id FROM rss_rules")?
                        .query_map([], |r| r.get(0))?
                        .collect::<rusqlite::Result<Vec<String>>>()?
                        .into_iter()
                        .filter(|id| !all.contains(id))
                        .collect();
                    for id in gone {
                        tx.execute("DELETE FROM rss_rules WHERE id = ?1", [id])?;
                    }
                    tx.execute(
                        "DELETE FROM rss_releases WHERE at < CASE outcome WHEN 'grabbed' THEN ?1 ELSE ?2 END",
                        [now() - KEEP_GRABBED, now() - KEEP_HANDLED],
                    )?;
                    tx.commit()
                })
                .await?;
        }
        self.update_last(|l| {
            l.checked = releases.len();
            l.grabbed = grabbed;
            l.indexers = outcomes;
        });
        Ok(())
    }

    /// Whether a release still needs handling: it is new, or fetching it
    /// failed and may be tried again.
    async fn wants(&self, id: &str) -> Result<bool> {
        let id = id.to_string();
        let seen: Option<(String, i64)> = self
            .indexers
            .db
            .read(move |c| {
                c.query_row(
                    "SELECT outcome, attempts FROM rss_releases WHERE id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
            })
            .await?;
        Ok(seen.is_none_or(|(outcome, attempts)| outcome == "failed" && attempts < MAX_ATTEMPTS))
    }

    async fn has_grabbed(&self, subject: &str, rule: &str) -> Result<bool> {
        let (subject, rule) = (subject.to_string(), rule.to_string());
        self.indexers
            .db
            .read(move |c| {
                c.query_row(
                    "SELECT EXISTS (SELECT 1 FROM rss_releases WHERE subject = ?1 AND rule_id = ?2 AND outcome = 'grabbed')",
                    [subject, rule],
                    |r| r.get(0),
                )
            })
            .await
    }

    async fn grab(
        &self,
        r: &SearchResult,
        rule: &RssRule,
    ) -> (Outcome, Option<String>, Option<String>) {
        if let Some(why) = self.indexers.grab_blocked(&r.indexer_id).await {
            return (Outcome::Waiting, Some(why), None);
        }
        let added = async {
            let data = self
                .indexers
                .fetch_link(&r.indexer_id, &r.release.title, &r.release.link)
                .await?;
            self.queue(data, &r.release.title, rule).await
        };
        match added.await {
            Ok(job) => {
                info!(
                    "The RSS rule \"{}\" added \"{}\"",
                    rule.name, r.release.title
                );
                (Outcome::Grabbed, None, Some(job))
            }
            Err(Error::BadRequest(m)) if m.starts_with("Already") => {
                (Outcome::Duplicate, Some(m), None)
            }
            Err(e) => (Outcome::Failed, Some(e.to_string()), None),
        }
    }

    async fn queue(&self, data: Vec<u8>, title: &str, rule: &RssRule) -> Result<String> {
        self.usenet
            .add_job(NewJob {
                data,
                filename: None,
                name: Some(title.to_string()),
                category: Some(rule.category.clone()).filter(|c| !c.is_empty()),
                priority: rule.priority,
                password: None,
                paused: rule.paused,
                source: "rss".into(),
            })
            .await
    }

    async fn record(
        &self,
        r: &SearchResult,
        rule: &RssRule,
        subject: &str,
        outcome: Outcome,
        message: Option<String>,
        job: Option<String>,
    ) -> Result<()> {
        // The link is kept too, to download it by hand later.
        self.indexers.keep_releases(&mut [r.clone()]).await?;
        let (id, title, indexer) = (r.id.clone(), r.release.title.clone(), r.indexer.clone());
        let (size, published) = (r.release.size as i64, r.release.published);
        let tries = i64::from(outcome != Outcome::Waiting);
        let (rule_id, rule_name, subject) =
            (rule.id.clone(), rule.name.clone(), subject.to_string());
        self.indexers
            .db
            .write(move |c| {
                c.execute(
                    "INSERT INTO rss_releases (id, rule_id, rule_name, title, subject, indexer, size, published, outcome, message, job_id, attempts, at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?13, ?12)
                     ON CONFLICT (id) DO UPDATE SET rule_id = ?2, rule_name = ?3, outcome = ?9, message = ?10, job_id = ?11, attempts = attempts + ?13, at = ?12",
                    params![id, rule_id, rule_name, title, subject, indexer, size, published, outcome.text(), message, job, now(), tries],
                )
                .map(|_| ())
            })
            .await
    }
}

/* Endpoints ─────────────────────────────────────────────────────────────── */

#[derive(Serialize)]
struct Overview {
    #[serde(flatten)]
    config: RssConfig,
    last_run: LastRun,
}

fn overview(rss: &Rss) -> HttpResponse {
    HttpResponse::Ok().json(Overview {
        config: rss.config(),
        last_run: rss.last(),
    })
}

#[get("/rss")]
async fn get_rss(req: HttpRequest, rss: web::Data<Rss>) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(overview(&rss))
}

#[put("/rss")]
async fn update_rss(
    req: HttpRequest,
    rss: web::Data<Rss>,
    body: web::Json<RssConfig>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let mut next = body.into_inner();
    if next.rules.len() > 200 {
        return Err(Error::BadRequest("Too many rules".into()));
    }
    next.interval_minutes = next.interval_minutes.clamp(10, 1440);
    let mut ids = HashSet::new();
    for rule in &mut next.rules {
        check_rule(rule)?;
        if rule.id.is_empty() || !ids.insert(rule.id.clone()) {
            rule.id = uuid::Uuid::new_v4().to_string();
            ids.insert(rule.id.clone());
        }
    }
    {
        let mut cfg = rss
            .indexers
            .config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        cfg.rss = next;
        save_config(&cfg)?;
    }
    rss.wake.notify_one();
    Ok(overview(&rss))
}

fn check_rule(rule: &mut RssRule) -> Result<()> {
    rule.name = rule.name.trim().to_string();
    if rule.name.is_empty() {
        return Err(Error::BadRequest("Every rule needs a name".into()));
    }
    let named = |e: Error| match e {
        Error::BadRequest(m) => Error::BadRequest(format!("{}: {m}", rule.name)),
        e => e,
    };
    Matcher::new(rule.clone()).map_err(named)?;
    // Without any of these it would download everything an indexer lists.
    if rule.must_match.trim().is_empty() && rule.categories.is_empty() {
        return Err(Error::BadRequest(format!(
            "{}: choose a category or what the name must match",
            rule.name
        )));
    }
    if let (Some(min), Some(max)) = (rule.min_size_mb, rule.max_size_mb)
        && min > max
    {
        return Err(Error::BadRequest(format!(
            "{}: the smallest size is above the largest",
            rule.name
        )));
    }
    Ok(())
}

/// Sync now. It goes on after this answers; `last_run` tells how it went.
#[post("/rss/run")]
async fn run_rss(req: HttpRequest, rss: web::Data<Rss>) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    if !rss.config().rules.iter().any(|r| r.enabled) {
        return Err(Error::BadRequest("Turn on a rule first".into()));
    }
    rss.update_last(|l| l.running = true);
    let task = rss.get_ref().clone();
    actix_web::rt::spawn(async move {
        if let Err(e) = task.sync().await {
            warn!("RSS sync failed: {e}");
        }
        task.wake.notify_one();
    });
    Ok(overview(&rss))
}

#[derive(Serialize)]
struct Preview {
    checked: usize,
    matches: Vec<SearchResult>,
    indexers: Vec<IndexerOutcome>,
}

/// What a rule would match in the feeds right now. Downloads nothing.
#[post("/rss/preview")]
async fn preview_rss(
    req: HttpRequest,
    rss: web::Data<Rss>,
    body: web::Json<RssRule>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    users::mark_logged(&req);
    let matcher = Matcher::new(body.into_inner())?;
    let (releases, indexers) = rss.feed(&[&matcher.rule], PREVIEW_AGE).await;
    let checked = releases.len();
    let matches = releases
        .into_iter()
        .filter(|r| matcher.matches(r))
        .take(200)
        .collect();
    Ok(HttpResponse::Ok().json(Preview {
        checked,
        matches,
        indexers,
    }))
}

#[derive(Serialize)]
struct Handled {
    id: String,
    rule_id: String,
    rule_name: String,
    title: String,
    indexer: String,
    size: i64,
    published: Option<i64>,
    outcome: String,
    message: Option<String>,
    at: i64,
}

#[derive(Deserialize)]
struct HistoryQuery {
    limit: Option<u32>,
}

/// What the rules did with the releases they matched, newest first.
#[get("/rss/history")]
async fn rss_history(
    req: HttpRequest,
    rss: web::Data<Rss>,
    q: web::Query<HistoryQuery>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let rows: Vec<Handled> = rss
        .indexers
        .db
        .read(move |c| {
            c.prepare(
                "SELECT id, rule_id, rule_name, title, indexer, size, published, outcome, message, at
                 FROM rss_releases ORDER BY at DESC, published DESC LIMIT ?1",
            )?
            .query_map([limit], |r| {
                Ok(Handled {
                    id: r.get(0)?,
                    rule_id: r.get(1)?,
                    rule_name: r.get(2)?,
                    title: r.get(3)?,
                    indexer: r.get(4)?,
                    size: r.get(5)?,
                    published: r.get(6)?,
                    outcome: r.get(7)?,
                    message: r.get(8)?,
                    at: r.get(9)?,
                })
            })?
            .collect()
        })
        .await?;
    Ok(HttpResponse::Ok().json(rows))
}

/// Download a release a rule didn't (or couldn't).
#[post("/rss/history/{id}/grab")]
async fn grab_handled(
    req: HttpRequest,
    rss: web::Data<Rss>,
    id: web::Path<String>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    users::require(&req, Permission::DownloadsManage).await?;
    let id = id.into_inner();
    let (indexer, title, link) = rss
        .indexers
        .kept_release(&id)
        .await?
        .ok_or_else(|| Error::NotFound("That release is gone".into()))?;
    let key = id.clone();
    let rule_id: String = rss
        .indexers
        .db
        .read(move |c| {
            c.query_row(
                "SELECT rule_id FROM rss_releases WHERE id = ?1",
                [key],
                |r| r.get(0),
            )
            .optional()
        })
        .await?
        .ok_or_else(|| Error::NotFound("That release is gone".into()))?;
    let rule = rss
        .config()
        .rules
        .into_iter()
        .find(|r| r.id == rule_id)
        .unwrap_or_default();
    let data = rss.indexers.fetch_link(&indexer, &title, &link).await?;
    let job = rss.queue(data, &title, &rule).await?;
    let stored = job.clone();
    rss.indexers
        .db
        .write(move |c| {
            c.execute(
                "UPDATE rss_releases SET outcome = 'grabbed', message = NULL, job_id = ?2, at = ?3 WHERE id = ?1",
                params![id, stored, Utc::now().timestamp()],
            )
            .map(|_| ())
        })
        .await?;
    Ok(HttpResponse::Ok().json(json!({ "job_id": job })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_rss)
        .service(update_rss)
        .service(run_rss)
        .service(preview_rss)
        .service(rss_history)
        .service(grab_handled);
}

#[cfg(test)]
mod tests {
    use super::super::newznab::Release;
    use super::*;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn release(title: &str, mb: u64, category: u32) -> SearchResult {
        SearchResult {
            id: title.into(),
            indexer_id: "a".into(),
            indexer: "A".into(),
            also_on: vec![],
            release: Release {
                title: title.into(),
                size: mb * 1024 * 1024,
                categories: vec![category],
                ..Default::default()
            },
        }
    }

    #[test]
    fn rules_match_by_name_size_category_and_indexer() {
        let m = Matcher::new(RssRule {
            must_match: r"^the\.show\.s\d+e\d+.*1080p".into(),
            must_not_match: "hevc|x265".into(),
            categories: vec![5000],
            min_size_mb: Some(500),
            max_size_mb: Some(4000),
            indexers: vec!["a".into()],
            ..Default::default()
        })
        .unwrap();
        let good = release("The.Show.S01E02.1080p.WEB-GRP", 2000, 5040);
        assert!(m.matches(&good));
        for bad in [
            release("The.Show.S01E02.720p.WEB-GRP", 2000, 5040),
            release("The.Show.S01E02.1080p.x265-GRP", 2000, 5040),
            release("The.Show.S01E02.1080p.WEB-GRP", 200, 5040),
            release("The.Show.S01E02.1080p.WEB-GRP", 5000, 5040),
            release("The.Show.S01E02.1080p.WEB-GRP", 2000, 2040),
            SearchResult {
                indexer_id: "b".into(),
                ..good
            },
        ] {
            assert!(!m.matches(&bad), "{bad:?}");
        }
        let bad = Matcher::new(RssRule {
            must_match: "(".into(),
            ..Default::default()
        });
        assert!(bad.err().unwrap().to_string().contains("unclosed group"));
    }

    #[test]
    fn releases_of_the_same_thing_share_a_subject() {
        for (a, b) in [
            (
                "The.Show.S01E02.1080p.WEB-GRP",
                "the show s01e02 720p-OTHER",
            ),
            (
                "Daily.Show.2026.12.14.1080p",
                "Daily Show 2026-12-14 PROPER",
            ),
            ("A.Movie.2026.2160p.BluRay", "A Movie (2026) 1080p"),
            ("2012.2009.1080p", "2012 2009 720p"),
        ] {
            assert_eq!(subject(a), subject(b), "{a} / {b}");
        }
        assert_ne!(subject("The.Show.S01E02"), subject("The.Show.S01E03"));
        assert_ne!(subject("Some.App.v1"), subject("Some.App.v2"));
    }

    #[actix_web::test]
    async fn a_rule_downloads_what_appears_after_it_once() {
        let server = MockServer::start().await;
        let item = |n: u32, title: &str| {
            format!(
                r#"<item><title>{title}</title><guid>g{n}</guid><link>{}/nzb/{n}</link><category>5040</category></item>"#,
                server.uri()
            )
        };
        let feed = |items: &[String]| format!("<rss><channel>{}</channel></rss>", items.concat());
        Mock::given(method("GET"))
            .and(query_param("t", "caps"))
            .respond_with(ResponseTemplate::new(200).set_body_string(r#"<caps><searching><search available="yes" supportedParams="q"/></searching></caps>"#))
            .mount(&server)
            .await;
        let old = item(1, "The.Show.S01E01.1080p-A");
        let first = feed(std::slice::from_ref(&old));
        let second = feed(&[
            old.clone(),
            item(2, "The.Show.S01E02.1080p-A"),
            item(3, "The.Show.S01E02.720p-B"),
            item(4, "The.Show.S01E03.1080p-A"),
            item(5, "Other.S01E01"),
        ]);
        Mock::given(method("GET"))
            .and(query_param("t", "search"))
            .and(query_param("cat", "5000"))
            .respond_with(ResponseTemplate::new(200).set_body_string(first))
            .up_to_n_times(1)
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(query_param("t", "search"))
            .respond_with(ResponseTemplate::new(200).set_body_string(second))
            .mount(&server)
            .await;
        for n in [1, 2] {
            Mock::given(method("GET"))
                .and(path(format!("/nzb/{n}")))
                .respond_with(
                    ResponseTemplate::new(200).set_body_bytes(crate::usenet::nzb::build(
                        &[(&format!("{n}.mkv"), vec![(&format!("{n}@x"), 10)])],
                        None,
                    )),
                )
                .mount(&server)
                .await;
        }
        // 4 is broken at first
        Mock::given(method("GET"))
            .and(path("/nzb/4"))
            .respond_with(ResponseTemplate::new(500))
            .mount(&server)
            .await;

        let h = crate::usenet::tests::harness(vec![], |_| {}).await;
        let config = h.usenet.config.clone();
        {
            let mut c = config.write().unwrap();
            c.indexers = vec![crate::config::models::IndexerConfig {
                id: "a".into(),
                name: "A".into(),
                url: server.uri(),
                ..Default::default()
            }];
            c.rss = RssConfig {
                enabled: true,
                rules: vec![RssRule {
                    id: "r".into(),
                    name: "Show".into(),
                    enabled: true,
                    must_match: "^the.show".into(),
                    categories: vec![5000],
                    ..Default::default()
                }],
                ..Default::default()
            };
        }
        let indexers = Indexers::new(config, crate::db::Db::open_temporary().unwrap());
        let rss = Rss::new(indexers.clone(), h.usenet.clone());
        let outcomes = async || -> Vec<(String, String, i64)> {
            indexers
                .db
                .read(|c| {
                    c.prepare("SELECT title, outcome, attempts FROM rss_releases ORDER BY title")?
                        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                        .collect()
                })
                .await
                .unwrap()
        };
        let row = |t: &str, o: &str, n: i64| (t.to_string(), o.to_string(), n);

        rss.sync().await.unwrap();
        assert_eq!(
            outcomes().await,
            [row("The.Show.S01E01.1080p-A", "skipped", 1)]
        );
        indexers.feeds.clear();
        rss.sync().await.unwrap();
        let expected = |tries| {
            [
                row("The.Show.S01E01.1080p-A", "skipped", 1),
                row("The.Show.S01E02.1080p-A", "grabbed", 1),
                row("The.Show.S01E02.720p-B", "duplicate", 1),
                row("The.Show.S01E03.1080p-A", "failed", tries),
            ]
        };
        assert_eq!(outcomes().await, expected(1));
        assert_eq!(rss.last().grabbed, 1);
        for _ in 0..4 {
            rss.sync().await.unwrap();
        }
        assert_eq!(
            outcomes().await,
            expected(2),
            "no tries while the indexer is paused"
        );
        for _ in 0..4 {
            indexers.reset_health("a").await.unwrap();
            rss.sync().await.unwrap();
        }
        assert_eq!(
            outcomes().await,
            expected(3),
            "failures are tried three times"
        );
    }
}
