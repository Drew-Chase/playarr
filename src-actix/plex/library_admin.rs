//! Creating, changing and deleting Plex libraries, and browsing the Plex
//! server's folders to pick their locations. Everything here needs the
//! `libraries.edit` permission and runs with the admin token.
//!
//! The folder browser walks the Plex server's file system (`/services/browse`),
//! not Playarr's: the two can be different machines or containers.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, delete, get, post, put, web};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::client::PlexClient;
use super::plex_id;
use super::server_settings::{encode, settings};
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

/// Library types Playarr can create, with Plex's numeric type and the
/// current agent and scanner Plex Web picks for each.
const TYPES: &[(&str, &str, &str, &str)] = &[
    ("movie", "1", "tv.plex.agents.movie", "Plex Movie"),
    ("show", "2", "tv.plex.agents.series", "Plex TV Series"),
    ("artist", "8", "tv.plex.agents.music", "Plex Music"),
    (
        "photo",
        "13",
        "com.plexapp.agents.none",
        "Plex Photo Scanner",
    ),
];

fn library_type(
    kind: &str,
) -> Result<&'static (&'static str, &'static str, &'static str, &'static str)> {
    TYPES
        .iter()
        .find(|t| t.0 == kind)
        .ok_or_else(|| Error::BadRequest(format!("Plex has no {kind:?} library type")))
}

/// Metadata languages offered for new libraries (Plex's agents take any of
/// these; an existing library keeps whatever it has).
const LANGUAGES: &[(&str, &str)] = &[
    ("en-US", "English (US)"),
    ("en-GB", "English (UK)"),
    ("en-AU", "English (Australia)"),
    ("en-CA", "English (Canada)"),
    ("de-DE", "German"),
    ("fr-FR", "French"),
    ("fr-CA", "French (Canada)"),
    ("es-ES", "Spanish (Spain)"),
    ("es-MX", "Spanish (Mexico)"),
    ("it-IT", "Italian"),
    ("nl-NL", "Dutch"),
    ("pt-BR", "Portuguese (Brazil)"),
    ("pt-PT", "Portuguese (Portugal)"),
    ("sv-SE", "Swedish"),
    ("da-DK", "Danish"),
    ("nb-NO", "Norwegian"),
    ("fi-FI", "Finnish"),
    ("pl-PL", "Polish"),
    ("cs-CZ", "Czech"),
    ("hu-HU", "Hungarian"),
    ("ru-RU", "Russian"),
    ("tr-TR", "Turkish"),
    ("ja-JP", "Japanese"),
    ("ko-KR", "Korean"),
    ("zh-CN", "Chinese (Simplified)"),
    ("zh-TW", "Chinese (Traditional)"),
    ("xn", "None"),
];

fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// A folder path from the client: absolute, no control characters.
fn folder(path: &str) -> Result<&str> {
    let ok = !path.is_empty()
        && path.len() <= 1024
        && (path.starts_with('/')
            || path.starts_with("\\\\")
            || path.as_bytes().get(1) == Some(&b':'))
        && !path.chars().any(char::is_control);
    if ok {
        Ok(path)
    } else {
        Err(Error::BadRequest(format!(
            "{path:?} is not a full folder path"
        )))
    }
}

fn title(raw: &str) -> Result<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().count() > 120 {
        return Err(Error::BadRequest(
            "A library name needs 1 to 120 characters".into(),
        ));
    }
    Ok(t.to_string())
}

