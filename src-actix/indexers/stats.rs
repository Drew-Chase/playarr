//! How the indexers are used over time: queries, grabs, failures and
//! response times per day, and the searches sent to them.

use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, Responder, delete, get, web};
use log::warn;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::newznab::{Query, SearchKind};
use super::{IndexerOutcome, Indexers, Purpose, now};
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

/// Searches kept, at most, and for how long.
const KEEP_SEARCHES: i64 = 5000;
const KEEP_DAYS: i64 = 30;

impl Purpose {
    fn as_str(self) -> &'static str {
        match self {
            Purpose::Interactive => "interactive",
            Purpose::Automatic => "automatic",
            Purpose::Rss => "rss",
        }
    }
}

/// What a search looked for, for people to read.
pub(super) fn describe(q: &Query) -> String {
    if q.latest {
        return "Newest releases".into();
    }
    let mut parts: Vec<String> = Vec::new();
    if let Some(text) = q.q.as_deref().filter(|t| !t.is_empty()) {
        parts.push(text.to_string());
    }
    if let Some(id) = &q.imdbid {
        parts.push(format!("imdb:{id}"));
    }
    if let Some(id) = q.tvdbid {
        parts.push(format!("tvdb:{id}"));
    }
    if let Some(id) = q.tmdbid {
        parts.push(format!("tmdb:{id}"));
    }
    match (q.season, q.ep, &q.date) {
        (Some(s), _, Some(d)) => parts.push(format!("{s}/{d}")),
        (Some(s), Some(e), None) => parts.push(format!("S{s:02}E{e:02}")),
        (Some(s), None, None) => parts.push(format!("S{s:02}")),
        _ => {}
    }
    if parts.is_empty() {
        "Anything".into()
    } else {
        parts.join(" ")
    }
}

impl Indexers {
    /// Keep a search in the history, and drop what's too old.
    pub(super) async fn log_search(
        &self,
        query: &Query,
        purpose: Purpose,
        outcomes: &[IndexerOutcome],
        results: usize,
        elapsed: Duration,
    ) {
        let kind = match query.kind.unwrap_or(SearchKind::Search) {
            SearchKind::Search => "search",
            SearchKind::Tv => "tv",
            SearchKind::Movie => "movie",
        };
        let categories = query
            .categories
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let indexers = serde_json::to_string(outcomes).unwrap_or_else(|_| "[]".into());
        let (text, at) = (describe(query), now());
        let elapsed = elapsed.as_millis() as i64;
        let result = self
            .db
            .write(move |c| {
                c.execute(
                    "INSERT INTO indexer_searches (at, purpose, kind, query, categories, results, elapsed_ms, indexers)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![at, purpose.as_str(), kind, text, categories, results as i64, elapsed, indexers],
                )?;
                c.execute(
                    "DELETE FROM indexer_searches WHERE at < ?1
                        OR id <= (SELECT id FROM indexer_searches ORDER BY id DESC LIMIT 1 OFFSET ?2)",
                    params![at - KEEP_DAYS * 86_400, KEEP_SEARCHES],
                )?;
                Ok(())
            })
            .await;
        if let Err(e) = result {
            warn!("Keeping the indexer search failed: {e}");
        }
    }
}

#[derive(Deserialize)]
struct StatsQuery {
    days: Option<u32>,
}

#[derive(Serialize, Default, Clone)]
struct Counts {
    queries: i64,
    grabs: i64,
    failures: i64,
    /// Queries that got an answer, which the average is of.
    answered: i64,
    /// Average response time of the answered queries.
    avg_ms: Option<i64>,
}

#[derive(Serialize)]
struct Day {
    day: String,
    #[serde(flatten)]
    counts: Counts,
}

#[derive(Serialize)]
struct IndexerStats {
    id: String,
    name: String,
    enabled: bool,
    api_limit: Option<u32>,
    grab_limit: Option<u32>,
    queries_today: i64,
    grabs_today: i64,
    failures_in_row: i64,
    disabled_until: Option<i64>,
    last_error: Option<String>,
    totals: Counts,
    days: Vec<Day>,
}

#[derive(Serialize)]
struct Stats {
    /// The first and last day counted, YYYY-MM-DD in UTC.
    from: String,
    to: String,
    indexers: Vec<IndexerStats>,
}

/// One row of `indexer_usage`.
type Row = (String, String, i64, i64, i64, i64, i64);

fn average(ms: i64, answered: i64) -> Option<i64> {
    (answered > 0).then(|| ms / answered)
}

