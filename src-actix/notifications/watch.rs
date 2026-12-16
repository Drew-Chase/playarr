//! Events nobody reports: looks at Plex, the other download clients and the
//! releases page for changes, but only while someone wants to hear of them.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use actix_web::web;
use log::debug;
use reqwest::Method;
use rusqlite::OptionalExtension;
use serde_json::{Value, json};

use super::{Event, Kind, Notifications, emit};
use crate::config::SharedConfig;
use crate::db::Db;
use crate::downloads::{ClientDownloads, fetch_client};
use crate::plex::client::PlexClient;

const PLAYBACK_EVERY: Duration = Duration::from_secs(15);
const DOWNLOADS_EVERY: Duration = Duration::from_secs(30);
const MEDIA_EVERY: Duration = Duration::from_secs(120);
const UPDATE_EVERY: Duration = Duration::from_secs(24 * 3600);
const LATEST_RELEASE: &str = "https://api.github.com/repos/Drew-Chase/playarr/releases/latest";
/// New titles of one library told one by one; more become one message.
const MANY: usize = 10;

/// Start watching, for as long as the server runs.
pub fn start(n: &Notifications, config: SharedConfig, plex: web::Data<PlexClient>, db: Db) {
    let (this, server) = (n.clone(), plex.clone());
    actix_web::rt::spawn(async move {
        let mut playing = None;
        loop {
            tokio::time::sleep(PLAYBACK_EVERY).await;
            if !this.wanted(&[Kind::PlaybackStarted, Kind::PlaybackStopped]) {
                playing = None;
                continue;
            }
            match server
                .send_admin(Method::GET, "/status/sessions", &[], None)
                .await
            {
                Ok(body) => playback(&mut playing, &body).into_iter().for_each(emit),
                Err(e) => debug!("Couldn't read what is playing: {e}"),
            }
        }
    });
    let this = n.clone();
    actix_web::rt::spawn(async move {
        let mut clients = HashMap::new();
        loop {
            tokio::time::sleep(DOWNLOADS_EVERY).await;
            if !this.wanted(&[
                Kind::DownloadGrabbed,
                Kind::DownloadCompleted,
                Kind::DownloadFailed,
            ]) {
                clients.clear();
                continue;
            }
            let list = config
                .read()
                .map(|c| c.download_clients.clone())
                .unwrap_or_default();
            for client in list.iter().filter(|c| c.enabled) {
                // One that is down is told by the health check
                if let Ok(now) = fetch_client(client).await {
                    downloads(&mut clients, &client.name, &now)
                        .into_iter()
                        .for_each(emit);
                }
            }
        }
    });
    let this = n.clone();
    actix_web::rt::spawn(async move {
        let mut libraries = HashMap::new();
        loop {
            if !this.wanted(&[Kind::MediaAdded]) {
                libraries.clear();
            } else if let Err(e) = media(&plex, &mut libraries).await {
                debug!("Couldn't look for new media: {e}");
            }
            tokio::time::sleep(MEDIA_EVERY).await;
        }
    });
    let this = n.clone();
    actix_web::rt::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        loop {
            if !this.wanted(&[Kind::UpdateAvailable]) {
                // Soon after someone asks for it
                tokio::time::sleep(Duration::from_secs(600)).await;
                continue;
            }
            if let Err(e) = update(&this.http, &db, LATEST_RELEASE).await {
                debug!("Couldn't check for an update: {e}");
            }
            tokio::time::sleep(UPDATE_EVERY).await;
        }
    });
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

fn items(body: &Value) -> impl Iterator<Item = &Value> {
    body["MediaContainer"]["Metadata"]
        .as_array()
        .into_iter()
        .flatten()
}

/// "Show · S1 E2 · Title", "Artist · Album" or "Movie (2026)".
fn describe(m: &Value) -> String {
    let title = text(m, "title");
    match text(m, "type") {
        "episode" => format!(
            "{} · S{} E{} · {title}",
            text(m, "grandparentTitle"),
            id(m, "parentIndex"),
            id(m, "index")
        ),
        "album" => format!("{} · {title}", text(m, "parentTitle")),
        _ => match m["year"].as_i64() {
            Some(year) => format!("{title} ({year})"),
            None => title.to_string(),
        },
    }
}

/// A stream: which session plays which item, who, where and what.
#[derive(Clone)]
struct Stream {
    user: String,
    player: String,
    what: String,
    key: String,
}

type Playing = HashMap<(String, String), Stream>;

