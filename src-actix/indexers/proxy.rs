//! Every indexer as one Newznab indexer at `/newznab/api`, for Sonarr and
//! Radarr (or anything else that speaks Newznab).
//!
//! It sits outside the `/api` session guard, as these callers have no Plex
//! cookie, and checks an API key of its own instead. Searches go to all the
//! indexers allowed to take part, under their own limits and back-off;
//! results are merged, and NZBs are fetched here, so the indexers' API keys
//! stay on the server.
//!
//! Functions: `caps`, `search`, `tvsearch`, `movie` and `get`.

use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

use actix_web::http::header;
use actix_web::{HttpRequest, HttpResponse, web};
use futures_util::future::join_all;
use log::warn;
use md5::{Digest, Md5};
use quick_xml::escape::escape;
use reqwest::Method;
use rusqlite::{OptionalExtension, params};

use super::newznab::{Caps, Query, Release, SearchKind};
use super::{Indexers, Purpose, SearchResult, now};
use crate::arr::{Arr, call};
use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::usenet::sabapi::same_key;

/// How long a release can still be fetched after it was last seen. Delay
/// profiles hold releases for days.
const KEEP_RELEASES: i64 = 30 * 86_400;

/// Sonarr and Radarr check at most every ten minutes; each time they do is
/// worth a fresh feed, unless another app just read the same one.
const RSS_AGE: std::time::Duration = std::time::Duration::from_secs(9 * 60);

/// Category ids from here on are each indexer's own invention.
const CUSTOM_CATEGORIES: u32 = 10_000;

/// Escaped for XML, without the control characters it can't hold at all.
fn xml(text: &str) -> String {
    let clean: String = text
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .collect();
    escape(clean).into_owned()
}

fn respond(body: String) -> HttpResponse {
    HttpResponse::Ok()
        .content_type("application/xml; charset=utf-8")
        .body(format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{body}"
        ))
}

/// Newznab reports errors in the body, with status 200.
fn error(code: u32, description: &str) -> HttpResponse {
    respond(format!(
        "<error code=\"{code}\" description=\"{}\"/>",
        xml(description)
    ))
}

/// What the indexers can do between them.
fn merge_caps(all: &[Caps]) -> Caps {
    fn join(lists: Vec<&Option<Vec<String>>>, own: &[&str]) -> Option<Vec<String>> {
        let mut out: Vec<String> = own.iter().map(|p| p.to_string()).collect();
        for p in lists.into_iter().flatten().flatten() {
            let p = p.to_lowercase();
            // Only what the proxy passes on.
            if matches!(p.as_str(), "tvdbid" | "imdbid" | "tmdbid") && !out.contains(&p) {
                out.push(p);
            }
        }
        Some(out)
    }
    let mut tv = join(
        all.iter().map(|c| &c.tv_search).collect(),
        &["q", "season", "ep"],
    );
    if let Some(tv) = &mut tv {
        tv.retain(|p| p != "imdbid" && p != "tmdbid");
    }
    let mut movie = join(all.iter().map(|c| &c.movie_search).collect(), &["q"]);
    if let Some(movie) = &mut movie {
        movie.retain(|p| p != "tvdbid");
    }
    let mut categories: BTreeMap<u32, (String, BTreeMap<u32, String>)> =
        [(2000, "Movies"), (5000, "TV")]
            .map(|(id, name)| (id, (name.to_string(), BTreeMap::new())))
            .into();
    for cat in all.iter().flat_map(|c| &c.categories) {
        if cat.id >= CUSTOM_CATEGORIES {
            continue;
        }
        let entry = categories
            .entry(cat.id)
            .or_insert_with(|| (cat.name.clone(), BTreeMap::new()));
        for sub in cat.subcats.iter().filter(|s| s.id < CUSTOM_CATEGORIES) {
            entry.1.entry(sub.id).or_insert_with(|| sub.name.clone());
        }
    }
    Caps {
        limit_max: Some(100),
        limit_default: Some(100),
        search: Some(vec!["q".into()]),
        tv_search: tv,
        movie_search: movie,
        categories: categories
            .into_iter()
            .map(|(id, (name, subs))| super::newznab::Category {
                id,
                name,
                subcats: subs
                    .into_iter()
                    .map(|(id, name)| super::newznab::Category {
                        id,
                        name,
                        subcats: Vec::new(),
                    })
                    .collect(),
            })
            .collect(),
        server_title: Some("Playarr".into()),
    }
}

