//! The Sonarr and Radarr calendar as an iCalendar feed, for calendar apps
//! to subscribe to.
//!
//! Calendar apps can't sign in, so each user gets a link with a secret
//! token in it (`/ical/{token}.ics`, outside the `/api` session check).
//! Making a new link revokes the old one, and turning the feed off deletes
//! it. A link stops working when its owner's access to Playarr is turned
//! off. The shared guest account gets none.

use actix_web::{HttpRequest, HttpResponse, web};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use log::warn;
use reqwest::Method;
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::Value;

use crate::arr::call;
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::users::{self, Users};

/// What the feed covers, around today.
const PAST_DAYS: i64 = 14;
const FUTURE_DAYS: i64 = 90;

#[derive(Serialize)]
struct Feed {
    /// Path of the feed on this server; the browser puts its origin in front.
    path: String,
    created_at: i64,
    last_used_at: Option<i64>,
}

/// The signed-in user, unless it is the shared guest account.
async fn member(req: &HttpRequest, db: &Db) -> Result<i64> {
    let user_id = users::current(req).await?.user_id;
    let guest = db
        .read(move |c| {
            c.query_row(
                "SELECT EXISTS (SELECT 1 FROM users WHERE id = ?1 AND kind = 'guest')",
                [user_id],
                |r| r.get::<_, bool>(0),
            )
        })
        .await?;
    if guest {
        return Err(Error::Forbidden(
            "The guest account can't subscribe to the calendar".into(),
        ));
    }
    Ok(user_id)
}

fn path_of(token: &str) -> String {
    format!("/ical/{token}.ics")
}

async fn feed_of(db: &Db, user_id: i64) -> Result<Option<Feed>> {
    db.read(move |c| {
        c.query_row(
            "SELECT token, created_at, last_used_at FROM calendar_feeds WHERE user_id = ?1",
            [user_id],
            |r| {
                Ok(Feed {
                    path: path_of(&r.get::<_, String>(0)?),
                    created_at: r.get(1)?,
                    last_used_at: r.get(2)?,
                })
            },
        )
        .optional()
    })
    .await
}

/// The user's feed link, or null when they have none.
async fn get_feed(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let user_id = member(&req, &users.db).await?;
    Ok(HttpResponse::Ok().json(feed_of(&users.db, user_id).await?))
}

/// Make a feed link, replacing (and so revoking) any earlier one.
async fn new_feed(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let user_id = member(&req, &users.db).await?;
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let now = Utc::now().timestamp();
    users
        .db
        .write(move |c| {
            c.execute(
                "INSERT INTO calendar_feeds (user_id, token, created_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (user_id) DO UPDATE SET token = ?2, created_at = ?3, last_used_at = NULL",
                params![user_id, token, now],
            )
            .map(|_| ())
        })
        .await?;
    Ok(HttpResponse::Ok().json(feed_of(&users.db, user_id).await?))
}

/// Turn the feed off; its link stops working.
async fn delete_feed(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let user_id = member(&req, &users.db).await?;
    users
        .db
        .write(move |c| {
            c.execute("DELETE FROM calendar_feeds WHERE user_id = ?1", [user_id])
                .map(|_| ())
        })
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Text for an iCalendar property value.
fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c => out.push(c),
        }
    }
    out
}

/// Add a content line, folded at 75 octets as the format asks, without
/// splitting a character.
fn line(out: &mut String, text: &str) {
    let mut width = 0;
    for c in text.chars() {
        let len = c.len_utf8();
        if width + len > 75 {
            out.push_str("\r\n ");
            width = 1;
        }
        out.push(c);
        width += len;
    }
    out.push_str("\r\n");
}

fn stamp(t: DateTime<Utc>) -> String {
    t.format("%Y%m%dT%H%M%SZ").to_string()
}

struct Event {
    uid: String,
    summary: String,
    description: Option<String>,
    /// A timed event, or a whole day.
    when: When,
}

enum When {
    At(DateTime<Utc>, Duration),
    Day(NaiveDate),
}

