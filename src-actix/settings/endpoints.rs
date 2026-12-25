use actix_web::{get, post, put, web, HttpRequest, HttpResponse, Responder};
use serde::Deserialize;
use crate::config::{save_config, SharedConfig};
use crate::config::models::*;
use crate::http_error::{Error, Result};
use crate::plex::client::PlexClient;
use serde_json::json;

/// The settings forms never receive saved secrets (the API redacts them), so
/// they send an empty string for "unchanged". Keep the saved value then.
fn keep_if_empty(incoming: &mut String, saved: &str) {
    if incoming.is_empty() {
        *incoming = saved.to_string();
    }
}

/// Fill empty secrets in submitted download clients from the saved client
/// they correspond to: same name and type, or else same position and type.
fn merge_download_client_secrets(
    mut incoming: Vec<DownloadClientConfig>,
    saved: &[DownloadClientConfig],
) -> Vec<DownloadClientConfig> {
    for (index, client) in incoming.iter_mut().enumerate() {
        let previous = saved
            .iter()
            .find(|s| s.name == client.name && s.client_type == client.client_type)
            .or_else(|| saved.get(index).filter(|s| s.client_type == client.client_type));
        if let Some(previous) = previous {
            keep_if_empty(&mut client.api_key, &previous.api_key);
            keep_if_empty(&mut client.username, &previous.username);
            keep_if_empty(&mut client.password, &previous.password);
        }
    }
    incoming
}

#[get("")]
async fn get_settings(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::SettingsManage).await?;
    let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
    Ok(HttpResponse::Ok().json(cfg.redacted()))
}

#[put("/plex")]
async fn update_plex(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    plex: web::Data<PlexClient>,
    body: web::Json<serde_json::Value>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::SettingsManage).await?;
    let mut cfg = config.write().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
    let updates = body.into_inner();
    if let Some(url) = updates["url"].as_str() {
        // Without an address Playarr counts as not set up yet
        if url.trim().is_empty() {
            return Err(Error::BadRequest("The Plex address can't be empty".to_string()));
        }
        cfg.plex.url = url.to_string();
    }
    // An empty token means "unchanged" (the form never shows the saved one).
    if let Some(token) = updates["token"].as_str().filter(|t| !t.is_empty()) {
        cfg.plex.token = token.to_string();
    }
    save_config(&cfg)?;
    plex.forget_server();
    Ok(HttpResponse::Ok().json(cfg.redacted()))
}

#[put("/sonarr")]
async fn update_sonarr(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    body: web::Json<SonarrConfig>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::SettingsManage).await?;
    let mut cfg = config.write().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
    let mut sonarr = body.into_inner();
    keep_if_empty(&mut sonarr.api_key, &cfg.sonarr.api_key);
    cfg.sonarr = sonarr;
    save_config(&cfg)?;
    Ok(HttpResponse::Ok().json(cfg.redacted()))
}

#[put("/radarr")]
async fn update_radarr(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    body: web::Json<RadarrConfig>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::SettingsManage).await?;
    let mut cfg = config.write().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
    let mut radarr = body.into_inner();
    keep_if_empty(&mut radarr.api_key, &cfg.radarr.api_key);
    cfg.radarr = radarr;
    save_config(&cfg)?;
    Ok(HttpResponse::Ok().json(cfg.redacted()))
}

#[put("/download-clients")]
async fn update_download_clients(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    body: web::Json<Vec<DownloadClientConfig>>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::SettingsManage).await?;
    let mut cfg = config.write().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
    cfg.download_clients = merge_download_client_secrets(body.into_inner(), &cfg.download_clients);
    save_config(&cfg)?;
    Ok(HttpResponse::Ok().json(cfg.redacted()))
}

#[derive(Deserialize)]
struct TestServicePath {
    service: String,
}

#[derive(Deserialize, Default)]
struct TestConnectionBody {
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    token: Option<String>,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default, rename = "type")]
    client_type: Option<String>,
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    password: Option<String>,
}

/// Return `override_val` if non-empty, otherwise `saved_val`.
fn pick(override_val: &Option<String>, saved_val: &str) -> String {
    match override_val {
        Some(v) if !v.is_empty() => v.clone(),
        _ => saved_val.to_string(),
    }
}

/// Whether two service addresses are the same, give or take a trailing slash.
fn same_url(a: &str, b: &str) -> bool {
    a.trim().trim_end_matches('/') == b.trim().trim_end_matches('/')
}

