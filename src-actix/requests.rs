//! Requests for movies and shows: who asked for what, whether it was approved,
//! and when it arrived.
//!
//! Every title added through Playarr is a request. It goes to Radarr or Sonarr
//! at once when the user's requests are approved automatically
//! (`requests.auto`), and otherwise waits for someone who may approve requests
//! (`requests.manage`). Titles are looked up in Radarr and Sonarr, so what is
//! approved is what gets added.

use std::collections::HashMap;
use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, delete, get, post, put, web};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::config::SharedConfig;
use crate::db::Db;
use crate::http_error::{Error, Result, scrub_secrets};
use crate::notifications::{Event, Kind, emit};
use crate::plex::client::PlexClient;
use crate::plex::search::find_by_tmdb;
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::users::{self, Permission, Users};

/// How often approved titles are checked for their arrival in Plex.
const ARRIVAL_INTERVAL: Duration = Duration::from_secs(3 * 60);
const PAGE: i64 = 50;
const DAY: i64 = 24 * 60 * 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Media {
    Movie,
    Tv,
}

impl Media {
    fn key(self) -> &'static str {
        match self {
            Self::Movie => "movie",
            Self::Tv => "tv",
        }
    }

    fn service(self) -> &'static str {
        match self {
            Self::Movie => "Radarr",
            Self::Tv => "Sonarr",
        }
    }
}

/// How a title is added. What is left out uses the service's first quality
/// profile and folder, monitors everything and searches for it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
struct Options {
    #[serde(skip_serializing_if = "Option::is_none")]
    quality_profile_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    root_folder_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    monitor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    minimum_availability: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    series_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    season_folder: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    search: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    search_cutoff: Option<bool>,
}

impl Options {
    fn check(&self, media: Media) -> Result<()> {
        let one_of = |value: &Option<String>, allowed: &[&str]| {
            value.as_deref().is_none_or(|v| allowed.contains(&v))
        };
        let monitor: &[&str] = match media {
            Media::Movie => &["movieOnly", "movieAndCollection", "none"],
            Media::Tv => &[
                "all",
                "future",
                "missing",
                "existing",
                "firstSeason",
                "lastSeason",
                "none",
            ],
        };
        if one_of(&self.monitor, monitor)
            && one_of(
                &self.minimum_availability,
                &["announced", "inCinemas", "released"],
            )
            && one_of(&self.series_type, &["standard", "daily", "anime"])
        {
            Ok(())
        } else {
            Err(Error::BadRequest(
                "That isn't a way to add this title".to_string(),
            ))
        }
    }

