//! `/api/indexers`: indexer settings, search and grabbing results.

use actix_web::{HttpRequest, HttpResponse, Responder, delete, get, post, put, web};
use serde::{Deserialize, Serialize};

use super::Indexers;
use super::newznab::{Caps, Query, SearchKind};
use crate::config::models::IndexerConfig;
use crate::config::models::UsenetPriority;
use crate::config::save_config;
use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::usenet::Usenet;
use crate::usenet::queue::NewJob;
use crate::users::{self, Permission};

/// An indexer as the browser sees it: the API key is never sent.
#[derive(Debug, Serialize)]
pub struct RedactedIndexer {
    #[serde(flatten)]
    config: IndexerConfig,
    has_api_key: bool,
}

fn redact(cfg: IndexerConfig) -> RedactedIndexer {
    let has_api_key = !cfg.api_key.is_empty();
    RedactedIndexer {
        config: IndexerConfig {
            api_key: String::new(),
            ..cfg
        },
        has_api_key,
    }
}

/// Keep an indexer's saved key when the form leaves it empty, by id.
fn merge_keys(mut incoming: Vec<IndexerConfig>, saved: &[IndexerConfig]) -> Vec<IndexerConfig> {
    for ix in &mut incoming {
        if ix.api_key.is_empty()
            && let Some(prev) = saved.iter().find(|s| s.id == ix.id)
        {
            ix.api_key = prev.api_key.clone();
        }
    }
    incoming
}

fn validate(ix: &IndexerConfig) -> Result<()> {
    if ix.name.trim().is_empty() {
        return Err(Error::BadRequest("Every indexer needs a name".into()));
    }
    let url = reqwest::Url::parse(ix.url.trim())
        .map_err(|_| Error::BadRequest(format!("{}: the URL isn't valid", ix.name)))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Error::BadRequest(format!(
            "{}: the URL must start with http:// or https://",
            ix.name
        )));
    }
    Ok(())
}

#[get("")]
async fn list(req: HttpRequest, ix: web::Data<Indexers>) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(HttpResponse::Ok().json(ix.list().into_iter().map(redact).collect::<Vec<_>>()))
}

#[put("")]
async fn update(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    body: web::Json<Vec<IndexerConfig>>,
) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let mut incoming = body.into_inner();
    if incoming.len() > 100 {
        return Err(Error::BadRequest("Too many indexers".into()));
    }
    let mut ids = std::collections::HashSet::new();
    for i in &mut incoming {
        validate(i)?;
        if i.id.is_empty() || !ids.insert(i.id.clone()) {
            i.id = uuid::Uuid::new_v4().to_string();
            ids.insert(i.id.clone());
        }
        i.url = i.url.trim().trim_end_matches('/').to_string();
    }
    let changed: Vec<IndexerConfig>;
    {
        let mut cfg = ix
            .config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        let saved = cfg.indexers.clone();
        cfg.indexers = merge_keys(incoming, &saved);
        save_config(&cfg)?;
        // Anything whose address or key changed gets a clean slate.
        changed = cfg
            .indexers
            .iter()
            .filter(|n| {
                saved.iter().find(|s| s.id == n.id).is_none_or(|s| {
                    s.url != n.url || s.api_path != n.api_path || s.api_key != n.api_key
                })
            })
            .cloned()
            .collect();
    }
    ix.feeds.clear();
    for c in changed {
        ix.reset_health(&c.id).await?;
        let id = c.id.clone();
        ix.db
            .write(move |db| {
                db.execute("DELETE FROM indexer_caps WHERE indexer_id = ?1", [id])
                    .map(|_| ())
            })
            .await?;
    }
    Ok(HttpResponse::Ok().json(ix.list().into_iter().map(redact).collect::<Vec<_>>()))
}

#[derive(Serialize)]
struct TestResult {
    caps: Caps,
}

