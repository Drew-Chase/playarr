//! qBittorrent's web API (version 2, of qBittorrent 4.1 and newer).

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use reqwest::{Client, RequestBuilder, Response};

use super::{ClientDownloads, DownloadHistoryItem, DownloadItem};
use crate::config::models::DownloadClientConfig;

/// How a sign-in went.
#[derive(Clone)]
enum Session {
    /// The cookie to send, as `name=value`.
    Cookie(String),
    /// Refused, with the reason. Not tried again for a while: qBittorrent bans
    /// an address after a few wrong passwords.
    Refused(Instant, String),
}

const RETRY_REFUSED: Duration = Duration::from_secs(600);

/// Sessions by address, username and password.
static SESSIONS: LazyLock<DashMap<[String; 3], Session>> = LazyLock::new(DashMap::new);

fn http() -> reqwest::Result<Client> {
    Client::builder().timeout(Duration::from_secs(10)).build()
}

/// Send a request, signing in first when qBittorrent asks for it. It doesn't
/// where it is set to trust Playarr's address. `request` gets the web UI's
/// address without a slash at the end.
pub(crate) async fn send(
    c: &DownloadClientConfig,
    request: impl Fn(&Client, &str) -> RequestBuilder,
) -> color_eyre::eyre::Result<Response> {
    let client = http()?;
    let base = c.url.trim_end_matches('/');
    let key = [base.to_string(), c.username.clone(), c.password.clone()];
    let attempt = |cookie: Option<String>| {
        let req = request(&client, base);
        match cookie {
            Some(cookie) => req.header(reqwest::header::COOKIE, cookie),
            None => req,
        }
        .send()
    };
    let known = SESSIONS.get(&key).map(|s| s.clone());
    let cookie = match &known {
        Some(Session::Cookie(cookie)) => Some(cookie.clone()),
        _ => None,
    };
    let resp = attempt(cookie).await?;
    if !matches!(resp.status().as_u16(), 401 | 403) {
        return Ok(resp);
    }
    if c.username.is_empty() && c.password.is_empty() {
        color_eyre::eyre::bail!("qBittorrent needs a username and password");
    }
    if let Some(Session::Refused(at, why)) = known
        && at.elapsed() < RETRY_REFUSED
    {
        color_eyre::eyre::bail!("{why}");
    }
    let cookie = match log_in(&client, base, c).await? {
        Ok(cookie) => cookie,
        Err(why) => {
            SESSIONS.insert(key, Session::Refused(Instant::now(), why.clone()));
            color_eyre::eyre::bail!("{why}");
        }
    };
    SESSIONS.insert(key, Session::Cookie(cookie.clone()));
    Ok(attempt(Some(cookie)).await?)
}