/// The secret to test a connection with: the one given, or the saved one when
/// the test is for the saved address. A saved secret never goes anywhere else.
fn pick_secret(override_val: &Option<String>, saved_val: &str, url: &str, saved_url: &str) -> String {
    pick(override_val, if same_url(url, saved_url) { saved_val } else { "" })
}

pub async fn test_download_client_connection(
    client: &reqwest::Client,
    client_type: &str,
    url: &str,
    api_key: &str,
    username: &str,
    password: &str,
) -> Result<HttpResponse> {
    let base = url.trim_end_matches('/');
    let result = match client_type {
        "sabnzbd" => {
            // The queue, not the version: SABnzbd tells anyone its version, key or no key
            let api_url = format!("{}/api?mode=queue&limit=1&output=json&apikey={}", base, api_key);
            match client.get(&api_url).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let answer = resp.json::<serde_json::Value>().await.unwrap_or_default();
                    let success = answer["queue"].is_object();
                    return Ok(HttpResponse::Ok().json(serde_json::json!({
                        "success": success,
                        "message": if success {
                            "Connection successful".to_string()
                        } else {
                            match answer["error"].as_str() {
                                Some(why) => format!("SABnzbd refused: {why}"),
                                None => "SABnzbd didn't answer with its queue. Check the address and the API key".to_string(),
                            }
                        }
                    })));
                }
                other => other,
            }
        }
        "nzbget" => {
            let mut req = client
                .post(format!("{}/jsonrpc", base))
                .json(&serde_json::json!({"method": "version", "params": []}));
            if !username.is_empty() {
                req = req.basic_auth(username, Some(password));
            }
            req.send().await
        }
        "qbittorrent" => {
            // Signs in when qBittorrent asks for it, as reading its queue does
            let config = crate::config::models::DownloadClientConfig {
                name: String::new(),
                client_type: crate::config::models::DownloadClientType::Qbittorrent,
                url: url.to_string(),
                api_key: String::new(),
                username: username.to_string(),
                password: password.to_string(),
                enabled: true,
            };
            let answer = crate::downloads::qbittorrent::send(&config, |http, base| {
                http.get(format!("{base}/api/v2/app/version"))
            })
            .await;
            return Ok(HttpResponse::Ok().json(match answer {
                Ok(resp) if resp.status().is_success() => serde_json::json!({
                    "success": true,
                    "message": "Connection successful"
                }),
                Ok(resp) => serde_json::json!({
                    "success": false,
                    "message": format!("Service returned status {}", resp.status())
                }),
                // A reqwest error names the address it asked; the others don't
                Err(e) => serde_json::json!({
                    "success": false,
                    "message": match e.downcast::<reqwest::Error>() {
                        Ok(e) => format!("Connection failed: {}", e.without_url()),
                        Err(e) => e.to_string(),
                    }
                }),
            }));
        }
        "transmission" => {
            let api_url = format!("{}/transmission/rpc", base);
            let mut req = client
                .post(&api_url)
                .json(&serde_json::json!({"method": "session-get"}));
            if !username.is_empty() {
                req = req.basic_auth(username, Some(password));
            }
            let resp = req.send().await;
            // Transmission returns 409 with session ID header on first request - that counts as reachable
            match resp {
                Ok(r) if r.status().as_u16() == 409 => {
                    return Ok(HttpResponse::Ok().json(serde_json::json!({
                        "success": true,
                        "message": "Connection successful"
                    })));
                }
                other => other,
            }
        }
        _ => {
            return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                "success": false,
                "message": format!("Unknown client type: {}", client_type)
            })));
        }
    };

    match result {
        Ok(resp) if resp.status().is_success() => {
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "success": true,
                "message": "Connection successful"
            })))
        }
        Ok(resp) => {
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "success": false,
                "message": format!("Service returned status {}", resp.status())
            })))
        }
        Err(e) => {
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "success": false,
                "message": format!("Connection failed: {}", e.without_url())
            })))
        }
    }
}

