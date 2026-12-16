//! Setting Playarr up as an indexer in Sonarr and Radarr
//! (`/api/indexers/apps`), and the API key they use for it.

use actix_web::{HttpRequest, HttpResponse, delete, get, post, web};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::Indexers;
use crate::arr::{Arr, call};
use crate::config::save_config;
use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::users::{self, Permission};

/// Ends the address Sonarr and Radarr have for Playarr, which is how its
/// entry is told from other indexers.
const URL_BASE: &str = "/newznab";

/// The key for `/newznab/api`, made when there is none or a new one is asked
/// for.
fn newznab_key(ix: &Indexers, renew: bool) -> Result<String> {
    let mut cfg = ix
        .config
        .write()
        .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
    if renew || cfg.security.newznab_key.is_empty() {
        cfg.security.newznab_key = uuid::Uuid::new_v4().simple().to_string();
        save_config(&cfg)?;
    }
    Ok(cfg.security.newznab_key.clone())
}

#[get("/api-key")]
async fn get_api_key(req: HttpRequest, ix: web::Data<Indexers>) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(HttpResponse::Ok().json(json!({ "api_key": newznab_key(&ix, false)? })))
}

#[post("/api-key")]
async fn regenerate_api_key(req: HttpRequest, ix: web::Data<Indexers>) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(HttpResponse::Ok().json(json!({ "api_key": newznab_key(&ix, true)? })))
}

fn field<'a>(indexer: &'a Value, name: &str) -> &'a Value {
    indexer["fields"]
        .as_array()
        .and_then(|f| f.iter().find(|f| f["name"] == name))
        .map_or(&Value::Null, |f| &f["value"])
}

fn set_field(indexer: &mut Value, name: &str, value: Value) {
    if let Some(f) = indexer["fields"]
        .as_array_mut()
        .and_then(|f| f.iter_mut().find(|f| f["name"] == name))
    {
        f["value"] = value;
    }
}

fn is_playarr(indexer: &Value) -> bool {
    indexer["implementation"] == "Newznab"
        && field(indexer, "baseUrl")
            .as_str()
            .is_some_and(|u| u.trim_end_matches('/').ends_with(URL_BASE))
}

async fn indexers_of<C: Arr>(arr: &C) -> Result<Vec<Value>> {
    let all = call::<C>(arr.request(Method::GET, "/indexer")).await?;
    Ok(all.as_array().cloned().unwrap_or_default())
}

/// Whether the arr has Playarr as an indexer, and how many other Usenet
/// indexers it uses beside it.
async fn check<C: Arr>(arr: &C) -> Value {
    let mut out = match indexers_of(arr).await {
        Ok(all) => {
            let on = |i: &Value| {
                [
                    "enableRss",
                    "enableAutomaticSearch",
                    "enableInteractiveSearch",
                ]
                .iter()
                .any(|k| i[*k] == true)
            };
            let ours = all.iter().find(|i| is_playarr(i));
            json!({
                "connected": ours.is_some(),
                "enabled": ours.is_some_and(on),
                "url": ours.and_then(|i| field(i, "baseUrl").as_str())
                    .map(|u| u.trim_end_matches('/').trim_end_matches(URL_BASE)),
                "others": all.iter().filter(|i| i["protocol"] == "usenet" && on(i) && !is_playarr(i)).count(),
            })
        }
        Err(e) => {
            json!({ "connected": false, "enabled": false, "others": 0, "error": e.to_string() })
        }
    };
    out["service"] = json!(C::NAME);
    out
}

/// Save an indexer in the arr, which tries it first. It also refuses over
/// mere warnings (such as an RSS feed that is empty right now); those are
/// overruled.
async fn save<C: Arr>(arr: &C, method: Method, path: &str, body: &Value) -> Result<()> {
    let resp = arr
        .request(method.clone(), path)
        .json(body)
        .send()
        .await
        .map_err(|e| Error::ServiceUnavailable(format!("{} is unreachable: {e}", C::NAME)))?;
    let status = resp.status();
    if status.is_success() {
        return Ok(());
    }
    let failures: Value = resp.json().await.unwrap_or_default();
    let warnings = failures
        .as_array()
        .is_some_and(|f| !f.is_empty() && f.iter().all(|f| f["isWarning"] == true));
    if warnings {
        let forced = arr.request(method, path).query(&[("forceSave", "true")]);
        return call::<C>(forced.json(body)).await.map(|_| ());
    }
    let message = crate::arr::arr_message(&failures).unwrap_or_else(|| status.to_string());
    Err(Error::BadRequest(format!("{}: {message}", C::NAME)))
}

