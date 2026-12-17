//! Announcing Playarr on the local network so apps can list it without
//! typing an address: mDNS / DNS-SD, service `_playarr._tcp`, with the
//! version and API level in the TXT record.
//!
//! `mdns-sd` runs its own thread (no async runtime), so nothing here blocks
//! Actix. It is on by default (`[apps] announce` in the config) and can be
//! switched on and off while running. In Docker it only reaches the LAN with
//! host networking; in a bridge network it announces the container's address,
//! which apps can't reach, and does no harm.

use std::sync::Mutex;

use log::{debug, warn};
use mdns_sd::{ServiceDaemon, ServiceInfo};

use crate::status_endpoints::{API_LEVEL, server_name};

const SERVICE: &str = "_playarr._tcp.local.";

/// The running announcement, shared as `web::Data<Discovery>`.
#[derive(Default)]
pub struct Discovery {
    daemon: Mutex<Option<ServiceDaemon>>,
}

/// A host name usable in mDNS: letters, digits and dashes.
fn mdns_host(name: &str) -> String {
    let host: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let host = host.trim_matches('-');
    format!("{}.local.", if host.is_empty() { "playarr" } else { host })
}

impl Discovery {
    /// Start or stop announcing, as the setting says.
    pub fn apply(&self, enabled: bool) {
        let Ok(mut daemon) = self.daemon.lock() else { return };
        if !enabled {
            if let Some(d) = daemon.take() {
                let _ = d.shutdown();
                debug!("Stopped announcing on the local network");
            }
            return;
        }
        if daemon.is_some() {
            return;
        }
        match announce() {
            Ok(d) => *daemon = Some(d),
            Err(e) => warn!("Couldn't announce Playarr on the local network: {e}"),
        }
    }
}

fn announce() -> Result<ServiceDaemon, mdns_sd::Error> {
    let daemon = ServiceDaemon::new()?;
    let name = server_name();
    let level = API_LEVEL.to_string();
    let properties = [
        ("version", env!("CARGO_PKG_VERSION")),
        ("apiLevel", level.as_str()),
        ("path", "/"),
    ];
    let info = ServiceInfo::new(SERVICE, name, &mdns_host(name), "", crate::port(), &properties[..])?
        .enable_addr_auto();
    daemon.register(info)?;
    debug!("Announcing {name} on the local network as {SERVICE}");
    Ok(daemon)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_names_are_mdns_safe() {
        assert_eq!(mdns_host("Media Box"), "media-box.local.");
        assert_eq!(mdns_host("DESKTOP-AB12"), "desktop-ab12.local.");
        assert_eq!(mdns_host("--"), "playarr.local.");
    }
}
