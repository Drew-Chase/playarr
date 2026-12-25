use super::{ClientDownloads, DownloadHistoryItem, DownloadItem};

async fn send_rpc(url: &str, username: &str, password: &str, body: &serde_json::Value) -> color_eyre::eyre::Result<()> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    let api_url = format!("{}/transmission/rpc", url.trim_end_matches('/'));

    let mut req = client.post(&api_url).json(body);
    if !username.is_empty() {
        req = req.basic_auth(username, Some(password));
    }

    let resp = req.send().await?;
    if resp.status().as_u16() == 409 {
        let session_id = resp.headers()
            .get("X-Transmission-Session-Id")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let mut retry = client.post(&api_url)
            .header("X-Transmission-Session-Id", &session_id)
            .json(body);
        if !username.is_empty() {
            retry = retry.basic_auth(username, Some(password));
        }
        retry.send().await?;
    }
    Ok(())
}

pub async fn pause_queue(url: &str, username: &str, password: &str) -> color_eyre::eyre::Result<()> {
    let body = serde_json::json!({"method": "torrent-stop", "arguments": {}});
    send_rpc(url, username, password, &body).await
}

pub async fn resume_queue(url: &str, username: &str, password: &str) -> color_eyre::eyre::Result<()> {
    let body = serde_json::json!({"method": "torrent-start", "arguments": {}});
    send_rpc(url, username, password, &body).await
}

pub async fn fetch_downloads(url: &str, username: &str, password: &str) -> color_eyre::eyre::Result<ClientDownloads> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;

    let api_url = format!("{}/transmission/rpc", url.trim_end_matches('/'));

    let body = serde_json::json!({
        "method": "torrent-get",
        "arguments": {
            "fields": ["id", "queuePosition", "name", "totalSize", "percentDone", "rateDownload", "eta", "status", "sizeWhenDone", "downloadedEver", "doneDate"]
        }
    });

    let mut req = client.post(&api_url).json(&body);
    if !username.is_empty() {
        req = req.basic_auth(username, Some(password));
    }

    let resp = req.send().await?;

    // Handle 409 Conflict (need session ID)
    if resp.status().as_u16() == 409 {
        let session_id = resp
            .headers()
            .get("X-Transmission-Session-Id")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();

        let mut retry = client
            .post(&api_url)
            .header("X-Transmission-Session-Id", &session_id)
            .json(&body);

        if !username.is_empty() {
            retry = retry.basic_auth(username, Some(password));
        }

        let resp: serde_json::Value = retry.send().await?.json().await?;
        return parse_transmission_response(&resp);
    }

    let json: serde_json::Value = resp.json().await?;
    parse_transmission_response(&json)
}

