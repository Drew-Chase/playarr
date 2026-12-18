//! Notices what arrives in Plex and pushes it to the people it concerns:
//!
//! - a new episode of a show someone watched in the last weeks (Plex's watch
//!   history, by account) or has on their watchlist: `new_episodes`, one push
//!   per show and person however many episodes came at once
//! - a movie or show on someone's watchlist that wasn't in Plex before:
//!   `new_releases`
//! - any new movie, for those who turned it on: `new_movies`
//!
//! Plex is read every two minutes, only while someone's app wants one of
//! these. The last time looked is kept in the `settings` table, so what
//! arrives while Playarr is stopped is still told (up to a day back), and
//! `push_sent` keeps anything from being told twice (episodes by show, season
//! and number, movies by TMDB id, so an upgrade Plex adds anew isn't news).
//! A show still getting episodes, or a run of movies still coming in, waits
//! until it has been quiet for a few minutes (`hold_bursts`), so a season
//! pack imported over several looks is one push.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::time::Duration;

use actix_web::web;
use log::debug;
use reqwest::Method;
use serde_json::Value;

use super::{Category, Message, Push, To, wants_category};
use crate::config::SharedConfig;
use crate::http_error::Result;
use crate::plex::client::PlexClient;

const EVERY: Duration = Duration::from_secs(120);
/// Plex may still be matching what it found just now.
const SETTLE_SECS: i64 = 60;
/// What arrived longer ago than this isn't news anymore.
const LOOKBACK_SECS: i64 = 24 * 3600;
/// Someone "has been watching" a show they watched within this time.
const WATCHED_SECS: i64 = 60 * 24 * 3600;
/// Most history entries read to find who watches what.
const HISTORY_MAX: &str = "5000";
/// Newest items read per library each time.
const NEWEST: &str = "100";
/// Arrivals keep waiting while more of the same show (or more movies) came
/// within this time...
const QUIET_SECS: i64 = 4 * 60;
/// ...but never longer than this.
const HOLD_MAX_SECS: i64 = 30 * 60;
/// More new movies than this at once become one push.
const MOVIES_ONE_BY_ONE: usize = 3;
const SINCE_KEY: &str = "push_media_since";

/// A movie that arrived.
#[derive(Clone, Debug, PartialEq)]
pub struct NewMovie {
    pub key: String,
    pub title: String,
    pub year: Option<i64>,
    pub tmdb: Option<i64>,
    pub section: String,
    pub added_at: i64,
}

impl NewMovie {
    /// What it is remembered by once told: the TMDB id when Plex matched it, so
    /// a copy re-added under a new rating key (an upgrade) isn't news again.
    fn sent_key(&self) -> String {
        match self.tmdb {
            Some(t) => format!("movie:tmdb:{t}"),
            None => format!("movie:{}", self.key),
        }
    }

    fn label(&self) -> String {
        match self.year {
            Some(y) => format!("{} ({y})", self.title),
            None => self.title.clone(),
        }
    }
}

/// An episode that arrived.
#[derive(Clone, Debug, PartialEq)]
pub struct NewEpisode {
    pub key: String,
    pub show_key: String,
    pub show: String,
    pub season: i64,
    pub index: i64,
    pub title: String,
    pub added_at: i64,
}

impl NewEpisode {
    /// What it is remembered by once told: the show, season and number, so an
    /// upgrade that Plex adds under a new rating key isn't news again.
    fn sent_key(&self) -> String {
        if self.index > 0 {
            format!("ep:{}:{}:{}", self.show_key, self.season, self.index)
        } else {
            format!("ep:{}", self.key)
        }
    }
}

/// A show's details that matter here.
#[derive(Clone, Debug, Default)]
pub struct Show {
    pub tmdb: Option<i64>,
    pub added_at: i64,
}