/// Try an indexer's settings (the saved key when the form's is empty) by
/// fetching its capabilities.
#[post("/test")]
async fn test(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    body: web::Json<IndexerConfig>,
) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let mut cfg = body.into_inner();
    validate(&cfg)?;
    if cfg.api_key.is_empty()
        && let Ok(saved) = ix.get(&cfg.id)
    {
        cfg.api_key = saved.api_key;
    }
    // Don't store caps for unsaved settings.
    let body = ix
        .call(&cfg, vec![("t".into(), "caps".into())])
        .await
        .map_err(Error::UpstreamError)?;
    let caps =
        super::newznab::parse_caps(&body).map_err(|e| Error::UpstreamError(e.to_string()))?;
    // A search proves the key works; caps alone often doesn't need one.
    let probe = ix
        .call(
            &cfg,
            vec![("t".into(), "search".into()), ("limit".into(), "1".into())],
        )
        .await;
    if let Err(e) = probe.and_then(|b| {
        super::newznab::parse_results(&b)
            .map(|_| ())
            .map_err(|e| e.to_string())
    }) {
        return Err(Error::UpstreamError(e));
    }
    Ok(HttpResponse::Ok().json(TestResult { caps }))
}

#[post("/{id}/caps")]
async fn refresh_caps(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    id: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let cfg = ix.get(&id)?;
    Ok(HttpResponse::Ok().json(ix.refresh_caps(&cfg).await?))
}

/// Clear an indexer's failure back-off.
#[delete("/{id}/failures")]
async fn reset(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    id: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    ix.get(&id)?;
    ix.reset_health(&id).await?;
    Ok(HttpResponse::NoContent().finish())
}

#[derive(Serialize)]
struct IndexerSummary {
    id: String,
    name: String,
    enabled: bool,
    priority: u32,
    status: super::IndexerStatus,
    api_limit: Option<u32>,
    grab_limit: Option<u32>,
}

/// Every indexer with its health and today's use (no settings).
#[get("/status")]
async fn indexer_status(req: HttpRequest, ix: web::Data<Indexers>) -> Result<impl Responder> {
    users::require(&req, Permission::IndexersSearch).await?;
    let all = ix.status().await?;
    let out: Vec<IndexerSummary> =
        ix.list()
            .into_iter()
            .map(|c| IndexerSummary {
                status: all.iter().find(|s| s.id == c.id).cloned().unwrap_or(
                    super::IndexerStatus {
                        id: c.id.clone(),
                        ..Default::default()
                    },
                ),
                id: c.id,
                name: c.name,
                enabled: c.enabled,
                priority: c.priority,
                api_limit: c.api_limit,
                grab_limit: c.grab_limit,
            })
            .collect();
    let mut out = out;
    // Playarr's own header index is searched like one of them while on.
    if ix.config.read().is_ok_and(|c| c.header_index.enabled) {
        out.push(IndexerSummary {
            id: crate::headers::LOCAL_ID.into(),
            name: crate::headers::LOCAL_NAME.into(),
            enabled: true,
            priority: 0,
            status: super::IndexerStatus {
                id: crate::headers::LOCAL_ID.into(),
                ..Default::default()
            },
            api_limit: None,
            grab_limit: None,
        });
    }
    Ok(HttpResponse::Ok().json(out))
}

#[derive(Deserialize)]
struct SearchParams {
    // The fields of `Query`. Flattening it would make them all text, which
    // the numbers don't accept.
    q: Option<String>,
    kind: Option<SearchKind>,
    imdbid: Option<String>,
    tvdbid: Option<u32>,
    tmdbid: Option<u32>,
    season: Option<u32>,
    ep: Option<u32>,
    date: Option<String>,
    /// Comma-separated indexer ids; all enabled ones when absent.
    indexers: Option<String>,
    /// Comma-separated category ids.
    cat: Option<String>,
}

impl SearchParams {
    /// What to search for, and the indexers to ask.
    fn split(self) -> (Query, Option<String>) {
        let categories = self.cat.unwrap_or_default();
        let query = Query {
            q: self.q,
            kind: self.kind,
            imdbid: self.imdbid,
            tvdbid: self.tvdbid,
            tmdbid: self.tmdbid,
            season: self.season,
            ep: self.ep,
            date: self.date,
            categories: categories
                .split(',')
                .filter_map(|c| c.trim().parse().ok())
                .collect(),
            latest: false,
        };
        (query, self.indexers)
    }
}

