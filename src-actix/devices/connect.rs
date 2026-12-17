//! Connecting a phone from the web UI ("Connect an app" in Settings).
//!
//! 1. Someone signed in to the web UI asks for a code
//!    (`POST /api/devices/connect`). The code carries their sign-in, and the
//!    page shows it in a QR code with the server's address:
//!    `playarr://connect?server=…&code=…`.
//! 2. The phone scans it (or the code is typed) and redeems the code
//!    (`POST /api/devices/connect/redeem`, no sign-in) for its own device
//!    token, signed in as the person who asked.
//!
//! The reverse of TV pairing (`pair.rs`), where the device shows the code.
//! Codes live in memory only, work once and expire after a few minutes;
//! wrong codes are limited per address.

use std::net::IpAddr;
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, web};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::pair::{WINDOW, normalize, random_code, within};
use super::{Devices, clean_name, clean_platform, now_ms};
use crate::config::SharedConfig;
use crate::http_error::{Error, Result};
use crate::notifications::{Event, Kind, emit};
use crate::users::{self, Permission, Users};

const CODE_TTL: Duration = Duration::from_secs(10 * 60);
/// Codes one person may have waiting at once.
const PER_USER: usize = 5;
/// Wrong codes one address may try per window.
const WRONG_CODES: u32 = 10;

#[derive(Default)]
pub(super) struct Connects {
    codes: DashMap<String, Offer>,
    /// Address → wrong codes tried, since when.
    wrong: DashMap<String, (u32, Instant)>,
}

struct Offer {
    /// The session the app is signed in as.
    session: String,
    user_id: i64,
    created: Instant,
}

impl Offer {
    fn expired(&self) -> bool {
        self.created.elapsed() >= CODE_TTL
    }
}

impl Connects {
    fn sweep(&self) {
        self.codes.retain(|_, o| !o.expired());
        self.wrong.retain(|_, (_, since)| since.elapsed() < WINDOW);
    }
}

/// An address the app could reach this server at.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Address {
    pub url: String,
    /// `lan` for this machine's addresses on the local network, `public`
    /// for the configured address for use away from home.
    pub kind: &'static str,
}

/// Interfaces that aren't the home network: containers, VMs, VPN tunnels.
fn virtual_interface(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["docker", "br-", "veth", "virbr", "vethernet", "virtualbox", "vmware", "vmnet", "loopback", "tailscale", "zt", "utun", "wg"]
        .iter()
        .any(|p| name.starts_with(p) || name.contains(p))
}

/// Private IPv4 addresses on this machine's real network interfaces.
fn lan_ips() -> Vec<IpAddr> {
    let networks = sysinfo::Networks::new_with_refreshed_list();
    let mut ips: Vec<IpAddr> = networks
        .iter()
        .filter(|(name, _)| !virtual_interface(name))
        .flat_map(|(_, data)| data.ip_networks().iter().map(|n| n.addr))
        .filter(|ip| match ip {
            IpAddr::V4(v4) => v4.is_private() && !v4.is_link_local(),
            IpAddr::V6(_) => false,
        })
        .collect();
    ips.sort();
    ips.dedup();
    ips
}

/// Where apps can reach this server: its LAN addresses, then the public one.
pub async fn addresses(config: &SharedConfig) -> Vec<Address> {
    let port = crate::port();
    let ips = tokio::task::spawn_blocking(lan_ips).await.unwrap_or_default();
    let mut list: Vec<Address> = ips
        .into_iter()
        .map(|ip| Address { url: format!("http://{ip}:{port}"), kind: "lan" })
        .collect();
    let public = config
        .read()
        .map(|c| c.apps.public_url.trim().trim_end_matches('/').to_string())
        .unwrap_or_default();
    if !public.is_empty() {
        list.push(Address { url: public, kind: "public" });
    }
    list
}

/// A code for an app to sign in as you, with the addresses to put in the QR code.
async fn create(
    req: HttpRequest,
    devices: web::Data<Devices>,
    config: web::Data<SharedConfig>,
) -> Result<HttpResponse> {
    let me = users::current(&req).await?.user_id;
    let session = crate::auth::session::verified_value(&req)
        .ok_or_else(|| Error::Unauthorized("Not signed in".into()))?;
    let connects = &devices.inner.connects;
    connects.sweep();
    if connects.codes.iter().filter(|o| o.user_id == me).count() >= PER_USER {
        return Err(Error::TooManyRequests(
            "You have several codes waiting. Use one, or try again in a few minutes.".into(),
        ));
    }
    let mut code = random_code();
    while connects.codes.contains_key(&code) || devices.inner.pairs.has(&code) {
        code = random_code();
    }
    connects.codes.insert(code.clone(), Offer { session, user_id: me, created: Instant::now() });
    Ok(HttpResponse::Ok().json(json!({
        "code": code,
        "expiresAt": now_ms() + CODE_TTL.as_millis() as i64,
        "addresses": addresses(&config).await,
    })))
}