fn parse_transmission_response(resp: &serde_json::Value) -> color_eyre::eyre::Result<ClientDownloads> {
    let mut queue = Vec::new();
    let mut history = Vec::new();

    // An empty list would look like everything had finished
    if !resp["arguments"]["torrents"].is_array() {
        color_eyre::eyre::bail!("Transmission: {}", resp["result"].as_str().unwrap_or("unexpected answer"));
    }
    if let Some(torrents) = resp["arguments"]["torrents"].as_array() {
        for t in torrents {
            let total_size = t["sizeWhenDone"].as_u64().unwrap_or(0);
            let downloaded = t["downloadedEver"].as_u64().unwrap_or(0);
            let progress = t["percentDone"].as_f64().unwrap_or(0.0) * 100.0;
            let speed = t["rateDownload"].as_u64().unwrap_or(0);

            // Transmission status codes: 0=stopped, 1=check_wait, 2=checking,
            // 3=download_wait, 4=downloading, 5=seed_wait, 6=seeding
            let status_code = t["status"].as_u64().unwrap_or(0);

            // Completed torrents (stopped with 100% or seeding) go to history
            if (status_code == 0 && progress >= 100.0) || status_code == 5 || status_code == 6 {
                let done_date = t["doneDate"].as_i64().and_then(|ts| {
                    if ts > 0 {
                        chrono::DateTime::from_timestamp(ts, 0)
                            .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
                    } else {
                        None
                    }
                });

                let status = match status_code {
                    5 | 6 => "seeding",
                    _ => "completed",
                };

                history.push(DownloadHistoryItem {
                    name: t["name"].as_str().unwrap_or("Unknown").to_string(),
                    status: status.to_string(),
                    size: total_size,
                    completed_at: done_date,
                    client_name: String::new(),
                    client_type: "transmission".to_string(),
                });
            } else {
                let eta_secs = t["eta"].as_i64().unwrap_or(-1);
                let eta = if eta_secs > 0 {
                    let h = eta_secs / 3600;
                    let m = (eta_secs % 3600) / 60;
                    let s = eta_secs % 60;
                    Some(format!("{:02}:{:02}:{:02}", h, m, s))
                } else {
                    None
                };

                let status = match status_code {
                    0 => "paused",
                    1 | 3 => "queued",
                    2 => "checking",
                    4 => "downloading",
                    _ => "unknown",
                };

                queue.push((t["queuePosition"].as_i64().unwrap_or(i64::MAX), DownloadItem {
                    id: t["id"].as_i64().map(|n| n.to_string()).unwrap_or_default(),
                    name: t["name"].as_str().unwrap_or("Unknown").to_string(),
                    progress,
                    speed,
                    eta,
                    status: status.to_string(),
                    size: total_size,
                    downloaded,
                    client_name: String::new(),
                    client_type: "transmission".to_string(),
                }));
            }
        }
    }

    // Show the queue in Transmission's own order
    queue.sort_by_key(|(pos, _)| *pos);
    let queue: Vec<DownloadItem> = queue.into_iter().map(|(_, item)| item).collect();

    let paused = !queue.is_empty() && queue.iter().all(|i| i.status == "paused");
    Ok(ClientDownloads { paused, queue, history })
}

/// Send an RPC call (handling the session-id handshake) and return the JSON body.
async fn rpc_json(url: &str, username: &str, password: &str, body: &serde_json::Value) -> color_eyre::eyre::Result<serde_json::Value> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;
    let api_url = format!("{}/transmission/rpc", url.trim_end_matches('/'));
    let build = |session: Option<&str>| {
        let mut req = client.post(&api_url).json(body);
        if let Some(id) = session {
            req = req.header("X-Transmission-Session-Id", id);
        }
        if !username.is_empty() {
            req = req.basic_auth(username, Some(password));
        }
        req
    };
    let resp = build(None).send().await?;
    let resp = if resp.status().as_u16() == 409 {
        let session_id = resp.headers()
            .get("X-Transmission-Session-Id")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        build(Some(&session_id)).send().await?
    } else {
        resp
    };
    Ok(resp.json().await?)
}

/// Apply a full queue order: take the queue positions these torrents already
/// occupy and hand them out again in the new order.
pub async fn reorder(url: &str, username: &str, password: &str, ids_in_order: &[String]) -> color_eyre::eyre::Result<()> {
    let ids: Vec<i64> = ids_in_order.iter().filter_map(|s| s.parse().ok()).collect();
    if ids.len() != ids_in_order.len() {
        color_eyre::eyre::bail!("Invalid Transmission id");
    }
    let current = rpc_json(url, username, password, &serde_json::json!({
        "method": "torrent-get",
        "arguments": {"ids": ids, "fields": ["id", "queuePosition"]},
    })).await?;
    let mut positions: Vec<i64> = current["arguments"]["torrents"]
        .as_array()
        .map(|ts| ts.iter().filter_map(|t| t["queuePosition"].as_i64()).collect())
        .unwrap_or_default();
    if positions.len() != ids.len() {
        color_eyre::eyre::bail!("Some torrents are no longer in Transmission");
    }
    positions.sort_unstable();
    for (id, position) in ids.iter().zip(positions) {
        rpc_json(url, username, password, &serde_json::json!({
            "method": "torrent-set",
            "arguments": {"ids": [id], "queuePosition": position},
        })).await?;
    }
    Ok(())
}