/* Options ────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OptionsQuery {
    #[serde(rename = "type")]
    kind: String,
    agent: Option<String>,
}

fn agent_id(agent: &str) -> Result<&str> {
    let ok = !agent.is_empty()
        && agent.len() <= 120
        && agent
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '/'));
    if ok {
        Ok(agent)
    } else {
        Err(Error::BadRequest(format!("Unknown agent {agent:?}")))
    }
}

/// The agents, scanners, languages and advanced settings for a library type.
#[get("/options")]
async fn options(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<OptionsQuery>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let (kind, number, default_agent, default_scanner) = *library_type(&query.kind)?;
    let agent = agent_id(query.agent.as_deref().unwrap_or(default_agent))?;

    let agents_query = [("mediaType", number)];
    let scanners_path = format!("/system/scanners/{number}");
    let prefs_query = [("type", number), ("agent", agent)];
    let agents_req = plex.send_admin(Method::GET, "/system/agents", &agents_query, None);
    let scanners_req = plex.send_admin(Method::GET, &scanners_path, &[], None);
    let prefs_req = plex.send_admin(Method::GET, "/library/sections/prefs", &prefs_query, None);
    let (agents, scanners, prefs) = futures_util::join!(agents_req, scanners_req, prefs_req);

    let mut agent_list: Vec<Value> = agents
        .ok()
        .and_then(|b| b["MediaContainer"]["Agent"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|a| Some(json!({"value": text(&a["identifier"])?, "label": text(&a["name"]).unwrap_or_default()})))
        .collect();
    if agent_list.is_empty() {
        agent_list.push(json!({"value": default_agent, "label": default_agent}));
    }
    let mut scanner_list: Vec<Value> = scanners
        .ok()
        .and_then(|b| b["MediaContainer"]["Scanner"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|s| text(&s["name"]).map(|n| json!({"value": n, "label": n})))
        .collect();
    if scanner_list.is_empty() {
        scanner_list.push(json!({"value": default_scanner, "label": default_scanner}));
    }
    let prefs = prefs.map(|b| settings(&b)).unwrap_or_default();
    Ok(HttpResponse::Ok().json(json!({
        "type": kind,
        "defaultAgent": default_agent,
        "defaultScanner": default_scanner,
        "agents": agent_list,
        "scanners": scanner_list,
        "languages": LANGUAGES.iter().map(|(v, l)| json!({"value": v, "label": l})).collect::<Vec<_>>(),
        "settings": prefs,
    })))
}

/* Folder browser ─────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
struct BrowseQuery {
    /// A `key` from an earlier browse result; none for the top level.
    key: Option<String>,
}

fn browse_key(key: &str) -> Result<&str> {
    let rest = key.strip_prefix("/services/browse/").unwrap_or("");
    let ok = !rest.is_empty()
        && rest.len() <= 2048
        && rest
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '_' | '-' | '%'));
    if ok {
        Ok(key)
    } else {
        Err(Error::BadRequest(
            "That isn't a folder from the browser".into(),
        ))
    }
}

/// Folders on the Plex server, one level at a time.
#[get("/browse")]
async fn browse(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<BrowseQuery>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let path = match query.key.as_deref() {
        Some(k) => browse_key(k)?,
        None => "/services/browse",
    };
    let body = plex
        .send_admin(Method::GET, path, &[("includeFiles", "0")], None)
        .await?;
    let folders: Vec<Value> = body["MediaContainer"]["Path"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|p| {
            Some(json!({
                "key": text(&p["key"])?,
                "path": text(&p["path"])?,
                "title": text(&p["title"]).unwrap_or_default(),
            }))
        })
        .collect();
    Ok(HttpResponse::Ok().json(folders))
}

/* Read ───────────────────────────────────────────────────────────────────── */

/// One library's name, type, agent, scanner, language, folders and settings.
#[get("/{id}/details")]
async fn details(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let id = plex_id(&path)?;
    let prefs_path = format!("/library/sections/{id}/prefs");
    let (sections, prefs) = futures_util::join!(
        plex.send_admin(Method::GET, "/library/sections", &[], None),
        plex.send_admin(Method::GET, &prefs_path, &[], None),
    );
    let sections = sections?;
    let section = sections["MediaContainer"]["Directory"]
        .as_array()
        .and_then(|d| d.iter().find(|s| text(&s["key"]).as_deref() == Some(id)))
        .ok_or_else(|| Error::NotFound("Plex has no library with that id".into()))?;
    let locations: Vec<String> = section["Location"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|l| text(&l["path"]))
        .collect();
    Ok(HttpResponse::Ok().json(json!({
        "id": id,
        "name": section["title"],
        "type": section["type"],
        "agent": section["agent"],
        "scanner": section["scanner"],
        "language": section["language"],
        "locations": locations,
        "settings": prefs.map(|b| settings(&b)).unwrap_or_default(),
    })))
}

