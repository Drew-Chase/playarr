//! The built-in Usenet downloader.
//!
//! - `nntp`, `pool`: talking to news servers
//! - `nzb`, `queue`, `jobs`: NZBs, the job queue and history (SQLite)
//! - `engine`, `yenc`: fetching, decoding and writing articles
//! - `postproc`: verify, repair, unpack and move finished jobs
//! - `cleanup`: names files that lost theirs, removes samples and spots
//!   unwanted files
//! - `script`: runs scripts after a job, as SABnzbd does
//! - `folders`: free space, permissions, leftovers, and whether Sonarr and
//!   Radarr can read the finished folder
//! - `limits`: the speed limit and its schedule
//! - `usage`: bytes per server and day, and quotas
//! - `settings`: servers, categories, folders and post-processing (in
//!   `config.toml`, secrets redacted)
//! - `endpoints`: `/api/usenet/...` for the UI
//! - `sabapi`: the SABnzbd-compatible API at `/sabnzbd/api` for Sonarr and Radarr

pub mod cleanup;
pub mod endpoints;
pub mod engine;
pub mod failure;
pub mod folders;
pub mod jobs;
pub mod limits;
pub mod nntp;
pub mod nzb;
pub mod par2;
pub mod pool;
pub mod postproc;
pub mod queue;
pub mod sabapi;
pub mod script;
pub mod settings;
#[cfg(test)]
pub(crate) mod tests;
pub mod unpack;
pub mod usage;
pub mod yenc;

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::Duration;

use actix_web::web;
use log::{error, info};
use serde::Serialize;
use tokio::sync::Notify;

use crate::config::SharedConfig;
use crate::config::models::UsenetConfig;
use crate::db::Db;
use crate::http_error::{Error, Result};
use pool::ServerPool;
use queue::Queue;

/// Seconds of speed history kept for the graph.
const SPEED_HISTORY: usize = 300;

/// Bytes downloaded per second, for the speed graph.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct SpeedSample {
    pub at: i64,
    pub bytes: u64,
}

#[derive(Default)]
pub struct SpeedMeter {
    /// Article bytes received since start.
    pub total: AtomicU64,
    last_total: AtomicU64,
    samples: Mutex<VecDeque<SpeedSample>>,
}

impl SpeedMeter {
    /// Record one second's worth; called once a second.
    fn sample(&self) {
        let total = self.total.load(Ordering::Relaxed);
        let last = self.last_total.swap(total, Ordering::Relaxed);
        if let Ok(mut s) = self.samples.lock() {
            s.push_back(SpeedSample {
                at: chrono::Utc::now().timestamp(),
                bytes: total.saturating_sub(last),
            });
            while s.len() > SPEED_HISTORY {
                s.pop_front();
            }
        }
    }

    /// Average over the last few seconds, which reads steadier than one sample.
    pub fn current(&self) -> u64 {
        self.samples
            .lock()
            .map(|s| {
                let recent: Vec<u64> = s.iter().rev().take(3).map(|x| x.bytes).collect();
                if recent.is_empty() {
                    0
                } else {
                    recent.iter().sum::<u64>() / recent.len() as u64
                }
            })
            .unwrap_or(0)
    }

    pub fn history(&self) -> Vec<SpeedSample> {
        self.samples
            .lock()
            .map(|s| s.iter().copied().collect())
            .unwrap_or_default()
    }
}

/// The downloader, shared as `web::Data<Usenet>`.
#[derive(Clone)]
pub struct Usenet {
    pub(crate) config: SharedConfig,
    pub(crate) db: Db,
    servers: Arc<RwLock<Arc<Vec<Arc<ServerPool>>>>>,
    pub(crate) queue: Arc<Mutex<Queue>>,
    /// Wakes the download workers when there may be new work.
    pub(crate) work: Arc<Notify>,
    /// Wakes the writer of job progress.
    persist: Arc<Notify>,
    pub(crate) speed: Arc<SpeedMeter>,
    pub(crate) http: reqwest::Client,
    pub(crate) engine: Arc<engine::Engine>,
    /// par2 progress of jobs being verified or repaired.
    pub(crate) par2: Arc<Mutex<std::collections::HashMap<String, par2::Par2Status>>>,
    pub(crate) disk: Arc<folders::Disk>,
    pub(crate) limits: Arc<limits::Limits>,
    /// One save of the server statistics at a time.
    pub(crate) stats_lock: Arc<tokio::sync::Mutex<()>>,
    /// Jobs are added one at a time, so a duplicate sees the first one.
    pub(crate) add_lock: Arc<tokio::sync::Mutex<()>>,
}