/// Each indexer's use per day over the last `days` days (30 by default,
/// at most 90), with today's use against its limits.
#[get("/stats")]
async fn stats(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    query: web::Query<StatsQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::IndexersSearch).await?;
    let days = query.days.unwrap_or(30).clamp(1, 90) as i64;
    let to = chrono::Utc::now().date_naive();
    let from = to - chrono::Duration::days(days - 1);
    let (from_s, to_s) = (
        from.format("%Y-%m-%d").to_string(),
        to.format("%Y-%m-%d").to_string(),
    );
    let since = from_s.clone();
    let rows: Vec<Row> = ix
        .db
        .read(move |c| {
            let mut stmt = c.prepare(
                "SELECT indexer_id, day, queries, grabs, failures, response_ms, answered
                 FROM indexer_usage WHERE day >= ?1 ORDER BY day",
            )?;
            stmt.query_map([since], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })?
            .collect()
        })
        .await?;
    let status = ix.status().await?;
    let indexers = ix
        .list()
        .into_iter()
        .map(|cfg| {
            let mine: Vec<&Row> = rows.iter().filter(|r| r.0 == cfg.id).collect();
            let (mut ms, mut answered) = (0, 0);
            let mut totals = Counts::default();
            let days = mine
                .iter()
                .map(|r| {
                    totals.queries += r.2;
                    totals.grabs += r.3;
                    totals.failures += r.4;
                    ms += r.5;
                    answered += r.6;
                    Day {
                        day: r.1.clone(),
                        counts: Counts {
                            queries: r.2,
                            grabs: r.3,
                            failures: r.4,
                            answered: r.6,
                            avg_ms: average(r.5, r.6),
                        },
                    }
                })
                .collect();
            totals.answered = answered;
            totals.avg_ms = average(ms, answered);
            let health = status.iter().find(|s| s.id == cfg.id);
            IndexerStats {
                queries_today: health.map_or(0, |h| h.queries_today),
                grabs_today: health.map_or(0, |h| h.grabs_today),
                failures_in_row: health.map_or(0, |h| h.failures),
                disabled_until: health.and_then(|h| h.disabled_until).filter(|u| *u > now()),
                last_error: health.and_then(|h| h.last_error.clone()),
                id: cfg.id,
                name: cfg.name,
                enabled: cfg.enabled,
                api_limit: cfg.api_limit,
                grab_limit: cfg.grab_limit,
                totals,
                days,
            }
        })
        .collect();
    Ok(HttpResponse::Ok().json(Stats {
        from: from_s,
        to: to_s,
        indexers,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchesQuery {
    page: Option<u32>,
    page_size: Option<u32>,
    /// interactive, automatic or rss; all when absent.
    purpose: Option<String>,
}

#[derive(Serialize)]
struct Search {
    id: i64,
    at: i64,
    purpose: String,
    kind: String,
    query: String,
    categories: Vec<u32>,
    results: i64,
    elapsed_ms: i64,
    indexers: Value,
}

#[derive(Serialize)]
struct SearchPage {
    total: i64,
    records: Vec<Search>,
}

/// The searches sent to the indexers, newest first.
#[get("/searches")]
async fn searches(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    query: web::Query<SearchesQuery>,
) -> Result<impl Responder> {
    users::require(&req, Permission::IndexersSearch).await?;
    let SearchesQuery {
        page,
        page_size,
        purpose,
    } = query.into_inner();
    if let Some(p) = &purpose
        && !matches!(p.as_str(), "interactive" | "automatic" | "rss")
    {
        return Err(Error::BadRequest(
            "purpose must be interactive, automatic or rss".into(),
        ));
    }
    let size = page_size.unwrap_or(50).clamp(1, 200) as i64;
    let offset = (page.unwrap_or(1).max(1) as i64 - 1) * size;
    let page = ix
        .db
        .read(move |c| {
            let total = c.query_row(
                "SELECT COUNT(*) FROM indexer_searches WHERE ?1 IS NULL OR purpose = ?1",
                [&purpose],
                |r| r.get(0),
            )?;
            let mut stmt = c.prepare(
                "SELECT id, at, purpose, kind, query, categories, results, elapsed_ms, indexers
                 FROM indexer_searches WHERE ?1 IS NULL OR purpose = ?1
                 ORDER BY id DESC LIMIT ?2 OFFSET ?3",
            )?;
            let records = stmt
                .query_map(params![purpose, size, offset], |r| {
                    let categories: String = r.get(5)?;
                    let indexers: String = r.get(8)?;
                    Ok(Search {
                        id: r.get(0)?,
                        at: r.get(1)?,
                        purpose: r.get(2)?,
                        kind: r.get(3)?,
                        query: r.get(4)?,
                        categories: categories
                            .split(',')
                            .filter_map(|c| c.parse().ok())
                            .collect(),
                        results: r.get(6)?,
                        elapsed_ms: r.get(7)?,
                        indexers: serde_json::from_str(&indexers).unwrap_or(Value::Null),
                    })
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(SearchPage { total, records })
        })
        .await?;
    Ok(HttpResponse::Ok().json(page))
}

/// Forget every search kept.
#[delete("/searches")]
async fn clear_searches(req: HttpRequest, ix: web::Data<Indexers>) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    ix.db
        .write(|c| c.execute("DELETE FROM indexer_searches", []).map(|_| ()))
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(stats).service(searches).service(clear_searches);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_are_described() {
        let mut q = Query {
            q: Some("The Bear".into()),
            season: Some(2),
            ep: Some(3),
            ..Default::default()
        };
        assert_eq!(describe(&q), "The Bear S02E03");
        q.ep = None;
        q.tvdbid = Some(1);
        assert_eq!(describe(&q), "The Bear tvdb:1 S02");
        let latest = Query {
            latest: true,
            ..Default::default()
        };
        assert_eq!(describe(&latest), "Newest releases");
    }
}
