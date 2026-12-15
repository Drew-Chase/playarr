//! The Plex Media Server's own settings (`/:/prefs`): general, library,
//! network, transcoder, DLNA, extras and scheduled tasks. Reading and
//! changing them needs the `settings.manage` permission.
//!
//! Hidden settings and anything holding a token, password, certificate or
//! identifier never leave the server, and only settings that are listed can
//! be changed. A few hidden settings Plex Web edits on its Remote Access page
//! are let through ([`SHOWN_HIDDEN`]), and `/remote-access` reports whether
//! the server is reachable from outside.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, get, put, web};
use reqwest::Method;
use serde::Serialize;
use serde_json::Value;

use super::client::PlexClient;
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ServerSetting {
    pub(crate) id: String,
    pub(crate) label: String,
    summary: String,
    /// bool, int, double or text.
    #[serde(rename = "type")]
    pub(crate) kind: String,
    value: Value,
    default: Value,
    group: String,
    advanced: bool,
    /// For settings with a fixed list of choices.
    pub(crate) options: Vec<SettingOption>,
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct SettingOption {
    pub(crate) value: String,
    label: String,
}

/// Hidden settings that hold no secret and that Plex Web lets owners change
/// on its Remote Access and Transcoder pages: id, group to show them in, and
/// the label and summary to use when Plex sends none.
const SHOWN_HIDDEN: &[(&str, &str, &str, &str)] = &[
    (
        "PublishServerOnPlexOnlineKey",
        "remote",
        "Enable remote access",
        "Let players outside your network reach this server",
    ),
    (
        "ManualPortMappingMode",
        "remote",
        "Manually specify public port",
        "Use the port below instead of letting Plex map one automatically",
    ),
    (
        "ManualPortMappingPort",
        "remote",
        "Public port",
        "The port forwarded to this server on your router",
    ),
    (
        "WanTotalMaxUploadRate",
        "remote",
        "Internet upload speed (kbps)",
        "Total upload bandwidth remote streams may use",
    ),
    (
        "WanPerStreamMaxUploadRate",
        "remote",
        "Limit remote stream bitrate",
        "The highest bitrate one remote stream may use",
    ),
    (
        "TranscodeCountLimit",
        "transcoder",
        "Maximum simultaneous video transcodes",
        "How many videos the server transcodes at once; 0 means no limit",
    ),
];

fn sensitive(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    [
        "token",
        "password",
        "secret",
        "certificate",
        "uuid",
        "machineidentifier",
        "plexonline",
    ]
    .iter()
    .any(|s| id.contains(s))
}

/// `"0:Off|1:On"` into options.
fn options(enum_values: &str) -> Vec<SettingOption> {
    enum_values
        .split('|')
        .filter(|s| !s.is_empty())
        .map(|pair| match pair.split_once(':') {
            Some((value, label)) => SettingOption {
                value: value.into(),
                label: label.into(),
            },
            None => SettingOption {
                value: pair.into(),
                label: pair.into(),
            },
        })
        .collect()
}

pub(crate) fn settings(body: &Value) -> Vec<ServerSetting> {
    body.pointer("/MediaContainer/Setting")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter_map(|s| {
            let id = s["id"].as_str()?;
            let shown = SHOWN_HIDDEN.iter().find(|(known, ..)| *known == id);
            if shown.is_none() && (s["hidden"].as_bool().unwrap_or(false) || sensitive(id)) {
                return None;
            }
            let group = match shown {
                Some((_, group, ..)) => (*group).to_string(),
                None => s["group"].as_str().unwrap_or_default().to_string(),
            };
            let given = |key: &str| s[key].as_str().filter(|v| !v.is_empty());
            Some(ServerSetting {
                id: id.to_string(),
                label: given("label")
                    .or(shown.map(|k| k.2))
                    .unwrap_or(id)
                    .to_string(),
                summary: given("summary")
                    .or(shown.map(|k| k.3))
                    .unwrap_or_default()
                    .to_string(),
                kind: s["type"].as_str().unwrap_or("text").to_string(),
                value: s["value"].clone(),
                default: s["default"].clone(),
                group,
                advanced: s["advanced"].as_bool().unwrap_or(false),
                options: s["enumValues"].as_str().map(options).unwrap_or_default(),
            })
        })
        .collect()
}

async fn load(plex: &PlexClient) -> Result<Vec<ServerSetting>> {
    let body = plex.send_admin(Method::GET, "/:/prefs", &[], None).await?;
    Ok(settings(&body))
}

/// Every setting Playarr may show, in Plex's order.
#[get("")]
async fn list(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    Ok(HttpResponse::Ok().json(load(&plex).await?))
}

/// The query value Plex expects for a setting of this type.
pub(crate) fn encode(kind: &str, value: &Value) -> Option<String> {
    match (kind, value) {
        ("bool", Value::Bool(b)) => Some(if *b { "1" } else { "0" }.into()),
        ("bool", Value::String(s)) if matches!(s.as_str(), "0" | "1" | "true" | "false") => {
            Some(if s == "1" || s == "true" { "1" } else { "0" }.into())
        }
        ("int", Value::Number(n)) if n.is_i64() => Some(n.to_string()),
        ("double", Value::Number(n)) => Some(n.to_string()),
        ("int" | "double", Value::String(s)) if s.parse::<f64>().is_ok() => Some(s.clone()),
        ("text", Value::String(s)) if s.len() <= 4096 => Some(s.clone()),
        ("text", Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

/// Change settings: `{ "FriendlyName": "Living room", "TranscoderQuality": 2 }`.
#[put("")]
async fn update(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    body: web::Json<BTreeMap<String, Value>>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    if body.is_empty() {
        return Err(Error::BadRequest("Nothing to change".into()));
    }
    let known = load(&plex).await?;
    let mut query: Vec<(String, String)> = Vec::new();
    for (id, value) in body.iter() {
        let Some(setting) = known.iter().find(|s| &s.id == id) else {
            return Err(Error::BadRequest(format!(
                "Plex has no setting called {id}"
            )));
        };
        let Some(encoded) = encode(&setting.kind, value) else {
            return Err(Error::BadRequest(format!(
                "{} needs a {} value",
                setting.label, setting.kind
            )));
        };
        if !setting.options.is_empty() && !setting.options.iter().any(|o| o.value == encoded) {
            return Err(Error::BadRequest(format!(
                "{} can't be set to {encoded}",
                setting.label
            )));
        }
        query.push((id.clone(), encoded));
    }
    let pairs: Vec<(&str, &str)> = query
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    plex.send_admin(Method::PUT, "/:/prefs", &pairs, None)
        .await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

/// Whether players outside the network can reach the server.
#[derive(Serialize, Debug, PartialEq, Default)]
struct RemoteAccess {
    /// The server is signed in to a Plex account.
    signed_in: bool,
    /// Plex's word for it: `mapped`, `unknown`, `failed`, `waiting`…
    mapping_state: String,
    mapping_error: Option<String>,
    public_address: Option<String>,
    public_port: Option<u16>,
    private_address: Option<String>,
    private_port: Option<u16>,
}

/// Only the mapping fields of `/myplex/account`; its token never leaves.
fn remote_access(body: &Value) -> RemoteAccess {
    let a = body
        .get("MyPlex")
        .or_else(|| body.get("MediaContainer"))
        .unwrap_or(&Value::Null);
    let text = |key: &str| {
        a.get(key)
            .and_then(|v| match v {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .filter(|s| !s.is_empty())
    };
    let port = |key: &str| text(key).and_then(|p| p.parse().ok()).filter(|p| *p > 0);
    RemoteAccess {
        signed_in: text("signInState").as_deref() == Some("ok"),
        mapping_state: text("mappingState").unwrap_or_else(|| "unknown".to_string()),
        mapping_error: text("mappingError"),
        public_address: text("publicAddress"),
        public_port: port("publicPort"),
        private_address: text("privateAddress"),
        private_port: port("privatePort"),
    }
}

/// Whether the server is reachable from outside, and on which address.
#[get("/remote-access")]
async fn remote_access_status(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let body = plex
        .send_admin(Method::GET, "/myplex/account", &[], None)
        .await?;
    Ok(HttpResponse::Ok().json(remote_access(&body)))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/settings")
            .service(remote_access_status)
            .service(list)
            .service(update),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hidden_and_secret_settings_are_left_out() {
        let body = json!({"MediaContainer": {"Setting": [
            {"id": "FriendlyName", "label": "Friendly name", "summary": "", "type": "text", "default": "", "value": "phantom", "hidden": false, "advanced": false, "group": "general"},
            {"id": "PlexOnlineToken", "label": "", "type": "text", "value": "abc", "hidden": true, "group": ""},
            {"id": "CertificateUUID", "label": "", "type": "text", "value": "abc", "hidden": false, "group": "network"},
            {"id": "TranscoderQuality", "label": "Transcoder quality", "type": "int", "default": 0, "value": 2, "hidden": false, "advanced": false, "group": "transcoder", "enumValues": "0:Automatic|1:Prefer higher speed encoding|2:Prefer higher quality encoding"}
        ]}});
        let found = settings(&body);
        assert_eq!(
            found.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            ["FriendlyName", "TranscoderQuality"]
        );
        assert_eq!(found[1].options.len(), 3);
        assert_eq!(found[1].options[2].label, "Prefer higher quality encoding");
    }

    #[test]
    fn remote_access_settings_are_shown_and_its_status_keeps_no_token() {
        let body = json!({"MediaContainer": {"Setting": [
            {"id": "PublishServerOnPlexOnlineKey", "label": "Enable remote access", "type": "bool", "value": true, "hidden": true, "group": ""},
            {"id": "WanPerStreamMaxUploadRate", "label": "Limit remote stream bitrate", "type": "int", "value": 0, "hidden": true, "group": "",
             "enumValues": "0:Original|8000:8 Mbps"},
            {"id": "PlexOnlineToken", "type": "text", "value": "secret", "hidden": true}
        ]}});
        let found = settings(&body);
        assert_eq!(found.len(), 2);
        assert!(found.iter().all(|s| s.group == "remote"));
        assert_eq!(found[0].label, "Enable remote access");

        let status = remote_access(&json!({"MyPlex": {
            "authToken": "secret", "signInState": "ok", "mappingState": "mapped", "mappingError": "",
            "publicAddress": "203.0.113.5", "publicPort": "32400", "privateAddress": "192.168.1.5", "privatePort": 32400
        }}));
        assert!(status.signed_in);
        assert_eq!(status.mapping_state, "mapped");
        assert_eq!(status.mapping_error, None);
        assert_eq!(status.public_port, Some(32400));
        assert!(!serde_json::to_string(&status).unwrap().contains("secret"));
    }

    #[test]
    fn values_are_encoded_for_their_type() {
        assert_eq!(encode("bool", &json!(true)).as_deref(), Some("1"));
        assert_eq!(encode("bool", &json!("false")).as_deref(), Some("0"));
        assert_eq!(encode("int", &json!(5)).as_deref(), Some("5"));
        assert_eq!(encode("int", &json!("x")), None);
        assert_eq!(encode("text", &json!("name")).as_deref(), Some("name"));
        assert_eq!(encode("bool", &json!("yes")), None);
    }
}
