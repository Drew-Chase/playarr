//! Sonarr and Radarr settings: media management, naming, profiles, quality
//! sizes, root folders, indexers, download clients, import lists,
//! connections and the rest of each arr's Settings pages.
//!
//! One route, `/{sonarr|radarr}/settings/{path}`, proxies the arr's own v3
//! resources. Only the resources listed in `ALLOWED` pass, and every
//! method needs the `settings.manage` permission. The arr's General (host)
//! settings are left out on purpose: they hold its API key and the address
//! Playarr connects to.
//!
//! Secret provider fields (API keys, passwords, tokens) are replaced with
//! `********` on the way out. When one comes back unchanged in a save or a
//! test of an existing provider, the stored value is put back before the
//! request reaches the arr.

use actix_web::{HttpRequest, HttpResponse, web};
use reqwest::Method;
use serde_json::Value;

use super::{Arr, arr_message};
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

/// Value shown in place of a secret.
pub const MASK: &str = "********";

/// Resources that may be read and changed, by their first path segment
/// (`config/*` by their second).
const ALLOWED: &[&str] = &[
    "config/mediamanagement",
    "config/naming",
    "config/ui",
    "config/indexer",
    "config/downloadclient",
    "indexer",
    "downloadclient",
    "notification",
    "importlist",
    "importlistexclusion",
    "metadata",
    "qualityprofile",
    "qualitydefinition",
    "customformat",
    "delayprofile",
    "releaseprofile",
    "remotepathmapping",
    "rootfolder",
    "tag",
];

/// Providers: their entries carry a `fields` list that may hold secrets.
const PROVIDERS: &[&str] = &[
    "indexer",
    "downloadclient",
    "notification",
    "importlist",
    "metadata",
];

/// Check a path against `ALLOWED`: at most four plain segments
/// (letters and digits), starting with an allowed resource.
fn allowed(path: &str) -> Option<Vec<&str>> {
    let segments: Vec<&str> = path.trim_matches('/').split('/').collect();
    if segments.is_empty()
        || segments.len() > 4
        || segments
            .iter()
            .any(|s| s.is_empty() || !s.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        return None;
    }
    let resource = if segments[0] == "config" {
        segments.get(1).map(|s| format!("config/{s}"))?
    } else {
        segments[0].to_string()
    };
    ALLOWED.contains(&resource.as_str()).then_some(segments)
}

/// Whether a provider field holds a secret: the arr marks them with
/// `privacy` (v4+) or `type: password`; older versions only name them.
fn is_secret(field: &Value) -> bool {
    if matches!(field["privacy"].as_str(), Some("apiKey" | "password"))
        || field["type"] == "password"
    {
        return true;
    }
    let name = field["name"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    [
        "apikey", "password", "token", "secret", "passkey", "cookie", "webhook",
    ]
    .iter()
    .any(|s| name.contains(s))
}

/// Replace secret field values with `MASK` in a provider or a list of them.
fn mask(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(mask),
        Value::Object(provider) => {
            if let Some(Value::Array(fields)) = provider.get_mut("fields") {
                for field in fields {
                    let filled = !matches!(&field["value"], Value::Null)
                        && field["value"].as_str() != Some("");
                    if filled && is_secret(field) {
                        field["value"] = Value::String(MASK.to_string());
                    }
                }
            }
        }
        _ => {}
    }
}

/// Put stored values back where a provider's secret fields still hold `MASK`.
fn unmask(body: &mut Value, stored: &Value) {
    let Some(stored_fields) = stored["fields"].as_array() else {
        return;
    };
    let Some(fields) = body.get_mut("fields").and_then(Value::as_array_mut) else {
        return;
    };
    for field in fields {
        if field["value"].as_str() != Some(MASK) {
            continue;
        }
        if let Some(original) = stored_fields.iter().find(|f| f["name"] == field["name"]) {
            field["value"] = original["value"].clone();
        }
    }
}

/// Send a request to the arr and read its JSON, mapping failures onto the
/// API's error shape.
async fn send<C: Arr>(request: reqwest::RequestBuilder) -> Result<Value> {
    let resp = request
        .send()
        .await
        .map_err(|e| Error::ServiceUnavailable(format!("{} is unreachable: {e}", C::NAME)))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read the {} response: {e}", C::NAME))?;
    let body: Value = if text.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or(Value::String(text))
    };
    if status.is_success() {
        return Ok(body);
    }
    let message = arr_message(&body).unwrap_or_else(|| status.to_string());
    Err(match status.as_u16() {
        401 | 403 => Error::ServiceUnavailable(format!("{} rejected the API key", C::NAME)),
        404 => Error::NotFound(format!("{}: {message}", C::NAME)),
        400..=499 => Error::BadRequest(format!("{}: {message}", C::NAME)),
        _ => Error::UpstreamError(format!("{}: {message}", C::NAME)),
    })
}

