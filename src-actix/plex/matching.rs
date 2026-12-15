//! Fix match, unmatch and per-item advanced settings (episode ordering and the
//! rest of Plex's Edit → Advanced). These change the library for every user, so
//! the routes are admin-only, run with the admin token and are registered in
//! the `/metadata` scope by `metadata::configure`.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, Responder, get, put, web};
use reqwest::Method;
use serde::Deserialize;
use serde_json::Value;

use super::client::PlexClient;
use super::plex_id;
use crate::http_error::{Error, Result};

fn clean_text(value: &str, max: usize, what: &str) -> Result<()> {
    if value.len() > max || value.chars().any(char::is_control) {
        return Err(Error::BadRequest(format!("Invalid {what}")));
    }
    Ok(())
}

#[derive(Deserialize)]
struct MatchQuery {
    title: Option<String>,
    year: Option<u16>,
    agent: Option<String>,
}

/// Candidate matches from the item's agent. With no title Plex searches the
/// item's own title, as "Fix match" does when it opens.
#[get("/{id}/matches")]
async fn search_matches(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<MatchQuery>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    let year = query.year.map(|y| y.to_string());
    let mut params: Vec<(&str, &str)> = vec![("manual", "1")];
    if let Some(title) = query
        .title
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        clean_text(title, 200, "title")?;
        params.push(("title", title));
    }
    if let Some(year) = year.as_deref() {
        params.push(("year", year));
    }
    if let Some(agent) = query.agent.as_deref().filter(|a| !a.is_empty()) {
        if !agent
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            || agent.len() > 100
        {
            return Err(Error::BadRequest("Invalid agent".to_string()));
        }
        params.push(("agent", agent));
    }
    let body = plex
        .send_admin(
            Method::GET,
            &format!("/library/metadata/{id}/matches"),
            &params,
            None,
        )
        .await?;
    let results = &body["MediaContainer"]["SearchResult"];
    Ok(HttpResponse::Ok().json(if results.is_array() {
        results.clone()
    } else {
        serde_json::json!([])
    }))
}

#[derive(Deserialize)]
struct ApplyMatch {
    guid: String,
    name: String,
    year: Option<u16>,
}

/// An agent guid such as `plex://movie/5d77…` or `com.plexapp.agents.themoviedb://603?lang=en`.
fn is_agent_guid(guid: &str) -> bool {
    let Some((scheme, rest)) = guid.split_once("://") else {
        return false;
    };
    !scheme.is_empty()
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        && !rest.is_empty()
        && guid.len() <= 512
        && !guid.chars().any(|c| c.is_control() || c.is_whitespace())
}

