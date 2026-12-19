//! Smart playlists and smart collections: lists Plex fills from a saved
//! library filter. Also the filter catalog the filter builder reads (the
//! fields, operators and sorts a library offers, and the values of a tag
//! field) and a preview of what a filter matches.
//!
//! Filters arrive as rules (`field`, `op`, `value`) and Playarr builds the
//! Plex query from them, checking every part, so a client never hands Plex a
//! raw query string.

use actix_web::{HttpRequest, HttpResponse, Responder, get, post, put, web};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::client::PlexClient;
use super::plex_id;
use crate::http_error::{Error, Result};

/// Plex's numeric type for the items a filter returns.
pub(crate) fn type_number(kind: &str) -> Result<&'static str> {
    Ok(match kind {
        "movie" => "1",
        "show" => "2",
        "season" => "3",
        "episode" => "4",
        _ => {
            return Err(Error::BadRequest(format!(
                "Smart lists can't hold {kind:?} items"
            )));
        }
    })
}

/// Plex's comparison operators, as they appear between field and value.
const OPERATORS: &[&str] = &["=", "!=", "==", "!==", "<=", ">=", ">>=", "<<="];

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct Rule {
    pub field: String,
    pub op: String,
    pub value: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SmartFilter {
    pub section_id: String,
    /// movie, show, season or episode.
    pub item_type: String,
    #[serde(default)]
    pub rules: Vec<Rule>,
    /// Match any rule instead of all of them.
    #[serde(default)]
    pub match_any: bool,
    /// A Plex sort key with direction, like `year:desc` or `random`.
    pub sort: Option<String>,
    /// At most this many items; none for no limit.
    pub limit: Option<u32>,
}

/// Percent-encode a value for a filter query. An escape that is already
/// there (Plex hands out values like `Not%20Rated`) is kept as it is; it
/// can't become a separator, because Plex decodes it only inside the value.
fn encode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = String::new();
    for (i, &b) in bytes.iter().enumerate() {
        let escape = b == b'%'
            && bytes.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
            && bytes.get(i + 2).is_some_and(u8::is_ascii_hexdigit);
        if escape || b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn field_name(field: &str) -> bool {
    !field.is_empty()
        && field.len() <= 60
        && field.starts_with(|c: char| c.is_ascii_alphabetic())
        && field.chars().all(|c| c.is_ascii_alphanumeric() || c == '.')
}

/// The query Plex filters a library section with, checked part by part.
pub fn filter_query(filter: &SmartFilter) -> Result<String> {
    let mut parts = vec![format!("type={}", type_number(&filter.item_type)?)];
    if let Some(sort) = filter.sort.as_deref().filter(|s| !s.is_empty()) {
        let (key, dir) = sort.split_once(':').unwrap_or((sort, ""));
        if !field_name(key) || !matches!(dir, "" | "asc" | "desc") {
            return Err(Error::BadRequest(format!("Can't sort by {sort:?}")));
        }
        parts.push(format!("sort={}", encode(sort)));
    }
    if let Some(limit) = filter.limit {
        if limit == 0 || limit > 10_000 {
            return Err(Error::BadRequest(
                "The limit must be between 1 and 10,000".into(),
            ));
        }
        parts.push(format!("limit={limit}"));
    }
    if filter.rules.len() > 30 {
        return Err(Error::BadRequest(
            "A filter can have at most 30 rules".into(),
        ));
    }
    let mut rules = Vec::new();
    for rule in &filter.rules {
        if !field_name(&rule.field) {
            return Err(Error::BadRequest(format!("Unknown field {:?}", rule.field)));
        }
        if !OPERATORS.contains(&rule.op.as_str()) {
            return Err(Error::BadRequest(format!("Unknown operator {:?}", rule.op)));
        }
        if rule.value.chars().count() > 200 {
            return Err(Error::BadRequest(
                "Filter values are at most 200 characters".into(),
            ));
        }
        rules.push(format!("{}{}{}", rule.field, rule.op, encode(&rule.value)));
    }
    if filter.match_any && rules.len() > 1 {
        parts.push(format!("push=1&{}&pop=1", rules.join("&or=1&")));
    } else {
        parts.extend(rules);
    }
    Ok(parts.join("&"))
}

/// The `server://` URI a smart list's contents come from.
async fn smart_uri(plex: &PlexClient, filter: &SmartFilter) -> Result<String> {
    let section = plex_id(&filter.section_id)?;
    let query = filter_query(filter)?;
    let machine = plex.get_server_machine_id().await.ok_or_else(|| {
        Error::ServiceUnavailable("Could not read the Plex server's identifier".into())
    })?;
    Ok(format!(
        "server://{machine}/com.plexapp.plugins.library/library/sections/{section}/all?{query}"
    ))
}

fn user_token(req: &HttpRequest) -> String {
    PlexClient::user_token_from_request(req).unwrap_or_default()
}

fn title(raw: &str) -> Result<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().count() > 200 {
        return Err(Error::BadRequest(
            "A title needs 1 to 200 characters".into(),
        ));
    }
    Ok(t.to_string())
}

fn first_metadata(created: &Value) -> Value {
    let metadata = &created["MediaContainer"]["Metadata"];
    metadata.get(0).unwrap_or(metadata).clone()
}

/* Catalog ────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogQuery {
    item_type: String,
}

/// The fields, operators and sorts a library offers for one item type.
fn catalog(body: &Value, kind: &str) -> Value {
    let meta = &body["MediaContainer"]["Meta"];
    let types = meta["Type"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let entry = types
        .iter()
        .find(|t| t["type"] == kind)
        .cloned()
        .unwrap_or(Value::Null);
    let fields: Vec<Value> = entry["Field"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter(|f| f["key"].as_str().is_some_and(field_name))
        .map(|f| json!({"key": f["key"], "title": f["title"], "type": f["type"], "subType": f["subType"]}))
        .collect();
    let sorts: Vec<Value> = entry["Sort"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .map(|s| json!({"key": s["key"], "title": s["title"], "defaultDirection": s["defaultDirection"]}))
        .collect();
    let mut operators = serde_json::Map::new();
    for t in meta["FieldType"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        if let Some(name) = t["type"].as_str() {
            let ops: Vec<Value> = t["Operator"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or(&[])
                .iter()
                .filter(|o| o["key"].as_str().is_some_and(|k| OPERATORS.contains(&k)))
                .map(|o| json!({"key": o["key"], "title": o["title"]}))
                .collect();
            operators.insert(name.to_string(), Value::Array(ops));
        }
    }
    json!({"fields": fields, "sorts": sorts, "operators": operators})
}

#[get("/{key}/filter-catalog")]
async fn filter_catalog(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<CatalogQuery>,
) -> Result<impl Responder> {
    let key = plex_id(&path)?;
    let n = type_number(&query.item_type)?;
    let body = plex
        .send_as_user_method(
            Method::GET,
            &format!("/library/sections/{key}/all"),
            &user_token(&req),
            &[
                ("type", n),
                ("includeMeta", "1"),
                ("X-Plex-Container-Start", "0"),
                ("X-Plex-Container-Size", "0"),
            ],
        )
        .await?;
    Ok(HttpResponse::Ok().json(catalog(&body, &query.item_type)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ValuesQuery {
    item_type: String,
    field: String,
}

/// The values a tag field can take (genres, actors, collections and so on).
#[get("/{key}/filter-values")]
async fn filter_values(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<ValuesQuery>,
) -> Result<impl Responder> {
    let key = plex_id(&path)?;
    let n = type_number(&query.item_type)?;
    if !field_name(&query.field) {
        return Err(Error::BadRequest(format!(
            "Unknown field {:?}",
            query.field
        )));
    }
    let body = plex
        .send_as_user_method(
            Method::GET,
            // Plex names TV fields `show.genre` in filters but lists their
            // values under `genre`, for the type asked for.
            &format!(
                "/library/sections/{key}/{}",
                query.field.rsplit('.').next().unwrap_or_default()
            ),
            &user_token(&req),
            &[("type", n)],
        )
        .await?;
    let values: Vec<Value> = body["MediaContainer"]["Directory"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|d| {
            let value = d["key"]
                .as_str()
                .map(str::to_string)
                .or_else(|| d["key"].as_i64().map(|k| k.to_string()))?;
            Some(json!({"value": value, "title": d["title"]}))
        })
        .collect();
    Ok(HttpResponse::Ok().json(values))
}

/// How many items a filter matches, and the first few of them.
#[post("/{key}/filter-preview")]
async fn filter_preview(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<SmartFilter>,
) -> Result<impl Responder> {
    let key = plex_id(&path)?;
    if body.section_id != key {
        return Err(Error::BadRequest(
            "The filter belongs to another library".into(),
        ));
    }
    let query = filter_query(&body)?;
    let result = plex
        .send_as_user_method(
            Method::GET,
            &format!("/library/sections/{key}/all?{query}"),
            &user_token(&req),
            &[
                ("X-Plex-Container-Start", "0"),
                ("X-Plex-Container-Size", "12"),
            ],
        )
        .await?;
    let container = &result["MediaContainer"];
    let total = container["totalSize"]
        .as_u64()
        .or_else(|| container["size"].as_u64())
        .unwrap_or(0);
    let total = body.limit.map(|l| total.min(l as u64)).unwrap_or(total);
    Ok(HttpResponse::Ok().json(json!({"total": total, "items": container["Metadata"].as_array().cloned().unwrap_or_default()})))
}

/* Smart playlists ────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
struct CreateSmart {
    title: String,
    filter: SmartFilter,
}

/// A smart playlist for the signed-in user.
#[post("/smart")]
async fn create_smart_playlist(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<CreateSmart>,
) -> Result<impl Responder> {
    let title = title(&body.title)?;
    let uri = smart_uri(&plex, &body.filter).await?;
    let created = plex
        .send_as_user_method(
            Method::POST,
            "/playlists",
            &user_token(&req),
            &[
                ("type", "video"),
                ("title", &title),
                ("smart", "1"),
                ("uri", &uri),
            ],
        )
        .await?;
    Ok(HttpResponse::Ok().json(first_metadata(&created)))
}

/// Replace a smart playlist's filter.
#[put("/{id}/filter")]
async fn edit_smart_playlist(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<SmartFilter>,
) -> Result<impl Responder> {
    let id = plex_id(&path)?;
    let uri = smart_uri(&plex, &body).await?;
    plex.send_as_user_method(
        Method::PUT,
        &format!("/playlists/{id}/items"),
        &user_token(&req),
        &[("uri", &uri)],
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({"success": true})))
}

/* Smart collections ──────────────────────────────────────────────────────── */

/// A smart collection in a library (needs `collections.manage`).
#[post("/smart")]
async fn create_smart_collection(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<CreateSmart>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let title = title(&body.title)?;
    let uri = smart_uri(&plex, &body.filter).await?;
    let n = type_number(&body.filter.item_type)?;
    let section = plex_id(&body.filter.section_id)?;
    let created = plex
        .send_admin(
            Method::POST,
            "/library/collections",
            &[
                ("type", n),
                ("title", &title),
                ("smart", "1"),
                ("sectionId", section),
                ("uri", &uri),
            ],
            None,
        )
        .await?;
    Ok(HttpResponse::Ok().json(first_metadata(&created)))
}

/// Replace a smart collection's filter.
#[put("/{id}/filter")]
async fn edit_smart_collection(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<SmartFilter>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let id = plex_id(&path)?;
    let uri = smart_uri(&plex, &body).await?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/collections/{id}/items"),
        &[("uri", &uri)],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({"success": true})))
}

