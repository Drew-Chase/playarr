//! Each download client's own settings: qBittorrent's preferences,
//! Transmission's session, SABnzbd's config and NZBGet's options, shown as
//! titled sections of plain settings. Reading and changing them needs the
//! `settings.manage` permission.
//!
//! Passwords, API keys and the settings that control how Playarr reaches the
//! client (its web UI address, port and login) are left out, so a change
//! here can't lock Playarr out. A save may only touch settings that the
//! read returned, with values of the same kind.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, web};
use color_eyre::eyre::{bail, eyre};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::config::SharedConfig;
use crate::config::models::{DownloadClientConfig, DownloadClientType};
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Setting {
    pub key: String,
    pub label: String,
    /// bool, number, text or select.
    pub kind: &'static str,
    pub value: Value,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<(String, String)>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Section {
    pub title: String,
    pub settings: Vec<Setting>,
}

/// `max_active_downloads`, `peer-port` or `ArticleCache` as a label.
fn label(key: &str) -> String {
    let mut out = String::new();
    let mut prev_lower = false;
    for c in key.chars() {
        if c == '_' || c == '-' || c == '.' {
            out.push(' ');
            prev_lower = false;
            continue;
        }
        if c.is_ascii_uppercase() && prev_lower {
            out.push(' ');
        }
        prev_lower = c.is_ascii_lowercase() || c.is_ascii_digit();
        out.push(c);
    }
    let words: Vec<String> = out
        .split_whitespace()
        .enumerate()
        .map(|(i, w)| {
            let w = w.to_lowercase();
            let known = match w.as_str() {
                "dht" => "DHT",
                "pex" => "PeX",
                "lpd" => "LPD",
                "lsd" => "LSD",
                "utp" => "µTP",
                "upnp" => "UPnP",
                "rss" => "RSS",
                "ip" => "IP",
                "ssl" => "SSL",
                "url" => "URL",
                "nzb" => "NZB",
                "dir" => "folder",
                "mb" => "(MB)",
                "kb" => "(KB)",
                _ => "",
            };
            if !known.is_empty() {
                if i == 0 && known == "folder" {
                    "Folder".to_string()
                } else {
                    known.to_string()
                }
            } else if i == 0 {
                let mut c = w.chars();
                c.next()
                    .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                    .unwrap_or_default()
            } else {
                w
            }
        })
        .collect();
    words.join(" ")
}

fn setting(key: &str, value: &Value) -> Option<Setting> {
    let kind = match value {
        Value::Bool(_) => "bool",
        Value::Number(_) => "number",
        Value::String(_) => "text",
        _ => return None,
    };
    Some(Setting {
        key: key.to_string(),
        label: label(key),
        kind,
        value: value.clone(),
        options: vec![],
    })
}

fn select(mut s: Setting, options: &[(&str, &str)]) -> Setting {
    s.kind = "select";
    s.value = Value::String(match &s.value {
        Value::String(v) => v.clone(),
        other => other.to_string(),
    });
    s.options = options
        .iter()
        .map(|(v, l)| (v.to_string(), l.to_string()))
        .collect();
    s
}

/// Put settings into sections by the first rule whose prefixes match their
/// key, keeping the rules' order; the rest go in a last "Other" section.
fn group(settings: Vec<Setting>, rules: &[(&str, &[&str])]) -> Vec<Section> {
    let mut sections: Vec<Section> = rules
        .iter()
        .map(|(title, _)| Section {
            title: title.to_string(),
            settings: vec![],
        })
        .chain(std::iter::once(Section {
            title: "Other".into(),
            settings: vec![],
        }))
        .collect();
    for s in settings {
        let at = rules
            .iter()
            .position(|(_, prefixes)| prefixes.iter().any(|p| s.key.starts_with(p)))
            .unwrap_or(rules.len());
        sections[at].settings.push(s);
    }
    sections.retain(|s| !s.settings.is_empty());
    sections
}

fn hidden(key: &str, words: &[&str]) -> bool {
    let key = key.to_ascii_lowercase();
    words.iter().any(|w| key.contains(w))
}

fn http() -> color_eyre::Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()?)
}