/* Write ──────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryBody {
    name: String,
    #[serde(rename = "type")]
    kind: Option<String>,
    agent: Option<String>,
    scanner: Option<String>,
    language: Option<String>,
    locations: Vec<String>,
    #[serde(default)]
    settings: BTreeMap<String, Value>,
}

/// The query for a create or edit, with every part checked. `known` is the
/// settings Plex offers for this library, used to check `settings`.
fn library_query(
    body: &LibraryBody,
    kind: &str,
    agent: &str,
    known: &[super::server_settings::ServerSetting],
) -> Result<Vec<(String, String)>> {
    let mut q = vec![
        ("name".to_string(), title(&body.name)?),
        ("agent".into(), agent_id(agent)?.to_string()),
    ];
    if body.locations.is_empty() || body.locations.len() > 50 {
        return Err(Error::BadRequest(
            "A library needs between 1 and 50 folders".into(),
        ));
    }
    for l in &body.locations {
        q.push(("location".into(), folder(l.trim())?.to_string()));
    }
    if let Some(scanner) = body.scanner.as_deref() {
        if scanner.is_empty() || scanner.len() > 120 || scanner.chars().any(char::is_control) {
            return Err(Error::BadRequest("Unknown scanner".into()));
        }
        q.push(("scanner".into(), scanner.to_string()));
    }
    if let Some(language) = body.language.as_deref() {
        let ok = !language.is_empty()
            && language.len() <= 10
            && language
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-');
        if !ok {
            return Err(Error::BadRequest("Unknown language".into()));
        }
        q.push(("language".into(), language.to_string()));
    }
    q.push(("type".into(), kind.to_string()));
    for (id, value) in &body.settings {
        let Some(setting) = known.iter().find(|s| &s.id == id) else {
            return Err(Error::BadRequest(format!(
                "This library has no setting called {id}"
            )));
        };
        let Some(encoded) = encode(&setting.kind, value) else {
            return Err(Error::BadRequest(format!(
                "{} needs a {} value",
                setting.label, setting.kind
            )));
        };
        if !setting.options.is_empty() && !setting.options.iter().any(|o| o.value == encoded) {
            return Err(Error::BadRequest(format!(
                "{} can't be set to {encoded}",
                setting.label
            )));
        }
        q.push((format!("prefs[{id}]"), encoded));
    }
    Ok(q)
}

fn pairs(q: &[(String, String)]) -> Vec<(&str, &str)> {
    q.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect()
}

#[post("")]
async fn create(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<LibraryBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let kind = body
        .kind
        .as_deref()
        .ok_or_else(|| Error::BadRequest("Choose a library type".into()))?;
    let (kind, number, default_agent, default_scanner) = *library_type(kind)?;
    let agent = body.agent.as_deref().unwrap_or(default_agent);
    let known = plex
        .send_admin(
            Method::GET,
            "/library/sections/prefs",
            &[("type", number), ("agent", agent_id(agent)?)],
            None,
        )
        .await
        .map(|b| settings(&b))
        .unwrap_or_default();
    let mut q = library_query(&body, kind, agent, &known)?;
    if body.scanner.is_none() {
        q.push(("scanner".into(), default_scanner.into()));
    }
    if body.language.is_none() {
        q.push(("language".into(), "en-US".into()));
    }
    let created = plex
        .send_admin(Method::POST, "/library/sections", &pairs(&q), None)
        .await?;
    let dir = &created["MediaContainer"]["Directory"];
    Ok(HttpResponse::Ok().json(dir.get(0).unwrap_or(dir)))
}

#[put("/{id}")]
async fn edit(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<LibraryBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let id = plex_id(&path)?;
    let sections = plex
        .send_admin(Method::GET, "/library/sections", &[], None)
        .await?;
    let section = sections["MediaContainer"]["Directory"]
        .as_array()
        .and_then(|d| {
            d.iter()
                .find(|s| text(&s["key"]).as_deref() == Some(id))
                .cloned()
        })
        .ok_or_else(|| Error::NotFound("Plex has no library with that id".into()))?;
    let kind = text(&section["type"]).unwrap_or_default();
    let agent = body
        .agent
        .clone()
        .or_else(|| text(&section["agent"]))
        .unwrap_or_default();
    let known = plex
        .send_admin(
            Method::GET,
            &format!("/library/sections/{id}/prefs"),
            &[],
            None,
        )
        .await
        .map(|b| settings(&b))
        .unwrap_or_default();
    let mut q = library_query(&body, &kind, &agent, &known)?;
    // Plex keeps the type and scanner of an existing library.
    q.retain(|(k, _)| k != "type" && k != "scanner");
    plex.send_admin(
        Method::PUT,
        &format!("/library/sections/{id}"),
        &pairs(&q),
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({"success": true})))
}

#[delete("/{id}")]
async fn remove(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let id = plex_id(&path)?;
    plex.send_admin(
        Method::DELETE,
        &format!("/library/sections/{id}"),
        &[],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({"success": true})))
}

// ─── Library recommendations (Plex's hubs) ──────────────────────────────────

/// One of a library's recommendation rows in Plex ("Recently Added",
/// "Continue Watching", a promoted collection…) and where it shows.
#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct ManagedHub {
    identifier: String,
    title: String,
    /// Shown on the library's Recommended tab.
    recommended: bool,
    /// Shown on the owner's Home.
    own_home: bool,
    /// Shown on Home for the people the server is shared with.
    shared_home: bool,
    /// A promoted collection or smart list, which can be removed.
    deletable: bool,
}

/// A hub identifier such as `movie.recentlyadded` or `custom.collection.1.42`.
fn hub_id(id: &str) -> Result<&str> {
    if !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        Ok(id)
    } else {
        Err(Error::BadRequest(format!("Invalid hub id: {id:?}")))
    }
}

fn flag(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_i64().is_some_and(|n| n != 0),
        Value::String(s) => s == "1" || s == "true",
        _ => false,
    }
}

pub(crate) fn managed_hubs(body: &Value) -> Vec<ManagedHub> {
    body.pointer("/MediaContainer/Hub")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|h| {
            let identifier = h["identifier"].as_str()?.to_string();
            Some(ManagedHub {
                title: h["title"].as_str().unwrap_or(&identifier).to_string(),
                recommended: flag(&h["promotedToRecommended"]),
                own_home: flag(&h["promotedToOwnHome"]),
                shared_home: flag(&h["promotedToSharedHome"]),
                deletable: flag(&h["deletable"]),
                identifier,
            })
        })
        .collect()
}

/// A library's recommendation rows, in Plex's order.
#[get("/{id}/hubs")]
async fn list_hubs(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    id: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let path = format!("/hubs/sections/{}/manage", plex_id(&id)?);
    let body = plex.send_admin(Method::GET, &path, &[], None).await?;
    Ok(HttpResponse::Ok().json(managed_hubs(&body)))
}

#[derive(Deserialize)]
struct HubVisibility {
    recommended: bool,
    own_home: bool,
    shared_home: bool,
}

/// Choose where a recommendation row shows: the library's Recommended tab,
/// the owner's Home, and shared users' Home.
#[put("/{id}/hubs/{hub}")]
async fn update_hub(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Json<HubVisibility>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let (id, hub) = path.into_inner();
    let path = format!("/hubs/sections/{}/manage/{}", plex_id(&id)?, hub_id(&hub)?);
    let bit = |b: bool| if b { "1" } else { "0" };
    plex.send_admin(
        Method::PUT,
        &path,
        &[
            ("promotedToRecommended", bit(body.recommended)),
            ("promotedToOwnHome", bit(body.own_home)),
            ("promotedToSharedHome", bit(body.shared_home)),
        ],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

#[derive(Deserialize)]
struct HubMove {
    /// The row to place it after; none puts it first.
    after: Option<String>,
}

/// Move a recommendation row to just after another one (or to the top).
#[put("/{id}/hubs/{hub}/move")]
async fn move_hub(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<(String, String)>,
    body: web::Json<HubMove>,
) -> Result<HttpResponse> {
    require(&req, Permission::LibrariesEdit).await?;
    let (id, hub) = path.into_inner();
    let path = format!(
        "/hubs/sections/{}/manage/{}/move",
        plex_id(&id)?,
        hub_id(&hub)?
    );
    let after = body.after.as_deref().map(hub_id).transpose()?;
    let query: Vec<(&str, &str)> = after.map(|a| ("after", a)).into_iter().collect();
    plex.send_admin(Method::PUT, &path, &query, None).await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Routes under `/plex/libraries`.
pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/libraries")
            .service(list_hubs)
            .service(move_hub)
            .service(update_hub)
            .service(options)
            .service(browse)
            .service(details)
            .service(create)
            .service(edit)
            .service(remove),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hubs_are_read_with_where_they_show() {
        let body = json!({"MediaContainer": {"Hub": [
            {"identifier": "movie.recentlyadded", "title": "Recently Added Movies", "promotedToRecommended": true,
             "promotedToOwnHome": 1, "promotedToSharedHome": "0", "deletable": false},
            {"identifier": "custom.collection.1.42", "title": "Heists", "promotedToRecommended": "1", "deletable": true},
            {"title": "no id"}
        ]}});
        let hubs = managed_hubs(&body);
        assert_eq!(hubs.len(), 2);
        assert!(hubs[0].recommended && hubs[0].own_home && !hubs[0].shared_home);
        assert!(hubs[1].deletable && !hubs[1].own_home);
        assert!(hub_id("custom.collection.1.42").is_ok());
        assert!(hub_id("../prefs").is_err());
        assert!(hub_id("a?b").is_err());
    }

    fn body(locations: &[&str]) -> LibraryBody {
        LibraryBody {
            name: " Movies ".into(),
            kind: Some("movie".into()),
            agent: None,
            scanner: None,
            language: Some("en-US".into()),
            locations: locations.iter().map(|s| s.to_string()).collect(),
            settings: BTreeMap::new(),
        }
    }

    #[test]
    fn folders_must_be_full_paths() {
        assert!(folder("/media/movies").is_ok());
        assert!(folder("D:\\Movies").is_ok());
        assert!(folder("\\\\nas\\movies").is_ok());
        assert!(folder("movies").is_err());
        assert!(folder("/media/\nmovies").is_err());
    }

    #[test]
    fn the_query_lists_every_folder() {
        let q = library_query(&body(&["/a", "/b"]), "movie", "tv.plex.agents.movie", &[]).unwrap();
        assert_eq!(q[0], ("name".into(), "Movies".into()));
        assert_eq!(q.iter().filter(|(k, _)| k == "location").count(), 2);
        assert!(library_query(&body(&[]), "movie", "tv.plex.agents.movie", &[]).is_err());
    }

    #[test]
    fn unknown_settings_are_refused() {
        let mut b = body(&["/a"]);
        b.settings.insert("nope".into(), json!(1));
        assert!(library_query(&b, "movie", "tv.plex.agents.movie", &[]).is_err());
    }

    #[test]
    fn browse_keys_come_from_plex() {
        assert!(browse_key("/services/browse/L21lZGlh").is_ok());
        assert!(browse_key("/library/sections").is_err());
        assert!(browse_key("/services/browse/../x?y").is_err());
    }
}
