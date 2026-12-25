//! Background watcher that tells Sonarr/Radarr to import finished downloads
//! as soon as they leave a download client's queue, instead of waiting for
//! their own ~60 second poll.

use std::collections::HashSet;
use std::time::{Duration, Instant};

use actix_web::web;

use super::{DownloadStatus, fetch_all};
use crate::config::SharedConfig;
use crate::http_error::scrub_secrets;
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;

/// How often to check whether Sonarr/Radarr have anything in their queue.
const IDLE_INTERVAL: Duration = Duration::from_secs(30);
/// How often to poll the download clients while an arr has queued work.
const ACTIVE_INTERVAL: Duration = Duration::from_secs(3);
/// Minimum gap between two refresh commands.
const TRIGGER_DEBOUNCE: Duration = Duration::from_secs(5);

const REFRESH_COMMAND: &str = "RefreshMonitoredDownloads";

/// Returns whether the arr's queue has any records, or `None` on error.
async fn queue_has_items(request: reqwest::RequestBuilder) -> Option<bool> {
    let response = request.send().await.ok()?.error_for_status().ok()?;
    let body: serde_json::Value = response.json().await.ok()?;
    Some(body["totalRecords"].as_u64().unwrap_or(0) > 0)
}

/// Which arrs are configured, and whether any of them has queued work.
async fn arr_status(
    config: &SharedConfig,
    sonarr: &SonarrClient,
    radarr: &RadarrClient,
) -> (bool, bool, bool) {
    let (sonarr_on, radarr_on) = match config.read() {
        Ok(cfg) => (!cfg.sonarr.url.is_empty(), !cfg.radarr.url.is_empty()),
        Err(_) => (false, false),
    };

    let mut busy = false;
    if sonarr_on {
        busy |= queue_has_items(sonarr.get("/queue?pageSize=1")).await.unwrap_or(false);
    }
    if radarr_on {
        busy |= queue_has_items(radarr.get("/queue?pageSize=1")).await.unwrap_or(false);
    }
    (busy, sonarr_on, radarr_on)
}

async fn request_refresh(sonarr: &SonarrClient, radarr: &RadarrClient, sonarr_on: bool, radarr_on: bool) {
    if sonarr_on && let Err(e) = sonarr.command(REFRESH_COMMAND).await {
        log::warn!("Sonarr refresh command failed: {}", scrub_secrets(&e.to_string()));
    }
    if radarr_on && let Err(e) = radarr.command(REFRESH_COMMAND).await {
        log::warn!("Radarr refresh command failed: {}", scrub_secrets(&e.to_string()));
    }
}

/// Client names and lowercased item names.
type Tracked = HashSet<(String, String)>;

/// Whether anything left a queue since the last time. What a client that
/// didn't answer had is still there as far as anyone knows.
fn something_finished(tracked: &mut Tracked, status: &DownloadStatus) -> bool {
    let mut current: Tracked = status
        .queue
        .iter()
        .map(|i| (i.client_name.clone(), i.name.to_lowercase()))
        .collect();
    current.extend(tracked.iter().filter(|(client, _)| status.failed.contains(client)).cloned());
    let finished = tracked.difference(&current).next().is_some();
    *tracked = current;
    finished
}

/// Runs forever. Spawn once at startup.
pub async fn run(
    config: SharedConfig,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
    usenet: web::Data<crate::usenet::Usenet>,
) {
    // Items currently in the download clients' queues.
    let mut tracked = Tracked::new();
    let mut last_refresh: Option<Instant> = None;
    let task = crate::tasks::register(
        "download-watcher",
        "Download watcher",
        "Asks Sonarr and Radarr to import a download as soon as it leaves the download client",
        false,
    );

    loop {
        let run = task.start();
        let (busy, sonarr_on, radarr_on) = arr_status(&config, &sonarr, &radarr).await;
        if !busy {
            tracked.clear();
            drop(run);
            task.wait(IDLE_INTERVAL).await;
            continue;
        }

        let clients = match config.read() {
            Ok(cfg) => cfg.download_clients.clone(),
            Err(_) => Vec::new(),
        };
        let status = fetch_all(&clients, &usenet).await;
        // Anything that was queued last tick and is gone now has finished
        // (or failed). Ask the arrs to pick it up.
        let finished = something_finished(&mut tracked, &status);

        if finished && last_refresh.is_none_or(|t| t.elapsed() >= TRIGGER_DEBOUNCE) {
            last_refresh = Some(Instant::now());
            log::info!("Download left the client queue; asking Sonarr/Radarr to refresh monitored downloads");
            task.note("A download finished; asked Sonarr and Radarr to import it");
            request_refresh(&sonarr, &radarr, sonarr_on, radarr_on).await;
        }

        drop(run);
        task.wait(ACTIVE_INTERVAL).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::downloads::DownloadItem;

    #[test]
    fn a_client_that_does_not_answer_has_not_finished_anything() {
        let status = |queue: &[&str], failed: &[&str]| DownloadStatus {
            total_speed: 0,
            queue_size: queue.len(),
            paused: false,
            queue: queue
                .iter()
                .map(|n| DownloadItem {
                    id: String::new(),
                    name: n.to_string(),
                    progress: 0.0,
                    speed: 0,
                    eta: None,
                    status: String::new(),
                    size: 0,
                    downloaded: 0,
                    client_name: "SAB".into(),
                    client_type: String::new(),
                })
                .collect(),
            history: vec![],
            failed: failed.iter().map(|n| n.to_string()).collect(),
        };
        let mut tracked = Tracked::new();
        assert!(!something_finished(&mut tracked, &status(&["A", "B"], &[])));
        assert!(!something_finished(&mut tracked, &status(&[], &["SAB"])));
        assert!(!something_finished(&mut tracked, &status(&["a", "b"], &[])));
        assert!(something_finished(&mut tracked, &status(&["a"], &["Other"])));
    }
}