/* qBittorrent ────────────────────────────────────────────────────────────── */

const QBIT_HIDDEN: &[&str] = &[
    "password", "web_ui", "bypass_", "api_key", "secret", "token", "ssl_key", "ssl_cert", "_auth",
];
const QBIT_GROUPS: &[(&str, &[&str])] = &[
    (
        "Downloads",
        &[
            "save_path",
            "temp_path",
            "export_dir",
            "create_subfolder",
            "start_paused",
            "auto_delete",
            "preallocate",
            "incomplete_files",
            "autorun",
            "torrent_content_layout",
            "auto_tmm",
            "torrent_changed",
            "save_path_changed",
            "category_changed",
            "mail_notification",
        ],
    ),
    (
        "Connection",
        &[
            "listen_port",
            "random_port",
            "upnp",
            "max_connec",
            "max_uploads",
            "proxy",
            "ip_filter",
            "banned",
            "bittorrent_protocol",
            "current_network",
            "current_interface",
        ],
    ),
    (
        "Speed",
        &[
            "dl_limit",
            "up_limit",
            "alt_",
            "scheduler",
            "schedule_",
            "limit_",
        ],
    ),
    (
        "BitTorrent",
        &[
            "dht",
            "pex",
            "lsd",
            "encryption",
            "anonymous_mode",
            "queueing",
            "max_active",
            "dont_count",
            "slow_torrent",
            "max_ratio",
            "max_seeding",
            "max_inactive",
            "add_trackers",
        ],
    ),
    ("RSS", &["rss_"]),
];

async fn qbit_read(c: &DownloadClientConfig) -> color_eyre::Result<Vec<Section>> {
    let prefs: Value = super::qbittorrent::send(c, |client, base| {
        client.get(format!("{base}/api/v2/app/preferences"))
    })
        .await?
        .error_for_status()?
        .json()
        .await?;
    let obj = prefs
        .as_object()
        .ok_or_else(|| eyre!("qBittorrent returned no preferences"))?;
    let list = obj
        .iter()
        .filter(|(k, _)| !hidden(k, QBIT_HIDDEN))
        .filter_map(|(k, v)| setting(k, v))
        .map(|s| match s.key.as_str() {
            "encryption" => select(
                s,
                &[
                    ("0", "Prefer encryption"),
                    ("1", "Require encryption"),
                    ("2", "Allow encryption"),
                ],
            ),
            "max_ratio_act" => select(
                s,
                &[
                    ("0", "Pause torrent"),
                    ("1", "Remove torrent"),
                    ("2", "Enable super seeding"),
                    ("3", "Remove torrent and its files"),
                ],
            ),
            _ => s,
        })
        .collect();
    Ok(group(list, QBIT_GROUPS))
}

async fn qbit_write(
    c: &DownloadClientConfig,
    changes: BTreeMap<String, Value>,
) -> color_eyre::Result<()> {
    let json = serde_json::to_string(&changes)?;
    super::qbittorrent::send(c, |client, base| {
        client
            .post(format!("{base}/api/v2/app/setPreferences"))
            .form(&[("json", &json)])
    })
    .await?
    .error_for_status()?;
    Ok(())
}

/* Transmission ───────────────────────────────────────────────────────────── */