#[put("/{id}/match")]
async fn apply_match(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<ApplyMatch>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    if !is_agent_guid(&body.guid) {
        return Err(Error::BadRequest("Invalid match guid".to_string()));
    }
    clean_text(&body.name, 300, "name")?;
    let year = body.year.map(|y| y.to_string());
    let mut params = vec![("guid", body.guid.as_str()), ("name", body.name.as_str())];
    if let Some(year) = year.as_deref() {
        params.push(("year", year));
    }
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/match"),
        &params,
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

#[put("/{id}/unmatch")]
async fn unmatch(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/unmatch"),
        &[],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// The item's advanced settings as the server describes them (id, label,
/// type, enumValues, default, value…), so the form follows the server's version.
async fn fetch_settings(plex: &PlexClient, id: &str) -> Result<Vec<Value>> {
    let body = plex
        .send_admin(
            Method::GET,
            &format!("/library/metadata/{id}"),
            &[("includePreferences", "1")],
            None,
        )
        .await?;
    let item = &body["MediaContainer"]["Metadata"][0];
    if item.is_null() {
        return Err(Error::NotFound(format!("No item {id}")));
    }
    Ok(item["Preferences"]["Setting"]
        .as_array()
        .map(|s| {
            s.iter()
                .filter(|s| !s["hidden"].as_bool().unwrap_or(false))
                .cloned()
                .collect()
        })
        .unwrap_or_default())
}

#[get("/{id}/prefs")]
async fn get_prefs(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    Ok(HttpResponse::Ok().json(fetch_settings(&plex, id).await?))
}

#[derive(Deserialize)]
struct SetPrefs {
    prefs: BTreeMap<String, String>,
}

/// Check each requested value against the setting the server described:
/// unknown ids, values outside an enum and ill-typed values are rejected.
fn validate_prefs(settings: &[Value], prefs: &BTreeMap<String, String>) -> Result<()> {
    if prefs.is_empty() {
        return Err(Error::BadRequest("No settings to change".to_string()));
    }
    for (key, value) in prefs {
        let setting = settings
            .iter()
            .find(|s| s["id"].as_str() == Some(key))
            .ok_or_else(|| Error::BadRequest(format!("Unknown setting '{key}'")))?;
        let enum_values = setting["enumValues"].as_str().unwrap_or("");
        let ok = if !enum_values.is_empty() {
            enum_values
                .split('|')
                .any(|pair| pair.split(':').next() == Some(value.as_str()))
        } else {
            match setting["type"].as_str().unwrap_or("text") {
                "bool" => matches!(value.as_str(), "0" | "1" | "true" | "false"),
                "int" => value.parse::<i64>().is_ok(),
                _ => value.len() <= 256 && !value.chars().any(char::is_control),
            }
        };
        if !ok {
            return Err(Error::BadRequest(format!("Invalid value for '{key}'")));
        }
    }
    Ok(())
}

#[put("/{id}/prefs")]
async fn set_prefs(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    body: web::Json<SetPrefs>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::MetadataEdit).await?;
    let id = plex_id(&path)?;
    let settings = fetch_settings(&plex, id).await?;
    validate_prefs(&settings, &body.prefs)?;
    let params: Vec<(&str, &str)> = body
        .prefs
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    plex.send_admin(
        Method::PUT,
        &format!("/library/metadata/{id}/prefs"),
        &params,
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(fetch_settings(&plex, id).await?))
}

pub(crate) fn register(scope: actix_web::Scope) -> actix_web::Scope {
    scope
        .service(search_matches)
        .service(apply_match)
        .service(unmatch)
        .service(get_prefs)
        .service(set_prefs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn agent_guids_are_checked() {
        assert!(is_agent_guid("plex://movie/5d776825880197001ec967c1"));
        assert!(is_agent_guid("com.plexapp.agents.themoviedb://603?lang=en"));
        assert!(!is_agent_guid("not a guid"));
        assert!(!is_agent_guid("://x"));
        assert!(!is_agent_guid("plex://"));
        assert!(!is_agent_guid("plex://movie/1 2"));
    }

    #[test]
    fn prefs_follow_the_server_settings() {
        let settings = vec![
            json!({"id": "showOrdering", "type": "text", "enumValues": ":Library default|aired:TheTVDB (Aired)|absolute:TheTVDB (Absolute)"}),
            json!({"id": "autoDeletionItemPolicyWatchedLibrary", "type": "int", "enumValues": "0:Never|1:After a day"}),
            json!({"id": "useOriginalTitle", "type": "bool"}),
            json!({"id": "episodeSort", "type": "int"}),
        ];
        let prefs = |pairs: &[(&str, &str)]| {
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect()
        };
        assert!(validate_prefs(&settings, &prefs(&[("showOrdering", "absolute")])).is_ok());
        assert!(validate_prefs(&settings, &prefs(&[("showOrdering", "")])).is_ok());
        assert!(
            validate_prefs(
                &settings,
                &prefs(&[("useOriginalTitle", "1"), ("episodeSort", "-1")])
            )
            .is_ok()
        );
        assert!(validate_prefs(&settings, &prefs(&[("showOrdering", "dvd")])).is_err());
        assert!(validate_prefs(&settings, &prefs(&[("useOriginalTitle", "yes")])).is_err());
        assert!(validate_prefs(&settings, &prefs(&[("title", "x")])).is_err());
        assert!(validate_prefs(&settings, &prefs(&[])).is_err());
    }
}