/// Compare what is playing with the last time. The first time nothing is new.
fn playback(before: &mut Option<Playing>, body: &Value) -> Vec<Event> {
    let now: Playing = items(body)
        // Every song would be a message
        .filter(|m| matches!(text(m, "type"), "movie" | "episode" | "clip"))
        .map(|m| {
            let key = id(m, "ratingKey");
            let stream = Stream {
                user: text(&m["User"], "title").to_string(),
                player: text(&m["Player"], "title").to_string(),
                what: describe(m),
                key: key.clone(),
            };
            ((id(m, "sessionKey"), key), stream)
        })
        .collect();
    let mut events = Vec::new();
    if let Some(before) = before {
        let mut tell = |kind, verb: &str, s: &Stream| {
            let on = if s.player.is_empty() {
                String::new()
            } else {
                format!("On {}", s.player)
            };
            events.push(
                Event::new(kind, format!("{} {verb} {}", s.user, s.what), on).data(json!({
                    "user": s.user, "player": s.player, "title": s.what, "rating_key": s.key,
                })),
            );
        };
        for (k, s) in before.iter().filter(|(k, _)| !now.contains_key(*k)) {
            let _ = k;
            tell(Kind::PlaybackStopped, "stopped", s);
        }
        for (_, s) in now.iter().filter(|(k, _)| !before.contains_key(*k)) {
            tell(Kind::PlaybackStarted, "started", s);
        }
    }
    *before = Some(now);
    events
}

/// What a client had last time: names in its queue, and finished downloads.
#[derive(Default)]
struct Known {
    queue: HashSet<String>,
    done: HashSet<String>,
}

/// Whether a finished download worked, or none while it is still being
/// unpacked, or was deleted.
fn worked(status: &str) -> Option<bool> {
    let status = status.to_lowercase();
    if status.contains("fail") {
        Some(false)
    } else {
        [
            "success",
            "completed",
            "seeding",
            "warning",
            "finished",
            "stopped",
            "paused",
        ]
        .iter()
        .any(|s| status.starts_with(s))
        .then_some(true)
    }
}

/// Compare a client with the last time. The first time nothing is new.
fn downloads(
    clients: &mut HashMap<String, Known>,
    client: &str,
    now: &ClientDownloads,
) -> Vec<Event> {
    let first = !clients.contains_key(client);
    let known = clients.entry(client.to_string()).or_default();
    let mut events = Vec::new();
    let mut tell = |kind, title: &str, name: &str| {
        if !first {
            events.push(
                Event::new(kind, title, format!("{name} in {client}"))
                    .data(json!({ "name": name, "client": client })),
            );
        }
    };
    let mut done = HashSet::new();
    for h in &now.history {
        let Some(ok) = worked(&h.status) else {
            continue;
        };
        let key = format!(
            "{}\n{}",
            h.name,
            h.completed_at.as_deref().unwrap_or_default()
        );
        if !known.done.contains(&key) {
            if ok {
                tell(Kind::DownloadCompleted, "Download completed", &h.name);
            } else {
                tell(Kind::DownloadFailed, "Download failed", &h.name);
            }
        }
        done.insert(key);
    }
    let queue: HashSet<String> = now.queue.iter().map(|i| i.name.clone()).collect();
    for name in queue.difference(&known.queue) {
        tell(Kind::DownloadGrabbed, "Download started", name);
    }
    *known = Known { queue, done };
    events
}

/// The newest items of one library that were known at the last look.
#[derive(Default)]
struct Library {
    seen: HashSet<String>,
    /// When it was looked at, so old items that move into view when others
    /// are deleted don't count as new.
    at: i64,
}

async fn media(
    plex: &PlexClient,
    libraries: &mut HashMap<String, Library>,
) -> crate::http_error::Result<()> {
    let sections = plex
        .send_admin(Method::GET, "/library/sections", &[], None)
        .await?;
    for section in sections["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let kind = match text(section, "type") {
            "movie" => "1",
            "show" => "4",
            "artist" => "9",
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
                    ("X-Plex-Container-Start", "0"),
                    ("X-Plex-Container-Size", "200"),
                ],
                None,
            )
            .await?;
        let now = chrono::Utc::now().timestamp();
        new_media(libraries, &key, text(section, "title"), &newest, now)
            .into_iter()
            .for_each(emit);
    }
    Ok(())
}

