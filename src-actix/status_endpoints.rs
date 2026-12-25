use std::collections::HashMap;
use std::sync::{Arc, OnceLock, RwLock};

use actix_web::{get, web, HttpResponse, Responder};
use log::warn;
use serde::Serialize;
use serde_json::json;

use crate::config::models::DownloadClientType;
use crate::config::SharedConfig;
use crate::http_error::Result;
use crate::notifications::{Event, Kind, emit};
use crate::plex::client::PlexClient;
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::watch_party::room::RoomManager;

pub static START_TIME: OnceLock<u64> = OnceLock::new();

// ---------------------------------------------------------------------------
// Response types
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
struct StatusResponse {
    version: &'static str,
    setup_complete: bool,
    uptime_ms: u64,
    start_time: u64,
    debug: bool,
    os: &'static str,
    arch: &'static str,
    active_watch_parties: usize,
    config_path: String,
    services: ServiceStatuses,
}

#[derive(Serialize, Clone, Default)]
pub struct ServiceStatuses {
    plex: ServiceHealth,
    sonarr: ServiceHealth,
    radarr: ServiceHealth,
    download_clients: Vec<DownloadClientHealth>,
}

#[derive(Serialize, Clone, Default)]
struct ServiceHealth {
    configured: bool,
    reachable: Option<bool>,
    version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_checked: Option<u64>,
    /// Warnings and errors from Sonarr's or Radarr's own health checks. Only
    /// the count: this endpoint is open before sign-in.
    #[serde(skip_serializing_if = "Option::is_none")]
    issues: Option<usize>,
}

#[derive(Serialize, Clone)]
struct DownloadClientHealth {
    name: String,
    client_type: DownloadClientType,
    enabled: bool,
    reachable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_checked: Option<u64>,
}

// ---------------------------------------------------------------------------
// Shared health state (written by background task, read by endpoint)
// ---------------------------------------------------------------------------

pub type SharedHealthState = Arc<RwLock<ServiceStatuses>>;

pub fn new_health_state() -> SharedHealthState {
    Arc::new(RwLock::new(ServiceStatuses::default()))
}

// ---------------------------------------------------------------------------
// Background health checker
// ---------------------------------------------------------------------------

pub async fn run_health_checks(
    state: SharedHealthState,
    config: SharedConfig,
    plex: web::Data<PlexClient>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
) {
    let mut interval = actix_web::rt::time::interval(std::time::Duration::from_secs(30));
    let mut outages = Outages::default();
    let task = crate::tasks::register(
        "health",
        "Service health check",
        "Checks that Plex, Sonarr, Radarr and the download clients answer, and tells you when one goes down",
        true,
    );
    loop {
        task.tick(&mut interval).await;
        let _run = task.start();
        let statuses = check_all(&config, &plex, &sonarr, &radarr).await;
        outages.update(&statuses).into_iter().for_each(emit);
        if let Ok(mut guard) = state.write() {
            *guard = statuses;
        }
    }
}

/// Services that stopped answering, for notifications. One missed check can be
/// a restart, so only the second in a row counts.
#[derive(Default)]
struct Outages {
    /// Checks missed in a row, by name
    missed: HashMap<String, u32>,
}

impl Outages {
    fn update(&mut self, now: &ServiceStatuses) -> Vec<Event> {
        let all = [("Plex", &now.plex), ("Sonarr", &now.sonarr), ("Radarr", &now.radarr)]
            .map(|(name, s)| (name, s.reachable))
            .into_iter()
            .chain(now.download_clients.iter().map(|c| (c.name.as_str(), c.reachable)));
        let mut events = Vec::new();
        for (name, reachable) in all {
            let data = json!({ "service": name });
            match reachable {
                Some(false) => {
                    let missed = self.missed.entry(name.to_string()).or_default();
                    *missed += 1;
                    if *missed == 2 {
                        events.push(Event::new(Kind::ServiceDown, format!("{name} can't be reached"), "Playarr checks again every 30 seconds").data(data));
                    }
                }
                Some(true) => {
                    if self.missed.remove(name).is_some_and(|missed| missed >= 2) {
                        events.push(Event::new(Kind::ServiceUp, format!("{name} can be reached again"), "").data(data));
                    }
                }
                // Turned off or not set up
                None => {
                    self.missed.remove(name);
                }
            }
        }
        events
    }
}