/* Collection settings ────────────────────────────────────────────────────── */

#[derive(Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct CollectionSettings {
    /// -1 library default, 0 hide the collection, 1 hide its items, 2 show both.
    collection_mode: Option<i64>,
    /// 0 release date, 1 alphabetical, 2 custom.
    collection_sort: Option<i64>,
    promoted_to_recommended: Option<bool>,
    promoted_to_own_home: Option<bool>,
    promoted_to_shared_home: Option<bool>,
}

/// A setting from `Preferences.Setting` of a collection read with
/// `includePreferences=1`.
fn setting_int(meta: &Value, id: &str) -> Option<i64> {
    let s = meta["Preferences"]["Setting"]
        .as_array()?
        .iter()
        .find(|s| s["id"] == id)?;
    match &s["value"] {
        Value::Number(n) => n.as_i64(),
        Value::String(v) => v.parse().ok(),
        _ => None,
    }
}

fn flag(v: &Value) -> Option<bool> {
    match v {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => n.as_i64().map(|n| n != 0),
        Value::String(s) => Some(s == "1" || s == "true"),
        _ => None,
    }
}

/// The collection's metadata with its preferences. Plex answers 404 to
/// `GET /library/metadata/{id}/prefs` for collections (regular and smart), so
/// the settings are read here; writing them through `PUT …/prefs` still works.
async fn collection_meta(plex: &PlexClient, id: &str) -> Result<Value> {
    let body = plex
        .send_admin(
            Method::GET,
            &format!("/library/metadata/{id}"),
            &[("includePreferences", "1")],
            None,
        )
        .await?;
    match body["MediaContainer"]["Metadata"].get(0) {
        Some(m) => Ok(m.clone()),
        None => Err(Error::NotFound("That collection doesn't exist".into())),
    }
}

