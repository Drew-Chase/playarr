pub mod sabnzbd;
pub mod nzbget;
pub mod qbittorrent;
pub mod transmission;
pub mod watcher;
pub mod playarr;
pub mod settings;

use actix_web::{get, post, web, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use crate::config::SharedConfig;
use crate::config::models::DownloadClientType;
use crate::http_error::Result;
use crate::usenet::Usenet;

#[derive(Debug, Serialize, Clone)]
pub struct DownloadItem {
    /// Client-native id: SABnzbd nzo_id, NZBGet NZBID, qBittorrent hash, Transmission id
    pub id: String,
    pub name: String,
    pub progress: f64,
    pub speed: u64,
    pub eta: Option<String>,
    pub status: String,
    pub size: u64,
    pub downloaded: u64,
    pub client_name: String,
    pub client_type: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct DownloadHistoryItem {
    pub name: String,
    pub status: String,
    pub size: u64,
    pub completed_at: Option<String>,
    pub client_name: String,
    pub client_type: String,
}

pub struct ClientDownloads {
    pub paused: bool,
    pub queue: Vec<DownloadItem>,
    pub history: Vec<DownloadHistoryItem>,
}

#[derive(Debug, Serialize)]
pub struct DownloadStatus {
    pub total_speed: u64,
    pub queue_size: usize,
    pub paused: bool,
    pub queue: Vec<DownloadItem>,
    pub history: Vec<DownloadHistoryItem>,
}

#[derive(Debug, Deserialize)]
struct PauseResumeRequest {
    action: String, // "pause" or "resume"
}

/// One client's queue and history.
pub async fn fetch_client(c: &crate::config::models::DownloadClientConfig) -> color_eyre::eyre::Result<ClientDownloads> {
    match c.client_type {
        DownloadClientType::Sabnzbd => sabnzbd::fetch_downloads(&c.url, &c.api_key).await,
        DownloadClientType::Nzbget => nzbget::fetch_downloads(&c.url, &c.username, &c.password).await,
        DownloadClientType::Qbittorrent => qbittorrent::fetch_downloads(&c.url).await,
        DownloadClientType::Transmission => transmission::fetch_downloads(&c.url, &c.username, &c.password).await,
    }
}

/// Queries every enabled download client, and Playarr's own downloader when
/// it is turned on, and merges their queues and history.
/// Shared by the HTTP endpoint and the background import watcher.
pub async fn fetch_all(clients: &[crate::config::models::DownloadClientConfig], usenet: &Usenet) -> DownloadStatus {
    let mut all_queue: Vec<DownloadItem> = Vec::new();
    let mut all_history: Vec<DownloadHistoryItem> = Vec::new();
    let mut any_client = false;
    let mut all_paused = true;

    // A client counts when it has something queued or says it is paused:
    // SABnzbd, NZBGet and the built-in downloader stay paused with an empty
    // queue, and that has to show or nobody can resume them
    if let Some(own) = playarr::fetch_downloads(usenet).await {
        if !own.queue.is_empty() || own.paused {
            any_client = true;
            all_paused &= own.paused;
        }
        all_queue.extend(own.queue);
        all_history.extend(own.history);
    }

    for client_cfg in clients {
        if !client_cfg.enabled {
            continue;
        }
        match fetch_client(client_cfg).await {
            Ok(mut downloads) => {
                for item in &mut downloads.queue {
                    item.client_name = client_cfg.name.clone();
                }
                for item in &mut downloads.history {
                    item.client_name = client_cfg.name.clone();
                }
                if !downloads.queue.is_empty() || downloads.paused {
                    any_client = true;
                    if !downloads.paused {
                        all_paused = false;
                    }
                }
                all_queue.extend(downloads.queue);
                all_history.extend(downloads.history);
            }
            Err(e) => {
                log::warn!("Failed to fetch from {}: {}", client_cfg.name, crate::http_error::scrub_secrets(&e.to_string()));
            }
        }
    }

    let total_speed: u64 = all_queue.iter().map(|i| i.speed).sum();
    let paused = any_client && all_paused;
    DownloadStatus {
        total_speed,
        queue_size: all_queue.len(),
        paused,
        queue: all_queue,
        history: all_history,
    }
}

#[get("")]
async fn get_downloads(
    req: actix_web::HttpRequest,
    config: web::Data<SharedConfig>,
    usenet: web::Data<Usenet>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::ActivityView).await?;
    let clients = {
        let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        cfg.download_clients.clone()
    };
    Ok(HttpResponse::Ok().json(fetch_all(&clients, &usenet).await))
}

#[post("/pause")]
async fn pause_resume_downloads(
    req: actix_web::HttpRequest,
    config: web::Data<SharedConfig>,
    usenet: web::Data<Usenet>,
    body: web::Json<PauseResumeRequest>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::DownloadsManage).await?;
    let clients = {
        let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        cfg.download_clients.clone()
    };
    if usenet.usenet_config().enabled && matches!(body.action.as_str(), "pause" | "resume") {
        usenet.set_paused(body.action == "pause")?;
    }

    for client_cfg in &clients {
        if !client_cfg.enabled {
            continue;
        }

        let result = match (&client_cfg.client_type, body.action.as_str()) {
            (DownloadClientType::Sabnzbd, "pause") => {
                sabnzbd::pause_queue(&client_cfg.url, &client_cfg.api_key).await
            }
            (DownloadClientType::Sabnzbd, "resume") => {
                sabnzbd::resume_queue(&client_cfg.url, &client_cfg.api_key).await
            }
            (DownloadClientType::Nzbget, "pause") => {
                nzbget::pause_queue(&client_cfg.url, &client_cfg.username, &client_cfg.password).await
            }
            (DownloadClientType::Nzbget, "resume") => {
                nzbget::resume_queue(&client_cfg.url, &client_cfg.username, &client_cfg.password).await
            }
            (DownloadClientType::Qbittorrent, "pause") => {
                qbittorrent::pause_queue(&client_cfg.url).await
            }
            (DownloadClientType::Qbittorrent, "resume") => {
                qbittorrent::resume_queue(&client_cfg.url).await
            }
            (DownloadClientType::Transmission, "pause") => {
                transmission::pause_queue(&client_cfg.url, &client_cfg.username, &client_cfg.password).await
            }
            (DownloadClientType::Transmission, "resume") => {
                transmission::resume_queue(&client_cfg.url, &client_cfg.username, &client_cfg.password).await
            }
            _ => continue,
        };

        if let Err(e) = result {
            log::warn!("Failed to {} on {}: {}", body.action, client_cfg.name, crate::http_error::scrub_secrets(&e.to_string()));
        }
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({"success": true})))
}