impl Usenet {
    pub fn new(config: SharedConfig, db: Db) -> Self {
        let cache_mb = config
            .read()
            .map(|c| c.usenet.article_cache_mb)
            .unwrap_or(128);
        let usenet = Self {
            engine: Arc::new(engine::Engine::new(cache_mb)),
            disk: Arc::default(),
            limits: Arc::default(),
            stats_lock: Arc::default(),
            add_lock: Arc::default(),
            par2: Arc::new(Mutex::new(std::collections::HashMap::new())),
            config,
            db,
            servers: Arc::new(RwLock::new(Arc::new(Vec::new()))),
            queue: Arc::new(Mutex::new(Queue::default())),
            work: Arc::new(Notify::new()),
            persist: Arc::new(Notify::new()),
            speed: Arc::new(SpeedMeter::default()),
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .user_agent(concat!("Playarr/", env!("CARGO_PKG_VERSION")))
                .build()
                .unwrap_or_default(),
        };
        usenet.reload_servers();
        usenet
    }

    /// Load the saved queue and start the background tasks. Call once.
    pub async fn start(&self) -> color_eyre::eyre::Result<()> {
        let jobs = self
            .db
            .read(queue::load_active)
            .await
            .map_err(|e| color_eyre::eyre::eyre!("{e}"))?;
        let pause = self
            .db
            .read(queue::load_pause)
            .await
            .map_err(|e| color_eyre::eyre::eyre!("{e}"))?;
        if !jobs.is_empty() {
            info!("Restored {} Usenet job(s) from the database", jobs.len());
        }
        {
            let mut q = self
                .lock_queue()
                .map_err(|e| color_eyre::eyre::eyre!("{e}"))?;
            q.restore(jobs);
            q.saved_pause = pause.is_some_and(|(paused, _)| paused);
        }
        let this = self.clone();
        actix_web::rt::spawn(async move { this.persist_loop().await });
        let this = self.clone();
        actix_web::rt::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(1));
            loop {
                tick.tick().await;
                this.speed.sample();
            }
        });
        let this = self.clone();
        actix_web::rt::spawn(jobs::watch_folder(this));
        self.reset_limits();
        // Paused or resumed after the schedule last did either
        if let Some((paused, at)) = pause
            && !self.pause_scheduled_since(at)
        {
            let _ = self.set_paused(paused);
        }
        self.load_quotas().await;
        self.start_engine();
        Ok(())
    }

    pub fn usenet_config(&self) -> UsenetConfig {
        self.config
            .read()
            .map(|c| c.usenet.clone())
            .unwrap_or_default()
    }

    pub(crate) fn lock_queue(&self) -> Result<MutexGuard<'_, Queue>> {
        self.queue
            .lock()
            .map_err(|_| Error::InternalError(color_eyre::eyre::eyre!("queue lock poisoned")))
    }

    pub(crate) fn wake(&self) {
        self.work.notify_waiters();
    }

    pub(crate) fn persist_soon(&self) {
        self.persist.notify_one();
    }

    pub fn current_speed(&self) -> u64 {
        self.speed.current()
    }

    /// Write changed jobs every few seconds, or sooner when asked.
    async fn persist_loop(&self) {
        loop {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(5)) => {}
                _ = self.persist.notified() => {
                    // Let a burst of changes land in one write.
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
            }
            if let Err(e) = self.persist_now().await {
                error!("Saving the Usenet queue failed: {e}");
            }
        }
    }

    pub(crate) async fn persist_now(&self) -> Result<()> {
        let (snaps, pause): (Vec<_>, _) = {
            let mut q = self.lock_queue()?;
            let pause = (q.paused != q.saved_pause).then_some(q.paused);
            let snaps = q
                .jobs
                .iter_mut()
                .filter(|j| j.dirty)
                .map(|j| {
                    j.dirty = false;
                    j.snapshot(true)
                })
                .collect();
            (snaps, pause)
        };
        if !snaps.is_empty() {
            self.db
                .write(move |c| queue::save_snapshots(c, &snaps))
                .await?;
        }
        if let Some(paused) = pause {
            let now = chrono::Utc::now().timestamp();
            self.db
                .write(move |c| queue::save_pause(c, paused, now))
                .await?;
            self.lock_queue()?.saved_pause = paused;
        }
        Ok(())
    }

    /// Enabled servers, primary first.
    pub fn servers(&self) -> Arc<Vec<Arc<ServerPool>>> {
        self.servers.read().map(|s| s.clone()).unwrap_or_default()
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
                    .unwrap_or_else(|| {
                        let counters = current
                            .iter()
                            .find(|p| p.config.id == s.id)
                            .map(|p| p.counters.clone())
                            .unwrap_or_default();
                        ServerPool::new(s, counters)
                    })
            })
            .collect();
        next.sort_by_key(|p| p.config.priority);
        next.truncate(64);
        if let Ok(mut servers) = self.servers.write() {
            *servers = Arc::new(next);
        }
        // Retry lists record servers by position, which may have changed.
        if let Ok(mut q) = self.queue.lock() {
            for job in q.jobs.iter_mut() {
                job.retry.iter_mut().for_each(|r| {
                    r.tried = 0;
                    r.attempts = 0;
                });
            }
        }
        self.wake();
    }
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/usenet")
            .configure(settings::configure)
            .configure(endpoints::configure)
            .configure(folders::configure)
            .configure(limits::configure),
    );
}
