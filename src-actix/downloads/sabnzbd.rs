use super::{ClientDownloads, DownloadHistoryItem, DownloadItem};

pub async fn pause_queue(url: &str, api_key: &str) -> color_eyre::eyre::Result<()> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    let api_url = format!("{}/api?mode=pause&apikey={}", url.trim_end_matches('/'), api_key);
    client.get(&api_url).send().await.map_err(reqwest::Error::without_url)?;
    Ok(())
}

pub async fn resume_queue(url: &str, api_key: &str) -> color_eyre::eyre::Result<()> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    let api_url = format!("{}/api?mode=resume&apikey={}", url.trim_end_matches('/'), api_key);
    client.get(&api_url).send().await.map_err(reqwest::Error::without_url)?;
    Ok(())
}

/// Move a queue item to an absolute position (0 = top).
pub async fn move_item(url: &str, api_key: &str, nzo_id: &str, position: usize) -> color_eyre::eyre::Result<()> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    let api_url = format!("{}/api", url.trim_end_matches('/'));
    let resp = client
        .get(&api_url)
        .query(&[
            ("mode", "switch"),
            ("value", nzo_id),
            ("value2", &position.to_string()),
            ("output", "json"),
            ("apikey", api_key),
        ])
        .send()
        .await
        .map_err(reqwest::Error::without_url)?;
    if !resp.status().is_success() {
        color_eyre::eyre::bail!("SABnzbd returned {}", resp.status());
    }
    Ok(())
}

pub async fn fetch_downloads(url: &str, api_key: &str) -> color_eyre::eyre::Result<ClientDownloads> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;

    let base = url.trim_end_matches('/');

    // Fetch queue and history in parallel
    let queue_url = format!("{}/api?mode=queue&output=json&apikey={}", base, api_key);
    let history_url = format!("{}/api?mode=history&output=json&limit=50&apikey={}", base, api_key);

    let (queue_resp, history_resp) = tokio::join!(
        client.get(&queue_url).send(),
        client.get(&history_url).send(),
    );

    // Parse queue
    let mut queue = Vec::new();
    let (json, slots) = slots(queue_resp, "queue").await?;
    let paused = json["paused"].as_bool().unwrap_or(false);
    let speed_str = json["kbpersec"].as_str().unwrap_or("0");
    // Of all of SABnzbd, which downloads one job at a time
    let mut speed = (speed_str.parse::<f64>().unwrap_or(0.0) * 1024.0) as u64;

    for slot in slots {
        let mb_left = slot["mbleft"].as_str().unwrap_or("0").parse::<f64>().unwrap_or(0.0);
        let mb_total = slot["mb"].as_str().unwrap_or("0").parse::<f64>().unwrap_or(0.0);
        let progress = if mb_total > 0.0 {
            ((mb_total - mb_left) / mb_total) * 100.0
        } else {
            0.0
        };
        let status = slot["status"].as_str().unwrap_or("unknown").to_lowercase();

        queue.push(DownloadItem {
            id: slot["nzo_id"].as_str().unwrap_or_default().to_string(),
            name: slot["filename"].as_str().unwrap_or("Unknown").to_string(),
            progress,
            speed: if status == "downloading" { std::mem::take(&mut speed) } else { 0 },
            eta: slot["timeleft"].as_str().map(String::from),
            status,
            size: (mb_total * 1024.0 * 1024.0) as u64,
            downloaded: ((mb_total - mb_left) * 1024.0 * 1024.0) as u64,
            client_name: String::new(),
            client_type: "sabnzbd".to_string(),
        });
    }

    // Parse history
    let mut history = Vec::new();
    let (_, slots) = self::slots(history_resp, "history").await?;
    for slot in slots {
        let bytes = slot["bytes"].as_u64().unwrap_or(0);
        let status_raw = slot["status"].as_str().unwrap_or("unknown");
        let status = match status_raw {
            "Completed" => "completed",
            "Failed" => "failed",
            "Extracting" => "extracting",
            "Repairing" => "repairing",
            "Verifying" => "verifying",
            "Moving" => "moving",
            s => s,
        };

        let completed_at = slot["completed"].as_u64().map(|ts| {
            chrono::DateTime::from_timestamp(ts as i64, 0)
                .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
                .unwrap_or_default()
        });

        history.push(DownloadHistoryItem {
            name: slot["name"].as_str().unwrap_or("Unknown").to_string(),
            status: status.to_lowercase(),
            size: bytes,
            completed_at,
            client_name: String::new(),
            client_type: "sabnzbd".to_string(),
        });
    }

    Ok(ClientDownloads { paused, queue, history })
}

/// The `queue` or `history` part of an answer, and its slots. Anything else is
/// an error: an empty list would look like everything had finished.
async fn slots(
    resp: reqwest::Result<reqwest::Response>,
    part: &str,
) -> color_eyre::eyre::Result<(serde_json::Value, Vec<serde_json::Value>)> {
    let mut json: serde_json::Value = resp
        .and_then(reqwest::Response::error_for_status)
        .map_err(reqwest::Error::without_url)?
        .json()
        .await
        .map_err(reqwest::Error::without_url)?;
    match json[part]["slots"].take() {
        serde_json::Value::Array(slots) => Ok((json[part].take(), slots)),
        _ => color_eyre::eyre::bail!("SABnzbd: {}", json["error"].as_str().unwrap_or("unexpected answer")),
    }
}