fn section_of(m: &Value) -> Result<String> {
    m["librarySectionID"]
        .as_i64()
        .map(|n| n.to_string())
        .or_else(|| m["librarySectionID"].as_str().map(str::to_string))
        .ok_or_else(|| Error::NotFound("That collection has no library".into()))
}

async fn hub(plex: &PlexClient, section: &str, id: &str) -> Option<Value> {
    let body = plex
        .send_admin(
            Method::GET,
            &format!("/hubs/sections/{section}/manage"),
            &[("metadataItemId", id)],
            None,
        )
        .await
        .ok()?;
    body["MediaContainer"]["Hub"].get(0).cloned()
}

/// A collection's display mode, sort, and where Plex shows it.
#[get("/{id}/settings")]
async fn get_collection_settings(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let id = plex_id(&path)?;
    let meta = collection_meta(&plex, id).await?;
    let section = section_of(&meta)?;
    let hub = hub(&plex, &section, id).await.unwrap_or(Value::Null);
    Ok(HttpResponse::Ok().json(CollectionSettings {
        collection_mode: setting_int(&meta, "collectionMode"),
        collection_sort: setting_int(&meta, "collectionSort"),
        promoted_to_recommended: flag(&hub["promotedToRecommended"]).or(Some(false)),
        promoted_to_own_home: flag(&hub["promotedToOwnHome"]).or(Some(false)),
        promoted_to_shared_home: flag(&hub["promotedToSharedHome"]).or(Some(false)),
    }))
}