fn episode_events(list: &Value) -> Vec<Event> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let at: DateTime<Utc> = e["airDateUtc"].as_str()?.parse().ok()?;
            let series = e["series"]["title"].as_str().unwrap_or("Unknown series");
            let runtime = e["runtime"]
                .as_i64()
                .filter(|r| *r > 0)
                .or_else(|| e["series"]["runtime"].as_i64().filter(|r| *r > 0))
                .unwrap_or(30);
            let code = format!(
                "S{:02}E{:02}",
                e["seasonNumber"].as_u64().unwrap_or(0),
                e["episodeNumber"].as_u64().unwrap_or(0)
            );
            let title = e["title"].as_str().filter(|t| !t.is_empty() && *t != "TBA");
            Some(Event {
                uid: format!("sonarr-episode-{}@playarr", e["id"].as_u64()?),
                summary: match title {
                    Some(t) => format!("{series} - {code} - {t}"),
                    None => format!("{series} - {code}"),
                },
                description: e["overview"]
                    .as_str()
                    .or_else(|| e["series"]["network"].as_str())
                    .map(String::from),
                when: When::At(at, Duration::minutes(runtime)),
            })
        })
        .collect()
}

const RELEASES: [(&str, &str, &str); 3] = [
    ("inCinemas", "cinemas", "in cinemas"),
    ("digitalRelease", "digital", "digital release"),
    ("physicalRelease", "physical", "physical release"),
];

fn movie_events(list: &Value, from: NaiveDate, to: NaiveDate) -> Vec<Event> {
    let mut events = Vec::new();
    for m in list.as_array().into_iter().flatten() {
        let Some(id) = m["id"].as_u64() else { continue };
        let title = m["title"].as_str().unwrap_or("Unknown movie");
        for (field, key, label) in RELEASES {
            let Some(day) = m[field]
                .as_str()
                .and_then(|d| d.parse::<DateTime<Utc>>().ok())
                .map(|d| d.date_naive())
                .filter(|d| *d >= from && *d <= to)
            else {
                continue;
            };
            events.push(Event {
                uid: format!("radarr-movie-{id}-{key}@playarr"),
                summary: format!("{title} ({label})"),
                description: m["overview"].as_str().map(String::from),
                when: When::Day(day),
            });
        }
    }
    events
}

fn calendar(events: &[Event], now: DateTime<Utc>) -> String {
    let mut out = String::new();
    for l in [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Playarr//Calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:Playarr",
        "X-WR-CALDESC:Episodes and movies from Sonarr and Radarr",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
        "X-PUBLISHED-TTL:PT1H",
    ] {
        line(&mut out, l);
    }
    for e in events {
        line(&mut out, "BEGIN:VEVENT");
        line(&mut out, &format!("UID:{}", e.uid));
        line(&mut out, &format!("DTSTAMP:{}", stamp(now)));
        match e.when {
            When::At(start, length) => {
                line(&mut out, &format!("DTSTART:{}", stamp(start)));
                line(&mut out, &format!("DTEND:{}", stamp(start + length)));
            }
            When::Day(day) => {
                line(
                    &mut out,
                    &format!("DTSTART;VALUE=DATE:{}", day.format("%Y%m%d")),
                );
                let next = day.succ_opt().unwrap_or(day);
                line(
                    &mut out,
                    &format!("DTEND;VALUE=DATE:{}", next.format("%Y%m%d")),
                );
                line(&mut out, "TRANSP:TRANSPARENT");
            }
        }
        line(&mut out, &format!("SUMMARY:{}", escape(&e.summary)));
        if let Some(d) = &e.description {
            line(&mut out, &format!("DESCRIPTION:{}", escape(d)));
        }
        line(&mut out, "END:VEVENT");
    }
    line(&mut out, "END:VCALENDAR");
    out
}

