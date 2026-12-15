//! Playarr's own Usenet downloader as one more client in the downloads list.

use super::{ClientDownloads, DownloadHistoryItem, DownloadItem};
use crate::usenet::Usenet;

/// The client name the built-in downloader appears under.
pub const CLIENT_NAME: &str = "Playarr";
pub const CLIENT_TYPE: &str = "playarr";

fn eta(secs: u64) -> String {
    format!("{}:{:02}:{:02}", secs / 3600, secs / 60 % 60, secs % 60)
}

/// The downloader's queue and recent history, when it is turned on.
pub async fn fetch_downloads(usenet: &Usenet) -> Option<ClientDownloads> {
    if !usenet.usenet_config().enabled {
        return None;
    }
    let (paused, jobs) = usenet.queue_list().ok()?;
    let queue = jobs
        .into_iter()
        .map(|j| DownloadItem {
            id: j.id,
            name: j.name,
            progress: j.progress,
            speed: j.speed,
            eta: j.eta.map(eta),
            status: serde_json::to_value(j.status)
                .ok()
                .and_then(|v| v.as_str().map(String::from))
                .unwrap_or_default(),
            size: j.size,
            downloaded: j.downloaded,
            client_name: CLIENT_NAME.into(),
            client_type: CLIENT_TYPE.into(),
        })
        .collect();
    let history = match usenet.history(None, None, false, 0, 50).await {
        Ok((items, _)) => items
            .into_iter()
            .map(|h| DownloadHistoryItem {
                name: h.name,
                status: serde_json::to_value(h.status)
                    .ok()
                    .and_then(|v| v.as_str().map(String::from))
                    .unwrap_or_default(),
                size: h.size.max(0) as u64,
                completed_at: h
                    .completed_at
                    .and_then(|t| chrono::DateTime::from_timestamp(t, 0))
                    .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string()),
                client_name: CLIENT_NAME.into(),
                client_type: CLIENT_TYPE.into(),
            })
            .collect(),
        Err(e) => {
            log::warn!("Reading the downloader history failed: {e}");
            Vec::new()
        }
    };
    Some(ClientDownloads {
        paused,
        queue,
        history,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn eta_format() {
        assert_eq!(super::eta(3725), "1:02:05");
        assert_eq!(super::eta(59), "0:00:59");
    }
}