fn caps_xml(caps: &Caps) -> String {
    let mut x = format!(
        "<caps><server version=\"1.0\" title=\"Playarr\"/><limits max=\"{0}\" default=\"{0}\"/><searching>",
        caps.limit_max.unwrap_or(100)
    );
    for (name, params) in [
        ("search", &caps.search),
        ("tv-search", &caps.tv_search),
        ("movie-search", &caps.movie_search),
    ] {
        let params = params.as_deref().unwrap_or_default().join(",");
        let _ = write!(
            x,
            "<{name} available=\"yes\" supportedParams=\"{params}\"/>"
        );
    }
    x.push_str("</searching><categories>");
    for c in &caps.categories {
        let _ = write!(x, "<category id=\"{}\" name=\"{}\">", c.id, xml(&c.name));
        for s in &c.subcats {
            let _ = write!(x, "<subcat id=\"{}\" name=\"{}\"/>", s.id, xml(&s.name));
        }
        x.push_str("</category>");
    }
    x.push_str("</categories></caps>");
    x
}

fn item_xml(x: &mut String, id: &str, r: &Release, base: &str, key: &str) {
    let link = xml(&format!("{base}?t=get&id={id}&apikey={key}"));
    let date = r
        .published
        .and_then(|t| chrono::DateTime::from_timestamp(t, 0))
        .unwrap_or_else(chrono::Utc::now)
        .to_rfc2822();
    let _ = write!(
        x,
        "<item><title>{}</title><guid isPermaLink=\"false\">{id}</guid><link>{link}</link><pubDate>{date}</pubDate>\
         <enclosure url=\"{link}\" length=\"{}\" type=\"application/x-nzb\"/>",
        xml(&r.title),
        r.size
    );
    if let Some(url) = &r.info_url {
        let _ = write!(x, "<comments>{}</comments>", xml(url));
    }
    let mut attr = |name: &str, value: Option<String>| {
        if let Some(v) = value {
            let _ = write!(x, "<newznab:attr name=\"{name}\" value=\"{}\"/>", xml(&v));
        }
    };
    for c in &r.categories {
        attr("category", Some(c.to_string()));
    }
    attr("size", Some(r.size.to_string()));
    attr("usenetdate", Some(date));
    attr("grabs", r.grabs.map(|n| n.to_string()));
    attr("files", r.files.map(|n| n.to_string()));
    attr("poster", r.poster.clone());
    attr("group", r.group.clone());
    attr(
        "imdb",
        r.imdb_id
            .as_ref()
            .map(|i| i.trim_start_matches("tt").to_string()),
    );
    attr("tvdbid", r.tvdb_id.map(|n| n.to_string()));
    attr("tmdbid", r.tmdb_id.map(|n| n.to_string()));
    attr("season", r.season.clone());
    attr("episode", r.episode.clone());
    attr("password", Some((r.password as u8).to_string()));
    x.push_str("</item>");
}

