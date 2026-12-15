//! Server load and bandwidth from Plex's statistics API, for the dashboard.
//! Both need the `dashboard.view` permission and run with the admin token.

use std::collections::{BTreeMap, HashMap};

use actix_web::{HttpRequest, Responder, get, web};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::client::PlexClient;
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

fn num(v: &Value, key: &str) -> Option<f64> {
    match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn list<'a>(body: &'a Value, key: &str) -> &'a [Value] {
    body.pointer(&format!("/MediaContainer/{key}"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ResourcePoint {
    /// Unix seconds.
    at: i64,
    host_cpu: f64,
    process_cpu: f64,
    host_memory: f64,
    process_memory: f64,
}

fn resource_points(body: &Value) -> Vec<ResourcePoint> {
    let mut points: Vec<ResourcePoint> = list(body, "StatisticsResources")
        .iter()
        .filter_map(|r| {
            Some(ResourcePoint {
                at: num(r, "at")? as i64,
                host_cpu: num(r, "hostCpuUtilization").unwrap_or(0.0),
                process_cpu: num(r, "processCpuUtilization").unwrap_or(0.0),
                host_memory: num(r, "hostMemoryUtilization").unwrap_or(0.0),
                process_memory: num(r, "processMemoryUtilization").unwrap_or(0.0),
            })
        })
        .collect();
    points.sort_by_key(|p| p.at);
    points
}

/// CPU and memory use (percent) of the Plex host and of Plex Media Server,
/// sampled every few seconds over the last few minutes.
#[get("/resources")]
async fn resources(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<impl Responder> {
    require(&req, Permission::DashboardView).await?;
    let body = plex
        .send_admin(
            Method::GET,
            "/statistics/resources",
            &[("timespan", "6")],
            None,
        )
        .await?;
    Ok(web::Json(resource_points(&body)))
}

#[derive(Deserialize)]
struct BandwidthQuery {
    range: Option<String>,
}

/// Plex's `timespan` granularity and how far back each range reaches.
fn range(name: &str) -> Option<(&'static str, i64)> {
    Some(match name {
        "live" => ("6", 15 * 60),
        "day" => ("4", 24 * 3600),
        "month" => ("3", 30 * 86400),
        "quarter" => ("2", 13 * 7 * 86400),
        "year" => ("1", 366 * 86400),
        _ => return None,
    })
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
struct BandwidthPoint {
    at: i64,
    /// Bytes sent to players on the local network in this sample.
    local: u64,
    remote: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct BandwidthShare {
    name: String,
    platform: Option<String>,
    local: u64,
    remote: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Bandwidth {
    points: Vec<BandwidthPoint>,
    by_user: Vec<BandwidthShare>,
    by_device: Vec<BandwidthShare>,
    total_local: u64,
    total_remote: u64,
}

fn bandwidth_summary(body: &Value, since: i64) -> Bandwidth {
    let names = |key: &str| -> HashMap<i64, (String, Option<String>)> {
        list(body, key)
            .iter()
            .filter_map(|d| {
                let id = num(d, "id")? as i64;
                let name = d
                    .get("name")
                    .or_else(|| d.get("title"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Unknown")
                    .to_string();
                let platform = d
                    .get("platform")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                Some((id, (name, platform)))
            })
            .collect()
    };
    let accounts = names("Account");
    let devices = names("Device");

    let mut points: BTreeMap<i64, BandwidthPoint> = BTreeMap::new();
    let mut by_user: HashMap<i64, (u64, u64)> = HashMap::new();
    let mut by_device: HashMap<i64, (u64, u64)> = HashMap::new();
    let (mut total_local, mut total_remote) = (0, 0);
    for s in list(body, "StatisticsBandwidth") {
        let Some(at) = num(s, "at").map(|a| a as i64) else {
            continue;
        };
        if at < since {
            continue;
        }
        let bytes = num(s, "bytes").unwrap_or(0.0).max(0.0) as u64;
        let lan = matches!(s.get("lan"), Some(Value::Bool(true)))
            || num(s, "lan").is_some_and(|n| n != 0.0);
        let point = points.entry(at).or_insert_with(|| BandwidthPoint {
            at,
            ..Default::default()
        });
        let add = |pair: &mut (u64, u64)| {
            if lan {
                pair.0 += bytes;
            } else {
                pair.1 += bytes;
            }
        };
        if lan {
            point.local += bytes;
            total_local += bytes;
        } else {
            point.remote += bytes;
            total_remote += bytes;
        }
        if let Some(id) = num(s, "accountID") {
            add(by_user.entry(id as i64).or_default());
        }
        if let Some(id) = num(s, "deviceID") {
            add(by_device.entry(id as i64).or_default());
        }
    }
    let share = |totals: HashMap<i64, (u64, u64)>,
                 names: &HashMap<i64, (String, Option<String>)>| {
        let mut out: Vec<BandwidthShare> = totals
            .into_iter()
            .map(|(id, (local, remote))| {
                let (name, platform) = names
                    .get(&id)
                    .cloned()
                    .unwrap_or_else(|| (format!("#{id}"), None));
                BandwidthShare {
                    name,
                    platform,
                    local,
                    remote,
                }
            })
            .collect();
        out.sort_by_key(|s| std::cmp::Reverse(s.local + s.remote));
        out
    };
    Bandwidth {
        points: points.into_values().collect(),
        by_user: share(by_user, &accounts),
        by_device: share(by_device, &devices),
        total_local,
        total_remote,
    }
}

/// Bytes the server sent, local and remote, over time and by user and device.
/// `range` is live (15 minutes), day, month, quarter or year.
#[get("/bandwidth")]
async fn bandwidth(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    query: web::Query<BandwidthQuery>,
) -> Result<impl Responder> {
    require(&req, Permission::DashboardView).await?;
    let name = query.range.as_deref().unwrap_or("day");
    let (timespan, seconds) = range(name).ok_or_else(|| {
        Error::BadRequest("range must be live, day, month, quarter or year".to_string())
    })?;
    let since = chrono::Utc::now().timestamp() - seconds;
    let since_text = since.to_string();
    let body = plex
        .send_admin(
            Method::GET,
            "/statistics/bandwidth",
            &[("timespan", timespan), ("at>", since_text.as_str())],
            None,
        )
        .await?;
    Ok(web::Json(bandwidth_summary(&body, since)))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/statistics")
            .service(resources)
            .service(bandwidth),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resources_are_sorted_by_time() {
        let points = resource_points(&json!({ "MediaContainer": { "StatisticsResources": [
            { "at": 20, "hostCpuUtilization": 12.5, "processCpuUtilization": 3.1,
              "hostMemoryUtilization": 40.0, "processMemoryUtilization": 2.0 },
            { "at": 10, "hostCpuUtilization": "5", "processCpuUtilization": 1 }
        ]}}));
        assert_eq!(points.iter().map(|p| p.at).collect::<Vec<_>>(), [10, 20]);
        assert_eq!(points[0].host_cpu, 5.0);
        assert_eq!(points[0].host_memory, 0.0);
    }

    #[test]
    fn bandwidth_is_summed_by_time_user_and_device() {
        let b = bandwidth_summary(
            &json!({ "MediaContainer": {
                "Account": [{ "id": 1, "name": "sam" }, { "id": 2, "name": "alex" }],
                "Device": [{ "id": 7, "name": "Living Room", "platform": "Roku" }],
                "StatisticsBandwidth": [
                    { "accountID": 1, "deviceID": 7, "at": 100, "lan": true, "bytes": 500 },
                    { "accountID": 2, "deviceID": 7, "at": 100, "lan": false, "bytes": 300 },
                    { "accountID": 2, "deviceID": 9, "at": 200, "lan": false, "bytes": 1000 },
                    { "accountID": 1, "deviceID": 7, "at": 5, "lan": true, "bytes": 99999 }
                ]
            }}),
            50,
        );
        assert_eq!(
            b.points,
            vec![
                BandwidthPoint {
                    at: 100,
                    local: 500,
                    remote: 300
                },
                BandwidthPoint {
                    at: 200,
                    local: 0,
                    remote: 1000
                },
            ]
        );
        assert_eq!((b.total_local, b.total_remote), (500, 1300));
        assert_eq!(b.by_user[0].name, "alex");
        assert_eq!(b.by_user[0].remote, 1300);
        assert_eq!(b.by_device[0].name, "#9");
        assert_eq!(b.by_device[1].name, "Living Room");
        assert!(range("week").is_none());
    }
}