    /// What someone whose requests need approval may ask for. Quality and
    /// folder are for whoever approves it.
    fn wish(self) -> Self {
        Self {
            monitor: self.monitor,
            series_type: self.series_type,
            ..Self::default()
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    id: i64,
    media_type: Media,
    tmdb_id: i64,
    tvdb_id: Option<i64>,
    title: String,
    year: Option<i64>,
    poster: Option<String>,
    /// `pending`, `adding`, `approved`, `available` or `denied`
    status: String,
    options: Options,
    /// Why it was denied
    reason: Option<String>,
    requested_at: i64,
    decided_at: Option<i64>,
    available_at: Option<i64>,
    user: Option<Person>,
    decided_by: Option<String>,
    #[serde(skip)]
    user_id: i64,
    #[serde(skip)]
    arr_id: Option<i64>,
    #[serde(skip)]
    decided_by_id: Option<i64>,
}

#[derive(Debug, Serialize)]
struct Person {
    id: i64,
    title: String,
    thumb: Option<String>,
}

impl Request {
    /// "Dune (2021)"
    fn label(&self) -> String {
        match self.year {
            Some(year) => format!("{} ({year})", self.title),
            None => self.title.clone(),
        }
    }

    fn requester(&self) -> &str {
        self.user.as_ref().map_or("Someone", |u| u.title.as_str())
    }

    /// Tell that something happened to it.
    fn tell(&self, kind: Kind, title: String, message: String) {
        self.tell_at(kind, title, message, None);
    }

    /// Tell, with the Plex item it is once it arrived. The ids let pushes
    /// reach the person who asked (`push/`).
    fn tell_at(&self, kind: Kind, title: String, message: String, rating_key: Option<&str>) {
        emit(
            Event::new(kind, title, message)
                .poster(self.poster.as_deref())
                .data(json!({
                    "id": self.id,
                    "media_type": self.media_type,
                    "tmdb_id": self.tmdb_id,
                    "title": self.title,
                    "year": self.year,
                    "status": self.status,
                    "user_id": self.user_id,
                    "requested_by": self.user.as_ref().map(|u| &u.title),
                    "decided_by": self.decided_by,
                    "decided_by_id": self.decided_by_id,
                    "reason": self.reason,
                    "rating_key": rating_key,
                })),
        );
    }
}

const SELECT: &str = "SELECT r.id, r.media_type, r.tmdb_id, r.tvdb_id, r.title, r.year, r.poster, r.status, r.options,
        r.reason, r.requested_at, r.decided_at, r.available_at, r.user_id, u.title, u.thumb, d.title, r.arr_id, r.decided_by
    FROM requests r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN users d ON d.id = r.decided_by";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Request> {
    let user_id = r.get(13)?;
    Ok(Request {
        id: r.get(0)?,
        media_type: if r.get::<_, String>(1)? == "movie" {
            Media::Movie
        } else {
            Media::Tv
        },
        tmdb_id: r.get(2)?,
        tvdb_id: r.get(3)?,
        title: r.get(4)?,
        year: r.get(5)?,
        poster: r.get(6)?,
        status: r.get(7)?,
        options: serde_json::from_str(&r.get::<_, String>(8)?).unwrap_or_default(),
        reason: r.get(9)?,
        requested_at: r.get(10)?,
        decided_at: r.get(11)?,
        available_at: r.get(12)?,
        user: Some(Person {
            id: user_id,
            title: r
                .get::<_, Option<String>>(14)?
                .unwrap_or_else(|| "Unknown".to_string()),
            thumb: r.get(15)?,
        }),
        decided_by: r.get(16)?,
        user_id,
        arr_id: r.get(17)?,
        decided_by_id: r.get(18)?,
    })
}

async fn load(db: &Db, id: i64) -> Result<Request> {
    db.read(move |c| {
        c.query_row(&format!("{SELECT} WHERE r.id = ?1"), [id], row)
            .optional()
    })
    .await?
    .ok_or_else(|| Error::NotFound("This request doesn't exist anymore".to_string()))
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/* Radarr and Sonarr ─────────────────────────────────────────────────────── */

/// The two services a title can go to.
struct Services<'a> {
    radarr: &'a RadarrClient,
    sonarr: &'a SonarrClient,
}

/// A title as Radarr or Sonarr knows it.
struct Found {
    title: String,
    year: Option<i64>,
    tmdb_id: Option<i64>,
    /// Its id there, once it has been added.
    arr_id: Option<i64>,
}

impl Services<'_> {
    fn request(
        &self,
        media: Media,
        method: reqwest::Method,
        path: &str,
    ) -> reqwest::RequestBuilder {
        match media {
            Media::Movie => self.radarr.request(method, path),
            Media::Tv => self.sonarr.request(method, path),
        }
    }

    async fn send(media: Media, request: reqwest::RequestBuilder) -> Result<Value> {
        let name = media.service();
        let resp = request.send().await.map_err(|e| {
            Error::UpstreamError(format!(
                "{name} can't be reached: {}",
                scrub_secrets(&e.to_string())
            ))
        })?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or_default();
        if status.is_success() {
            return Ok(body);
        }
        let reason = body[0]["errorMessage"]
            .as_str()
            .or_else(|| body["message"].as_str())
            .map_or_else(|| format!("status {status}"), str::to_string);
        Err(Error::UpstreamError(format!("{name} refused: {reason}")))
    }

    async fn get(&self, media: Media, path: &str) -> Result<Value> {
        Self::send(media, self.request(media, reqwest::Method::GET, path)).await
    }

    async fn lookup(&self, media: Media, tmdb_id: i64, tvdb_id: Option<i64>) -> Result<Found> {
        let body = match (media, tvdb_id) {
            (Media::Movie, _) => {
                self.get(media, &format!("/movie/lookup/tmdb?tmdbId={tmdb_id}"))
                    .await?
            }
            (Media::Tv, Some(tvdb)) => self
                .get(media, &format!("/series/lookup?term=tvdb:{tvdb}"))
                .await?[0]
                .take(),
            (Media::Tv, None) => Value::Null,
        };
        let positive = |v: &Value| v.as_i64().filter(|n| *n > 0);
        let title = body["title"].as_str().ok_or_else(|| {
            Error::NotFound(format!("{} doesn't know this title", media.service()))
        })?;
        Ok(Found {
            title: title.to_string(),
            year: positive(&body["year"]),
            tmdb_id: positive(&body["tmdbId"]),
            arr_id: positive(&body["id"]),
        })
    }