#[derive(Deserialize)]
struct RedeemBody {
    code: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    platform: Option<String>,
}

/// An app trades a code for its device token. No sign-in.
async fn redeem(
    req: HttpRequest,
    devices: web::Data<Devices>,
    body: web::Json<RedeemBody>,
) -> Result<HttpResponse> {
    let connects = &devices.inner.connects;
    connects.sweep();
    let address = req
        .connection_info()
        .realip_remote_addr()
        .unwrap_or("unknown")
        .to_string();
    let blocked = connects
        .wrong
        .get(&address)
        .is_some_and(|w| w.1.elapsed() < WINDOW && w.0 >= WRONG_CODES);
    if blocked {
        return Err(Error::TooManyRequests("Too many wrong codes. Try again in a few minutes.".into()));
    }
    let code = normalize(&body.code);
    // Taking it out makes sure a code works once.
    let Some((_, offer)) = connects.codes.remove(&code).filter(|(_, o)| !o.expired()) else {
        within(&connects.wrong, address, WRONG_CODES);
        return Err(Error::NotFound(
            "That code didn't work. It may have expired; show a new one in Playarr.".into(),
        ));
    };
    let name = clean_name(body.name.as_deref());
    let platform = clean_platform(body.platform.as_deref());
    let issued = devices.issue(&name, &platform, offer.session).await?;
    if let Some(users) = req.app_data::<web::Data<Users>>() {
        users
            .log(offer.user_id, "Connected an app".into(), format!("{name} ({platform})"), "devices.connect".into())
            .await;
    }
    emit(
        Event::new(
            Kind::DevicePaired,
            format!("{name} was connected"),
            format!("A {platform} app was signed in from the web UI's QR code."),
        )
        .data(json!({ "name": name, "platform": platform, "userId": offer.user_id })),
    );
    Ok(HttpResponse::Ok().json(json!({
        "token": issued.token,
        "device": issued.device,
    })))
}

/// Settings for finding the server (LAN announcement, public address).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppsSettings {
    announce: bool,
    public_url: String,
}

async fn get_settings(req: HttpRequest, config: web::Data<SharedConfig>) -> Result<HttpResponse> {
    users::current(&req).await?;
    let cfg = config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
    Ok(HttpResponse::Ok().json(AppsSettings {
        announce: cfg.apps.announce,
        public_url: cfg.apps.public_url.clone(),
    }))
}

/// A public address as typed: http(s) only, no trailing slash.
fn clean_public_url(url: &str) -> Result<String> {
    let url = url.trim().trim_end_matches('/');
    if url.is_empty() {
        return Ok(String::new());
    }
    let parsed = reqwest::Url::parse(url)
        .map_err(|_| Error::BadRequest("The public address must be a full address, like https://playarr.example.com".into()))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(Error::BadRequest("The public address must start with https:// or http://".into()));
    }
    Ok(url.to_string())
}

async fn put_settings(
    req: HttpRequest,
    config: web::Data<SharedConfig>,
    discovery: web::Data<crate::discovery::Discovery>,
    body: web::Json<AppsSettings>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let body = body.into_inner();
    let public_url = clean_public_url(&body.public_url)?;
    {
        let mut cfg = config.write().map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        cfg.apps.announce = body.announce;
        cfg.apps.public_url = public_url.clone();
        crate::config::save_config(&cfg)?;
    }
    discovery.apply(body.announce);
    Ok(HttpResponse::Ok().json(AppsSettings { announce: body.announce, public_url }))
}

pub(super) fn configure(cfg: &mut web::ServiceConfig) {
    cfg.route("/connect", web::post().to(create))
        .route("/connect/redeem", web::post().to(redeem))
        .route("/apps-settings", web::get().to(get_settings))
        .route("/apps-settings", web::put().to(put_settings));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn container_and_vpn_interfaces_are_left_out() {
        for name in ["docker0", "br-1a2b", "veth12", "vEthernet (WSL)", "tailscale0", "wg0", "utun3"] {
            assert!(virtual_interface(name), "{name}");
        }
        for name in ["eth0", "enp3s0", "Wi-Fi", "Ethernet", "en0", "wlan0"] {
            assert!(!virtual_interface(name), "{name}");
        }
    }

    #[test]
    fn public_addresses_are_checked() {
        assert_eq!(clean_public_url(" https://p.example.com/ ").unwrap(), "https://p.example.com");
        assert_eq!(clean_public_url("").unwrap(), "");
        assert!(clean_public_url("p.example.com").is_err());
        assert!(clean_public_url("ftp://p.example.com").is_err());
    }
}