/// The session settings Transmission lets RPC clients change.
const TRANSMISSION_WRITABLE: &[&str] = &[
    "alt-speed-down",
    "alt-speed-enabled",
    "alt-speed-time-begin",
    "alt-speed-time-day",
    "alt-speed-time-enabled",
    "alt-speed-time-end",
    "alt-speed-up",
    "blocklist-enabled",
    "blocklist-url",
    "cache-size-mb",
    "dht-enabled",
    "download-dir",
    "download-queue-enabled",
    "download-queue-size",
    "encryption",
    "idle-seeding-limit",
    "idle-seeding-limit-enabled",
    "incomplete-dir",
    "incomplete-dir-enabled",
    "lpd-enabled",
    "peer-limit-global",
    "peer-limit-per-torrent",
    "peer-port",
    "peer-port-random-on-start",
    "pex-enabled",
    "port-forwarding-enabled",
    "queue-stalled-enabled",
    "queue-stalled-minutes",
    "rename-partial-files",
    "script-torrent-done-enabled",
    "script-torrent-done-filename",
    "seed-queue-enabled",
    "seed-queue-size",
    "seedRatioLimit",
    "seedRatioLimited",
    "speed-limit-down",
    "speed-limit-down-enabled",
    "speed-limit-up",
    "speed-limit-up-enabled",
    "start-added-torrents",
    "trash-original-torrent-files",
    "utp-enabled",
];
const TRANSMISSION_GROUPS: &[(&str, &[&str])] = &[
    (
        "Downloads",
        &[
            "download-dir",
            "incomplete-dir",
            "rename-partial",
            "start-added",
            "trash-original",
            "script-torrent",
            "cache-size",
        ],
    ),
    ("Speed", &["speed-limit", "alt-speed"]),
    (
        "Queue and seeding",
        &[
            "download-queue",
            "seed-queue",
            "queue-stalled",
            "seedRatio",
            "idle-seeding",
        ],
    ),
    (
        "Network",
        &[
            "peer-",
            "port-forwarding",
            "dht",
            "pex",
            "lpd",
            "utp",
            "encryption",
            "blocklist",
        ],
    ),
];

async fn transmission_rpc(c: &DownloadClientConfig, body: Value) -> color_eyre::Result<Value> {
    let client = http()?;
    let url = format!("{}/transmission/rpc", c.url.trim_end_matches('/'));
    let send = |session: Option<String>| {
        let mut req = client.post(&url).json(&body);
        if let Some(id) = session {
            req = req.header("X-Transmission-Session-Id", id);
        }
        if !c.username.is_empty() {
            req = req.basic_auth(&c.username, Some(&c.password));
        }
        req.send()
    };
    let mut resp = send(None).await?;
    if resp.status().as_u16() == 409 {
        let id = resp
            .headers()
            .get("X-Transmission-Session-Id")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        resp = send(id).await?;
    }
    let reply: Value = resp.error_for_status()?.json().await?;
    if reply["result"] != "success" {
        bail!(
            "Transmission: {}",
            reply["result"].as_str().unwrap_or("request failed")
        );
    }
    Ok(reply["arguments"].clone())
}

async fn transmission_read(c: &DownloadClientConfig) -> color_eyre::Result<Vec<Section>> {
    let args = transmission_rpc(c, json!({"method": "session-get"})).await?;
    let list = TRANSMISSION_WRITABLE
        .iter()
        .filter_map(|k| setting(k, args.get(*k)?))
        .map(|s| match s.key.as_str() {
            "encryption" => select(
                s,
                &[
                    ("required", "Require encryption"),
                    ("preferred", "Prefer encryption"),
                    ("tolerated", "Allow encryption"),
                ],
            ),
            _ => s,
        })
        .collect();
    Ok(group(list, TRANSMISSION_GROUPS))
}

async fn transmission_write(
    c: &DownloadClientConfig,
    changes: BTreeMap<String, Value>,
) -> color_eyre::Result<()> {
    transmission_rpc(c, json!({"method": "session-set", "arguments": changes})).await?;
    Ok(())
}

/* SABnzbd ────────────────────────────────────────────────────────────────── */