#[derive(Debug, Deserialize)]
struct ReorderRequest {
    /// Name of the download client whose queue is being reordered
    client_name: String,
    /// Item that was moved
    id: String,
    /// Its index in that client's queue before and after the move
    from: usize,
    to: usize,
    /// The client's full queue (ids) in the new order
    order: Vec<String>,
}

/// Move one item within a single client's queue.
#[post("/reorder")]
async fn reorder_queue(
    req: actix_web::HttpRequest,
    config: web::Data<SharedConfig>,
    usenet: web::Data<Usenet>,
    body: web::Json<ReorderRequest>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::DownloadsManage).await?;
    // Playarr's own downloader (it wins over a configured client of the same name).
    if body.client_name == playarr::CLIENT_NAME && usenet.usenet_config().enabled {
        usenet.move_job(&body.id, body.to)?;
        return Ok(HttpResponse::Ok().json(serde_json::json!({"success": true})));
    }
    let client_cfg = {
        let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        cfg.download_clients
            .iter()
            .find(|c| c.enabled && c.name == body.client_name)
            .cloned()
    };
    let Some(client_cfg) = client_cfg else {
        return Err(crate::http_error::Error::NotFound(format!("Download client '{}' not found", body.client_name)));
    };
    if body.from == body.to {
        return Ok(HttpResponse::Ok().json(serde_json::json!({"success": true})));
    }
    if !body.order.contains(&body.id) {
        return Err(crate::http_error::Error::BadRequest("Moved item is not in the new order".to_string()));
    }

    let result = match client_cfg.client_type {
        DownloadClientType::Sabnzbd => {
            sabnzbd::move_item(&client_cfg.url, &client_cfg.api_key, &body.id, body.to).await
        }
        DownloadClientType::Nzbget => {
            let offset = body.to as i64 - body.from as i64;
            nzbget::move_item(&client_cfg.url, &client_cfg.username, &client_cfg.password, &body.id, offset).await
        }
        DownloadClientType::Qbittorrent => {
            qbittorrent::reorder(&client_cfg.url, &body.order).await
        }
        DownloadClientType::Transmission => {
            transmission::reorder(&client_cfg.url, &client_cfg.username, &client_cfg.password, &body.order).await
        }
    };

    result.map_err(|e| {
        let msg = crate::http_error::scrub_secrets(&e.to_string());
        log::warn!("Failed to reorder queue on {}: {}", client_cfg.name, msg);
        crate::http_error::Error::UpstreamError(msg)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({"success": true})))
}

#[get("/status")]
async fn get_status(
    config: web::Data<SharedConfig>,
) -> Result<impl Responder> {
    let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
    let active_count: usize = cfg.download_clients.iter().filter(|c| c.enabled).count() + cfg.usenet.enabled as usize;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "configured_clients": active_count
    })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/downloads")
            .service(get_downloads)
            .service(get_status)
            .service(pause_resume_downloads)
            .service(reorder_queue)
            .configure(settings::configure),
    );
}
