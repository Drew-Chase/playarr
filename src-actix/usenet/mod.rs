//! The built-in Usenet downloader.
//!
//! - `nntp`, `pool`: talking to news servers
//! - `settings`: servers, categories, folders and post-processing (in
//!   `config.toml`, secrets redacted)

pub mod nntp;
pub mod pool;
pub mod settings;

use std::sync::{Arc, RwLock};

use actix_web::web;

use crate::config::SharedConfig;
use crate::db::Db;
use pool::ServerPool;

/// The downloader, shared as `web::Data<Usenet>`.
#[derive(Clone)]
pub struct Usenet {
    pub(crate) config: SharedConfig,
    #[allow(dead_code)]
    pub(crate) db: Db,
    servers: Arc<RwLock<Arc<Vec<Arc<ServerPool>>>>>,
}

impl Usenet {
    pub fn new(config: SharedConfig, db: Db) -> Self {
        let usenet = Self {
            config,
            db,
            servers: Arc::new(RwLock::new(Arc::new(Vec::new()))),
        };
        usenet.reload_servers();
        usenet
    }

    /// Enabled servers, primary first.
    pub fn servers(&self) -> Arc<Vec<Arc<ServerPool>>> {
        self.servers
            .read()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    /// Rebuild the server pools after the settings change. Servers whose
    /// settings didn't change keep their pool (and its open connections and
    /// counters).
    pub fn reload_servers(&self) {
        let wanted = self
            .config
            .read()
            .map(|c| c.usenet.servers.clone())
            .unwrap_or_default();
        let current = self.servers();
        let mut next: Vec<Arc<ServerPool>> = wanted
            .into_iter()
            .filter(|s| s.enabled && !s.host.trim().is_empty())
            .map(|s| {
                current
                    .iter()
                    .find(|p| p.config == s)
                    .cloned()
                    .unwrap_or_else(|| ServerPool::new(s))
            })
            .collect();
        next.sort_by_key(|p| p.config.priority);
        if let Ok(mut servers) = self.servers.write() {
            *servers = Arc::new(next);
        }
    }
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::scope("/usenet").configure(settings::configure));
}