/// Compare a library's newest items with the last time. The first time
/// nothing is new.
fn new_media(
    libraries: &mut HashMap<String, Library>,
    key: &str,
    name: &str,
    newest: &Value,
    now: i64,
) -> Vec<Event> {
    let before = libraries.get(key);
    // Plex may still be looking up what it found just now
    let settled = |m: &Value| m["addedAt"].as_i64().unwrap_or(0) < now - 60;
    let list: Vec<&Value> = items(newest).filter(|m| settled(m)).collect();
    let mut fresh: Vec<&Value> = Vec::new();
    if let Some(before) = before {
        fresh.extend(list.iter().filter(|m| {
            m["addedAt"].as_i64().unwrap_or(0) > before.at - 2 * 3600
                && !before.seen.contains(&id(m, "ratingKey"))
        }));
    }
    libraries.insert(
        key.to_string(),
        Library {
            seen: list.iter().map(|m| id(m, "ratingKey")).collect(),
            at: now,
        },
    );

    // Episodes of a show are one message
    let mut groups: Vec<(String, Vec<&Value>)> = Vec::new();
    for m in fresh {
        let group = match text(m, "type") {
            "episode" => id(m, "grandparentRatingKey"),
            _ => id(m, "ratingKey"),
        };
        match groups.iter_mut().find(|(g, _)| *g == group) {
            Some((_, list)) => list.push(m),
            None => groups.push((group, vec![m])),
        }
    }
    if groups.len() > MANY {
        let count: usize = groups.iter().map(|g| g.1.len()).sum();
        return vec![
            Event::new(Kind::MediaAdded, format!("{count} new in {name}"), "")
                .data(json!({ "library": name, "count": count })),
        ];
    }
    groups
        .into_iter()
        .map(|(_, list)| {
            let m = list[0];
            let title = match list.len() {
                1 => describe(m),
                n => format!("{} · {n} new episodes", text(m, "grandparentTitle")),
            };
            let keys: Vec<String> = list.iter().map(|m| id(m, "ratingKey")).collect();
            Event::new(Kind::MediaAdded, title.clone(), format!("Added to {name}"))
                .data(json!({ "library": name, "title": title, "rating_keys": keys }))
        })
        .collect()
}

/// `v2.10.0` → `[2, 10, 0]`
fn version(tag: &str) -> Option<[u32; 3]> {
    let mut parts = tag
        .trim_start_matches('v')
        .split('.')
        .map(|p| p.parse().ok());
    Some([parts.next()??, parts.next()??, parts.next()??])
}

