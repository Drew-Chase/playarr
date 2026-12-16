//! Browsing one library: filtered pages of items, where each first letter
//! starts in that list, the library's recommendation rows and its folders.
//! Everything is read with the signed-in user's token.

use actix_web::{HttpRequest, HttpResponse, get, post, web};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use super::plex_id;
use super::smart::{SmartFilter, filter_query};
use crate::http_error::{Error, Result};

/// Most items one page may hold. `random` needs the whole list at once,
/// because Plex shuffles every request anew.
const MAX_PAGE: u32 = 100_000;

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
enum Watch {
    Unwatched,
    InProgress,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrowseBody {
    filter: SmartFilter,
    /// Applies on top of the filter, also when that matches any rule.
    #[serde(default)]
    watch: Option<Watch>,
    #[serde(default)]
    start: u32,
    #[serde(default)]
    size: Option<u32>,
}

/// Plex's words for a watched state, which differ by item type.
fn watch_query(kind: &str, watch: Watch) -> Result<&'static str> {
    Ok(match (kind, watch) {
        ("show", Watch::Unwatched) => "show.unwatchedLeaves=1",
        ("show", Watch::InProgress) => "episode.inProgress=1",
        ("season", Watch::Unwatched) => "season.unwatchedLeaves=1",
        ("episode", Watch::Unwatched) => "episode.unwatched=1",
        ("episode" | "season", Watch::InProgress) => "episode.inProgress=1",
        ("movie", Watch::Unwatched) => "unwatched=1",
        ("movie", Watch::InProgress) => "inProgress=1",
        _ => return Err(Error::BadRequest(format!("{kind} items have no watched state"))),
    })
}

fn section_query(key: &str, body: &BrowseBody) -> Result<String> {
    if body.filter.section_id != key {
        return Err(Error::BadRequest("The filter belongs to another library".into()));
    }
    let mut query = filter_query(&body.filter)?;
    if let Some(watch) = body.watch {
        query.push('&');
        query.push_str(watch_query(&body.filter.item_type, watch)?);
    }
    Ok(query)
}

fn user_token(req: &HttpRequest) -> String {
    PlexClient::user_token_from_request(req).unwrap_or_default()
}

fn array(value: &Value) -> Vec<Value> {
    value.as_array().cloned().unwrap_or_default()
}

/// One page of the items a filter matches, and how many there are.
#[post("/{key}/browse")]
async fn browse(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<BrowseBody>,
) -> Result<HttpResponse> {
    let key = plex_id(&path)?;
    let query = section_query(key, &body)?;
    let start = body.start.to_string();
    let size = body.size.unwrap_or(100).clamp(1, MAX_PAGE).to_string();
    let result = plex
        .send_as_user_method(
            Method::GET,
            &format!("/library/sections/{key}/all?{query}"),
            &user_token(&req),
            &[
                ("X-Plex-Container-Start", start.as_str()),
                ("X-Plex-Container-Size", size.as_str()),
            ],
        )
        .await?;
    let container = &result["MediaContainer"];
    let items = array(&container["Metadata"]);
    let total = container["totalSize"]
        .as_u64()
        .or_else(|| container["size"].as_u64())
        .unwrap_or(items.len() as u64);
    Ok(HttpResponse::Ok().json(json!({ "items": items, "total": total, "start": body.start })))
}

/// How many matching items start with each letter, in title order.
#[post("/{key}/letters")]
async fn letters(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<BrowseBody>,
) -> Result<HttpResponse> {
    let key = plex_id(&path)?;
    let query = section_query(key, &body)?;
    let result = plex
        .send_as_user_method(
            Method::GET,
            &format!("/library/sections/{key}/firstCharacter?{query}"),
            &user_token(&req),
            &[],
        )
        .await?;
    let letters: Vec<Value> = array(&result["MediaContainer"]["Directory"])
        .iter()
        .map(|d| json!({ "letter": d["title"], "size": d["size"] }))
        .collect();
    Ok(HttpResponse::Ok().json(letters))
}

/// The library's recommendation rows (Plex's Recommended tab), without empty ones.
#[get("/{key}/hubs")]
async fn hubs(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let key = plex_id(&path)?;
    let result = plex
        .send_as_user_method(
            Method::GET,
            &format!("/hubs/sections/{key}"),
            &user_token(&req),
            &[("count", "24"), ("includeExternalMedia", "0")],
        )
        .await?;
    let hubs: Vec<Value> = array(&result["MediaContainer"]["Hub"])
        .iter()
        .map(|h| (h, array(&h["Metadata"])))
        .filter(|(_, items)| !items.is_empty())
        .map(|(h, items)| json!({ "id": h["hubIdentifier"], "title": h["title"], "items": items }))
        .collect();
    Ok(HttpResponse::Ok().json(hubs))
}

#[derive(Deserialize)]
struct FolderQuery {
    /// A folder's id from an earlier answer; the library's top level without it.
    parent: Option<String>,
}

/// A folder's contents: folders as `folder` (their id) and `title`, and titles
/// with their full details.
#[get("/{key}/folders")]
async fn folders(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<FolderQuery>,
) -> Result<HttpResponse> {
    let key = plex_id(&path)?;
    let parent = query.parent.as_deref().map(plex_id).transpose()?;
    let params: Vec<(&str, &str)> = parent.map(|p| ("parent", p)).into_iter().collect();
    let result = plex
        .send_as_user_method(
            Method::GET,
            &format!("/library/sections/{key}/folder"),
            &user_token(&req),
            &params,
        )
        .await?;
    let entries: Vec<Value> = array(&result["MediaContainer"]["Metadata"])
        .into_iter()
        .map(|entry| match folder_id(&entry) {
            Some(id) => json!({ "folder": id, "title": entry["title"] }),
            None => entry,
        })
        .collect();
    Ok(HttpResponse::Ok().json(entries))
}

/// The id in a folder entry's key (`/library/sections/1/folder?parent=13`).
fn folder_id(entry: &Value) -> Option<String> {
    let (path, query) = entry["key"].as_str()?.split_once('?')?;
    if !path.ends_with("/folder") {
        return None;
    }
    let id = query.split('&').find_map(|p| p.strip_prefix("parent="))?;
    id.bytes().all(|b| b.is_ascii_digit()).then(|| id.to_string())
}

pub fn register(scope: actix_web::Scope) -> actix_web::Scope {
    scope
        .service(browse)
        .service(letters)
        .service(hubs)
        .service(folders)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(kind: &str, watch: Option<Watch>) -> BrowseBody {
        serde_json::from_value::<BrowseBody>(json!({ "filter": {
            "sectionId": "1", "itemType": kind, "matchAny": true,
            "rules": [{"field": "genre", "op": "=", "value": "4"}, {"field": "year", "op": ">>=", "value": "1999"}],
        }}))
        .map(|b| BrowseBody { watch, ..b })
        .unwrap()
    }

    #[test]
    fn the_watched_state_applies_on_top_of_any_rule() {
        assert_eq!(
            section_query("1", &body("movie", Some(Watch::Unwatched))).unwrap(),
            "type=1&push=1&genre=4&or=1&year>>=1999&pop=1&unwatched=1"
        );
        assert!(section_query("1", &body("show", Some(Watch::InProgress))).unwrap().ends_with("&episode.inProgress=1"));
        assert!(section_query("1", &body("artist", Some(Watch::Unwatched))).is_err());
        assert!(section_query("2", &body("movie", None)).is_err());
    }
}