async fn check_all(
    config: &SharedConfig,
    plex: &PlexClient,
    sonarr: &SonarrClient,
    radarr: &RadarrClient,
) -> ServiceStatuses {
    // Read config snapshot once
    let cfg = match config.read() {
        Ok(c) => c.clone(),
        Err(_) => return ServiceStatuses::default(),
    };

    let now = chrono::Utc::now().timestamp_millis() as u64;

    // Run all checks concurrently
    let (plex_health, sonarr_health, radarr_health, dl_healths) = tokio::join!(
        check_plex(plex, &cfg.plex, now),
        check_arr(sonarr, &cfg.sonarr.url, &cfg.sonarr.api_key, now),
        check_arr(radarr, &cfg.radarr.url, &cfg.radarr.api_key, now),
        check_download_clients(&cfg.download_clients, now),
    );

    ServiceStatuses {
        plex: plex_health,
        sonarr: sonarr_health,
        radarr: radarr_health,
        download_clients: dl_healths,
    }
}

async fn check_plex(
    client: &PlexClient,
    cfg: &crate::config::models::PlexConfig,
    now: u64,
) -> ServiceHealth {
    let configured = !cfg.url.is_empty() && !cfg.token.is_empty();
    if !configured {
        return ServiceHealth {
            configured: false,
            ..Default::default()
        };
    }

    // Hit the PMS root endpoint — lightweight, returns server info
    let base_url = cfg.url.trim_end_matches('/');
    let resp = client
        .http
        .get(base_url)
        .header("X-Plex-Token", cfg.token.as_str())
        .header("Accept", "application/json")
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await;

    match resp {
        Ok(r) if r.status().is_success() => {
            let version = r
                .json::<serde_json::Value>()
                .await
                .ok()
                .and_then(|v| {
                    v["MediaContainer"]["version"]
                        .as_str()
                        .map(|s| s.to_string())
                });
            ServiceHealth {
                configured: true,
                reachable: Some(true),
                version,
                last_checked: Some(now),
                issues: None,
            }
        }
        Ok(r) => {
            warn!("Plex health check returned HTTP {}", r.status());
            ServiceHealth {
                configured: true,
                reachable: Some(false),
                version: None,
                last_checked: Some(now),
                issues: None,
            }
        }
        Err(e) => {
            warn!("Plex health check failed: {}", e.without_url());
            ServiceHealth {
                configured: true,
                reachable: Some(false),
                version: None,
                last_checked: Some(now),
                issues: None,
            }
        }
    }
}

/// Check Sonarr or Radarr — both expose `/api/v3/system/status`.
async fn check_arr<C: HasHttp>(client: &C, url: &str, api_key: &str, now: u64) -> ServiceHealth {
    let configured = !url.is_empty() && !api_key.is_empty();
    if !configured {
        return ServiceHealth {
            configured: false,
            ..Default::default()
        };
    }

    let check_url = format!(
        "{}/api/v3/system/status",
        url.trim_end_matches('/')
    );
    let resp = client
        .http_client()
        .get(&check_url)
        .header("X-Api-Key", api_key)
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await;

    match resp {
        Ok(r) if r.status().is_success() => {
            let version = r
                .json::<serde_json::Value>()
                .await
                .ok()
                .and_then(|v| v["version"].as_str().map(|s| s.to_string()));
            let issues = arr_issues(client, url, api_key).await;
            ServiceHealth {
                configured: true,
                reachable: Some(true),
                version,
                last_checked: Some(now),
                issues,
            }
        }
        Ok(r) => {
            warn!("Arr health check returned HTTP {}", r.status());
            ServiceHealth {
                configured: true,
                reachable: Some(false),
                version: None,
                last_checked: Some(now),
                issues: None,
            }
        }
        Err(e) => {
            warn!("Arr health check failed: {}", e.without_url());
            ServiceHealth {
                configured: true,
                reachable: Some(false),
                version: None,
                last_checked: Some(now),
                issues: None,
            }
        }
    }
}