/// The feed itself, for calendar apps: no session, the token is the key.
async fn ics(
    token: web::Path<String>,
    users: web::Data<Users>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
) -> Result<HttpResponse> {
    let token = token.into_inner();
    let token = token.strip_suffix(".ics").unwrap_or(&token).to_string();
    if token.len() != 64 || !token.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(Error::NotFound("No such calendar".into()));
    }
    let now = Utc::now();
    let used = now.timestamp();
    let owner: Option<i64> = users
        .db
        .write(move |c| {
            let id = c
                .query_row(
                    "SELECT user_id FROM calendar_feeds WHERE token = ?1",
                    [&token],
                    |r| r.get(0),
                )
                .optional()?;
            if id.is_some() {
                c.execute(
                    "UPDATE calendar_feeds SET last_used_at = ?1 WHERE token = ?2",
                    params![used, token],
                )?;
            }
            Ok(id)
        })
        .await?;
    let Some(user_id) = owner else {
        return Err(Error::NotFound("No such calendar".into()));
    };
    if users.access(user_id).await?.disabled {
        return Err(Error::Forbidden(users::DISABLED.into()));
    }

    let (from, to) = (
        (now - Duration::days(PAST_DAYS)).date_naive(),
        (now + Duration::days(FUTURE_DAYS)).date_naive(),
    );
    let range = [
        ("start", from.format("%Y-%m-%d").to_string()),
        ("end", to.format("%Y-%m-%d").to_string()),
    ];
    let (episodes, movies) = tokio::join!(
        call::<SonarrClient>(
            sonarr
                .request(Method::GET, "/calendar")
                .query(&range)
                .query(&[("includeSeries", "true")])
        ),
        call::<RadarrClient>(radarr.request(Method::GET, "/calendar").query(&range)),
    );
    if let (Err(a), Err(b)) = (&episodes, &movies) {
        warn!("Calendar feed: Sonarr: {a}; Radarr: {b}");
        return Err(Error::ServiceUnavailable(
            "Neither Sonarr nor Radarr answered".into(),
        ));
    }
    let mut events = episodes.map(|e| episode_events(&e)).unwrap_or_default();
    events.extend(
        movies
            .map(|m| movie_events(&m, from, to))
            .unwrap_or_default(),
    );
    Ok(HttpResponse::Ok()
        .content_type("text/calendar; charset=utf-8")
        .insert_header(("Cache-Control", "private, max-age=300"))
        .body(calendar(&events, now)))
}

/// The feed link routes, under `/api`.
pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/calendar/feed")
            .route(web::get().to(get_feed))
            .route(web::post().to(new_feed))
            .route(web::delete().to(delete_feed)),
    );
}

/// The feed itself, outside `/api`.
pub fn configure_public(cfg: &mut web::ServiceConfig) {
    cfg.service(web::resource("/ical/{token}").route(web::get().to(ics)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_escaped_and_folded() {
        assert_eq!(escape("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
        let mut out = String::new();
        line(&mut out, &format!("SUMMARY:{}", "é".repeat(60)));
        for l in out.split("\r\n") {
            assert!(l.len() <= 75, "{} octets", l.len());
        }
        assert_eq!(
            out.replace("\r\n ", ""),
            format!("SUMMARY:{}\r\n", "é".repeat(60))
        );
    }

    #[test]
    fn episodes_and_releases_become_events() {
        let episodes = serde_json::json!([
            { "id": 7, "seasonNumber": 2, "episodeNumber": 3, "title": "Sundae", "airDateUtc": "2026-12-20T02:00:00Z",
              "series": { "title": "The Bear", "runtime": 35 } },
            { "id": 8, "seasonNumber": 2, "episodeNumber": 4, "title": "TBA" }
        ]);
        let ev = episode_events(&episodes);
        assert_eq!(ev.len(), 1, "episodes without an air time are left out");
        assert_eq!(ev[0].summary, "The Bear - S02E03 - Sundae");
        let d = |s: &str| s.parse::<NaiveDate>().unwrap();
        let movies = serde_json::json!([{ "id": 3, "title": "Dune", "inCinemas": "2026-12-01T00:00:00Z",
            "digitalRelease": "2027-06-01T00:00:00Z" }]);
        let ev2 = movie_events(&movies, d("2026-11-01"), d("2027-01-01"));
        assert_eq!(ev2.len(), 1, "releases outside the range are left out");
        let ics = calendar(
            &[
                ev.into_iter().next().unwrap(),
                ev2.into_iter().next().unwrap(),
            ],
            Utc::now(),
        );
        assert!(ics.contains("DTSTART:20261220T020000Z\r\nDTEND:20261220T023500Z"));
        assert!(ics.contains("DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261202"));
        assert!(ics.contains("SUMMARY:Dune (in cinemas)"));
        assert!(ics.starts_with("BEGIN:VCALENDAR\r\n") && ics.ends_with("END:VCALENDAR\r\n"));
    }
}
