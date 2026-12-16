//! Watch history and viewing statistics.
//!
//! History comes from Plex (`/status/sessions/history/all`), with account and
//! device names from `/accounts` and `/devices`. Plex keeps no record of how
//! many streams played at once or how big each library was on a given day, so
//! [`run_recorder`] samples both into Playarr's database: the most streams
//! playing at once in each hour, and each library's item count once a day.
//!
//! Every route needs the `dashboard.view` permission and runs with the admin
//! token, because it shows what other people watched.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Duration;

use actix_web::{HttpRequest, Responder, get, web};
use chrono::{DateTime, Datelike, NaiveDate, Timelike, Utc};
use log::debug;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::client::PlexClient;
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::users::{Permission, Users, require};

/// How often the recorder samples the streams playing now.
const SAMPLE_EVERY: Duration = Duration::from_secs(60);
/// Recorded stream peaks older than this are deleted.
const KEEP_DAYS: i64 = 400;
/// Most history entries one statistics request reads from Plex.
const STATS_CAP: u32 = 20_000;

fn text(v: &Value, key: &str) -> Option<String> {
    match v.get(key)? {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn int(v: &Value, key: &str) -> Option<i64> {
    match v.get(key)? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn list<'a>(body: &'a Value, key: &str) -> &'a [Value] {
    body.pointer(&format!("/MediaContainer/{key}"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// The rating key at the end of a Plex key such as `/library/metadata/42`.
fn key_id(key: &str) -> Option<String> {
    key.rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Account and device names by Plex's local ids.
#[derive(Default)]
struct Names {
    accounts: HashMap<i64, String>,
    devices: HashMap<i64, (String, Option<String>)>,
}

impl Names {
    fn from_bodies(accounts: &Value, devices: &Value) -> Self {
        Names {
            accounts: list(accounts, "Account")
                .iter()
                .filter_map(|a| Some((int(a, "id")?, text(a, "name")?)))
                .collect(),
            devices: list(devices, "Device")
                .iter()
                .filter_map(|d| {
                    let id = int(d, "id")?;
                    let platform = text(d, "platform");
                    let name = text(d, "name")
                        .or_else(|| platform.clone())
                        .unwrap_or_else(|| "Unknown device".to_string());
                    Some((id, (name, platform)))
                })
                .collect(),
        }
    }

    fn user(&self, id: Option<i64>) -> String {
        match id {
            Some(id) => self
                .accounts
                .get(&id)
                .cloned()
                .unwrap_or_else(|| format!("User #{id}")),
            None => "Unknown".to_string(),
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct HistoryEntry {
    id: String,
    rating_key: Option<String>,
    /// The show for an episode, the artist for a track; else the item itself.
    group_key: Option<String>,
    group_title: String,
    title: String,
    /// "S1 · E3" for an episode, the year for a movie, the album for a track.
    subtitle: Option<String>,
    kind: String,
    thumb: Option<String>,
    /// Unix seconds.
    viewed_at: i64,
    account_id: Option<i64>,
    user: String,
    device: Option<String>,
    platform: Option<String>,
    library_key: Option<String>,
}

fn entry(m: &Value, names: &Names) -> Option<HistoryEntry> {
    let viewed_at = int(m, "viewedAt")?;
    let kind = text(m, "type").unwrap_or_else(|| "unknown".to_string());
    let title = text(m, "title").unwrap_or_else(|| "Untitled".to_string());
    let rating_key = text(m, "ratingKey").or_else(|| text(m, "key").and_then(|k| key_id(&k)));
    let grouped = matches!(kind.as_str(), "episode" | "track");
    let (group_key, group_title) = match text(m, "grandparentTitle") {
        Some(parent) if grouped => (
            text(m, "grandparentRatingKey")
                .or_else(|| text(m, "grandparentKey").and_then(|k| key_id(&k))),
            parent,
        ),
        _ => (rating_key.clone(), title.clone()),
    };
    let subtitle = match kind.as_str() {
        "episode" => match (int(m, "parentIndex"), int(m, "index")) {
            (Some(s), Some(e)) => Some(format!("S{s} · E{e}")),
            _ => text(m, "parentTitle"),
        },
        "track" => text(m, "parentTitle"),
        _ => text(m, "originallyAvailableAt")
            .and_then(|d| d.get(..4).map(str::to_string))
            .or_else(|| text(m, "year")),
    };
    let thumb = if grouped {
        text(m, "grandparentThumb")
            .or_else(|| text(m, "parentThumb"))
            .or_else(|| text(m, "thumb"))
    } else {
        text(m, "thumb")
    };
    let account_id = int(m, "accountID");
    let (device, platform) = match int(m, "deviceID").and_then(|id| names.devices.get(&id)) {
        Some((name, platform)) => (Some(name.clone()), platform.clone()),
        None => (None, None),
    };
    Some(HistoryEntry {
        id: text(m, "historyKey")
            .and_then(|k| key_id(&k))
            .unwrap_or_else(|| format!("{viewed_at}-{}", rating_key.as_deref().unwrap_or(""))),
        rating_key,
        group_key,
        group_title,
        title,
        subtitle,
        kind,
        thumb,
        viewed_at,
        account_id,
        user: names.user(account_id),
        device,
        platform,
        library_key: text(m, "librarySectionID"),
    })
}

#[derive(Default)]
struct Filters {
    /// Plex local account id.
    account: Option<i64>,
    /// Library section key.
    library: Option<String>,
    /// Only plays from the last this many days.
    days: Option<u32>,
}

impl Filters {
    fn check(&self) -> Result<()> {
        if let Some(lib) = &self.library
            && (lib.is_empty() || !lib.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err(Error::BadRequest(
                "library must be a section key".to_string(),
            ));
        }
        if self.days.is_some_and(|d| d == 0 || d > 3660) {
            return Err(Error::BadRequest("days must be 1 to 3660".to_string()));
        }
        Ok(())
    }

    fn since(&self, now: i64) -> Option<i64> {
        self.days.map(|d| now - i64::from(d) * 86_400)
    }
}

/// Read history from Plex, newest first, plus the total matching.
async fn fetch_history(
    plex: &PlexClient,
    filters: &Filters,
    since: Option<i64>,
    start: u32,
    size: u32,
) -> Result<(Vec<HistoryEntry>, u64)> {
    let account = filters.account.map(|a| a.to_string());
    let since = since.map(|s| s.to_string());
    let (start, size) = (start.to_string(), size.to_string());
    let mut query: Vec<(&str, &str)> = vec![
        ("sort", "viewedAt:desc"),
        ("X-Plex-Container-Start", &start),
        ("X-Plex-Container-Size", &size),
    ];
    if let Some(a) = &account {
        query.push(("accountID", a));
    }
    if let Some(l) = &filters.library {
        query.push(("librarySectionID", l));
    }
    if let Some(s) = &since {
        query.push(("viewedAt>", s));
    }
    let (history, accounts, devices) = tokio::join!(
        plex.send_admin(Method::GET, "/status/sessions/history/all", &query, None),
        plex.send_admin(Method::GET, "/accounts", &[], None),
        plex.send_admin(Method::GET, "/devices", &[], None),
    );
    let history = history?;
    // Names only make the list friendlier; a failure here isn't fatal.
    let names = Names::from_bodies(
        &accounts.unwrap_or(Value::Null),
        &devices.unwrap_or(Value::Null),
    );
    let items: Vec<HistoryEntry> = list(&history, "Metadata")
        .iter()
        .filter_map(|m| entry(m, &names))
        .collect();
    let total = history
        .pointer("/MediaContainer/totalSize")
        .and_then(Value::as_u64)
        .unwrap_or(items.len() as u64);
    Ok((items, total))
}

// The filter fields are repeated in each query rather than flattened:
// serde_urlencoded can't read numbers through #[serde(flatten)].
#[derive(Deserialize)]
struct HistoryQuery {
    account: Option<i64>,
    library: Option<String>,
    days: Option<u32>,
    start: Option<u32>,
    size: Option<u32>,
}

#[derive(Serialize)]
struct HistoryPage {
    total: u64,
    items: Vec<HistoryEntry>,
}

/// Who watched what, newest first. Filter by `account`, `library` and `days`;
/// page with `start` and `size` (at most 200).
#[get("")]
async fn list_history(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<HistoryQuery>,
) -> Result<impl Responder> {
    require(&req, Permission::DashboardView).await?;
    let query = query.into_inner();
    let filters = Filters {
        account: query.account,
        library: query.library,
        days: query.days,
    };
    filters.check()?;
    let size = query.size.unwrap_or(50).clamp(1, 200);
    let since = filters.since(Utc::now().timestamp());
    let (items, total) =
        fetch_history(&plex, &filters, since, query.start.unwrap_or(0), size).await?;
    Ok(web::Json(HistoryPage { total, items }))
}

#[derive(Serialize, Debug, PartialEq)]
struct Count {
    key: String,
    label: String,
    plays: u32,
}

#[derive(Serialize, Debug, PartialEq)]
struct TopTitle {
    key: Option<String>,
    title: String,
    kind: String,
    thumb: Option<String>,
    plays: u32,
    users: u32,
}

#[derive(Serialize, Debug, PartialEq)]
struct DayValue {
    /// YYYY-MM-DD in the caller's time zone (UTC for library sizes).
    day: String,
    value: i64,
}

#[derive(Serialize, Debug, PartialEq)]
struct LibrarySize {
    key: String,
    title: String,
    kind: String,
    points: Vec<DayValue>,
}

#[derive(Serialize, Debug, PartialEq, Default)]
struct Stats {
    plays: u32,
    users: u32,
    titles: u32,
    /// True when the period had more plays than were read.
    truncated: bool,
    by_day: Vec<DayValue>,
    /// Plays in each hour of the day, 0 to 23, in the caller's time zone.
    by_hour: Vec<u32>,
    /// Plays on each weekday, Monday first.
    by_weekday: Vec<u32>,
    by_platform: Vec<Count>,
    top_titles: Vec<TopTitle>,
    top_users: Vec<Count>,
    /// Most streams playing at once, per day, as Playarr recorded them.
    peak_streams: Vec<DayValue>,
    library_sizes: Vec<LibrarySize>,
}

/// Seconds east of UTC from the browser's offset in minutes, kept sane.
fn offset_secs(tz: Option<i32>) -> i64 {
    i64::from(tz.unwrap_or(0).clamp(-14 * 60, 14 * 60)) * 60
}

fn local(ts: i64, offset: i64) -> DateTime<Utc> {
    DateTime::from_timestamp(ts + offset, 0).unwrap_or_default()
}

fn ranked(counts: HashMap<String, (String, u32)>, limit: usize) -> Vec<Count> {
    let mut out: Vec<Count> = counts
        .into_iter()
        .map(|(key, (label, plays))| Count { key, label, plays })
        .collect();
    out.sort_by(|a, b| b.plays.cmp(&a.plays).then_with(|| a.label.cmp(&b.label)));
    out.truncate(limit);
    out
}

/// Every play-based figure, over `days` days ending `now`.
fn summarize(entries: &[HistoryEntry], now: i64, days: u32, offset: i64) -> Stats {
    let mut by_hour = vec![0u32; 24];
    let mut by_weekday = vec![0u32; 7];
    let mut by_day: BTreeMap<NaiveDate, u32> = BTreeMap::new();
    let last = local(now, offset).date_naive();
    for i in 0..days {
        by_day.insert(last - chrono::Days::new(u64::from(i)), 0);
    }
    let mut platforms: HashMap<String, (String, u32)> = HashMap::new();
    let mut users: HashMap<String, (String, u32)> = HashMap::new();
    let mut titles: HashMap<String, (TopTitle, HashSet<Option<i64>>)> = HashMap::new();
    for e in entries {
        let at = local(e.viewed_at, offset);
        by_hour[at.hour() as usize] += 1;
        by_weekday[at.weekday().num_days_from_monday() as usize] += 1;
        if let Some(n) = by_day.get_mut(&at.date_naive()) {
            *n += 1;
        }
        let platform = e.platform.clone().unwrap_or_else(|| "Unknown".to_string());
        platforms.entry(platform.clone()).or_insert((platform, 0)).1 += 1;
        let user_key = e
            .account_id
            .map_or_else(|| "unknown".to_string(), |a| a.to_string());
        users.entry(user_key).or_insert((e.user.clone(), 0)).1 += 1;
        let title_key = e.group_key.clone().unwrap_or_else(|| e.group_title.clone());
        let (top, viewers) = titles.entry(title_key).or_insert_with(|| {
            (
                TopTitle {
                    key: e.group_key.clone(),
                    title: e.group_title.clone(),
                    kind: match e.kind.as_str() {
                        "episode" => "show".to_string(),
                        "track" => "artist".to_string(),
                        k => k.to_string(),
                    },
                    thumb: e.thumb.clone(),
                    plays: 0,
                    users: 0,
                },
                HashSet::new(),
            )
        });
        top.plays += 1;
        viewers.insert(e.account_id);
    }
    let distinct_titles = titles.len() as u32;
    let mut top_titles: Vec<TopTitle> = titles
        .into_values()
        .map(|(mut t, viewers)| {
            t.users = viewers.len() as u32;
            t
        })
        .collect();
    top_titles.sort_by(|a, b| b.plays.cmp(&a.plays).then_with(|| a.title.cmp(&b.title)));
    top_titles.truncate(10);
    Stats {
        plays: entries.len() as u32,
        users: users.len() as u32,
        titles: distinct_titles,
        truncated: false,
        by_day: by_day
            .into_iter()
            .map(|(day, n)| DayValue {
                day: day.to_string(),
                value: i64::from(n),
            })
            .collect(),
        by_hour,
        by_weekday,
        by_platform: ranked(platforms, 8),
        top_titles,
        top_users: ranked(users, 10),
        peak_streams: Vec::new(),
        library_sizes: Vec::new(),
    }
}

/// Recorded peaks, per local day, and library sizes, per UTC day.
async fn recorded(db: &Db, since: i64, offset: i64) -> Result<(Vec<DayValue>, Vec<LibrarySize>)> {
    let since_day = DateTime::from_timestamp(since, 0)
        .unwrap_or_default()
        .date_naive()
        .to_string();
    let (hours, sizes) = db
        .read(move |c| {
            let hours = c
                .prepare("SELECT hour, peak FROM stream_peaks WHERE hour >= ?1 ORDER BY hour")?
                .query_map([since], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let sizes = c
                .prepare(
                    "SELECT section_key, title, kind, day, items FROM library_sizes
                     WHERE day >= ?1 ORDER BY section_key, day",
                )?
                .query_map([since_day], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok((hours, sizes))
        })
        .await?;
    let mut peaks: BTreeMap<NaiveDate, i64> = BTreeMap::new();
    for (hour, peak) in hours {
        let day = local(hour, offset).date_naive();
        let best = peaks.entry(day).or_default();
        *best = (*best).max(peak);
    }
    let mut libraries: Vec<LibrarySize> = Vec::new();
    for (key, title, kind, day, items) in sizes {
        if libraries.last().is_none_or(|l| l.key != key) {
            libraries.push(LibrarySize {
                key: key.clone(),
                title: title.clone(),
                kind: kind.clone(),
                points: Vec::new(),
            });
        }
        if let Some(lib) = libraries.last_mut() {
            // The newest title wins, in case the library was renamed.
            lib.title = title;
            lib.points.push(DayValue { day, value: items });
        }
    }
    Ok((
        peaks
            .into_iter()
            .map(|(day, value)| DayValue {
                day: day.to_string(),
                value,
            })
            .collect(),
        libraries,
    ))
}

#[derive(Deserialize)]
struct StatsQuery {
    account: Option<i64>,
    library: Option<String>,
    days: Option<u32>,
    /// The browser's offset from UTC in minutes, east positive.
    tz: Option<i32>,
}

/// Plays over the last `days` (30 by default): by day, hour, weekday and
/// platform, the most watched titles and most active users, plus the recorded
/// peak concurrent streams and library sizes.
#[get("/stats")]
async fn stats(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    users: web::Data<Users>,
    query: web::Query<StatsQuery>,
) -> Result<impl Responder> {
    require(&req, Permission::DashboardView).await?;
    let query = query.into_inner();
    let filters = &Filters {
        account: query.account,
        library: query.library,
        days: query.days,
    };
    filters.check()?;
    let days = filters.days.unwrap_or(30).min(366);
    let now = Utc::now().timestamp();
    let since = now - i64::from(days) * 86_400;
    let offset = offset_secs(query.tz);
    let (entries, total) = fetch_history(&plex, filters, Some(since), 0, STATS_CAP).await?;
    let mut summary = summarize(&entries, now, days, offset);
    summary.truncated = total > entries.len() as u64;
    let (peaks, sizes) = recorded(&users.db, since, offset).await?;
    summary.peak_streams = peaks;
    summary.library_sizes = sizes;
    Ok(web::Json(summary))
}

#[derive(Serialize)]
struct Account {
    id: i64,
    name: String,
}

/// The Plex server's local accounts, for the history's user filter.
#[get("/accounts")]
async fn list_accounts(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    require(&req, Permission::DashboardView).await?;
    let body = plex.send_admin(Method::GET, "/accounts", &[], None).await?;
    let mut out: Vec<Account> = Names::from_bodies(&body, &Value::Null)
        .accounts
        .into_iter()
        // Account 0 is Plex's placeholder for "no account".
        .filter(|(id, _)| *id > 0)
        .map(|(id, name)| Account { id, name })
        .collect();
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(web::Json(out))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/history")
            .service(stats)
            .service(list_accounts)
            .service(list_history),
    );
}

// ─── Recorder ────────────────────────────────────────────────────────────────

/// Streams playing on the Plex server now.
async fn streams_now(plex: &PlexClient) -> Result<i64> {
    let body = plex
        .send_admin(Method::GET, "/status/sessions", &[], None)
        .await?;
    Ok(int(&body["MediaContainer"], "size").unwrap_or(list(&body, "Metadata").len() as i64))
}

/// Item count of each library: (key, title, type, items).
async fn library_counts(plex: &PlexClient) -> Result<Vec<(String, String, String, i64)>> {
    let body = plex
        .send_admin(Method::GET, "/library/sections", &[], None)
        .await?;
    let mut out = Vec::new();
    for d in list(&body, "Directory") {
        let Some(key) = text(d, "key") else { continue };
        let path = format!("/library/sections/{key}/all");
        let all = plex
            .send_admin(
                Method::GET,
                &path,
                &[
                    ("X-Plex-Container-Start", "0"),
                    ("X-Plex-Container-Size", "0"),
                ],
                None,
            )
            .await?;
        let items = int(&all["MediaContainer"], "totalSize")
            .or_else(|| int(&all["MediaContainer"], "size"))
            .unwrap_or(0);
        out.push((
            key,
            text(d, "title").unwrap_or_default(),
            text(d, "type").unwrap_or_default(),
            items,
        ));
    }
    Ok(out)
}

/// One recorder pass: note the streams playing now against this hour, and
/// once per UTC day (when `last_day` differs) the size of every library.
pub async fn record_once(plex: &PlexClient, db: &Db, now: i64, last_day: &mut Option<String>) {
    match streams_now(plex).await {
        Ok(streams) => {
            let hour = now - now.rem_euclid(3600);
            let result = db
                .write(move |c| {
                    c.execute(
                        "INSERT INTO stream_peaks (hour, peak) VALUES (?1, ?2)
                         ON CONFLICT(hour) DO UPDATE SET peak = max(peak, excluded.peak)",
                        (hour, streams),
                    )
                })
                .await;
            if let Err(e) = result {
                debug!("Could not record the stream count: {e}");
            }
        }
        // Plex not set up yet, or down: try again next time.
        Err(e) => debug!("Could not read Plex's sessions: {e}"),
    }

    let today = DateTime::from_timestamp(now, 0)
        .unwrap_or_default()
        .date_naive()
        .to_string();
    if last_day.as_deref() == Some(today.as_str()) {
        return;
    }
    match library_counts(plex).await {
        Ok(counts) => {
            let day = today.clone();
            let cutoff = now - KEEP_DAYS * 86_400;
            let result = db
                .write(move |c| {
                    let tx = c.transaction()?;
                    for (key, title, kind, items) in counts {
                        tx.execute(
                            "INSERT OR REPLACE INTO library_sizes (day, section_key, title, kind, items)
                             VALUES (?1, ?2, ?3, ?4, ?5)",
                            (&day, key, title, kind, items),
                        )?;
                    }
                    tx.execute("DELETE FROM stream_peaks WHERE hour < ?1", [cutoff])?;
                    tx.commit()
                })
                .await;
            match result {
                Ok(()) => *last_day = Some(today),
                Err(e) => debug!("Could not record library sizes: {e}"),
            }
        }
        Err(e) => debug!("Could not read Plex's library sizes: {e}"),
    }
}

/// Sample Plex every minute for the statistics Plex doesn't keep itself.
pub async fn run_recorder(plex: web::Data<PlexClient>, db: Db) {
    let mut last_day = None;
    let mut interval = tokio::time::interval(SAMPLE_EVERY);
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let task = crate::tasks::register(
        "watch-recorder",
        "Watch statistics",
        "Samples what Plex is playing every minute, for the statistics Plex doesn't keep",
        false,
    );
    loop {
        task.tick(&mut interval).await;
        let _run = task.start();
        record_once(&plex, &db, Utc::now().timestamp(), &mut last_day).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn names() -> Names {
        Names::from_bodies(
            &json!({ "MediaContainer": { "Account": [{ "id": 1, "name": "owner" }, { "id": 7, "name": "sam" }] } }),
            &json!({ "MediaContainer": { "Device": [{ "id": 3, "name": "Living room", "platform": "Roku" }] } }),
        )
    }

    #[test]
    fn episodes_group_under_their_show() {
        let m = json!({
            "historyKey": "/status/sessions/history/99", "ratingKey": "500", "type": "episode",
            "title": "Pilot", "grandparentTitle": "The Show", "grandparentKey": "/library/metadata/40",
            "grandparentThumb": "/show.jpg", "thumb": "/ep.jpg", "parentIndex": 1, "index": 2,
            "viewedAt": 1_700_000_000, "accountID": 7, "deviceID": 3, "librarySectionID": "2"
        });
        let e = entry(&m, &names()).unwrap();
        assert_eq!(e.id, "99");
        assert_eq!(e.group_key.as_deref(), Some("40"));
        assert_eq!(e.group_title, "The Show");
        assert_eq!(e.subtitle.as_deref(), Some("S1 · E2"));
        assert_eq!(e.thumb.as_deref(), Some("/show.jpg"));
        assert_eq!(e.user, "sam");
        assert_eq!(e.device.as_deref(), Some("Living room"));
        assert_eq!(e.platform.as_deref(), Some("Roku"));
        assert_eq!(e.library_key.as_deref(), Some("2"));
    }

    #[test]
    fn unknown_accounts_and_devices_still_show() {
        let m = json!({ "type": "movie", "title": "Film", "ratingKey": "9", "viewedAt": 5,
                        "originallyAvailableAt": "2014-05-01", "accountID": 42, "deviceID": 77 });
        let e = entry(&m, &names()).unwrap();
        assert_eq!(e.user, "User #42");
        assert_eq!(e.device, None);
        assert_eq!(e.subtitle.as_deref(), Some("2014"));
        assert_eq!(e.group_key.as_deref(), Some("9"));
        assert!(entry(&json!({ "title": "no time" }), &names()).is_none());
    }

    #[test]
    fn plays_are_counted_in_the_callers_time_zone() {
        let n = names();
        // 2024-01-02 03:30 UTC is 2024-01-01 22:30 at UTC-5.
        let at = 1_704_166_200;
        let mk = |rk: &str, account: i64| {
            entry(
                &json!({ "type": "movie", "title": format!("M{rk}"), "ratingKey": rk, "viewedAt": at,
                         "accountID": account, "deviceID": 3 }),
                &n,
            )
            .unwrap()
        };
        let entries = vec![mk("1", 7), mk("1", 1), mk("2", 7)];
        let s = summarize(&entries, at + 3600, 3, -5 * 3600);
        assert_eq!((s.plays, s.users, s.titles), (3, 2, 2));
        assert_eq!(s.by_hour[22], 3);
        assert_eq!(s.by_day.len(), 3);
        assert_eq!(s.by_day.last().unwrap().day, "2024-01-01");
        assert_eq!(s.by_day.last().unwrap().value, 3);
        // 2024-01-01 was a Monday.
        assert_eq!(s.by_weekday[0], 3);
        assert_eq!(s.top_titles[0].title, "M1");
        assert_eq!((s.top_titles[0].plays, s.top_titles[0].users), (2, 2));
        assert_eq!(s.top_users[0].label, "sam");
        assert_eq!(
            s.by_platform[0],
            Count {
                key: "Roku".into(),
                label: "Roku".into(),
                plays: 3
            }
        );
    }

    #[test]
    fn filters_are_checked() {
        let bad = Filters {
            library: Some("1;drop".into()),
            ..Default::default()
        };
        assert!(bad.check().is_err());
        let bad = Filters {
            days: Some(0),
            ..Default::default()
        };
        assert!(bad.check().is_err());
        let ok = Filters {
            library: Some("3".into()),
            days: Some(30),
            account: Some(1),
        };
        assert!(ok.check().is_ok());
        assert_eq!(offset_secs(Some(10_000)), 14 * 3600);
    }
}