    /// Add a title and return its id. One that is there already is left as it is.
    async fn add(&self, r: &Request) -> Result<i64> {
        let media = r.media_type;
        if let Some(id) = self.lookup(media, r.tmdb_id, r.tvdb_id).await?.arr_id {
            return Ok(id);
        }
        let o = &r.options;
        let name = media.service();
        let profile = match o.quality_profile_id {
            Some(id) => id,
            None => self.get(media, "/qualityprofile").await?[0]["id"]
                .as_u64()
                .ok_or_else(|| Error::UpstreamError(format!("{name} has no quality profile")))?,
        };
        let folder = match &o.root_folder_path {
            Some(path) => path.clone(),
            None => self.get(media, "/rootfolder").await?[0]["path"]
                .as_str()
                .ok_or_else(|| Error::UpstreamError(format!("{name} has no root folder")))?
                .to_string(),
        };
        let mut body = json!({
            "title": r.title,
            "qualityProfileId": profile,
            "rootFolderPath": folder,
            "monitored": o.monitor.as_deref() != Some("none"),
        });
        let search = o.search.unwrap_or(true);
        let path = match media {
            Media::Movie => {
                body["tmdbId"] = json!(r.tmdb_id);
                body["minimumAvailability"] =
                    json!(o.minimum_availability.as_deref().unwrap_or("released"));
                body["addOptions"] = json!({ "monitor": o.monitor.as_deref().unwrap_or("movieOnly"), "searchForMovie": search });
                "/movie"
            }
            Media::Tv => {
                body["tvdbId"] = json!(r.tvdb_id);
                body["seriesType"] = json!(o.series_type.as_deref().unwrap_or("standard"));
                body["seasonFolder"] = json!(o.season_folder.unwrap_or(true));
                body["addOptions"] = json!({
                    "monitor": o.monitor.as_deref().unwrap_or("all"),
                    "searchForMissingEpisodes": search,
                    "searchForCutoffUnmetEpisodes": o.search_cutoff.unwrap_or(false),
                });
                "/series"
            }
        };
        let added = Self::send(
            media,
            self.request(media, reqwest::Method::POST, path).json(&body),
        )
        .await?;
        added["id"].as_i64().ok_or_else(|| {
            Error::UpstreamError(format!("{name} didn't say whether the title was added"))
        })
    }
}

/* Limits ────────────────────────────────────────────────────────────────── */

/// How many titles may be requested within a number of days; None is no limit.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct Limit {
    movies: Option<u32>,
    shows: Option<u32>,
    days: u32,
}

/// A user's own limit, or else their role's.
fn limit_of(c: &Connection, user_id: i64, role_id: &str) -> rusqlite::Result<Option<Limit>> {
    c.query_row(
        "SELECT movies, shows, days FROM request_limits WHERE subject IN (?1, ?2)
         ORDER BY subject = ?1 DESC LIMIT 1",
        (format!("user:{user_id}"), format!("role:{role_id}")),
        |r| {
            Ok(Limit {
                movies: r.get(0)?,
                shows: r.get(1)?,
                days: r.get(2)?,
            })
        },
    )
    .optional()
}

/// How many titles of a kind someone requested within the days. Denied ones
/// don't count.
fn used(c: &Connection, user_id: i64, media: Media, days: u32) -> rusqlite::Result<u32> {
    c.query_row(
        "SELECT COUNT(*) FROM requests WHERE user_id = ?1 AND media_type = ?2 AND status != 'denied' AND requested_at > ?3",
        (user_id, media.key(), now() - i64::from(days) * DAY),
        |r| r.get(0),
    )
}