#[put("/{id}/settings")]
async fn put_collection_settings(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<CollectionSettings>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::CollectionsManage).await?;
    let id = plex_id(&path)?;
    let mut prefs: Vec<(&str, String)> = Vec::new();
    if let Some(mode) = body.collection_mode {
        if !(-1..=2).contains(&mode) {
            return Err(Error::BadRequest("Unknown collection mode".into()));
        }
        prefs.push(("collectionMode", mode.to_string()));
    }
    if let Some(sort) = body.collection_sort {
        if !(0..=2).contains(&sort) {
            return Err(Error::BadRequest("Unknown collection sort".into()));
        }
        prefs.push(("collectionSort", sort.to_string()));
    }
    if !prefs.is_empty() {
        let query: Vec<(&str, &str)> = prefs.iter().map(|(k, v)| (*k, v.as_str())).collect();
        plex.send_admin(
            Method::PUT,
            &format!("/library/metadata/{id}/prefs"),
            &query,
            None,
        )
        .await?;
    }
    let promoted = [
        ("promotedToRecommended", body.promoted_to_recommended),
        ("promotedToOwnHome", body.promoted_to_own_home),
        ("promotedToSharedHome", body.promoted_to_shared_home),
    ];
    if promoted.iter().any(|(_, v)| v.is_some()) {
        let section = section_of(&collection_meta(&plex, id).await?)?;
        let values: Vec<(&str, &str)> = promoted
            .iter()
            .filter_map(|(k, v)| v.map(|b| (*k, if b { "1" } else { "0" })))
            .collect();
        match hub(&plex, &section, id)
            .await
            .and_then(|h| h["identifier"].as_str().map(str::to_string))
        {
            Some(identifier) => {
                plex.send_admin(
                    Method::PUT,
                    &format!("/hubs/sections/{section}/manage/{}", encode(&identifier)),
                    &values,
                    None,
                )
                .await?;
            }
            None => {
                let mut query = vec![("metadataItemId", id)];
                query.extend(values);
                plex.send_admin(
                    Method::POST,
                    &format!("/hubs/sections/{section}/manage"),
                    &query,
                    None,
                )
                .await?;
            }
        }
    }
    Ok(HttpResponse::Ok().json(json!({"success": true})))
}