/// How many warnings and errors the arr's own health checks report, or
/// `None` when it doesn't say.
async fn arr_issues<C: HasHttp>(client: &C, url: &str, api_key: &str) -> Option<usize> {
    let checks: Vec<serde_json::Value> = client
        .http_client()
        .get(format!("{}/api/v3/health", url.trim_end_matches('/')))
        .header("X-Api-Key", api_key)
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    Some(
        checks
            .iter()
            .filter(|c| matches!(c["type"].as_str(), Some("warning" | "error")))
            .count(),
    )
}

/// Minimal trait so we can reuse `check_arr` for both SonarrClient and RadarrClient.
trait HasHttp {
    fn http_client(&self) -> &reqwest::Client;
}

impl HasHttp for SonarrClient {
    fn http_client(&self) -> &reqwest::Client {
        &self.http
    }
}

impl HasHttp for RadarrClient {
    fn http_client(&self) -> &reqwest::Client {
        &self.http
    }
}

async fn check_download_clients(
    clients: &[crate::config::models::DownloadClientConfig],
    now: u64,
) -> Vec<DownloadClientHealth> {
    let mut results = Vec::with_capacity(clients.len());
    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap();

    for client_cfg in clients {
        if client_cfg.url.is_empty() {
            results.push(DownloadClientHealth {
                name: client_cfg.name.clone(),
                client_type: client_cfg.client_type.clone(),
                enabled: client_cfg.enabled,
                reachable: None,
                last_checked: None,
            });
            continue;
        }

        if !client_cfg.enabled {
            results.push(DownloadClientHealth {
                name: client_cfg.name.clone(),
                client_type: client_cfg.client_type.clone(),
                enabled: false,
                reachable: None,
                last_checked: None,
            });
            continue;
        }

        let base = client_cfg.url.trim_end_matches('/');
        let reachable = match client_cfg.client_type {
            DownloadClientType::Sabnzbd => {
                // The queue, not the version: SABnzbd tells anyone its version, key or no key
                let url = format!(
                    "{}/api?mode=queue&limit=1&apikey={}&output=json",
                    base, client_cfg.api_key
                );
                match http.get(&url).send().await {
                    Ok(r) if r.status().is_success() => {
                        r.json::<serde_json::Value>().await.is_ok_and(|v| v["queue"].is_object())
                    }
                    _ => false,
                }
            }
            DownloadClientType::Nzbget => {
                let url = format!("{}/jsonrpc", base);
                let body = json!({"method": "version", "params": []});
                let req = http.post(&url).json(&body);
                let req = if !client_cfg.username.is_empty() {
                    req.basic_auth(&client_cfg.username, Some(&client_cfg.password))
                } else {
                    req
                };
                req.send().await.is_ok_and(|r| r.status().is_success())
            }
            DownloadClientType::Qbittorrent => {
                // Signs in when qBittorrent asks for it, as reading its queue does
                crate::downloads::qbittorrent::send(client_cfg, |http, base| {
                    http.get(format!("{base}/api/v2/app/version"))
                })
                .await
                .is_ok_and(|r| r.status().is_success())
            }
            DownloadClientType::Transmission => {
                let url = format!("{}/transmission/rpc", base);
                let body = json!({"method": "session-get"});
                let req = http.post(&url).json(&body);
                let req = if !client_cfg.username.is_empty() {
                    req.basic_auth(&client_cfg.username, Some(&client_cfg.password))
                } else {
                    req
                };
                // Transmission returns 409 with X-Transmission-Session-Id on first call — that still means reachable
                req.send().await.is_ok_and(|r| {
                    r.status().is_success() || r.status().as_u16() == 409
                })
            }
        };

        results.push(DownloadClientHealth {
            name: client_cfg.name.clone(),
            client_type: client_cfg.client_type.clone(),
            enabled: client_cfg.enabled,
            reachable: Some(reachable),
            last_checked: Some(now),
        });
    }

    results
}