async fn proxy<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    path: web::Path<String>,
    body: Option<web::Json<Value>>,
) -> Result<HttpResponse> {
    let access = require(&req, Permission::SettingsManage).await?;
    let path = path.into_inner();
    let Some(segments) = allowed(&path) else {
        return Err(Error::NotFound(format!(
            "{} has no setting called {path}",
            C::NAME
        )));
    };
    let method = match *req.method() {
        actix_web::http::Method::GET => Method::GET,
        actix_web::http::Method::POST => Method::POST,
        actix_web::http::Method::PUT => Method::PUT,
        actix_web::http::Method::DELETE => Method::DELETE,
        _ => return Err(Error::BadRequest("Unsupported method".into())),
    };
    let upstream = format!("/{}", segments.join("/"));
    let provider = PROVIDERS.contains(&segments[0]);

    let mut body = body.map(|b| b.into_inner());
    // A save or test of an existing provider: restore secrets left masked.
    if provider && let Some(b) = body.as_mut() {
        let id = b["id"].as_i64().filter(|id| *id > 0);
        let masked = b["fields"]
            .as_array()
            .is_some_and(|f| f.iter().any(|f| f["value"].as_str() == Some(MASK)));
        if let (Some(id), true) = (id, masked) {
            let stored =
                send::<C>(arr.request(Method::GET, &format!("/{}/{id}", segments[0]))).await?;
            unmask(b, &stored);
        }
    }

    let mut request = arr.request(method.clone(), &upstream);
    if let Some(b) = &body {
        request = request.json(b);
    }
    let mut result = send::<C>(request).await?;
    if provider {
        mask(&mut result);
    }
    if method != Method::GET {
        crate::users::mark_logged(&req);
        if let Some(users) = req.app_data::<web::Data<crate::users::Users>>() {
            let action = match method {
                Method::POST if segments.last() == Some(&"test") => "Tested",
                Method::POST => "Added",
                Method::DELETE => "Deleted",
                _ => "Changed",
            };
            users
                .log(
                    access.user_id,
                    format!("{action} {} settings", C::NAME),
                    path.clone(),
                    String::new(),
                )
                .await;
        }
    }
    Ok(HttpResponse::Ok().json(if result.is_null() {
        serde_json::json!({ "success": true })
    } else {
        result
    }))
}

pub fn configure<C: Arr>(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/settings/{path:.*}")
            .route(web::get().to(proxy::<C>))
            .route(web::post().to(proxy::<C>))
            .route(web::put().to(proxy::<C>))
            .route(web::delete().to(proxy::<C>)),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_listed_resources_pass() {
        assert!(allowed("config/naming").is_some());
        assert!(allowed("indexer/schema").is_some());
        assert!(allowed("indexer/12").is_some());
        assert!(allowed("downloadclient/test").is_some());
        assert!(allowed("qualitydefinition/update").is_some());
        assert!(allowed("config/host").is_none());
        assert!(allowed("system/status").is_none());
        assert!(allowed("series").is_none());
        assert!(allowed("indexer/../system").is_none());
        assert!(allowed("indexer/1?apikey=x").is_none());
        assert!(allowed("").is_none());
    }

    #[test]
    fn secrets_are_masked_and_restored() {
        let stored = json!({"id": 3, "fields": [
            {"name": "baseUrl", "value": "https://indexer"},
            {"name": "apiKey", "value": "real-key"},
            {"name": "password", "type": "password", "value": "hunter2"},
            {"name": "notes", "privacy": "normal", "value": ""}
        ]});
        let mut shown = json!([stored.clone()]);
        mask(&mut shown);
        assert_eq!(shown[0]["fields"][0]["value"], "https://indexer");
        assert_eq!(shown[0]["fields"][1]["value"], MASK);
        assert_eq!(shown[0]["fields"][2]["value"], MASK);
        assert_eq!(shown[0]["fields"][3]["value"], "");

        let mut saved = shown[0].clone();
        saved["fields"][0]["value"] = json!("https://new");
        unmask(&mut saved, &stored);
        assert_eq!(saved["fields"][0]["value"], "https://new");
        assert_eq!(saved["fields"][1]["value"], "real-key");
        assert_eq!(saved["fields"][2]["value"], "hunter2");
    }
}