#[post("/test/{service}")]
async fn test_connection(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    path: web::Path<TestServicePath>,
    body: web::Json<TestConnectionBody>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::SettingsManage).await?;
    let cfg = {
        let guard = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        guard.clone()
    };
    let body = body.into_inner();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| color_eyre::eyre::eyre!("Failed to create HTTP client: {}", e))?;

    let result = match path.service.as_str() {
        "plex" => {
            let plex_url = pick(&body.url, &cfg.plex.url);
            let plex_token = pick_secret(&body.token, &cfg.plex.token, &plex_url, &cfg.plex.url);
            if plex_url.is_empty() {
                return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                    "success": false,
                    "message": "Plex URL is not configured"
                })));
            }
            let mut url = plex_url.trim_end_matches('/').to_string();
            url.push_str("/identity");
            let mut req = client.get(&url);
            if !plex_token.is_empty() {
                req = req.header("X-Plex-Token", &plex_token);
            }
            req.send().await
        }
        "sonarr" => {
            let sonarr_url = pick(&body.url, &cfg.sonarr.url);
            let sonarr_key = pick_secret(&body.api_key, &cfg.sonarr.api_key, &sonarr_url, &cfg.sonarr.url);
            if sonarr_url.is_empty() {
                return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                    "success": false,
                    "message": "Sonarr URL is not configured"
                })));
            }
            let url = format!("{}/api/v3/system/status", sonarr_url.trim_end_matches('/'));
            client
                .get(&url)
                .header("X-Api-Key", &sonarr_key)
                .send()
                .await
        }
        "radarr" => {
            let radarr_url = pick(&body.url, &cfg.radarr.url);
            let radarr_key = pick_secret(&body.api_key, &cfg.radarr.api_key, &radarr_url, &cfg.radarr.url);
            if radarr_url.is_empty() {
                return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                    "success": false,
                    "message": "Radarr URL is not configured"
                })));
            }
            let url = format!("{}/api/v3/system/status", radarr_url.trim_end_matches('/'));
            client
                .get(&url)
                .header("X-Api-Key", &radarr_key)
                .send()
                .await
        }
        "download-client" => {
            let dc_url = body.url.unwrap_or_default();
            let dc_type = body.client_type.unwrap_or_default();
            if dc_url.is_empty() {
                return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                    "success": false,
                    "message": "URL is required"
                })));
            }
            if dc_type.is_empty() {
                return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                    "success": false,
                    "message": "Client type is required"
                })));
            }
            let mut dc_api_key = body.api_key.unwrap_or_default();
            let mut dc_username = body.username.unwrap_or_default();
            let mut dc_password = body.password.unwrap_or_default();
            // The form shows no saved secrets, so it sends them empty
            let saved = cfg.download_clients.iter().find(|s| {
                same_url(&s.url, &dc_url) && serde_json::to_value(&s.client_type).is_ok_and(|t| t == dc_type.as_str())
            });
            if let Some(saved) = saved {
                keep_if_empty(&mut dc_api_key, &saved.api_key);
                keep_if_empty(&mut dc_username, &saved.username);
                keep_if_empty(&mut dc_password, &saved.password);
            }
            return test_download_client_connection(&client, &dc_type, &dc_url, &dc_api_key, &dc_username, &dc_password).await;
        }
        _ => {
            return Ok(HttpResponse::BadRequest().json(serde_json::json!({
                "success": false,
                "message": format!("Unknown service: {}", path.service)
            })));
        }
    };

    match result {
        Ok(resp) if resp.status().is_success() => {
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "success": true,
                "message": "Connection successful"
            })))
        }
        Ok(resp) => {
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "success": false,
                "message": format!("Service returned status {}", resp.status())
            })))
        }
        Err(e) => {
            Ok(HttpResponse::Ok().json(serde_json::json!({
                "success": false,
                "message": format!("Connection failed: {}", e.without_url())
            })))
        }
    }
}

/// Returns service base URLs and Plex machineIdentifier for building external links.
/// Available to all authenticated users (no admin check).
#[get("/service-urls")]
async fn get_service_urls(
    config: web::Data<SharedConfig>,
    plex: web::Data<PlexClient>,
) -> Result<impl Responder> {
    let (plex_url, sonarr_url, radarr_url) = {
        let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        (
            cfg.plex.url.trim_end_matches('/').to_string(),
            cfg.sonarr.url.trim_end_matches('/').to_string(),
            cfg.radarr.url.trim_end_matches('/').to_string(),
        )
    };

    let machine_id = plex.get_server_machine_id().await;

    Ok(HttpResponse::Ok().json(json!({
        "plex_url": plex_url,
        "plex_machine_id": machine_id,
        "sonarr_url": sonarr_url,
        "radarr_url": radarr_url,
    })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_service_urls);
    cfg.service(
        web::scope("/settings")
            .service(get_settings)
            .service(update_plex)
            .service(update_sonarr)
            .service(update_radarr)
            .service(update_download_clients)

            .service(test_connection),
    );
}
