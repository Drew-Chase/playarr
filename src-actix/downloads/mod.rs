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
    /// Names of the clients that didn't answer, so what they had isn't taken
    /// for finished.
    #[serde(skip)]
    pub failed: Vec<String>,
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
        DownloadClientType::Qbittorrent => qbittorrent::fetch_downloads(c).await,
        DownloadClientType::Transmission => transmission::fetch_downloads(&c.url, &c.username, &c.password).await,
    }
}

/// Queries every enabled download client, and Playarr's own downloader when
/// it is turned on, and merges their queues and history.
/// Shared by the HTTP endpoint and the background import watcher.
pub async fn fetch_all(clients: &[crate::config::models::DownloadClientConfig], usenet: &Usenet) -> DownloadStatus {
    let mut all_queue: Vec<DownloadItem> = Vec::new();
    let mut all_history: Vec<DownloadHistoryItem> = Vec::new();
    let mut failed: Vec<String> = Vec::new();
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

    let enabled: Vec<_> = clients.iter().filter(|c| c.enabled).collect();
    let answers = futures_util::future::join_all(enabled.iter().map(|c| fetch_client(c))).await;
    for (client_cfg, answer) in enabled.into_iter().zip(answers) {
        match answer {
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
                failed.push(client_cfg.name.clone());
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
        failed,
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
                qbittorrent::pause_queue(client_cfg).await
            }
            (DownloadClientType::Qbittorrent, "resume") => {
                qbittorrent::resume_queue(client_cfg).await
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
            qbittorrent::reorder(&client_cfg, &body.order).await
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::models::DownloadClientConfig;
    use serde_json::{Value, json};
    use wiremock::matchers::{body_partial_json, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn config(client_type: DownloadClientType, url: String) -> DownloadClientConfig {
        DownloadClientConfig {
            name: "it".into(),
            client_type,
            url,
            api_key: "k3y".into(),
            username: "u".into(),
            password: "p".into(),
            enabled: true,
        }
    }

    #[actix_web::test]
    async fn a_client_that_is_down_or_refuses_is_an_error() {
        use DownloadClientType::*;
        let refusing = MockServer::start().await;
        // SABnzbd's answer to a wrong key
        Mock::given(wiremock::matchers::any())
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "status": false, "error": "API Key Incorrect" })))
            .mount(&refusing)
            .await;
        for kind in [Sabnzbd, Nzbget, Qbittorrent, Transmission] {
            for url in [refusing.uri(), "http://127.0.0.1:1".to_string()] {
                let e = fetch_client(&config(kind.clone(), url)).await.err();
                let e = format!("{:?}", e.expect("an error"));
                assert!(!e.contains("k3y"), "{e}");
            }
        }
        let h = crate::usenet::tests::harness(vec![], |c| c.enabled = false).await;
        let status = fetch_all(&[config(Sabnzbd, refusing.uri())], &h.usenet).await;
        assert_eq!(status.failed, ["it"]);
    }

    #[actix_web::test]
    async fn the_speed_belongs_to_the_download_that_runs() {
        let sab = MockServer::start().await;
        let slot = |status: &str| json!({ "filename": status, "status": status, "mb": "10", "mbleft": "5" });
        Mock::given(query_param("mode", "queue"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "queue": {
                "kbpersec": "2.00", "slots": [slot("Paused"), slot("Downloading"), slot("Queued")]
            } })))
            .mount(&sab)
            .await;
        Mock::given(query_param("mode", "history"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "history": { "slots": [] } })))
            .mount(&sab)
            .await;
        let nzbget = MockServer::start().await;
        let group = |status: &str| json!({ "NZBID": 1, "NZBName": status, "Status": status });
        for (call, result) in [
            ("listgroups", json!([group("DOWNLOADING"), group("QUEUED")])),
            ("history", json!([])),
            ("status", json!({ "DownloadPaused": false, "DownloadRate": 2048 })),
        ] {
            let answer: Value = json!({ "result": result });
            Mock::given(body_partial_json(json!({ "method": call })))
                .respond_with(ResponseTemplate::new(200).set_body_json(answer))
                .mount(&nzbget)
                .await;
        }
        for (kind, server, expected) in [
            (DownloadClientType::Sabnzbd, &sab, vec![0, 2048, 0]),
            (DownloadClientType::Nzbget, &nzbget, vec![2048, 0]),
        ] {
            let found = fetch_client(&config(kind, server.uri())).await.unwrap();
            let speeds: Vec<u64> = found.queue.iter().map(|i| i.speed).collect();
            assert_eq!(speeds, expected);
        }
    }
}