/// What the signed-in user may still request, and whether it needs approval.
#[get("/quota")]
async fn quota(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let access = users::require(&req, Permission::ArrRequest).await?;
    let automatic = access.can(Permission::RequestsAuto);
    if access.can(Permission::RequestsManage) {
        return Ok(HttpResponse::Ok()
            .json(json!({ "automatic": automatic, "movies": null, "shows": null, "days": null })));
    }
    let (limit, movies, shows) = users
        .db
        .read(move |c| {
            let Some(limit) = limit_of(c, access.user_id, &access.role_id)? else {
                return Ok((None, 0, 0));
            };
            Ok((
                Some(limit),
                used(c, access.user_id, Media::Movie, limit.days)?,
                used(c, access.user_id, Media::Tv, limit.days)?,
            ))
        })
        .await?;
    let kind =
        |max: Option<u32>, used: u32| max.map(|limit| json!({ "limit": limit, "used": used }));
    Ok(HttpResponse::Ok().json(json!({
        "automatic": automatic,
        "movies": limit.and_then(|l| kind(l.movies, movies)),
        "shows": limit.and_then(|l| kind(l.shows, shows)),
        "days": limit.map(|l| l.days),
    })))
}

#[derive(Serialize)]
struct Subject {
    /// `role:user` or `user:12`, as limits are stored
    id: String,
    name: String,
}

/// Every limit, by role (`role:user`) or user (`user:12`), with the roles and
/// people who can have one.
#[get("/limits")]
async fn limits(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    users::require(&req, Permission::RequestsManage).await?;
    let owner = users.owner_id();
    let (limits, roles, people) = users
        .db
        .read(move |c| {
            let limits: HashMap<String, Limit> = c
                .prepare("SELECT subject, movies, shows, days FROM request_limits")?
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        Limit {
                            movies: r.get(1)?,
                            shows: r.get(2)?,
                            days: r.get(3)?,
                        },
                    ))
                })?
                .collect::<rusqlite::Result<_>>()?;
            let mut roles: Vec<Subject> = users::permissions::PRESETS
                .iter()
                .filter(|p| {
                    p.permissions.contains(&Permission::ArrRequest)
                        && !p.permissions.contains(&Permission::RequestsManage)
                })
                .map(|p| Subject {
                    id: format!("role:{}", p.id),
                    name: p.name.to_string(),
                })
                .collect();
            let named = |sql: &str, kind: &str, owner: i64| -> rusqlite::Result<Vec<Subject>> {
                c.prepare(sql)?
                    .query_map([owner], |r| {
                        let id: rusqlite::types::Value = r.get(0)?;
                        let id = match id {
                            rusqlite::types::Value::Integer(n) => n.to_string(),
                            rusqlite::types::Value::Text(t) => t,
                            _ => String::new(),
                        };
                        Ok(Subject {
                            id: format!("{kind}:{id}"),
                            name: r.get(1)?,
                        })
                    })?
                    .collect()
            };
            roles.extend(named(
                "SELECT id, name FROM roles WHERE ?1 IS NOT NULL ORDER BY name",
                "role",
                owner,
            )?);
            let people = named(
                "SELECT id, title FROM users WHERE id != ?1 ORDER BY title COLLATE NOCASE",
                "user",
                owner,
            )?;
            Ok((limits, roles, people))
        })
        .await?;
    Ok(HttpResponse::Ok().json(json!({ "limits": limits, "roles": roles, "people": people })))
}