const SAB_HIDDEN: &[&str] = &[
    "api_key",
    "nzb_key",
    "password",
    "username",
    "email_pwd",
    "email_account",
    "https",
    "host",
    "port",
    "url_base",
    "local_ranges",
    "inet_exposure",
    "socks5",
    "ssl_ciphers",
];
/// Integer settings that are counts or sizes, not on/off switches.
const SAB_NUMERIC: &[&str] = &[
    "limit",
    "max",
    "min",
    "size",
    "speed",
    "port",
    "days",
    "timeout",
    "retries",
    "sleep",
    "count",
    "depth",
    "interval",
    "wait",
    "delay",
    "priority",
    "tries",
    "age",
    "threads",
    "lines",
    "cache",
    "score",
    "num",
    "rating",
    "pp",
    "retention",
    "connections",
    "level",
    "percent",
];
const SAB_SERVER_FIELDS: &[&str] = &[
    "displayname",
    "enable",
    "connections",
    "priority",
    "retention",
    "timeout",
    "ssl",
    "optional",
    "required",
    "notes",
];
const SAB_SERVER_SWITCHES: &[&str] = &["enable", "ssl", "optional", "required"];
const SAB_GROUPS: &[(&str, &[&str])] = &[
    (
        "Folders",
        &[
            "misc.download_dir",
            "misc.complete_dir",
            "misc.dirscan",
            "misc.script_dir",
            "misc.email_dir",
            "misc.password_file",
            "misc.admin_dir",
            "misc.log_dir",
            "misc.nzb_backup_dir",
            "misc.permissions",
            "misc.download_free",
            "misc.complete_free",
        ],
    ),
    ("Notifications", &["misc.email_"]),
    ("General", &["misc."]),
];

fn sab_api(
    c: &DownloadClientConfig,
    params: &[(&str, &str)],
) -> color_eyre::Result<reqwest::RequestBuilder> {
    Ok(http()?
        .get(format!("{}/api", c.url.trim_end_matches('/')))
        .query(&[("apikey", c.api_key.as_str()), ("output", "json")])
        .query(params))
}