/// The same release gets the same id every time: Sonarr and Radarr remember
/// what they have seen by it.
pub(super) fn release_id(r: &SearchResult) -> String {
    let mut h = Md5::new();
    h.update(r.indexer_id.as_bytes());
    h.update([0]);
    h.update(r.release.guid.as_bytes());
    h.finalize().iter().fold(String::new(), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

fn parse_query(p: &HashMap<String, String>) -> std::result::Result<Query, &'static str> {
    let text = |name: &str| {
        p.get(name)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let number = |name: &str| match text(name) {
        None => Ok(None),
        Some(v) => v
            .trim_start_matches(['S', 's', 'E', 'e'])
            .parse::<u32>()
            .map(Some)
            .map_err(|_| "Incorrect parameter"),
    };
    let ep = text("ep");
    let date = ep.clone().filter(|e| e.contains('/'));
    let mut q = Query {
        q: text("q"),
        kind: Some(match p.get("t").map(String::as_str) {
            Some("tvsearch") => SearchKind::Tv,
            Some("movie") => SearchKind::Movie,
            _ => SearchKind::Search,
        }),
        imdbid: text("imdbid"),
        tvdbid: number("tvdbid")?,
        tmdbid: number("tmdbid")?,
        season: number("season")?,
        ep: if date.is_some() { None } else { number("ep")? },
        date,
        categories: p
            .get("cat")
            .map(|c| c.split(',').filter_map(|c| c.trim().parse().ok()).collect())
            .unwrap_or_default(),
        latest: false,
    };
    if q.q.as_ref().is_some_and(|q| q.len() > 300) {
        return Err("The search is too long");
    }
    q.latest = q.q.is_none() && !q.has_id() && q.season.is_none();
    Ok(q)
}

/// The title Sonarr or Radarr has for an id.
async fn title_for(query: &Query, sonarr: &SonarrClient, radarr: &RadarrClient) -> Option<String> {
    async fn first<C: Arr>(arr: &C, name: &str, id: u32) -> Option<serde_json::Value> {
        let request = arr.request(Method::GET, C::MEDIA).query(&[(name, id)]);
        // A search must not wait long for this.
        let found = tokio::time::timeout(std::time::Duration::from_secs(5), call::<C>(request));
        found.await.ok()?.ok()?.get(0).cloned()
    }
    if let Some(id) = query.tvdbid {
        let series = first(sonarr, "tvdbId", id).await?;
        return Some(series["title"].as_str()?.to_string());
    }
    let movie = first(radarr, "tmdbId", query.tmdbid?).await?;
    let title = movie["title"].as_str()?;
    Some(match movie["year"].as_u64().filter(|y| *y > 0) {
        Some(y) => format!("{title} {y}"),
        None => title.to_string(),
    })
}

impl Indexers {
    /// The capabilities of every enabled indexer that answers.
    async fn all_caps(&self) -> Vec<Caps> {
        let enabled: Vec<_> = self.list().into_iter().filter(|i| i.enabled).collect();
        join_all(enabled.iter().map(|i| self.caps(i)))
            .await
            .into_iter()
            .flatten()
            .collect()
    }

    /// Remember where the releases come from, so they can be fetched later,
    /// also after a restart.
    pub(super) async fn keep_releases(&self, results: &mut [SearchResult]) -> Result<()> {
        for r in results.iter_mut() {
            r.id = release_id(r);
        }
        let rows: Vec<[String; 4]> = results
            .iter()
            .map(|r| {
                [
                    r.id.clone(),
                    r.indexer_id.clone(),
                    r.release.title.clone(),
                    r.release.link.clone(),
                ]
            })
            .collect();
        self.db
            .write(move |c| {
                let tx = c.transaction()?;
                {
                    let mut insert = tx.prepare_cached(
                        "INSERT INTO newznab_releases (id, indexer_id, title, link, seen_at) VALUES (?1, ?2, ?3, ?4, ?5)
                         ON CONFLICT (id) DO UPDATE SET title = ?3, link = ?4, seen_at = ?5",
                    )?;
                    for [id, indexer, title, link] in &rows {
                        insert.execute(params![id, indexer, title, link, now()])?;
                    }
                }
                tx.execute(
                    "DELETE FROM newznab_releases WHERE seen_at < ?1",
                    [now() - KEEP_RELEASES],
                )?;
                tx.commit()
            })
            .await
    }

    pub(super) async fn kept_release(&self, id: &str) -> Result<Option<(String, String, String)>> {
        let id = id.to_string();
        self.db
            .read(move |c| {
                c.query_row(
                    "SELECT indexer_id, title, link FROM newznab_releases WHERE id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()
            })
            .await
    }
}

async fn get_nzb(ix: &Indexers, id: &str) -> Result<HttpResponse> {
    let Some((indexer, title, link)) = ix.kept_release(id).await? else {
        return Err(Error::NotFound("No such release".into()));
    };
    let data = ix.fetch_link(&indexer, &title, &link).await?;
    let name: String = title
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() && !"\"\\/:*?<>|;%".contains(c) || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    Ok(HttpResponse::Ok()
        .content_type("application/x-nzb")
        .insert_header((
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{name}.nzb\""),
        ))
        .body(data))
}

async fn newznab_api(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
    p: web::Query<HashMap<String, String>>,
) -> HttpResponse {
    let key = ix
        .config
        .read()
        .map(|c| c.security.newznab_key.clone())
        .unwrap_or_default();
    let given = p.get("apikey").map(String::as_str).unwrap_or_default();
    if key.is_empty() || !same_key(given, &key) {
        return error(100, "Incorrect user credentials");
    }
    match p.get("t").map(String::as_str).unwrap_or_default() {
        "caps" => respond(caps_xml(&merge_caps(&ix.all_caps().await))),
        "get" => {
            let id = p.get("id").map(String::as_str).unwrap_or_default();
            // Grabs go by the HTTP status: a 404 makes Sonarr and Radarr try
            // another release, a 429 makes them wait.
            match get_nzb(&ix, id).await {
                Ok(nzb) => nzb,
                Err(e @ Error::NotFound(_)) => HttpResponse::NotFound().body(e.to_string()),
                Err(e @ Error::BadRequest(_)) => {
                    HttpResponse::TooManyRequests().body(e.to_string())
                }
                Err(e) => HttpResponse::BadGateway().body(e.to_string()),
            }
        }
        "search" | "tvsearch" | "movie" => {
            let mut query = match parse_query(&p) {
                Ok(q) => q,
                Err(e) => return error(201, e),
            };
            let mut results = Vec::new();
            // The first page already has every indexer's best; asking all of
            // them for another would use up their daily limits.
            if p.get("offset")
                .is_none_or(|o| o.trim() == "0" || o.is_empty())
            {
                // Indexers that don't know the ids are asked by title.
                if query.q.is_none() && query.has_id() {
                    query.q = title_for(&query, &sonarr, &radarr).await;
                }
                let (found, outcomes) = if query.latest {
                    ix.latest(&query.categories, RSS_AGE).await
                } else {
                    ix.gather(query, None, Purpose::Automatic).await
                };
                let failed: Vec<String> = outcomes
                    .iter()
                    .filter(|o| o.status == "error")
                    .map(|o| format!("{}: {}", o.name, o.message.as_deref().unwrap_or("failed")))
                    .collect();
                if !failed.is_empty() && !outcomes.iter().any(|o| o.status == "ok") {
                    return error(900, &failed.join("; "));
                }
                results = found;
            }
            if let Err(e) = ix.keep_releases(&mut results).await {
                warn!("Keeping the releases for Sonarr and Radarr failed: {e}");
                return error(900, "Couldn't keep the results");
            }
            let base = {
                let info = req.connection_info();
                format!("{}://{}/newznab/api", info.scheme(), info.host())
            };
            let mut x = format!(
                "<rss version=\"2.0\" xmlns:newznab=\"http://www.newznab.com/DTD/2010/feeds/attributes/\"><channel>\
                 <title>Playarr</title><newznab:response offset=\"0\" total=\"{}\"/>",
                results.len()
            );
            for r in &results {
                item_xml(&mut x, &r.id, &r.release, &base, &key);
            }
            x.push_str("</channel></rss>");
            respond(x)
        }
        _ => error(202, "No such function"),
    }
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::resource(["/newznab/api", "/newznab/api/"]).route(web::get().to(newznab_api)));
}

#[cfg(test)]
mod tests {
    use super::super::newznab::{build_params, parse_caps, parse_results};
    use super::*;

    fn caps(tv: &str, movie: &str) -> Caps {
        let list = |s: &str| Some(s.split(',').map(String::from).collect());
        Caps {
            search: list("q"),
            tv_search: list(tv),
            movie_search: list(movie),
            ..Default::default()
        }
    }

    fn query(text: &str) -> Query {
        parse_query(&web::Query::<HashMap<String, String>>::from_query(text).unwrap()).unwrap()
    }

    #[test]
    fn caps_are_what_the_indexers_know_between_them() {
        let mut a = caps("q,tvdbid,season,ep,rid", "q,imdbid");
        a.categories = parse_caps(
            br#"<caps><categories><category id="5000" name="TV"><subcat id="5040" name="HD"/></category><category id="100123" name="Own"/></categories></caps>"#,
        )
        .unwrap()
        .categories;
        let all = merge_caps(&[a, caps("q", "q,tmdbid")]);
        let read = parse_caps(caps_xml(&all).as_bytes()).unwrap();
        assert_eq!(read, all, "what is written reads back the same");
        assert_eq!(read.tv_search.unwrap(), ["q", "season", "ep", "tvdbid"]);
        assert_eq!(read.movie_search.unwrap(), ["q", "imdbid", "tmdbid"]);
        assert_eq!(
            read.categories.iter().map(|c| c.id).collect::<Vec<_>>(),
            [2000, 5000]
        );
        assert_eq!(read.categories[1].subcats[0].id, 5040);
    }

    #[test]
    fn items_read_back_the_same() {
        let r = Release {
            title: "A & B <1080p>\u{1}-GRP".into(),
            guid: "abc".into(),
            size: 5,
            published: Some(1_797_000_000),
            categories: vec![5000, 5040],
            grabs: Some(3),
            imdb_id: Some("tt0012345".into()),
            tvdb_id: Some(7),
            password: true,
            ..Default::default()
        };
        let mut x = String::from("<rss xmlns:newznab=\"x\"><channel>");
        item_xml(&mut x, "abc", &r, "http://p/newznab/api", "k");
        x.push_str("</channel></rss>");
        let read = parse_results(x.as_bytes()).unwrap().remove(0);
        assert_eq!(read.link, "http://p/newznab/api?t=get&id=abc&apikey=k");
        assert_eq!(
            read,
            Release {
                title: "A & B <1080p>-GRP".into(),
                link: read.link.clone(),
                ..r
            }
        );
    }

    #[test]
    fn searches_are_put_the_way_each_indexer_takes_them() {
        let sent = |q: &Query, c: &Caps| {
            build_params(q, c, &[], 100).map(|p| {
                p.into_iter()
                    .filter(|(k, _)| !matches!(k.as_str(), "limit" | "extended"))
                    .map(|(k, v)| format!("{k}={v}"))
                    .collect::<Vec<_>>()
                    .join("&")
            })
        };
        let by_id = caps("q,tvdbid,season,ep", "q,imdbid");
        let by_text = caps("q", "q");
        // A daily show's episode
        let mut q = query("t=tvsearch&tvdbid=7&season=2026&ep=12/14&cat=5040");
        assert_eq!(
            sent(&q, &by_id).unwrap(),
            "t=tvsearch&tvdbid=7&season=2026&ep=12/14&cat=5040"
        );
        assert_eq!(
            sent(&q, &by_text),
            None,
            "it would answer with its newest releases"
        );
        q.q = Some("The Show".into());
        assert_eq!(
            sent(&q, &by_text).unwrap(),
            "t=tvsearch&q=The Show 2026 12 14&cat=5040"
        );
        // RSS
        assert_eq!(
            sent(&query("t=search&cat=2000"), &by_id).unwrap(),
            "t=search&cat=2000"
        );
        assert!(query("t=tvsearch&cat=5000").latest);
        assert!(!query("t=movie&imdbid=0012345").latest);
        let bad = web::Query::<HashMap<String, String>>::from_query("t=tvsearch&season=x").unwrap();
        assert!(parse_query(&bad).is_err());
    }
}