/// Routes under `/libraries`, `/playlists` and `/collections`; each module
/// registers them in its own scope.
pub fn register_libraries(scope: actix_web::Scope) -> actix_web::Scope {
    scope
        .service(filter_catalog)
        .service(filter_values)
        .service(filter_preview)
}
pub fn register_playlists(scope: actix_web::Scope) -> actix_web::Scope {
    scope
        .service(create_smart_playlist)
        .service(edit_smart_playlist)
}
pub fn register_collections(scope: actix_web::Scope) -> actix_web::Scope {
    scope
        .service(create_smart_collection)
        .service(edit_smart_collection)
        .service(get_collection_settings)
        .service(put_collection_settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filter(rules: Vec<(&str, &str, &str)>, any: bool) -> SmartFilter {
        SmartFilter {
            section_id: "1".into(),
            item_type: "movie".into(),
            rules: rules
                .into_iter()
                .map(|(f, o, v)| Rule {
                    field: f.into(),
                    op: o.into(),
                    value: v.into(),
                })
                .collect(),
            match_any: any,
            sort: Some("year:desc".into()),
            limit: Some(20),
        }
    }

    #[test]
    fn rules_become_a_plex_query() {
        let q = filter_query(&filter(
            vec![
                ("genre", "=", "4"),
                ("year", ">>=", "1990"),
                ("title", "!=", "the end"),
            ],
            false,
        ))
        .unwrap();
        assert_eq!(
            q,
            "type=1&sort=year%3Adesc&limit=20&genre=4&year>>=1990&title!=the%20end"
        );
        let any = filter_query(&filter(
            vec![("genre", "=", "4"), ("genre", "=", "7")],
            true,
        ))
        .unwrap();
        assert_eq!(
            any,
            "type=1&sort=year%3Adesc&limit=20&push=1&genre=4&or=1&genre=7&pop=1"
        );
    }

    #[test]
    fn bad_parts_are_refused() {
        assert!(filter_query(&filter(vec![("genre&x", "=", "4")], false)).is_err());
        assert!(filter_query(&filter(vec![("genre", "~", "4")], false)).is_err());
        let mut f = filter(vec![], false);
        f.sort = Some("year:sideways".into());
        assert!(filter_query(&f).is_err());
        f.sort = None;
        f.item_type = "playlist".into();
        assert!(filter_query(&f).is_err());
        f.item_type = "movie".into();
        f.limit = Some(0);
        assert!(filter_query(&f).is_err());
    }

    #[test]
    fn values_are_percent_encoded() {
        assert_eq!(encode("a&b=c d"), "a%26b%3Dc%20d");
        assert_eq!(encode("Sci-Fi"), "Sci-Fi");
        assert_eq!(encode("Not%20Rated"), "Not%20Rated");
        assert_eq!(encode("100%"), "100%25");
    }

    #[test]
    fn the_catalog_keeps_known_operators() {
        let body = json!({"MediaContainer": {"Meta": {
            "Type": [{"type": "movie", "Field": [{"key": "genre", "title": "Genre", "type": "tag"}, {"key": "bad key", "title": "x", "type": "tag"}],
                      "Sort": [{"key": "titleSort", "title": "Title", "defaultDirection": "asc"}]}],
            "FieldType": [{"type": "tag", "Operator": [{"key": "=", "title": "is"}, {"key": "!=", "title": "is not"}, {"key": "~", "title": "odd"}]}]
        }}});
        let c = catalog(&body, "movie");
        assert_eq!(c["fields"].as_array().unwrap().len(), 1);
        assert_eq!(c["operators"]["tag"].as_array().unwrap().len(), 2);
        assert_eq!(c["sorts"][0]["key"], "titleSort");
    }
}