async fn sab_read(c: &DownloadClientConfig) -> color_eyre::Result<Vec<Section>> {
    let body: Value = sab_api(c, &[("mode", "get_config")])?
        .send()
        .await
        .map_err(reqwest::Error::without_url)?
        .error_for_status()
        .map_err(reqwest::Error::without_url)?
        .json()
        .await?;
    let config = &body["config"];
    let misc: Vec<Setting> = config["misc"]
        .as_object()
        .ok_or_else(|| eyre!("SABnzbd returned no settings"))?
        .iter()
        .filter(|(k, _)| !hidden(k, SAB_HIDDEN))
        .filter_map(|(k, v)| {
            let mut s = setting(&format!("misc.{k}"), v)?;
            s.label = label(k);
            if matches!(v.as_i64(), Some(0 | 1)) && !hidden(k, SAB_NUMERIC) {
                s.kind = "bool";
                s.value = Value::Bool(v.as_i64() == Some(1));
            }
            Some(s)
        })
        .collect();
    let mut sections = group(misc, SAB_GROUPS);
    for server in config["servers"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        let Some(name) = server["name"].as_str() else {
            continue;
        };
        let settings = SAB_SERVER_FIELDS
            .iter()
            .filter_map(|f| {
                let mut s = setting(&format!("servers.{name}.{f}"), server.get(*f)?)?;
                s.label = label(f);
                if SAB_SERVER_SWITCHES.contains(f) {
                    s.kind = "bool";
                    s.value = Value::Bool(server[*f].as_i64() == Some(1) || server[*f] == true);
                }
                Some(s)
            })
            .collect();
        let title = server["displayname"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(name);
        sections.push(Section {
            title: format!("Server: {title}"),
            settings,
        });
    }
    Ok(sections)
}

async fn sab_write(
    c: &DownloadClientConfig,
    changes: BTreeMap<String, Value>,
) -> color_eyre::Result<()> {
    for (key, value) in changes {
        let text = match value {
            Value::Bool(b) => if b { "1" } else { "0" }.to_string(),
            Value::String(s) => s,
            other => other.to_string(),
        };
        let (section, rest) = key
            .split_once('.')
            .ok_or_else(|| eyre!("Bad SABnzbd setting {key}"))?;
        let query: Vec<(&str, &str)> = match section {
            "misc" => vec![
                ("mode", "set_config"),
                ("section", "misc"),
                ("keyword", rest),
                ("value", &text),
            ],
            "servers" => {
                let (server, field) = rest
                    .rsplit_once('.')
                    .ok_or_else(|| eyre!("Bad SABnzbd setting {key}"))?;
                vec![
                    ("mode", "set_config"),
                    ("section", "servers"),
                    ("keyword", server),
                    (field, &text),
                ]
            }
            _ => bail!("Bad SABnzbd setting {key}"),
        };
        sab_api(c, &query)?
            .send()
            .await
            .map_err(reqwest::Error::without_url)?
            .error_for_status()
            .map_err(reqwest::Error::without_url)?;
    }
    Ok(())
}

/* NZBGet ─────────────────────────────────────────────────────────────────── */

const NZBGET_HIDDEN: &[&str] = &[
    "password",
    "username",
    "control",
    "secure",
    "restricted",
    "add",
    "authorizedip",
    "formauth",
    // Of extensions and feeds
    "apikey",
    "api_key",
    "accesskey",
    "userkey",
    "secret",
    "token",
    "passphrase",
    "passwd",
    "webhook",
];

/// Whether an NZBGet option is, or holds, a secret. Feed addresses carry the
/// indexer's API key.
fn nzbget_hidden(name: &str, value: &str) -> bool {
    let feed_url = name.split_once('.').is_some_and(|(section, option)| {
        section.to_ascii_lowercase().starts_with("feed") && option.eq_ignore_ascii_case("url")
    });
    feed_url
        || hidden(name, NZBGET_HIDDEN)
        || crate::http_error::scrub_secrets(value) != value
}

fn nzbget_rpc(
    c: &DownloadClientConfig,
    method: &str,
    params: Value,
) -> color_eyre::Result<reqwest::RequestBuilder> {
    let req = http()?
        .post(format!("{}/jsonrpc", c.url.trim_end_matches('/')))
        .json(&json!({"method": method, "params": params}));
    Ok(if c.username.is_empty() {
        req
    } else {
        req.basic_auth(&c.username, Some(&c.password))
    })
}

async fn nzbget_config(c: &DownloadClientConfig) -> color_eyre::Result<Vec<Value>> {
    let body: Value = nzbget_rpc(c, "config", json!([]))?
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    body["result"]
        .as_array()
        .cloned()
        .ok_or_else(|| eyre!("NZBGet returned no settings"))
}

/// `Server1.Host` belongs in "Server 1"; plain names in "General".
fn nzbget_section(name: &str) -> String {
    match name.split_once('.') {
        Some((prefix, _)) => {
            let digits = prefix.trim_start_matches(|c: char| c.is_ascii_alphabetic());
            let word = &prefix[..prefix.len() - digits.len()];
            format!("{word} {digits}").trim().to_string()
        }
        None => "General".to_string(),
    }
}

async fn nzbget_read(c: &DownloadClientConfig) -> color_eyre::Result<Vec<Section>> {
    let mut sections: Vec<Section> = Vec::new();
    for option in nzbget_config(c).await? {
        let (Some(name), Some(value)) = (option["Name"].as_str(), option["Value"].as_str()) else {
            continue;
        };
        if nzbget_hidden(name, value) {
            continue;
        }
        let (kind, value) = match value {
            "yes" | "no" => ("bool", Value::Bool(value == "yes")),
            v if !v.is_empty() && v.parse::<i64>().is_ok() => {
                ("number", json!(v.parse::<i64>().unwrap_or(0)))
            }
            v => ("text", Value::String(v.to_string())),
        };
        let short = name.split_once('.').map(|(_, f)| f).unwrap_or(name);
        let s = Setting {
            key: name.to_string(),
            label: label(short),
            kind,
            value,
            options: vec![],
        };
        let title = nzbget_section(name);
        match sections.iter_mut().find(|x| x.title == title) {
            Some(section) => section.settings.push(s),
            None => sections.push(Section {
                title,
                settings: vec![s],
            }),
        }
    }
    Ok(sections)
}

async fn nzbget_write(
    c: &DownloadClientConfig,
    changes: BTreeMap<String, Value>,
) -> color_eyre::Result<()> {
    let mut options = nzbget_config(c).await?;
    for option in options.iter_mut() {
        let Some(name) = option["Name"].as_str() else {
            continue;
        };
        if let Some(value) = changes.get(name) {
            option["Value"] = Value::String(match value {
                Value::Bool(b) => if *b { "yes" } else { "no" }.to_string(),
                Value::String(s) => s.clone(),
                other => other.to_string(),
            });
        }
    }
    let saved: Value = nzbget_rpc(c, "saveconfig", json!([options]))?
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    if saved["result"] != true {
        bail!("NZBGet didn't save the settings");
    }
    nzbget_rpc(c, "reload", json!([]))?
        .send()
        .await?
        .error_for_status()?;
    Ok(())
}

/* Routes ─────────────────────────────────────────────────────────────────── */

async fn read(c: &DownloadClientConfig) -> color_eyre::Result<Vec<Section>> {
    match c.client_type {
        DownloadClientType::Qbittorrent => qbit_read(c).await,
        DownloadClientType::Transmission => transmission_read(c).await,
        DownloadClientType::Sabnzbd => sab_read(c).await,
        DownloadClientType::Nzbget => nzbget_read(c).await,
    }
}

fn client(config: &SharedConfig, index: usize) -> Result<DownloadClientConfig> {
    let cfg = config.read().map_err(|e| eyre!("Lock error: {e}"))?;
    cfg.download_clients
        .get(index)
        .cloned()
        .ok_or_else(|| Error::NotFound(format!("No download client #{index}")))
}

fn upstream(c: &DownloadClientConfig, e: color_eyre::Report) -> Error {
    Error::UpstreamError(format!(
        "{}: {}",
        c.name,
        crate::http_error::scrub_secrets(&e.to_string())
    ))
}

/// A setting's value checked against the kind the read gave it.
fn checked(s: &Setting, value: &Value) -> Option<Value> {
    match (s.kind, value) {
        ("bool", Value::Bool(_)) | ("number", Value::Number(_)) => Some(value.clone()),
        ("text", Value::String(t)) if t.len() <= 4096 => Some(value.clone()),
        ("select", Value::String(v)) if s.options.iter().any(|(o, _)| o == v) => {
            // qBittorrent wants its numeric choices back as numbers.
            Some(
                v.parse::<i64>()
                    .map(Value::from)
                    .unwrap_or_else(|_| value.clone()),
            )
        }
        _ => None,
    }
}

async fn get_settings(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    path: web::Path<usize>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let c = client(&config, path.into_inner())?;
    let sections = read(&c).await.map_err(|e| upstream(&c, e))?;
    Ok(HttpResponse::Ok()
        .json(json!({"name": c.name, "type": c.client_type, "sections": sections})))
}

#[derive(Deserialize)]
struct Changes {
    changes: BTreeMap<String, Value>,
}

async fn put_settings(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    path: web::Path<usize>,
    body: web::Json<Changes>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let c = client(&config, path.into_inner())?;
    if body.changes.is_empty() {
        return Err(Error::BadRequest("Nothing to change".into()));
    }
    let known: Vec<Setting> = read(&c)
        .await
        .map_err(|e| upstream(&c, e))?
        .into_iter()
        .flat_map(|s| s.settings)
        .collect();
    let mut changes = BTreeMap::new();
    for (key, value) in &body.changes {
        let Some(s) = known.iter().find(|s| &s.key == key) else {
            return Err(Error::BadRequest(format!(
                "{} has no setting called {key}",
                c.name
            )));
        };
        let Some(value) = checked(s, value) else {
            return Err(Error::BadRequest(format!(
                "{} needs a {} value",
                s.label, s.kind
            )));
        };
        changes.insert(key.clone(), value);
    }
    let result = match c.client_type {
        DownloadClientType::Qbittorrent => qbit_write(&c, changes).await,
        DownloadClientType::Transmission => transmission_write(&c, changes).await,
        DownloadClientType::Sabnzbd => sab_write(&c, changes).await,
        DownloadClientType::Nzbget => nzbget_write(&c, changes).await,
    };
    result.map_err(|e| upstream(&c, e))?;
    Ok(HttpResponse::Ok().json(json!({"success": true})))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/clients/{index}/settings")
            .route(web::get().to(get_settings))
            .route(web::put().to(put_settings)),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_become_readable_labels() {
        assert_eq!(label("max_active_downloads"), "Max active downloads");
        assert_eq!(label("peer-port"), "Peer port");
        assert_eq!(label("ArticleCache"), "Article cache");
        assert_eq!(label("dht"), "DHT");
        assert_eq!(label("cache-size-mb"), "Cache size (MB)");
    }

    #[test]
    fn settings_are_grouped_by_their_first_matching_rule() {
        let list = ["dl_limit", "dht", "listen_port", "web_ui_x", "zzz"]
            .iter()
            .filter_map(|k| setting(k, &json!(1)))
            .collect();
        let sections = group(list, QBIT_GROUPS);
        let titles: Vec<&str> = sections.iter().map(|s| s.title.as_str()).collect();
        assert_eq!(titles, ["Connection", "Speed", "BitTorrent", "Other"]);
    }

    #[test]
    fn secret_and_login_settings_are_hidden() {
        assert!(hidden("web_ui_password", QBIT_HIDDEN));
        assert!(hidden("proxy_password", QBIT_HIDDEN));
        assert!(!hidden("save_path", QBIT_HIDDEN));
        assert!(hidden("ControlPassword", NZBGET_HIDDEN));
        assert!(hidden("Server1.Password", NZBGET_HIDDEN));
        assert!(!hidden("MainDir", NZBGET_HIDDEN));
        assert!(hidden("api_key", SAB_HIDDEN));
    }

    #[test]
    fn nzbget_options_with_secrets_are_hidden() {
        for (name, value) in [
            ("Feed1.URL", "https://indexer/rss?i=1&r=abc"),
            ("Pushover:AppToken", "x"),
            ("Discord:WebhookURL", "x"),
            ("Indexer:ApiKey", "x"),
            ("Script:Address", "https://me:pw@host/"),
        ] {
            assert!(nzbget_hidden(name, value), "{name}");
        }
        for (name, value) in [("Feed1.Name", "tv"), ("MainDir", "/data"), ("Task1.Time", "*:00")] {
            assert!(!nzbget_hidden(name, value), "{name}");
        }
    }

    #[test]
    fn nzbget_sections_follow_numbered_prefixes() {
        assert_eq!(nzbget_section("Server1.Host"), "Server 1");
        assert_eq!(nzbget_section("Category12.Name"), "Category 12");
        assert_eq!(nzbget_section("MainDir"), "General");
    }

    #[test]
    fn saved_values_must_match_the_settings_kind() {
        let s = setting("dht", &json!(true)).unwrap();
        assert_eq!(checked(&s, &json!(false)), Some(json!(false)));
        assert_eq!(checked(&s, &json!("no")), None);
        let enc = select(
            setting("encryption", &json!(0)).unwrap(),
            &[("0", "Prefer"), ("1", "Require")],
        );
        assert_eq!(checked(&enc, &json!("1")), Some(json!(1)));
        assert_eq!(checked(&enc, &json!("9")), None);
    }
}