/// One watchlist entry of someone with an app.
#[derive(Clone, Debug)]
pub struct Wish {
    pub user: i64,
    pub media_type: String,
    pub tmdb: Option<i64>,
    pub rating_key: Option<String>,
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

fn id(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

fn int(v: &Value, key: &str) -> Option<i64> {
    match &v[key] {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn items(body: &Value) -> impl Iterator<Item = &Value> {
    body["MediaContainer"]["Metadata"]
        .as_array()
        .into_iter()
        .flatten()
}

/// The TMDB id among an item's GUIDs (`includeGuids=1`).
fn tmdb_of(m: &Value) -> Option<i64> {
    m["Guid"]
        .as_array()?
        .iter()
        .filter_map(|g| g["id"].as_str()?.strip_prefix("tmdb://")?.parse().ok())
        .next()
}

/// The rating key at the end of a Plex key such as `/library/metadata/42`.
fn key_id(key: &str) -> Option<String> {
    key.rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// What arrived in a library's newest items between `since` (exclusive) and
/// `until`.
pub fn arrivals(
    newest: &Value,
    section: &str,
    since: i64,
    until: i64,
    movies: &mut Vec<NewMovie>,
    episodes: &mut Vec<NewEpisode>,
) {
    for m in items(newest) {
        let at = int(m, "addedAt").unwrap_or(0);
        if at <= since || at > until {
            continue;
        }
        match text(m, "type") {
            "movie" => movies.push(NewMovie {
                key: id(m, "ratingKey"),
                title: text(m, "title").to_string(),
                year: int(m, "year"),
                tmdb: tmdb_of(m),
                section: section.to_string(),
                added_at: at,
            }),
            "episode" => {
                let show_key = Some(id(m, "grandparentRatingKey"))
                    .filter(|k| !k.is_empty())
                    .or_else(|| key_id(text(m, "grandparentKey")));
                let Some(show_key) = show_key else { continue };
                episodes.push(NewEpisode {
                    key: id(m, "ratingKey"),
                    show_key,
                    show: text(m, "grandparentTitle").to_string(),
                    season: int(m, "parentIndex").unwrap_or(0),
                    index: int(m, "index").unwrap_or(0),
                    title: text(m, "title").to_string(),
                    added_at: at,
                });
            }
            _ => {}
        }
    }
}

/// Who watched which show, from Plex's history: show key → Playarr user ids.
/// Plex's own id for the server owner's account is 1.
pub fn watchers(history: &Value, owner: i64) -> HashMap<String, HashSet<i64>> {
    let mut out: HashMap<String, HashSet<i64>> = HashMap::new();
    for m in items(history) {
        if text(m, "type") != "episode" {
            continue;
        }
        let Some(account) = int(m, "accountID") else {
            continue;
        };
        let user = if account == 1 { owner } else { account };
        let show = Some(id(m, "grandparentRatingKey"))
            .filter(|k| !k.is_empty())
            .or_else(|| key_id(text(m, "grandparentKey")));
        if let Some(show) = show {
            out.entry(show).or_default().insert(user);
        }
    }
    out
}

/// "New episode of The Show" / "S2·E5 Title", or several at once.
pub fn episodes_message(show: &str, show_key: &str, list: &[&NewEpisode]) -> Message {
    let mut list = list.to_vec();
    list.sort_by_key(|e| (e.season, e.index));
    if let [one] = list.as_slice() {
        let body = format!("S{}·E{} {}", one.season, one.index, one.title);
        return Message::new(
            Category::NewEpisodes,
            format!("New episode of {show}"),
            body,
        )
        .url(format!("playarr://item/{}", one.key));
    }
    let seasons: BTreeSet<i64> = list.iter().map(|e| e.season).collect();
    let body = match (seasons.len(), list.first(), list.last()) {
        (1, Some(a), Some(b)) => format!("S{}·E{} to E{}", a.season, a.index, b.index),
        _ => format!(
            "Seasons {} to {}",
            seasons.first().unwrap_or(&0),
            seasons.last().unwrap_or(&0)
        ),
    };
    Message::new(
        Category::NewEpisodes,
        format!("{} new episodes of {show}", list.len()),
        body,
    )
    .url(format!("playarr://item/{show_key}"))
}

/// One push about new movies, for those who want every one.
pub fn movies_message(list: &[&NewMovie]) -> Message {
    if let [one] = list {
        return Message::new(Category::NewMovies, "New movie", one.label())
            .url(format!("playarr://item/{}", one.key));
    }
    let names: Vec<String> = list.iter().map(|m| m.title.clone()).collect();
    let sections: HashSet<&str> = list.iter().map(|m| m.section.as_str()).collect();
    let url = match sections.into_iter().collect::<Vec<_>>().as_slice() {
        [one] => format!("playarr://library/{one}"),
        _ => "playarr://home".to_string(),
    };
    Message::new(
        Category::NewMovies,
        format!("{} new movies", list.len()),
        names.join(", "),
    )
    .url(url)
}

/// The watchlists of everyone with an app.
async fn wishes(push: &Push) -> Result<Vec<Wish>> {
    push.db()
        .read(|c| {
            c.prepare(
                "SELECT w.user_id, w.media_type, w.tmdb_id, w.rating_key FROM watchlist w
                 WHERE w.user_id IN (SELECT d.user_id FROM push_tokens p JOIN devices d ON d.id = p.device_id)",
            )?
            .query_map([], |r| {
                Ok(Wish {
                    user: r.get(0)?,
                    media_type: r.get(1)?,
                    tmdb: r.get(2)?,
                    rating_key: r.get(3)?,
                })
            })?
            .collect()
        })
        .await
}

fn wished_by(wishes: &[Wish], media_type: &str, tmdb: Option<i64>, key: &str) -> Vec<i64> {
    let mut users: Vec<i64> = wishes
        .iter()
        .filter(|w| w.media_type == media_type)
        .filter(|w| (tmdb.is_some() && w.tmdb == tmdb) || w.rating_key.as_deref() == Some(key))
        .map(|w| w.user)
        .collect();
    users.sort_unstable();
    users.dedup();
    users
}

/// The key a watchlist arrival is remembered by; requests use the same.
fn available_key(media_type: &str, tmdb: Option<i64>, key: &str) -> String {
    match tmdb {
        Some(t) => format!("available:{media_type}:{t}"),
        None => format!("available:plex:{key}"),
    }
}

/// Push what arrived. Returns how many devices were sent to.
pub async fn tell(
    push: &Push,
    plex: &PlexClient,
    movies: &[NewMovie],
    episodes: &[NewEpisode],
    since: i64,
) -> Result<usize> {
    let mut sent = 0;
    let wishes = wishes(push).await?;
    let mut told_movie: HashSet<(i64, String)> = HashSet::new();

    // Movies on someone's watchlist
    for m in movies {
        let users = wished_by(&wishes, "movie", m.tmdb, &m.key);
        if users.is_empty() {
            continue;
        }
        let message = Message::new(
            Category::NewReleases,
            format!("{} is ready to watch", m.label()),
            "From your watchlist",
        )
        .url(format!("playarr://item/{}", m.key));
        let users = push
            .recipients(Category::NewReleases, &To::Users(users))
            .await?;
        for user in users {
            if push
                .fresh(user, vec![available_key("movie", m.tmdb, &m.key)])
                .await?
                .is_empty()
            {
                continue;
            }
            told_movie.insert((user, m.key.clone()));
            sent += push.deliver(&[user], &message).await?;
        }
    }

    // Every new movie, for those who want them
    if !movies.is_empty() {
        for user in push.recipients(Category::NewMovies, &To::Everyone).await? {
            let keys: Vec<String> = movies
                .iter()
                .filter(|m| !told_movie.contains(&(user, m.key.clone())))
                .map(NewMovie::sent_key)
                .collect();
            let mut fresh: HashSet<String> = push.fresh(user, keys).await?.into_iter().collect();
            // A movie in two libraries (a 4K copy) is one movie
            let list: Vec<&NewMovie> = movies
                .iter()
                .filter(|m| fresh.remove(&m.sent_key()))
                .collect();
            if list.is_empty() {
                continue;
            }
            if list.len() > MOVIES_ONE_BY_ONE {
                sent += push.deliver(&[user], &movies_message(&list)).await?;
            } else {
                // A few are told one by one
                for m in list {
                    sent += push.deliver(&[user], &movies_message(&[m])).await?;
                }
            }
        }
    }

    // Episodes, by show
    let mut shows: Vec<(&str, Vec<&NewEpisode>)> = Vec::new();
    for e in episodes {
        match shows.iter_mut().find(|(k, _)| *k == e.show_key) {
            Some((_, list)) => list.push(e),
            None => shows.push((&e.show_key, vec![e])),
        }
    }
    if shows.is_empty() {
        return Ok(sent);
    }
    let watched = if wants_category(Category::NewEpisodes) {
        let after = (chrono::Utc::now().timestamp() - WATCHED_SECS).to_string();
        match plex
            .send_admin(
                Method::GET,
                "/status/sessions/history/all",
                &[
                    ("sort", "viewedAt:desc"),
                    ("viewedAt>", &after),
                    ("X-Plex-Container-Start", "0"),
                    ("X-Plex-Container-Size", HISTORY_MAX),
                ],
                None,
            )
            .await
        {
            Ok(history) => watchers(&history, push.owner_id()),
            Err(e) => {
                debug!("Couldn't read who watches what: {e}");
                HashMap::new()
            }
        }
    } else {
        HashMap::new()
    };
    for (show_key, list) in shows {
        let name = list[0].show.clone();
        let show = match plex
            .send_admin(
                Method::GET,
                &format!("/library/metadata/{show_key}"),
                &[("includeGuids", "1")],
                None,
            )
            .await
        {
            Ok(body) => items(&body)
                .next()
                .map(|m| Show {
                    tmdb: tmdb_of(m),
                    added_at: int(m, "addedAt").unwrap_or(0),
                })
                .unwrap_or_default(),
            Err(e) => {
                debug!("Couldn't read show {show_key}: {e}");
                Show::default()
            }
        };
        let wished = wished_by(&wishes, "tv", show.tmdb, show_key);
        let episode_keys: Vec<String> = list.iter().map(|e| e.sent_key()).collect();

        // A show that is new to Plex is news for its watchlist
        let mut told: HashSet<i64> = HashSet::new();
        if show.added_at > since - SETTLE_SECS && !wished.is_empty() {
            let message = Message::new(
                Category::NewReleases,
                format!("{name} is ready to watch"),
                "From your watchlist",
            )
            .url(format!("playarr://item/{show_key}"));
            for user in push
                .recipients(Category::NewReleases, &To::Users(wished.clone()))
                .await?
            {
                if push
                    .fresh(user, vec![available_key("tv", show.tmdb, show_key)])
                    .await?
                    .is_empty()
                {
                    continue;
                }
                // Its episodes are part of that news
                push.fresh(user, episode_keys.clone()).await?;
                told.insert(user);
                sent += push.deliver(&[user], &message).await?;
            }
        }

        let mut fans: Vec<i64> = watched
            .get(show_key)
            .into_iter()
            .flatten()
            .copied()
            .chain(wished)
            .filter(|u| !told.contains(u))
            .collect();
        fans.sort_unstable();
        fans.dedup();
        if fans.is_empty() {
            continue;
        }
        for user in push
            .recipients(Category::NewEpisodes, &To::Users(fans))
            .await?
        {
            let fresh: HashSet<String> = push
                .fresh(user, episode_keys.clone())
                .await?
                .into_iter()
                .collect();
            let new: Vec<&NewEpisode> = list
                .iter()
                .copied()
                .filter(|e| fresh.contains(&e.sent_key()))
                .collect();
            if new.is_empty() {
                continue;
            }
            sent += push
                .deliver(&[user], &episodes_message(&name, show_key, &new))
                .await?;
        }
    }
    Ok(sent)
}

async fn stored_since(push: &Push) -> Result<Option<i64>> {
    use rusqlite::OptionalExtension;
    let value: Option<String> = push
        .db()
        .read(|c| {
            c.query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [SINCE_KEY],
                |r| r.get(0),
            )
            .optional()
        })
        .await?;
    Ok(value.and_then(|v| v.parse().ok()))
}

async fn store_since(push: &Push, at: i64) -> Result<()> {
    push.db()
        .write(move |c| {
            c.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = ?2",
                [SINCE_KEY, &at.to_string()],
            )
        })
        .await?;
    Ok(())
}

/// What still arrives in a burst waits: a season pack or a run of movies is
/// added to Plex over several minutes, and should be one push, not one per
/// look. Returns the arrival time of the oldest one held back.
pub fn hold_bursts(
    movies: &mut Vec<NewMovie>,
    episodes: &mut Vec<NewEpisode>,
    now: i64,
) -> Option<i64> {
    let busy = |times: &mut dyn Iterator<Item = i64>| {
        let (oldest, newest) =
            times.fold((i64::MAX, i64::MIN), |(lo, hi), t| (lo.min(t), hi.max(t)));
        newest > now - QUIET_SECS && oldest > now - HOLD_MAX_SECS
    };
    let mut held: Option<i64> = None;
    let mut hold = |t: i64| held = Some(held.map_or(t, |h| h.min(t)));

    if busy(&mut movies.iter().map(|m| m.added_at)) {
        movies.iter().for_each(|m| hold(m.added_at));
        movies.clear();
    }
    let busy_shows: HashSet<String> = {
        let mut by_show: HashMap<&str, Vec<i64>> = HashMap::new();
        for e in episodes.iter() {
            by_show.entry(&e.show_key).or_default().push(e.added_at);
        }
        by_show
            .into_iter()
            .filter(|(_, times)| busy(&mut times.iter().copied()))
            .map(|(show, _)| show.to_string())
            .collect()
    };
    episodes.retain(|e| {
        let wait = busy_shows.contains(&e.show_key);
        if wait {
            hold(e.added_at);
        }
        !wait
    });
    held
}

/// Look at Plex once: push what arrived since the last look.
pub async fn look(push: &Push, plex: &PlexClient, now: i64) -> Result<usize> {
    let until = now - SETTLE_SECS;
    let since = match stored_since(push).await? {
        Some(s) => s.max(now - LOOKBACK_SECS),
        // The first look only marks where to start
        None => return store_since(push, until).await.map(|()| 0),
    };
    if until <= since {
        return Ok(0);
    }
    let sections = plex
        .send_admin(Method::GET, "/library/sections", &[], None)
        .await?;
    let (mut movies, mut episodes) = (Vec::new(), Vec::new());
    for section in sections["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let kind = match text(section, "type") {
            "movie" => "1",
            "show" => "4",
            _ => continue,
        };
        let key = id(section, "key");
        let newest = plex
            .send_admin(
                Method::GET,
                &format!("/library/sections/{key}/all"),
                &[
                    ("type", kind),
                    ("sort", "addedAt:desc"),
                    ("includeGuids", "1"),
                    ("X-Plex-Container-Start", "0"),
                    ("X-Plex-Container-Size", NEWEST),
                ],
                None,
            )
            .await?;
        arrivals(&newest, &key, since, until, &mut movies, &mut episodes);
    }
    let held = hold_bursts(&mut movies, &mut episodes, now);
    let sent = tell(push, plex, &movies, &episodes, since).await?;
    // The next look starts before what was held back; what was told now is
    // in push_sent, so reading it again sends nothing twice
    let next = held.map_or(until, |h| (h - 1).clamp(since, until));
    store_since(push, next).await?;
    Ok(sent)
}

/// Background task: look at Plex for as long as the server runs.
pub async fn run(push: Push, plex: web::Data<PlexClient>, config: SharedConfig) {
    let mut last_prune = 0;
    // Nobody wanted pushes at the last look: what arrived meanwhile isn't news
    let mut idle = false;
    loop {
        tokio::time::sleep(EVERY).await;
        let now = chrono::Utc::now().timestamp();
        if now - last_prune > 24 * 3600 {
            last_prune = now;
            if let Err(e) = push.prune().await {
                debug!("Couldn't forget old pushes: {e}");
            }
        }
        // Roles, Home profiles and accounts change outside /api/push
        if let Err(e) = push.refresh().await {
            debug!("Couldn't read who wants pushes: {e}");
        }
        let wanted = [
            Category::NewEpisodes,
            Category::NewReleases,
            Category::NewMovies,
        ]
        .into_iter()
        .any(wants_category);
        if !wanted || config.read().is_ok_and(|c| c.plex.url.is_empty()) {
            if !idle && store_since(&push, now - SETTLE_SECS).await.is_ok() {
                idle = true;
            }
            continue;
        }
        if idle {
            // Someone wants pushes again: start from now, not from when the
            // last person stopped
            if store_since(&push, now - SETTLE_SECS).await.is_ok() {
                idle = false;
            }
            continue;
        }
        if let Err(e) = look(&push, &plex, now).await {
            debug!("Couldn't look for new media to push: {e}");
        }
    }
}
