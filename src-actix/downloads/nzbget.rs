use super::{ClientDownloads, DownloadHistoryItem, DownloadItem};

/// Build a JSON-RPC request, sending credentials as HTTP basic auth. (They
/// used to be spliced into the URL, which produced an invalid port and leaked
/// the password into error messages.)
fn rpc(
    client: &reqwest::Client,
    url: &str,
    username: &str,
    password: &str,
    body: serde_json::Value,
) -> reqwest::RequestBuilder {
    let req = client
        .post(format!("{}/jsonrpc", url.trim_end_matches('/')))
        .json(&body);
    if username.is_empty() {
        req
    } else {
        req.basic_auth(username, Some(password))
    }
}

pub async fn pause_queue(url: &str, username: &str, password: &str) -> color_eyre::eyre::Result<()> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    rpc(&client, url, username, password, serde_json::json!({"method": "pausedownload", "params": []}))
        .send().await?;
    Ok(())
}

pub async fn resume_queue(url: &str, username: &str, password: &str) -> color_eyre::eyre::Result<()> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    rpc(&client, url, username, password, serde_json::json!({"method": "resumedownload", "params": []}))
        .send().await?;
    Ok(())
}

pub async fn fetch_downloads(url: &str, username: &str, password: &str) -> color_eyre::eyre::Result<ClientDownloads> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;

    // Fetch queue, history, and status in parallel
    let queue_req = rpc(&client, url, username, password, serde_json::json!({"method": "listgroups", "params": []}))
        .send();
    let history_req = rpc(&client, url, username, password, serde_json::json!({"method": "history", "params": [false]}))
        .send();
    let status_req = rpc(&client, url, username, password, serde_json::json!({"method": "status", "params": []}))
        .send();

    let (queue_resp, history_resp, status_resp) = tokio::join!(queue_req, history_req, status_req);

    // Parse queue
    let mut queue = Vec::new();
    if let Ok(resp) = queue_resp
        && let Ok(json) = resp.json::<serde_json::Value>().await
            && let Some(groups) = json["result"].as_array() {
                for group in groups {
                    let file_size = group["FileSizeMB"].as_f64().unwrap_or(0.0);
                    let remaining = group["RemainingSizeMB"].as_f64().unwrap_or(0.0);
                    let downloaded = file_size - remaining;
                    let progress = if file_size > 0.0 {
                        (downloaded / file_size) * 100.0
                    } else {
                        0.0
                    };

                    let status = match group["Status"].as_str().unwrap_or("") {
                        "DOWNLOADING" => "downloading",
                        "PAUSED" => "paused",
                        "QUEUED" => "queued",
                        "UNPACKING" => "extracting",
                        s => s,
                    };

                    queue.push(DownloadItem {
                        name: group["NZBName"].as_str().unwrap_or("Unknown").to_string(),
                        progress,
                        speed: (group["DownloadRate"].as_f64().unwrap_or(0.0)) as u64,
                        eta: None,
                        status: status.to_string(),
                        size: (file_size * 1024.0 * 1024.0) as u64,
                        downloaded: (downloaded * 1024.0 * 1024.0) as u64,
                        client_name: String::new(),
                        client_type: "nzbget".to_string(),
                    });
                }
            }

    // Parse history
    let mut history = Vec::new();
    if let Ok(resp) = history_resp
        && let Ok(json) = resp.json::<serde_json::Value>().await
            && let Some(items) = json["result"].as_array() {
                for item in items.iter().take(50) {
                    let file_size = item["FileSizeMB"].as_f64().unwrap_or(0.0);
                    let status = match item["Status"].as_str().unwrap_or("") {
                        "SUCCESS" | "SUCCESS/ALL" | "SUCCESS/UNPACK" => "completed",
                        "FAILURE" | "FAILURE/UNPACK" | "FAILURE/HEALTH" => "failed",
                        s => s,
                    };

                    let completed_at = item["HistoryTime"].as_u64().map(|ts| {
                        chrono::DateTime::from_timestamp(ts as i64, 0)
                            .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
                            .unwrap_or_default()
                    });

                    history.push(DownloadHistoryItem {
                        name: item["NZBName"].as_str().unwrap_or("Unknown").to_string(),
                        status: status.to_lowercase(),
                        size: (file_size * 1024.0 * 1024.0) as u64,
                        completed_at,
                        client_name: String::new(),
                        client_type: "nzbget".to_string(),
                    });
                }
            }

    // Parse status for paused state
    let mut paused = false;
    if let Ok(resp) = status_resp
        && let Ok(json) = resp.json::<serde_json::Value>().await {
            paused = json["result"]["DownloadPaused"].as_bool().unwrap_or(false);
        }

    Ok(ClientDownloads { paused, queue, history })
}