// ---------------------------------------------------------------------------
// Endpoint
// ---------------------------------------------------------------------------

#[get("")]
async fn get_status(
    config: web::Data<SharedConfig>,
    health: web::Data<SharedHealthState>,
    room_manager: web::Data<RoomManager>,
) -> Result<impl Responder> {
    let now = chrono::Utc::now().timestamp_millis() as u64;
    let start = *START_TIME.get_or_init(|| now);

    let setup_complete = {
        let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        !cfg.plex.url.is_empty() && !cfg.plex.token.is_empty()
    };

    let services = health
        .read()
        .map(|g| g.clone())
        .unwrap_or_default();

    Ok(HttpResponse::Ok().json(StatusResponse {
        version: env!("CARGO_PKG_VERSION"),
        setup_complete,
        uptime_ms: now - start,
        start_time: start,
        debug: crate::DEBUG,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        // A room everyone has left is kept a few minutes for reconnects; it isn't active
        active_watch_parties: room_manager.rooms.iter().filter(|room| !room.participants.is_empty()).count(),
        config_path: crate::config::config_path().display().to_string(),
        services,
    }))
}

/// What apps check before they connect: bumped when the API changes in a way
/// that an app built for the previous level would break on.
pub const API_LEVEL: u32 = 1;

/// The oldest app API level this server still works with. Apps built for a
/// lower level tell people to update the app; raise it only when the server
/// drops something those apps need.
pub const MIN_APP_API_LEVEL: u32 = 1;

/// This server's name for apps to show: the machine's host name.
pub fn server_name() -> &'static str {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| sysinfo::System::host_name().unwrap_or_else(|| "Playarr".into()))
}

/// Liveness probe for container healthchecks, and how apps recognize a Playarr
/// server. Answers without touching any upstream service, unlike
/// `/api/status`, which pings every configured one. No sign-in.
#[get("/health")]
async fn liveness() -> impl Responder {
    HttpResponse::Ok().json(json!({
        "status": "ok",
        "product": "playarr",
        "version": env!("CARGO_PKG_VERSION"),
        "apiLevel": API_LEVEL,
        "minAppApiLevel": MIN_APP_API_LEVEL,
        "name": server_name(),
    }))
}

// ---------------------------------------------------------------------------
// Route configuration
// ---------------------------------------------------------------------------

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(liveness);
    cfg.service(
        web::scope("/status")
            .service(get_status)
            .default_service(web::to(|| async {
                HttpResponse::NotFound().json(json!({
                    "error": "API endpoint not found",
                }))
            })),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_outage_is_told_after_two_missed_checks_and_again_when_over() {
        let with = |reachable| ServiceStatuses {
            sonarr: ServiceHealth { configured: true, reachable, ..Default::default() },
            ..Default::default()
        };
        let mut outages = Outages::default();
        let told: Vec<Vec<&str>> = [Some(true), Some(false), Some(true), Some(false), Some(false), Some(false), Some(true), Some(false), None, Some(false)]
            .map(|r| outages.update(&with(r)).iter().map(|e| e.kind.key()).collect())
            .into();
        let none: Vec<&str> = vec![];
        assert_eq!(told, [none.clone(), none.clone(), none.clone(), none.clone(), vec!["service.down"], none.clone(), vec!["service.up"], none.clone(), none.clone(), none]);
    }
}