#[derive(Serialize)]
struct SearchResponse {
    results: Vec<super::SearchResult>,
    indexers: Vec<super::IndexerOutcome>,
}

#[get("/search")]
async fn search(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    params: web::Query<SearchParams>,
) -> Result<impl Responder> {
    users::require(&req, Permission::IndexersSearch).await?;
    let (mut query, indexers) = params.into_inner().split();
    query.q = query
        .q
        .map(|q| q.trim().to_string())
        .filter(|q| !q.is_empty());
    if let Some(q) = &query.q
        && q.len() > 300
    {
        return Err(Error::BadRequest("The search is too long".into()));
    }
    if query.q.is_none()
        && query.imdbid.is_none()
        && query.tvdbid.is_none()
        && query.tmdbid.is_none()
    {
        return Err(Error::BadRequest("Enter something to search for".into()));
    }
    if query.kind.is_none() {
        query.kind = Some(SearchKind::Search);
    }
    let only = indexers.map(|s| {
        s.split(',')
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect()
    });
    let local = ix.config.read().is_ok_and(|c| c.header_index.enabled);
    if !local && ix.list().iter().all(|i| !i.enabled) {
        return Err(Error::ServiceUnavailable("No indexers are set up".into()));
    }
    let (results, indexers) = ix.search(query, only, super::Purpose::Interactive).await;
    Ok(HttpResponse::Ok().json(SearchResponse { results, indexers }))
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum GrabTarget {
    Playarr,
    Sonarr,
    Radarr,
}

#[derive(Deserialize)]
struct GrabRequest {
    /// The result id from a search.
    id: String,
    target: GrabTarget,
    /// Downloader category (Playarr only).
    category: Option<String>,
    priority: Option<UsenetPriority>,
    #[serde(default)]
    paused: bool,
}

#[derive(Serialize)]
struct GrabResponse {
    target: &'static str,
    /// The downloader job id, when sent to Playarr.
    job_id: Option<String>,
    message: String,
}

/// Send a result to Playarr's downloader, or hand it to Sonarr or Radarr,
/// which then fetch it and send it to their own download client.
#[post("/grab")]
async fn grab(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    usenet: web::Data<Usenet>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
    body: web::Json<GrabRequest>,
) -> Result<impl Responder> {
    users::require(&req, Permission::IndexersSearch).await?;
    users::require(&req, Permission::DownloadsManage).await?;
    let body = body.into_inner();
    match body.target {
        GrabTarget::Playarr => {
            let (cached, data) = ix.fetch_nzb(&body.id).await?;
            let job_id = usenet
                .add_job(NewJob {
                    data,
                    filename: None,
                    name: Some(cached.release.title.clone()),
                    category: body.category,
                    priority: body.priority,
                    password: None,
                    paused: body.paused,
                    source: "indexer".into(),
                })
                .await?;
            Ok(HttpResponse::Ok().json(GrabResponse {
                target: "playarr",
                job_id: Some(job_id),
                message: format!("Added \"{}\" to the downloader", cached.release.title),
            }))
        }
        target => {
            users::require(&req, Permission::ArrManage).await?;
            let cached = ix.cached(&body.id)?;
            ix.count_grab(&cached.indexer_id).await?;
            let push = serde_json::json!({
                "title": cached.release.title,
                "downloadUrl": cached.release.link,
                "protocol": "usenet",
                "publishDate": cached.release.published
                    .and_then(|t| chrono::DateTime::from_timestamp(t, 0))
                    .unwrap_or_else(chrono::Utc::now)
                    .to_rfc3339(),
                "size": cached.release.size,
                "indexer": cached.indexer_name,
                "guid": if cached.release.guid.is_empty() { cached.release.title.clone() } else { cached.release.guid.clone() },
            });
            let (name, request) = match target {
                GrabTarget::Sonarr => ("Sonarr", sonarr.post("/release/push")),
                _ => ("Radarr", radarr.post("/release/push")),
            };
            let resp = request.json(&push).send().await.map_err(|e| {
                Error::UpstreamError(format!(
                    "{name}: {}",
                    crate::http_error::scrub_secrets(&e.to_string())
                ))
            })?;
            let status = resp.status();
            let value: serde_json::Value = resp.json().await.unwrap_or_default();
            if !status.is_success() {
                return Err(Error::UpstreamError(format!(
                    "{name} refused it: {}",
                    arr_error(&value, status)
                )));
            }
            // Push answers 200 with the parsed release; a rejection lists why.
            let rejections = arr_rejections(&value);
            if !rejections.is_empty() {
                return Err(Error::BadRequest(format!(
                    "{name} rejected it: {}",
                    rejections.join("; ")
                )));
            }
            Ok(HttpResponse::Ok().json(GrabResponse {
                target: if target == GrabTarget::Sonarr {
                    "sonarr"
                } else {
                    "radarr"
                },
                job_id: None,
                message: format!("Sent \"{}\" to {name}", cached.release.title),
            }))
        }
    }
}

/// Why Sonarr or Radarr turned a pushed release down (empty when approved).
fn arr_rejections(value: &serde_json::Value) -> Vec<String> {
    let one = if value.is_array() {
        value.get(0)
    } else {
        Some(value)
    };
    let one = one.filter(|v| v.get("approved").and_then(|a| a.as_bool()) == Some(false));
    one.and_then(|v| v.get("rejections"))
        .and_then(|r| r.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|r| {
                    r.as_str()
                        .map(String::from)
                        .or_else(|| r.get("reason").and_then(|x| x.as_str()).map(String::from))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn arr_error(value: &serde_json::Value, status: reqwest::StatusCode) -> String {
    if let Some(arr) = value.as_array()
        && let Some(msg) = arr
            .iter()
            .filter_map(|e| e.get("errorMessage").and_then(|m| m.as_str()))
            .next()
    {
        return msg.to_string();
    }
    value
        .get("message")
        .and_then(|m| m.as_str())
        .map(String::from)
        .unwrap_or_else(|| format!("HTTP {status}"))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/indexers")
            .service(indexer_status)
            .configure(super::stats::configure)
            .service(search)
            .service(grab)
            .service(test)
            .configure(super::apps::configure)
            .configure(super::rss::configure)
            .service(list)
            .service(update)
            .service(refresh_caps)
            .service(reset),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ix(id: &str, key: &str) -> IndexerConfig {
        IndexerConfig {
            id: id.into(),
            name: id.into(),
            url: "https://x".into(),
            api_key: key.into(),
            ..Default::default()
        }
    }

    #[test]
    fn keys_are_hidden_and_kept() {
        let r = serde_json::to_value(redact(ix("a", "secret"))).unwrap();
        assert_eq!(r["api_key"], "");
        assert_eq!(r["has_api_key"], true);
        let merged = merge_keys(vec![ix("a", ""), ix("b", "")], &[ix("a", "secret")]);
        assert_eq!(merged[0].api_key, "secret");
        assert_eq!(merged[1].api_key, "");
    }

    #[test]
    fn searches_by_id_are_understood() {
        let parse = |q: &str| {
            web::Query::<SearchParams>::from_query(q)
                .unwrap()
                .into_inner()
                .split()
        };
        let (q, indexers) = parse("q=x&tmdbid=1&season=2&ep=3");
        assert_eq!((q.q.as_deref(), q.tmdbid), (Some("x"), Some(1)));
        assert_eq!((q.season, q.ep, q.tvdbid), (Some(2), Some(3), None));
        assert!(indexers.is_none() && q.categories.is_empty());
        let (q, indexers) = parse("kind=tv&tvdbid=70&imdbid=tt1&cat=5000,5040&indexers=a,b");
        assert_eq!((q.kind, q.tvdbid), (Some(SearchKind::Tv), Some(70)));
        assert_eq!(q.categories, [5000, 5040]);
        assert_eq!(indexers.as_deref(), Some("a,b"));
    }

    #[test]
    fn rejections_are_read() {
        let v = serde_json::json!([{"approved": false, "rejections": ["Unknown Series"]}]);
        assert_eq!(arr_rejections(&v), vec!["Unknown Series"]);
    }
}
