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

/// Move a queue group by `offset` places (negative = toward the top).
pub async fn move_item(url: &str, username: &str, password: &str, nzb_id: &str, offset: i64) -> color_eyre::eyre::Result<()> {
    let id: i64 = nzb_id.parse().map_err(|_| color_eyre::eyre::eyre!("Invalid NZBGet id"))?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    // editqueue(Command, Param, IDs) — the three-argument form used by NZBGet 16+
    let resp: serde_json::Value = rpc(&client, url, username, password, serde_json::json!({
        "method": "editqueue",
        "params": ["GroupMoveOffset", offset.to_string(), [id]],
    }))
        .send().await?
        .json().await?;
    if resp["result"].as_bool() != Some(true) {
        color_eyre::eyre::bail!("NZBGet rejected the move");
    }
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

    // Parse status for paused state and the speed, which is of all of NZBGet
    let status = result(status_resp).await?;
    let paused = status["DownloadPaused"].as_bool().unwrap_or(false);
    let mut speed = status["DownloadRate"].as_f64().unwrap_or(0.0) as u64;

    // Parse queue
    let mut queue = Vec::new();
    let groups = list(queue_resp).await?;
    for group in &groups {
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
            id: group["NZBID"].as_i64().map(|n| n.to_string()).unwrap_or_default(),
            name: group["NZBName"].as_str().unwrap_or("Unknown").to_string(),
            progress,
            speed: if status == "downloading" { std::mem::take(&mut speed) } else { 0 },
            eta: None,
            status: status.to_string(),
            size: (file_size * 1024.0 * 1024.0) as u64,
            downloaded: (downloaded * 1024.0 * 1024.0) as u64,
            client_name: String::new(),
            client_type: "nzbget".to_string(),
        });
    }

    // Parse history
    let mut history = Vec::new();
    let items = list(history_resp).await?;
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

    Ok(ClientDownloads { paused, queue, history })
}

/// What a call returned.
async fn result(resp: reqwest::Result<reqwest::Response>) -> color_eyre::eyre::Result<serde_json::Value> {
    let mut json: serde_json::Value = resp?.error_for_status()?.json().await?;
    if json["result"].is_null() {
        color_eyre::eyre::bail!("NZBGet: {}", json["error"]["message"].as_str().unwrap_or("unexpected answer"));
    }
    Ok(json["result"].take())
}

/// A call's list. Anything else is an error: an empty list would look like
/// everything had finished.
async fn list(resp: reqwest::Result<reqwest::Response>) -> color_eyre::eyre::Result<Vec<serde_json::Value>> {
    match result(resp).await? {
        serde_json::Value::Array(items) => Ok(items),
        _ => color_eyre::eyre::bail!("NZBGet: unexpected answer"),
    }
}