/// Tell about a newer release, once.
async fn update(http: &reqwest::Client, db: &Db, url: &str) -> color_eyre::eyre::Result<()> {
    let release: Value = http
        .get(url)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let tag = text(&release, "tag_name").to_string();
    if version(&tag) <= version(env!("CARGO_PKG_VERSION")) {
        return Ok(());
    }
    const KEY: &str = "notified_version";
    let told: Option<String> = db
        .read(|c| {
            c.query_row("SELECT value FROM settings WHERE key = ?1", [KEY], |r| {
                r.get(0)
            })
            .optional()
        })
        .await?;
    if told.as_deref() == Some(tag.as_str()) {
        return Ok(());
    }
    let page = text(&release, "html_url");
    emit(
        Event::new(
            Kind::UpdateAvailable,
            format!("Playarr {tag} is out"),
            concat!("This server runs v", env!("CARGO_PKG_VERSION")),
        )
        .link(Some(page).filter(|p| p.starts_with("https://github.com/")))
        .data(json!({ "version": tag, "current": env!("CARGO_PKG_VERSION") })),
    );
    db.write(move |c| {
        c.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
            [KEY, &tag],
        )
        .map(|_| ())
    })
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::downloads::{DownloadHistoryItem, DownloadItem};
    use wiremock::{Mock, MockServer, ResponseTemplate, matchers::method};

    fn titles(events: &[Event]) -> Vec<&str> {
        events.iter().map(|e| e.title.as_str()).collect()
    }

    fn container(list: Value) -> Value {
        json!({ "MediaContainer": { "Metadata": list } })
    }

    #[test]
    fn playback_is_told_once_at_each_end() {
        let episode = json!({ "sessionKey": "3", "ratingKey": "9", "type": "episode", "title": "Pilot", "grandparentTitle": "The Show",
            "parentIndex": 1, "index": 2, "User": { "title": "sam" }, "Player": { "title": "Living room" } });
        let song =
            json!({ "sessionKey": "4", "ratingKey": "10", "type": "track", "title": "Song" });
        let mut state = None;
        assert!(
            playback(&mut state, &container(json!([episode]))).is_empty(),
            "it was playing already"
        );
        assert_eq!(
            titles(&playback(
                &mut state,
                &json!({ "MediaContainer": { "size": 0 } })
            )),
            ["sam stopped The Show · S1 E2 · Pilot"]
        );
        let started = playback(&mut state, &container(json!([episode, song])));
        assert_eq!(titles(&started), ["sam started The Show · S1 E2 · Pilot"]);
        assert_eq!(started[0].message, "On Living room");
        assert!(playback(&mut state, &container(json!([episode]))).is_empty());
    }

    #[test]
    fn downloads_of_other_clients_are_followed() {
        let state = |queue: &[&str], history: &[(&str, &str)]| ClientDownloads {
            paused: false,
            queue: queue
                .iter()
                .map(|n| DownloadItem {
                    id: String::new(),
                    name: n.to_string(),
                    progress: 0.0,
                    speed: 0,
                    eta: None,
                    status: String::new(),
                    size: 0,
                    downloaded: 0,
                    client_name: String::new(),
                    client_type: String::new(),
                })
                .collect(),
            history: history
                .iter()
                .map(|(n, s)| DownloadHistoryItem {
                    name: n.to_string(),
                    status: s.to_string(),
                    size: 0,
                    completed_at: None,
                    client_name: String::new(),
                    client_type: String::new(),
                })
                .collect(),
        };
        let mut clients = HashMap::new();
        assert!(downloads(&mut clients, "SAB", &state(&["a"], &[("old", "completed")])).is_empty());
        let e = downloads(
            &mut clients,
            "SAB",
            &state(&["b"], &[("old", "completed"), ("a", "extracting")]),
        );
        assert_eq!(titles(&e), ["Download started"]);
        assert_eq!(e[0].message, "b in SAB");
        let e = downloads(
            &mut clients,
            "SAB",
            &state(
                &[],
                &[
                    ("old", "completed"),
                    ("a", "Completed"),
                    ("b", "failure/par"),
                ],
            ),
        );
        assert_eq!(titles(&e), ["Download completed", "Download failed"]);
    }

    #[test]
    fn new_media_is_grouped_and_old_media_stays_quiet() {
        let now = 1_000_000;
        let ep = |key: u32, show: u32, at: i64| {
            json!({ "ratingKey": key.to_string(), "type": "episode", "title": format!("E{key}"), "grandparentTitle": format!("Show {show}"),
            "grandparentRatingKey": show.to_string(), "parentIndex": 1, "index": key, "addedAt": at })
        };
        let mut libraries = HashMap::new();
        let mut look = |list: Value, at| new_media(&mut libraries, "2", "TV", &container(list), at);
        let old = ep(1, 1, now - 9000);
        assert!(look(json!([old]), now).is_empty());
        let later = now + 300;
        let e = look(
            json!([
                ep(5, 2, later - 1),
                ep(4, 3, now + 5),
                ep(3, 1, now + 5),
                ep(2, 1, now + 5),
                old,
                ep(99, 9, 5)
            ]),
            later,
        );
        assert_eq!(
            titles(&e),
            ["Show 3 · S1 E4 · E4", "Show 1 · 2 new episodes"]
        );
        assert_eq!(e[0].message, "Added to TV");
        let e = look(json!([ep(5, 2, later - 1), old]), later + 120);
        assert_eq!(
            titles(&e),
            ["Show 2 · S1 E5 · E5"],
            "told once Plex had time to look it up"
        );
        let many: Vec<Value> = (100..120).map(|i| ep(i, i, later + 130)).collect();
        assert_eq!(titles(&look(json!(many), later + 300)), ["20 new in TV"]);
    }

    #[actix_web::test]
    async fn an_update_is_told_once() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(200).set_body_json(
                json!({ "tag_name": "v999.1.0", "html_url": "https://github.com/x" }),
            ))
            .mount(&server)
            .await;
        let db = Db::open_temporary().unwrap();
        let told = || {
            super::super::SENT
                .lock()
                .unwrap()
                .iter()
                .filter(|e| e.kind == Kind::UpdateAvailable)
                .count()
        };
        for _ in 0..2 {
            update(&reqwest::Client::new(), &db, &server.uri())
                .await
                .unwrap();
        }
        assert_eq!(told(), 1);
        assert!(version("v2.10.0") > version("2.9.9"));
        assert!(version("nightly") < version("0.0.1"));
    }
}
