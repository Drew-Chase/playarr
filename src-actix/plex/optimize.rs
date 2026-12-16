//! Optimized versions (`/plex/optimize`): smaller copies that Plex makes ahead
//! of time, so that they play without converting. Plex keeps them in a hidden
//! playlist of type 42 and works through them in play queue 1.

use actix_web::{HttpRequest, Responder, delete, get, post, put, web};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::client::PlexClient;
use super::plex_id;
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

const PAUSED: &str = "BackgroundQueueIdlePaused";

fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

/// The entries of a Plex answer, whatever they are called.
fn entries(body: &Value) -> Vec<Value> {
    ["Metadata", "Item", "Video", "TranscodeJob"]
        .iter()
        .find_map(|k| body["MediaContainer"][k].as_array())
        .cloned()
        .unwrap_or_default()
}

/// Plex's list at `path`, empty when Plex doesn't have it.
async fn list(plex: &PlexClient, path: &str, query: &[(&str, &str)]) -> Result<Vec<Value>> {
    match plex.send_admin(Method::GET, path, query, None).await {
        Ok(body) => Ok(entries(&body)),
        Err(Error::NotFound(_)) => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// `/playlists/{id}` of the playlist that holds the optimized versions.
async fn playlist(plex: &PlexClient) -> Result<Option<String>> {
    let found = list(plex, "/playlists", &[("type", "42")]).await?;
    Ok(found
        .first()
        .and_then(|p| p["key"].as_str())
        .map(|k| k.trim_end_matches("/items").to_string())
        .filter(|k| {
            k.strip_prefix("/playlists/")
                .is_some_and(|id| plex_id(id).is_ok())
        }))
}

async fn required_playlist(plex: &PlexClient) -> Result<String> {
    playlist(plex).await?.ok_or_else(|| {
        Error::BadRequest("This Plex server can't make optimized versions".to_string())
    })
}

/* Presets ────────────────────────────────────────────────────────────────── */

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Preset {
    Mobile,
    Tv,
    Original,
    Custom,
}

impl Preset {
    /// Plex's name for it, and the tag it has on a fresh server.
    fn tag(self) -> Option<(&'static str, &'static str)> {
        match self {
            Preset::Mobile => Some(("Optimized for Mobile", "1")),
            Preset::Tv => Some(("Optimized for TV", "2")),
            Preset::Original => Some(("Original Quality", "3")),
            Preset::Custom => None,
        }
    }
}

const DEVICES: &[&str] = &[
    "Universal TV",
    "Universal Mobile",
    "Android",
    "iOS",
    "Windows",
    "Xbox One",
];

/// Bitrate in kbps, resolution and quality of the custom versions, as Plex
/// has them.
const QUALITIES: &[(u32, &str, &str)] = &[
    (20000, "1920x1080", "100"),
    (12000, "1920x1080", "90"),
    (10000, "1920x1080", "75"),
    (8000, "1920x1080", "60"),
    (4000, "1280x720", "100"),
    (3000, "1280x720", "75"),
    (2000, "1280x720", "60"),
    (1500, "720x480", "60"),
];

/// The names Plex has for the presets, by their tag.
async fn presets(plex: &PlexClient) -> Vec<(String, String)> {
    let body = plex
        .send_admin(Method::GET, "/library/tags", &[("type", "42")], None)
        .await
        .unwrap_or_default();
    body["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| (text(&t["id"]), text(&t["tag"])))
        .collect()
}

/* Overview ───────────────────────────────────────────────────────────────── */

#[derive(Serialize, Debug, PartialEq)]
struct Optimized {
    id: String,
    title: String,
    /// "Optimized for Mobile", "Custom: Android"…
    target: String,
    total: u64,
    done: u64,
    /// `complete`, `pending`, `processing`, `failed`…
    state: String,
    error: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
struct Queued {
    id: String,
    playlist: String,
    generator: String,
    rating_key: String,
    title: String,
    /// The show and episode number.
    subtitle: String,
    target: String,
    thumb: Option<String>,
    /// 0 to 100 while Plex works on it.
    progress: Option<f64>,
}

#[derive(Serialize)]
struct Overview {
    paused: bool,
    queue: Vec<Queued>,
    items: Vec<Optimized>,
}

fn target_name(entry: &Value, presets: &[(String, String)]) -> String {
    let id = text(&entry["targetTagID"]);
    presets
        .iter()
        .find(|(tag, _)| *tag == id)
        .map(|(_, name)| name.clone())
        .or_else(|| Some(text(&entry["target"])).filter(|t| !t.is_empty()))
        .unwrap_or_default()
}

fn optimized(entry: &Value, presets: &[(String, String)]) -> Optimized {
    let status = match &entry["Status"] {
        Value::Array(a) => a.first().cloned().unwrap_or_default(),
        s => s.clone(),
    };
    Optimized {
        id: text(&entry["id"]),
        title: text(&entry["title"]),
        target: target_name(entry, presets),
        total: number(&status["itemsCount"]).unwrap_or(0),
        done: number(&status["itemsCompleteCount"]).unwrap_or(0),
        state: text(&status["state"]),
        error: Some(text(&status["failure"])).filter(|f| !f.is_empty()),
    }
}

fn queued(entry: &Value, jobs: &[Value], presets: &[(String, String)]) -> Queued {
    let (generator, rating_key) = (text(&entry["generatorID"]), text(&entry["ratingKey"]));
    let subtitle = match (
        entry["grandparentTitle"].as_str(),
        number(&entry["parentIndex"]),
        number(&entry["index"]),
    ) {
        (Some(show), Some(s), Some(e)) => format!("{show} · S{s:02}E{e:02}"),
        (Some(show), ..) => show.to_string(),
        _ => number(&entry["year"])
            .map(|y| y.to_string())
            .unwrap_or_default(),
    };
    let progress = jobs
        .iter()
        .find(|j| text(&j["generatorID"]) == generator && text(&j["ratingKey"]) == rating_key)
        .map(|j| {
            let p = &j["progress"];
            let p = p.as_f64().or_else(|| p.as_str()?.parse().ok());
            p.unwrap_or(0.0).clamp(0.0, 100.0)
        });
    Queued {
        id: text(&entry["playQueueItemID"]),
        playlist: text(&entry["playlistID"]),
        generator,
        rating_key,
        title: text(&entry["title"]),
        subtitle,
        target: target_name(entry, presets),
        thumb: entry["thumb"].as_str().map(str::to_string),
        progress,
    }
}

async fn is_paused(plex: &PlexClient) -> Result<bool> {
    let prefs = plex.send_admin(Method::GET, "/:/prefs", &[], None).await?;
    Ok(prefs["MediaContainer"]["Setting"]
        .as_array()
        .and_then(|s| s.iter().find(|s| s["id"] == PAUSED))
        .is_some_and(|s| matches!(text(&s["value"]).as_str(), "1") || s["value"] == true))
}

/// The optimized versions there are, and what Plex still has to make.
#[get("")]
async fn overview(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let Some(key) = playlist(&plex).await? else {
        return Ok(web::Json(Overview {
            paused: false,
            queue: Vec::new(),
            items: Vec::new(),
        }));
    };
    let items = format!("{key}/items");
    let (names, items, queue, jobs, paused) = tokio::join!(
        presets(&plex),
        list(&plex, &items, &[]),
        list(&plex, "/playQueues/1", &[]),
        list(&plex, "/status/sessions/background", &[]),
        is_paused(&plex),
    );
    let jobs = jobs.unwrap_or_default();
    Ok(web::Json(Overview {
        paused: paused?,
        queue: queue?.iter().map(|q| queued(q, &jobs, &names)).collect(),
        items: items?.iter().map(|i| optimized(i, &names)).collect(),
    }))
}

#[derive(Serialize)]
struct Made {
    title: String,
    files: Vec<String>,
    size: u64,
}

/// The files Plex made for one optimized version, and the space they take.
#[get("/{id}")]
async fn files(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let id = plex_id(&path)?;
    let key = required_playlist(&plex).await?;
    let items = format!("{key}/items");
    let (names, all) = tokio::join!(presets(&plex), list(&plex, &items, &[]));
    let target = all?
        .iter()
        .find(|i| text(&i["id"]) == id)
        .map(|i| target_name(i, &names))
        .ok_or_else(|| Error::NotFound("There is no such optimized version".to_string()))?;
    let made: Vec<Made> = list(&plex, &format!("{key}/items/{id}/items"), &[])
        .await?
        .iter()
        .filter_map(|item| made(item, &target))
        .collect();
    let size: u64 = made.iter().map(|m| m.size).sum();
    Ok(web::Json(json!({ "size": size, "items": made })))
}

/// The optimized files of an item. It can have several optimized versions: the
/// ones named like `target` are meant, when there are any.
fn made(item: &Value, target: &str) -> Option<Made> {
    let media: Vec<&Value> = item["Media"]
        .as_array()?
        .iter()
        .filter(|m| number(&m["proxyType"]) == Some(42))
        .collect();
    let named: Vec<&Value> = media
        .iter()
        .copied()
        .filter(|m| m["title"].as_str() == Some(target))
        .collect();
    let media = if named.is_empty() { media } else { named };
    let parts = || {
        media
            .iter()
            .flat_map(|m| m["Part"].as_array().into_iter().flatten())
    };
    let title = match item["grandparentTitle"].as_str() {
        Some(show) => format!("{show} · {}", text(&item["title"])),
        None => text(&item["title"]),
    };
    let made = Made {
        title,
        files: parts().map(|p| text(&p["file"])).collect(),
        size: parts().filter_map(|p| number(&p["size"])).sum(),
    };
    (!made.files.is_empty()).then_some(made)
}

/* Making versions ────────────────────────────────────────────────────────── */

/// A path as one part of another address.
fn quoted(path: String) -> String {
    path.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {
                char::from(b).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

async fn section(plex: &PlexClient, key: &str) -> Result<Value> {
    let body = plex
        .send_admin(Method::GET, "/library/sections", &[], None)
        .await?;
    body["MediaContainer"]["Directory"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|s| text(&s["key"]) == key)
        .cloned()
        .ok_or_else(|| Error::NotFound("There is no such library".to_string()))
}

/// A library's folders, as places for optimized versions.
#[get("/folders/{section}")]
async fn folders(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let section = section(&plex, plex_id(&path)?).await?;
    let folders: Vec<Value> = section["Location"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|l| json!({ "id": number(&l["id"]), "path": text(&l["path"]) }))
        .collect();
    Ok(web::Json(folders))
}

#[derive(Deserialize)]
struct Create {
    /// A movie, show, season or episode…
    rating_key: Option<String>,
    /// … or a whole library.
    library: Option<String>,
    preset: Preset,
    /// Custom versions only.
    device: Option<String>,
    /// In kbps; none keeps the original's. Custom versions only.
    bitrate: Option<u32>,
    /// One of the library's folders; none is beside the originals.
    folder: Option<u64>,
    #[serde(default)]
    unwatched: bool,
    /// At most this many.
    limit: Option<u32>,
}

/// What a version is made of: Plex's address of it, a name, and its library.
async fn source(plex: &PlexClient, body: &Create) -> Result<(String, String, Value)> {
    if let Some(key) = &body.library {
        let section = section(plex, plex_id(key)?).await?;
        let kind = match section["type"].as_str() {
            Some("movie") => 1,
            Some("show") => 4,
            _ => {
                return Err(Error::BadRequest(
                    "Only movies and shows can be optimized".to_string(),
                ));
            }
        };
        let all = quoted(format!("/library/sections/{key}/all?type={kind}"));
        let uri = format!("library://{}/directory/{all}", text(&section["uuid"]));
        return Ok((uri, text(&section["title"]), section));
    }
    let id = plex_id(body.rating_key.as_deref().unwrap_or_default())?;
    let found = list(plex, &format!("/library/metadata/{id}"), &[]).await?;
    let item = found
        .first()
        .ok_or_else(|| Error::NotFound("Plex could not find that item".to_string()))?;
    let section = section(plex, &text(&item["librarySectionID"])).await?;
    let title = [
        &item["grandparentTitle"],
        &item["parentTitle"],
        &item["title"],
    ]
    .iter()
    .filter_map(|t| t.as_str())
    .collect::<Vec<_>>()
    .join(" - ");
    let uri = match item["type"].as_str() {
        Some("movie" | "episode") => format!(
            "library://{}/item/{}",
            text(&section["uuid"]),
            quoted(format!("/library/metadata/{id}"))
        ),
        Some("show" | "season") => format!(
            "library:///directory/{}",
            quoted(format!("/library/metadata/{id}/children"))
        ),
        _ => {
            return Err(Error::BadRequest(
                "Only movies and shows can be optimized".to_string(),
            ));
        }
    };
    Ok((uri, title, section))
}

/// Have Plex make optimized versions.
#[post("")]
async fn create(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<Create>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let (uri, title, section) = source(&plex, &body).await?;
    if let Some(folder) = body.folder
        && !section["Location"]
            .as_array()
            .is_some_and(|l| l.iter().any(|l| number(&l["id"]) == Some(folder)))
    {
        return Err(Error::BadRequest(
            "That folder isn't one of the library's".to_string(),
        ));
    }
    let mut query: Vec<(&str, String)> = vec![
        ("Item[type]", "42".into()),
        ("Item[title]", title),
        (
            "Item[locationID]",
            body.folder.map_or("-1".into(), |f| f.to_string()),
        ),
        ("Item[Location][uri]", uri),
        (
            "Item[Policy][scope]",
            if body.limit.is_some() { "count" } else { "all" }.into(),
        ),
        (
            "Item[Policy][value]",
            body.limit.unwrap_or(0).max(1).to_string(),
        ),
        (
            "Item[Policy][unwatched]",
            u8::from(body.unwatched).to_string(),
        ),
    ];
    if let Some((name, fallback)) = body.preset.tag() {
        let tag = presets(&plex)
            .await
            .into_iter()
            .find(|(_, n)| n.eq_ignore_ascii_case(name))
            .map_or(fallback.to_string(), |(id, _)| id);
        query.push(("Item[target]", String::new()));
        query.push(("Item[targetTagID]", tag));
    } else {
        let device = body.device.as_deref().unwrap_or_default();
        if !DEVICES.contains(&device) {
            return Err(Error::BadRequest(
                "Pick the kind of device the version is for".to_string(),
            ));
        }
        let (bitrate, resolution, quality) = match body.bitrate {
            None => (String::new(), "", ""),
            Some(b) => {
                let (b, resolution, quality) = QUALITIES
                    .iter()
                    .find(|(k, ..)| *k == b)
                    .ok_or_else(|| Error::BadRequest("Plex has no such quality".to_string()))?;
                (b.to_string(), *resolution, *quality)
            }
        };
        query.push(("Item[target]", format!("Custom: {device}")));
        query.push(("Item[targetTagID]", String::new()));
        query.push(("Item[Device][profile]", device.to_string()));
        query.push(("Item[MediaSettings][maxVideoBitrate]", bitrate));
        query.push(("Item[MediaSettings][videoResolution]", resolution.into()));
        query.push(("Item[MediaSettings][videoQuality]", quality.into()));
        for empty in [
            "Item[MediaSettings][audioBoost]",
            "Item[MediaSettings][subtitleSize]",
            "Item[MediaSettings][musicBitrate]",
            "Item[MediaSettings][photoQuality]",
            "Item[MediaSettings][photoResolution]",
        ] {
            query.push((empty, String::new()));
        }
    }
    let key = required_playlist(&plex).await?;
    let query: Vec<(&str, &str)> = query.iter().map(|(k, v)| (*k, v.as_str())).collect();
    plex.send_admin(Method::PUT, &format!("{key}/items"), &query, None)
        .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Take an optimized version, with the files Plex made for it, out of Plex.
#[delete("/{id}")]
async fn remove(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let id = plex_id(&path)?;
    let key = required_playlist(&plex).await?;
    plex.send_admin(Method::DELETE, &format!("{key}/items/{id}"), &[], None)
        .await?;
    Ok(web::Json(json!({ "success": true })))
}

/* The queue ──────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
struct Pause {
    paused: bool,
}

#[put("/paused")]
async fn pause(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<Pause>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let value = if body.paused { "1" } else { "0" };
    plex.send_admin(Method::PUT, "/:/prefs", &[(PAUSED, value)], None)
        .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Make this one next.
#[put("/queue/{id}/first")]
async fn first(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let path = format!("/playQueues/1/items/{}/move", plex_id(&path)?);
    plex.send_admin(Method::PUT, &path, &[("after", "-1")], None)
        .await?;
    Ok(web::Json(json!({ "success": true })))
}

/// Don't make this one. The rest of its optimized version goes on.
#[delete("/queue/{playlist}/{generator}/{item}")]
async fn cancel(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String, String)>,
) -> Result<impl Responder> {
    users::require(&req, Permission::LibrariesManage).await?;
    let (playlist, generator, item) = (plex_id(&path.0)?, plex_id(&path.1)?, plex_id(&path.2)?);
    let path = format!("/playlists/{playlist}/items/{generator}/{item}/disable");
    plex.send_admin(Method::PUT, &path, &[], None).await?;
    Ok(web::Json(json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/optimize")
            .service(overview)
            .service(create)
            .service(folders)
            .service(pause)
            .service(first)
            .service(cancel)
            .service(files)
            .service(remove),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_counted_for_their_own_target() {
        let part = |file: &str, size: u64| json!([{ "file": file, "size": size }]);
        let item = json!({ "title": "Heat", "Media": [
            { "id": 1, "Part": part("/m/heat.mkv", 900) },
            { "id": 2, "proxyType": 42, "title": "Optimized for TV", "Part": part("/m/tv.mp4", 50) },
            { "id": 3, "proxyType": "42", "title": "Optimized for Mobile", "Part": part("/m/mobile.mp4", 20) },
        ] });
        let only = made(&item, "Optimized for Mobile").unwrap();
        assert_eq!(
            (only.size, only.files),
            (20, vec!["/m/mobile.mp4".to_string()])
        );
        assert_eq!(made(&item, "Custom: Android").unwrap().size, 70);
        assert!(made(&json!({ "title": "None", "Media": [{ "id": 1 }] }), "x").is_none());
    }

    #[test]
    fn the_queue_knows_what_runs() {
        let entry = json!({ "playQueueItemID": 4, "playlistID": 9, "generatorID": 2, "ratingKey": "70",
            "title": "Pilot", "grandparentTitle": "Dark", "parentIndex": 1, "index": 2, "targetTagID": 1 });
        let jobs = [json!({ "generatorID": "2", "ratingKey": "70", "progress": "41.5" })];
        let names = [("1".to_string(), "Optimized for Mobile".to_string())];
        let q = queued(&entry, &jobs, &names);
        assert_eq!(q.subtitle, "Dark · S01E02");
        assert_eq!(
            (q.progress, q.target.as_str()),
            (Some(41.5), "Optimized for Mobile")
        );
        assert_eq!(queued(&entry, &[], &names).progress, None);
    }
}