async fn connect<C: Arr>(arr: &C, url: &str, key: &str) -> Result<Value> {
    let existing = indexers_of(arr).await?.into_iter().find(is_playarr);
    let is_new = existing.is_none();
    let mut entry = match existing {
        // Its categories, priority and tags stay as they are.
        Some(e) => e,
        None => {
            let schema = call::<C>(arr.request(Method::GET, "/indexer/schema")).await?;
            let mut e = schema
                .as_array()
                .and_then(|s| s.iter().find(|i| i["implementation"] == "Newznab"))
                .cloned()
                .ok_or_else(|| {
                    Error::UpstreamError(format!("{} doesn't offer Newznab indexers", C::NAME))
                })?;
            if let Some(e) = e.as_object_mut() {
                e.remove("presets");
            }
            e["name"] = json!("Playarr");
            for on in [
                "enableRss",
                "enableAutomaticSearch",
                "enableInteractiveSearch",
            ] {
                e[on] = json!(true);
            }
            e
        }
    };
    set_field(&mut entry, "baseUrl", json!(format!("{url}{URL_BASE}")));
    set_field(&mut entry, "apiPath", json!("/api"));
    set_field(&mut entry, "apiKey", json!(key));
    if is_new {
        save(arr, Method::POST, "/indexer", &entry).await?;
    } else {
        save(
            arr,
            Method::PUT,
            &format!("/indexer/{}", entry["id"]),
            &entry,
        )
        .await?;
    }
    Ok(check(arr).await)
}

async fn disconnect<C: Arr>(arr: &C) -> Result<Value> {
    for i in indexers_of(arr).await?.iter().filter(|i| is_playarr(i)) {
        call::<C>(arr.request(Method::DELETE, &format!("/indexer/{}", i["id"]))).await?;
    }
    Ok(check(arr).await)
}

#[get("/apps")]
async fn list_apps(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let set_up = ix
        .config
        .read()
        .map(|c| (!c.sonarr.url.is_empty(), !c.radarr.url.is_empty()))
        .unwrap_or_default();
    let mut out = Vec::new();
    if set_up.0 {
        out.push(check(sonarr.get_ref()).await);
    }
    if set_up.1 {
        out.push(check(radarr.get_ref()).await);
    }
    Ok(HttpResponse::Ok().json(out))
}

#[derive(Deserialize)]
struct Connect {
    /// Playarr's address as Sonarr or Radarr reaches it.
    url: String,
}

/// Add Playarr to Sonarr or Radarr, or bring its address and key up to date.
#[post("/apps/{service}")]
async fn connect_app(
    req: HttpRequest,
    ix: web::Data<Indexers>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
    service: web::Path<String>,
    body: web::Json<Connect>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let url = body.url.trim().trim_end_matches('/');
    if !reqwest::Url::parse(url).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https") && u.has_host() && u.query().is_none()
    }) {
        return Err(Error::BadRequest(
            "Enter Playarr's address, starting with http:// or https://".into(),
        ));
    }
    if !ix.list().iter().any(|i| i.enabled) {
        return Err(Error::BadRequest("Add an indexer first".into()));
    }
    let key = newznab_key(&ix, false)?;
    let out = match service.as_str() {
        "sonarr" => connect(sonarr.get_ref(), url, &key).await?,
        "radarr" => connect(radarr.get_ref(), url, &key).await?,
        _ => return Err(Error::NotFound("Use sonarr or radarr".into())),
    };
    Ok(HttpResponse::Ok().json(out))
}

#[delete("/apps/{service}")]
async fn disconnect_app(
    req: HttpRequest,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
    service: web::Path<String>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let out = match service.as_str() {
        "sonarr" => disconnect(sonarr.get_ref()).await?,
        "radarr" => disconnect(radarr.get_ref()).await?,
        _ => return Err(Error::NotFound("Use sonarr or radarr".into())),
    };
    Ok(HttpResponse::Ok().json(out))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_api_key)
        .service(regenerate_api_key)
        .service(list_apps)
        .service(connect_app)
        .service(disconnect_app);
}