/// Set the limit of a role or user. One without any numbers is removed, and a
/// user then has their role's.
#[put("/limits/{subject}")]
async fn set_limit(
    req: HttpRequest,
    users: web::Data<Users>,
    subject: web::Path<String>,
    body: web::Json<Limit>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::RequestsManage).await?;
    let subject = subject.into_inner();
    let limit = body.into_inner();
    if !(1..=365).contains(&limit.days) {
        return Err(Error::BadRequest(
            "Choose between 1 and 365 days".to_string(),
        ));
    }
    let known = users
        .db
        .write(move |c| {
            let known = match subject.split_once(':') {
                Some(("role", id)) => users::role(c, id)?.is_some(),
                Some(("user", id)) => c.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE id = ?1)", [id], |r| r.get(0))?,
                _ => false,
            };
            if known && limit.movies.is_none() && limit.shows.is_none() {
                c.execute("DELETE FROM request_limits WHERE subject = ?1", [subject])?;
            } else if known {
                c.execute(
                    "INSERT INTO request_limits (subject, movies, shows, days) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(subject) DO UPDATE SET movies = excluded.movies, shows = excluded.shows, days = excluded.days",
                    (subject, limit.movies, limit.shows, limit.days),
                )?;
            }
            Ok(known)
        })
        .await?;
    if !known {
        return Err(Error::NotFound("There is no such role or user".to_string()));
    }
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/* Requests ──────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewRequest {
    media_type: Media,
    tmdb_id: i64,
    /// Sonarr knows shows by this one.
    tvdb_id: Option<i64>,
    /// TMDB poster path
    poster: Option<String>,
    #[serde(default)]
    options: Options,
}

enum Outcome {
    Created(i64),
    Duplicate,
    OverLimit(u32, u32),
}

/// Ask for a movie or show. It is added right away when the user's requests
/// are approved automatically.
#[post("")]
async fn create(
    req: HttpRequest,
    users: web::Data<Users>,
    radarr: web::Data<RadarrClient>,
    sonarr: web::Data<SonarrClient>,
    body: web::Json<NewRequest>,
) -> Result<HttpResponse> {
    let access = users::require(&req, Permission::ArrRequest).await?;
    let NewRequest {
        media_type: media,
        tmdb_id,
        tvdb_id,
        poster,
        options,
    } = body.into_inner();
    let services = Services {
        radarr: &radarr,
        sonarr: &sonarr,
    };
    options.check(media)?;
    let found = services.lookup(media, tmdb_id, tvdb_id).await?;
    if found.arr_id.is_some() {
        return Err(Error::Conflict(format!(
            "{} is in {} already",
            found.title,
            media.service()
        )));
    }
    // The service's own id wins, so the title shown is the one that is added
    let tmdb_id = found.tmdb_id.unwrap_or(tmdb_id);
    let poster = poster.filter(|p| crate::watchlist::is_poster(p));
    let automatic = access.can(Permission::RequestsAuto);
    let unlimited = access.can(Permission::RequestsManage);
    let options = if automatic { options } else { options.wish() };
    let stored = serde_json::to_string(&options).map_err(|e| Error::BadRequest(e.to_string()))?;
    let title = found.title.clone();
    let (user_id, role_id) = (access.user_id, access.role_id.clone());

    let outcome = users
        .db
        .write(move |c| {
            // One transaction, so two requests at once can't both fit the limit
            let tx = c.transaction()?;
            let open: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM requests WHERE media_type = ?1 AND tmdb_id = ?2 AND status IN ('pending', 'adding'))",
                (media.key(), tmdb_id),
                |r| r.get(0),
            )?;
            if open {
                return Ok(Outcome::Duplicate);
            }
            if !unlimited && let Some(limit) = limit_of(&tx, user_id, &role_id)? {
                let max = if media == Media::Movie { limit.movies } else { limit.shows };
                if let Some(max) = max
                    && used(&tx, user_id, media, limit.days)? >= max
                {
                    return Ok(Outcome::OverLimit(max, limit.days));
                }
            }
            tx.execute(
                "INSERT INTO requests (user_id, media_type, tmdb_id, tvdb_id, title, year, poster, status, options, requested_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                (user_id, media.key(), tmdb_id, tvdb_id, title, found.year, poster,
                 if automatic { "adding" } else { "pending" }, stored, now()),
            )?;
            let id = tx.last_insert_rowid();
            tx.commit()?;
            Ok(Outcome::Created(id))
        })
        .await?;
    let id = match outcome {
        Outcome::Created(id) => id,
        Outcome::Duplicate => {
            return Err(Error::Conflict(format!(
                "{} is requested already and waits for approval",
                found.title
            )));
        }
        Outcome::OverLimit(max, days) => {
            let what = match (media, max) {
                (Media::Movie, 1) => "movie",
                (Media::Movie, _) => "movies",
                (Media::Tv, 1) => "show",
                (Media::Tv, _) => "shows",
            };
            return Err(Error::Conflict(format!(
                "You can request {max} {what} every {days} days, and have reached that"
            )));
        }
    };
    if automatic && let Err(e) = add(&users.db, &services, id, None).await {
        users
            .db
            .write(move |c| c.execute("DELETE FROM requests WHERE id = ?1", [id]))
            .await?;
        return Err(e);
    }
    users::mark_logged(&req);
    let action = if automatic {
        "Added a title"
    } else {
        "Requested a title"
    };
    users
        .log(
            user_id,
            action.to_string(),
            found.title,
            media.service().to_string(),
        )
        .await;
    let request = load(&users.db, id).await?;
    let message = if automatic {
        format!("Added to {}", media.service())
    } else {
        "Waits for approval".to_string()
    };
    request.tell(
        Kind::RequestCreated,
        format!("{} asked for {}", request.requester(), request.label()),
        message,
    );
    Ok(HttpResponse::Ok().json(request))
}

/// Add a request in the `adding` state to its service, and record it.
async fn add(db: &Db, services: &Services<'_>, id: i64, decided_by: Option<i64>) -> Result<()> {
    let arr_id = services.add(&load(db, id).await?).await?;
    // The requester hears about it when someone else approved it
    db.write(move |c| {
        c.execute(
            "UPDATE requests SET status = 'approved', arr_id = ?2, decided_by = ?3, decided_at = ?4, notice = ?3 IS NOT NULL AND ?3 != user_id WHERE id = ?1",
            (id, arr_id, decided_by, now()),
        )
    })
    .await?;
    Ok(())
}

#[derive(Deserialize)]
struct ListQuery {
    /// `pending`, `approved`, `available`, `denied` or all
    status: Option<String>,
    page: Option<i64>,
}

/// Everyone's requests, newest first.
#[get("")]
async fn list(
    req: HttpRequest,
    users: web::Data<Users>,
    query: web::Query<ListQuery>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::RequestsManage).await?;
    let filter = match query.status.as_deref() {
        Some("pending") => "r.status IN ('pending', 'adding')",
        Some("approved") => "r.status = 'approved'",
        Some("available") => "r.status = 'available'",
        Some("denied") => "r.status = 'denied'",
        _ => "1",
    };
    let offset = query.page.unwrap_or(0).clamp(0, 10_000) * PAGE;
    let (items, total) = users
        .db
        .read(move |c| {
            let items: Vec<Request> = c
                .prepare(&format!(
                    "{SELECT} WHERE {filter} ORDER BY r.id DESC LIMIT {PAGE} OFFSET ?1"
                ))?
                .query_map([offset], row)?
                .collect::<rusqlite::Result<_>>()?;
            let total: i64 = c.query_row(
                &format!("SELECT COUNT(*) FROM requests r WHERE {filter}"),
                [],
                |r| r.get(0),
            )?;
            Ok((items, total))
        })
        .await?;
    Ok(HttpResponse::Ok().json(json!({ "items": items, "total": total, "pageSize": PAGE })))
}

/// The signed-in user's own requests, newest first.
#[get("/mine")]
async fn mine(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let user_id = users::current(&req).await?.user_id;
    let items: Vec<Request> = users
        .db
        .read(move |c| {
            c.prepare(&format!(
                "{SELECT} WHERE r.user_id = ?1 ORDER BY r.id DESC LIMIT 200"
            ))?
            .query_map([user_id], row)?
            .collect()
        })
        .await?;
    Ok(HttpResponse::Ok().json(items))
}

/// How many requests wait for the signed-in user's approval, and what
/// happened to their own since they last looked.
#[get("/summary")]
async fn summary(req: HttpRequest, users: web::Data<Users>) -> Result<HttpResponse> {
    let access = users::current(&req).await?;
    let manages = access.can(Permission::RequestsManage);
    let (pending, notices) = users
        .db
        .read(move |c| {
            let pending: i64 = if manages {
                c.query_row(
                    "SELECT COUNT(*) FROM requests WHERE status = 'pending'",
                    [],
                    |r| r.get(0),
                )?
            } else {
                0
            };
            let notices: Vec<Request> = c
                .prepare(&format!(
                    "{SELECT} WHERE r.user_id = ?1 AND r.notice ORDER BY r.id LIMIT 20"
                ))?
                .query_map([access.user_id], row)?
                .collect::<rusqlite::Result<_>>()?;
            Ok((pending, notices))
        })
        .await?;
    Ok(HttpResponse::Ok().json(json!({ "pending": pending, "notices": notices })))
}

#[derive(Deserialize)]
struct Seen {
    ids: Vec<i64>,
}

/// Forget notices the user has seen.
#[post("/notices/seen")]
async fn seen(
    req: HttpRequest,
    users: web::Data<Users>,
    body: web::Json<Seen>,
) -> Result<HttpResponse> {
    let user_id = users::current(&req).await?.user_id;
    let ids = body.into_inner().ids;
    users
        .db
        .write(move |c| {
            let mut stmt =
                c.prepare("UPDATE requests SET notice = 0 WHERE id = ?1 AND user_id = ?2")?;
            for id in ids.into_iter().take(50) {
                stmt.execute((id, user_id))?;
            }
            Ok(())
        })
        .await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Move a request from `from` to `to`. False when it isn't in that state, for
/// example because someone else decided on it first.
async fn transition(db: &Db, id: i64, from: &'static str, to: &'static str) -> Result<bool> {
    let changed = db
        .write(move |c| {
            c.execute(
                "UPDATE requests SET status = ?3 WHERE id = ?1 AND status = ?2",
                (id, from, to),
            )
        })
        .await?;
    Ok(changed == 1)
}

fn decided() -> Error {
    Error::Conflict("Someone already decided on this request".to_string())
}

/// Change how a waiting request will be added.
#[put("/{id}")]
async fn edit(
    req: HttpRequest,
    users: web::Data<Users>,
    id: web::Path<i64>,
    body: web::Json<Options>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::RequestsManage).await?;
    let id = id.into_inner();
    let options = body.into_inner();
    options.check(load(&users.db, id).await?.media_type)?;
    let stored = serde_json::to_string(&options).map_err(|e| Error::BadRequest(e.to_string()))?;
    let changed = users
        .db
        .write(move |c| {
            c.execute(
                "UPDATE requests SET options = ?2 WHERE id = ?1 AND status = 'pending'",
                (id, stored),
            )
        })
        .await?;
    if changed == 0 {
        return Err(decided());
    }
    Ok(HttpResponse::Ok().json(load(&users.db, id).await?))
}

/// Approve a request and add it to Radarr or Sonarr. It keeps waiting when
/// that fails.
#[post("/{id}/approve")]
async fn approve(
    req: HttpRequest,
    users: web::Data<Users>,
    radarr: web::Data<RadarrClient>,
    sonarr: web::Data<SonarrClient>,
    id: web::Path<i64>,
) -> Result<HttpResponse> {
    let access = users::require(&req, Permission::RequestsManage).await?;
    let id = id.into_inner();
    let title = load(&users.db, id).await?.title;
    if !transition(&users.db, id, "pending", "adding").await? {
        return Err(decided());
    }
    let services = Services {
        radarr: &radarr,
        sonarr: &sonarr,
    };
    if let Err(e) = add(&users.db, &services, id, Some(access.user_id)).await {
        transition(&users.db, id, "adding", "pending").await?;
        return Err(e);
    }
    users::mark_logged(&req);
    users
        .log(
            access.user_id,
            "Approved a request".to_string(),
            title,
            String::new(),
        )
        .await;
    let request = load(&users.db, id).await?;
    request.tell(
        Kind::RequestApproved,
        format!("{} is approved", request.label()),
        format!(
            "Asked for by {}, approved by {}",
            request.requester(),
            request.decided_by.as_deref().unwrap_or("someone")
        ),
    );
    Ok(HttpResponse::Ok().json(request))
}

#[derive(Deserialize)]
struct Denial {
    reason: Option<String>,
}

#[post("/{id}/deny")]
async fn deny(
    req: HttpRequest,
    users: web::Data<Users>,
    id: web::Path<i64>,
    body: web::Json<Denial>,
) -> Result<HttpResponse> {
    let access = users::require(&req, Permission::RequestsManage).await?;
    let id = id.into_inner();
    let reason = body
        .into_inner()
        .reason
        .map(|r| r.trim().chars().take(300).collect::<String>())
        .filter(|r| !r.is_empty());
    let request = load(&users.db, id).await?;
    let (by, detail) = (access.user_id, reason.clone().unwrap_or_default());
    let changed = users
        .db
        .write(move |c| {
            c.execute(
                "UPDATE requests SET status = 'denied', reason = ?2, decided_by = ?3, decided_at = ?4, notice = user_id != ?3
                 WHERE id = ?1 AND status = 'pending'",
                (id, reason, by, now()),
            )
        })
        .await?;
    if changed == 0 {
        return Err(decided());
    }
    users::mark_logged(&req);
    users
        .log(by, "Denied a request".to_string(), request.title, detail)
        .await;
    let request = load(&users.db, id).await?;
    let mut message = format!("Asked for by {}", request.requester());
    if let Some(reason) = &request.reason {
        message.push_str(&format!("\n{reason}"));
    }
    request.tell(
        Kind::RequestDenied,
        format!("{} is denied", request.label()),
        message,
    );
    Ok(HttpResponse::Ok().json(request))
}

/// Take back one's own request while it waits, or as an approver remove any
/// request from the list. Nothing is removed from Radarr or Sonarr.
#[delete("/{id}")]
async fn remove(
    req: HttpRequest,
    users: web::Data<Users>,
    id: web::Path<i64>,
) -> Result<HttpResponse> {
    let access = users::current(&req).await?;
    let id = id.into_inner();
    let request = load(&users.db, id).await?;
    let own = request.user_id == access.user_id && request.status == "pending";
    if !own {
        users::require(&req, Permission::RequestsManage).await?;
    }
    let changed = users
        .db
        .write(move |c| {
            c.execute(
                "DELETE FROM requests WHERE id = ?1 AND status != 'adding'",
                [id],
            )
        })
        .await?;
    if changed == 0 {
        return Err(Error::Conflict(
            "This title is being added right now".to_string(),
        ));
    }
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/requests")
            .service(quota)
            .service(limits)
            .service(set_limit)
            .service(mine)
            .service(summary)
            .service(seen)
            .service(create)
            .service(list)
            .service(approve)
            .service(deny)
            .service(edit)
            .service(remove),
    );
}

/* Arrivals ──────────────────────────────────────────────────────────────── */