/// Sign in for the session cookie, or say why it was refused.
async fn log_in(client: &Client, base: &str, c: &DownloadClientConfig) -> reqwest::Result<Result<String, String>> {
    let resp = client
        .post(format!("{base}/api/v2/auth/login"))
        // Checked against its own address, to keep other sites out
        .header(reqwest::header::REFERER, base)
        .form(&[("username", &c.username), ("password", &c.password)])
        .send()
        .await?;
    let status = resp.status();
    // "SID=…", under other names in newer versions
    let cookie = resp
        .headers()
        .get(reqwest::header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .map(|v| v.trim().to_string());
    Ok(match (status.as_u16(), cookie) {
        // A wrong password is answered with 200 and "Fails."
        (200..=299, Some(cookie)) => Ok(cookie),
        (200..=299, None) | (401, _) => Err("qBittorrent refused the username or password".into()),
        (403, _) => Err("qBittorrent banned Playarr's address after too many failed sign-ins".into()),
        _ => return resp.error_for_status().map(|_| Err(format!("qBittorrent answered the sign-in with {status}"))),
    })
}

/// Pause or resume every torrent. qBittorrent 5 calls it stop and start, and
/// no longer knows the old names.
async fn set_running(c: &DownloadClientConfig, action: &str, old_action: &str) -> color_eyre::eyre::Result<()> {
    let post = async |action: &str| {
        send(c, |client, base| {
            client
                .post(format!("{base}/api/v2/torrents/{action}"))
                .form(&[("hashes", "all")])
        })
        .await
    };
    let mut resp = post(action).await?;
    if resp.status().as_u16() == 404 {
        resp = post(old_action).await?;
    }
    resp.error_for_status()?;
    Ok(())
}

pub async fn pause_queue(c: &DownloadClientConfig) -> color_eyre::eyre::Result<()> {
    set_running(c, "stop", "pause").await
}

pub async fn resume_queue(c: &DownloadClientConfig) -> color_eyre::eyre::Result<()> {
    set_running(c, "start", "resume").await
}

/// Apply a full queue order. qBittorrent only has relative moves, so push each
/// torrent to the top in reverse order; the first hash ends up first. Requires
/// torrent queueing to be enabled in qBittorrent (otherwise it answers 409).
pub async fn reorder(c: &DownloadClientConfig, hashes_in_order: &[String]) -> color_eyre::eyre::Result<()> {
    for hash in hashes_in_order.iter().rev() {
        let resp = send(c, |client, base| {
            client
                .post(format!("{base}/api/v2/torrents/topPrio"))
                .form(&[("hashes", hash.as_str())])
        })
        .await?;
        if resp.status().as_u16() == 409 {
            color_eyre::eyre::bail!("Torrent queueing is disabled in qBittorrent");
        }
        if !resp.status().is_success() {
            color_eyre::eyre::bail!("qBittorrent returned {}", resp.status());
        }
    }
    Ok(())
}

async fn torrents(c: &DownloadClientConfig, query: &str) -> color_eyre::eyre::Result<Vec<serde_json::Value>> {
    let resp = send(c, |client, base| client.get(format!("{base}/api/v2/torrents/info?{query}"))).await?;
    Ok(resp.error_for_status()?.json().await?)
}

pub async fn fetch_downloads(c: &DownloadClientConfig) -> color_eyre::eyre::Result<ClientDownloads> {
    // "all" (rather than "active") so queued and paused torrents show up too;
    // finished ones are skipped below. Sorted by queue priority so the list
    // matches qBittorrent's order. One after the other, to sign in only once.
    let active = torrents(c, "filter=all&sort=priority").await?;
    let completed = torrents(c, "filter=completed").await?;

    // Parse active (queue)
    let mut queue = Vec::new();
    for t in &active {
        let progress = t["progress"].as_f64().unwrap_or(0.0) * 100.0;
        // Skip completed torrents from the active list
        if progress >= 100.0 {
            continue;
        }
        let size = t["size"].as_u64().unwrap_or(0);
        let downloaded = t["downloaded"].as_u64().unwrap_or(0);
        let dlspeed = t["dlspeed"].as_u64().unwrap_or(0);
        let eta_secs = t["eta"].as_u64().unwrap_or(0);
        let eta = if eta_secs > 0 && eta_secs < 8640000 {
            let h = eta_secs / 3600;
            let m = (eta_secs % 3600) / 60;
            let s = eta_secs % 60;
            Some(format!("{:02}:{:02}:{:02}", h, m, s))
        } else {
            None
        };

        let status = match t["state"].as_str().unwrap_or("") {
            "downloading" => "downloading",
            "stalledDL" => "downloading",
            "pausedDL" | "stoppedDL" => "paused",
            "queuedDL" => "queued",
            "uploading" | "stalledUP" => "seeding",
            "checkingDL" | "checkingUP" => "checking",
            s => s,
        };

        queue.push(DownloadItem {
            id: t["hash"].as_str().unwrap_or_default().to_string(),
            name: t["name"].as_str().unwrap_or("Unknown").to_string(),
            progress,
            speed: dlspeed,
            eta,
            status: status.to_string(),
            size,
            downloaded,
            client_name: String::new(),
            client_type: "qbittorrent".to_string(),
        });
    }

    // Parse completed (history)
    let mut history = Vec::new();
    for t in completed.iter().take(50) {
        let size = t["size"].as_u64().unwrap_or(0);
        let completion_on = t["completion_on"].as_i64().and_then(|ts| {
            if ts > 0 {
                chrono::DateTime::from_timestamp(ts, 0)
                    .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
            } else {
                None
            }
        });

        let status = match t["state"].as_str().unwrap_or("") {
            "uploading" | "stalledUP" => "seeding",
            "pausedUP" | "stoppedUP" => "completed",
            _ => "completed",
        };

        history.push(DownloadHistoryItem {
            name: t["name"].as_str().unwrap_or("Unknown").to_string(),
            status: status.to_string(),
            size,
            completed_at: completion_on,
            client_name: String::new(),
            client_type: "qbittorrent".to_string(),
        });
    }

    let paused = !queue.is_empty() && queue.iter().all(|i| i.status == "paused");
    Ok(ClientDownloads { paused, queue, history })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use wiremock::matchers::{body_string, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn config(url: String, password: &str) -> DownloadClientConfig {
        DownloadClientConfig {
            name: "qBittorrent".into(),
            client_type: crate::config::models::DownloadClientType::Qbittorrent,
            url,
            api_key: String::new(),
            username: "admin".into(),
            password: password.into(),
            enabled: true,
        }
    }

    #[actix_web::test]
    async fn signs_in_once_and_keeps_the_session() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api/v2/auth/login"))
            .and(body_string("username=admin&password=p%26w"))
            .respond_with(
                ResponseTemplate::new(200)
                    .insert_header("set-cookie", "SID=abc; HttpOnly; path=/")
                    .set_body_string("Ok."),
            )
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/api/v2/torrents/info"))
            .and(header("cookie", "SID=abc"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                { "hash": "a", "name": "A", "progress": 0.5, "state": "stoppedDL" },
                { "hash": "b", "name": "B", "progress": 1, "state": "stoppedUP" },
            ])))
            .mount(&server)
            .await;
        // As qBittorrent 5: "pause" is gone
        Mock::given(path("/api/v2/torrents/stop"))
            .and(header("cookie", "SID=abc"))
            .and(body_string("hashes=all"))
            .respond_with(ResponseTemplate::new(200))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/api/v2/torrents/pause"))
            .respond_with(ResponseTemplate::new(404))
            .expect(0)
            .mount(&server)
            .await;
        Mock::given(path("/api/v2/torrents/info"))
            .respond_with(ResponseTemplate::new(403))
            .with_priority(10)
            .mount(&server)
            .await;

        let c = config(server.uri(), "p&w");
        let found = fetch_downloads(&c).await.unwrap();
        assert!(found.paused);
        assert_eq!((found.queue.len(), found.queue[0].status.as_str()), (1, "paused"));
        assert_eq!(found.history[1].status, "completed");
        pause_queue(&c).await.unwrap();
    }

    #[actix_web::test]
    async fn older_versions_are_paused_by_the_old_name() {
        let server = MockServer::start().await;
        for (name, status) in [("start", 404), ("resume", 200)] {
            Mock::given(path(format!("/api/v2/torrents/{name}")))
                .and(body_string("hashes=all"))
                .respond_with(ResponseTemplate::new(status))
                .expect(1)
                .mount(&server)
                .await;
        }
        resume_queue(&config(server.uri(), "")).await.unwrap();
    }

    #[actix_web::test]
    async fn a_wrong_password_is_an_error_and_not_tried_over_and_over() {
        let server = MockServer::start().await;
        Mock::given(path("/api/v2/auth/login"))
            .respond_with(ResponseTemplate::new(200).set_body_string("Fails."))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/api/v2/torrents/info"))
            .respond_with(ResponseTemplate::new(403))
            .mount(&server)
            .await;
        let c = config(server.uri(), "wrong");
        for _ in 0..3 {
            let e = fetch_downloads(&c).await.err().unwrap().to_string();
            assert!(e.contains("refused"), "{e}");
        }
    }
}