/// Ids of the titles a service has files for.
async fn with_files(services: &Services<'_>, media: Media) -> Result<Vec<i64>> {
    let path = if media == Media::Movie {
        "/movie"
    } else {
        "/series"
    };
    let body = services.get(media, path).await?;
    Ok(body
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| {
            m["hasFile"] == true || m["statistics"]["episodeFileCount"].as_u64().unwrap_or(0) > 0
        })
        .filter_map(|m| m["id"].as_i64())
        .collect())
}

/// Mark approved titles that are in Plex now, so the people who asked for them
/// are told. Shows count as soon as their first episode is there.
pub async fn check_arrivals(
    db: &Db,
    plex: &PlexClient,
    radarr: &RadarrClient,
    sonarr: &SonarrClient,
) -> Result<()> {
    let waiting: Vec<Request> = db
        .read(|c| {
            c.prepare(&format!("{SELECT} WHERE r.status = 'approved'"))?
                .query_map([], row)?
                .collect()
        })
        .await?;
    let services = Services { radarr, sonarr };
    for media in [Media::Movie, Media::Tv] {
        let waiting: Vec<_> = waiting.iter().filter(|r| r.media_type == media).collect();
        if waiting.is_empty() {
            continue;
        }
        let ready = match with_files(&services, media).await {
            Ok(ready) => ready,
            Err(e) => {
                log::debug!("Could not check requests: {e}");
                continue;
            }
        };
        for r in waiting
            .into_iter()
            .filter(|r| r.arr_id.is_some_and(|id| ready.contains(&id)))
        {
            let Ok(tmdb_id) = u64::try_from(r.tmdb_id) else {
                continue;
            };
            let plex_type = if media == Media::Movie {
                "movie"
            } else {
                "show"
            };
            let Some(rating_key) =
                find_by_tmdb(plex, &plex.token(), plex_type, tmdb_id, &r.title).await?
            else {
                continue;
            };
            let id = r.id;
            db.write(move |c| {
                c.execute(
                    "UPDATE requests SET status = 'available', available_at = ?2, notice = 1 WHERE id = ?1 AND status = 'approved'",
                    (id, now()),
                )
            })
            .await?;
            r.tell_at(
                Kind::RequestAvailable,
                format!("{} is in Plex", r.label()),
                format!("Asked for by {}", r.requester()),
                Some(&rating_key),
            );
        }
    }
    Ok(())
}

/// Background task: watch for approved titles arriving in Plex.
pub async fn run(
    db: Db,
    config: SharedConfig,
    plex: web::Data<PlexClient>,
    radarr: web::Data<RadarrClient>,
    sonarr: web::Data<SonarrClient>,
) {
    // Nothing is being added yet when Playarr starts, so these were cut off
    if let Err(e) = db
        .write(|c| {
            c.execute(
                "UPDATE requests SET status = 'pending' WHERE status = 'adding'",
                [],
            )
        })
        .await
    {
        log::warn!("Could not resume requests: {e}");
    }
    let task = crate::tasks::register(
        "request-arrivals",
        "Request arrivals",
        "Notices when requested movies and shows show up in Plex, and tells whoever asked",
        true,
    );
    loop {
        task.wait(ARRIVAL_INTERVAL).await;
        if config.read().is_ok_and(|c| c.plex.url.is_empty()) {
            continue;
        }
        let mut run = task.start();
        if let Err(e) = check_arrivals(&db, &plex, &radarr, &sonarr).await {
            log::debug!("Could not check which requests arrived: {e}");
            run.fail(e);
        }
    }
}
