//! Connections to each news server: at most `connections` at once, idle ones
//! reused for a while, and a back-off after failures so a down server isn't
//! hammered.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use log::{debug, warn};
use serde::Serialize;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use super::nntp::{NntpConnection, NntpError};
use crate::config::models::NewsServerConfig;

/// Idle connections older than this are dropped rather than reused (servers
/// close idle connections after a minute or two).
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_BACKOFF: Duration = Duration::from_secs(300);
const AUTH_BACKOFF: Duration = Duration::from_secs(600);

/// Counters for one server since Playarr started.
#[derive(Default)]
pub struct ServerCounters {
    pub bytes: AtomicU64,
    pub articles: AtomicU64,
    pub missing: AtomicU64,
    pub errors: AtomicU64,
    /// The four above as last written to the statistics.
    pub saved: [AtomicU64; 4],
    /// Bytes of the current quota period in the statistics.
    pub period: AtomicU64,
}

#[derive(Default)]
struct Backoff {
    failures: u32,
    until: Option<Instant>,
    last_error: Option<String>,
}

/// One news server's pool.
pub struct ServerPool {
    pub config: NewsServerConfig,
    permits: Arc<Semaphore>,
    idle: Mutex<Vec<(NntpConnection, Instant)>>,
    backoff: Mutex<Backoff>,
    pub counters: Arc<ServerCounters>,
}

/// What the UI shows about a server.
#[derive(Debug, Serialize, Clone)]
pub struct ServerStatus {
    pub id: String,
    pub name: String,
    pub host: String,
    pub priority: u32,
    pub connections: u32,
    pub active: u32,
    pub idle: u32,
    pub bytes: u64,
    pub articles: u64,
    pub missing: u64,
    pub errors: u64,
    pub available: bool,
    pub last_error: Option<String>,
    /// Seconds until the next connection attempt while backing off.
    pub retry_in: Option<u64>,
    pub quota: Option<super::usage::QuotaStatus>,
}

/// A connection checked out of a pool. Dropping it returns it to the pool
/// unless it was marked broken.
pub struct PooledConnection {
    conn: Option<NntpConnection>,
    pool: Arc<ServerPool>,
    /// Opened for this use, so an error isn't an idle connection that the
    /// server had closed.
    pub fresh: bool,
    _permit: OwnedSemaphorePermit,
}

impl PooledConnection {
    pub fn get(&mut self) -> &mut NntpConnection {
        self.conn.as_mut().expect("connection taken")
    }

    /// The connection failed mid-command and must not be reused.
    pub fn discard(mut self) {
        self.conn = None;
    }
}

impl Drop for PooledConnection {
    fn drop(&mut self) {
        if let Some(conn) = self.conn.take() {
            // It did its work, so the next failure is a new one
            if let Ok(mut b) = self.pool.backoff.lock() {
                b.failures = 0;
            }
            if let Ok(mut idle) = self.pool.idle.lock() {
                idle.push((conn, Instant::now()));
            }
        }
    }
}

impl ServerPool {
    /// `counters` are those of an earlier pool for the same server, if any.
    pub fn new(config: NewsServerConfig, counters: Arc<ServerCounters>) -> Arc<Self> {
        let connections = config.connections.clamp(1, 100) as usize;
        Arc::new(Self {
            config,
            permits: Arc::new(Semaphore::new(connections)),
            idle: Mutex::new(Vec::new()),
            backoff: Mutex::new(Backoff::default()),
            counters,
        })
    }

    /// Whether the server is backing off after failures.
    pub fn backing_off(&self) -> bool {
        self.backoff
            .lock()
            .ok()
            .and_then(|b| b.until)
            .is_some_and(|until| Instant::now() < until)
    }

    /// Check out a connection: wait for a free slot, then reuse an idle
    /// connection or open a new one. Fails at once while backing off.
    pub async fn get(self: &Arc<Self>) -> Result<PooledConnection, NntpError> {
        let permit = self
            .permits
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| NntpError::Protocol("pool closed".into()))?;
        let reused = {
            let mut idle = self
                .idle
                .lock()
                .map_err(|_| NntpError::Protocol("pool lock".into()))?;
            idle.retain(|(_, since)| since.elapsed() < IDLE_TIMEOUT);
            idle.pop().map(|(conn, _)| conn)
        };
        if let Some(conn) = reused {
            return Ok(PooledConnection {
                conn: Some(conn),
                pool: self.clone(),
                fresh: false,
                _permit: permit,
            });
        }
        if self.backing_off() {
            let error = self
                .backoff
                .lock()
                .ok()
                .and_then(|b| b.last_error.clone())
                .unwrap_or_else(|| "server unavailable".into());
            return Err(NntpError::Protocol(format!("backing off: {error}")));
        }
        match NntpConnection::connect(&self.config).await {
            Ok(conn) => {
                if let Ok(mut b) = self.backoff.lock() {
                    // The failures count on until a command works too
                    b.until = None;
                    b.last_error = None;
                }
                debug!("Connected to news server {}", self.config.name);
                Ok(PooledConnection {
                    conn: Some(conn),
                    pool: self.clone(),
                    fresh: true,
                    _permit: permit,
                })
            }
            Err(e) => {
                self.failed(&e);
                Err(e)
            }
        }
    }

    /// Record a failure and push the next attempt back: 2, 4, 8 … 300 s, or
    /// ten minutes for a rejected login. "Too many connections" only shrinks
    /// the wait, since other connections still work.
    pub fn failed(&self, error: &NntpError) {
        self.counters.errors.fetch_add(1, Ordering::Relaxed);
        let Ok(mut b) = self.backoff.lock() else {
            return;
        };
        // Connections failing together are one failure
        if b.failures == 0 || b.until.is_none_or(|until| Instant::now() >= until) {
            b.failures = b.failures.saturating_add(1);
        }
        let wait = match error {
            NntpError::Auth(_) => AUTH_BACKOFF,
            NntpError::TooManyConnections(_) => Duration::from_secs(5),
            _ => Duration::from_secs(2u64.saturating_pow(b.failures.min(9))).min(MAX_BACKOFF),
        };
        b.until = Some(Instant::now() + wait);
        b.last_error = Some(error.to_string());
        warn!(
            "News server {} failed ({}); retrying in {}s",
            self.config.name,
            error,
            wait.as_secs()
        );
    }

    pub fn status(&self) -> ServerStatus {
        let (last_error, retry_in) = self
            .backoff
            .lock()
            .map(|b| {
                let retry = b
                    .until
                    .and_then(|u| u.checked_duration_since(Instant::now()))
                    .map(|d| d.as_secs() + 1);
                (b.last_error.clone(), retry)
            })
            .unwrap_or_default();
        let total = self.config.connections.clamp(1, 100);
        let free = self.permits.available_permits() as u32;
        let idle = self.idle.lock().map(|i| i.len() as u32).unwrap_or(0);
        ServerStatus {
            id: self.config.id.clone(),
            name: self.config.name.clone(),
            host: self.config.host.clone(),
            priority: self.config.priority,
            connections: total,
            active: total.saturating_sub(free),
            idle,
            bytes: self.counters.bytes.load(Ordering::Relaxed),
            articles: self.counters.articles.load(Ordering::Relaxed),
            missing: self.counters.missing.load(Ordering::Relaxed),
            errors: self.counters.errors.load(Ordering::Relaxed),
            available: retry_in.is_none(),
            last_error,
            retry_in,
            quota: self.quota(),
        }
    }
}

/// Connect, sign in and run one command, for the settings "Test" button.
pub async fn test_server(config: &NewsServerConfig) -> Result<String, NntpError> {
    let mut conn = NntpConnection::connect(config).await?;
    conn.date().await?;
    let greeting = conn.greeting.clone();
    conn.quit().await;
    Ok(greeting)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::usenet::nntp::test_server;
    use std::collections::HashMap;

    #[tokio::test]
    async fn reuses_connections_and_backs_off_after_a_failure() {
        let srv = test_server::start(HashMap::new(), None).await;
        let pool = ServerPool::new(test_server::config(srv.port), Arc::default());
        {
            let mut c = pool.get().await.unwrap();
            c.get().date().await.unwrap();
        }
        assert_eq!(pool.status().idle, 1, "returned to the pool");
        let c = pool.get().await.unwrap();
        assert_eq!(pool.status().idle, 0, "reused, not a second connection");
        c.discard();
        assert_eq!(pool.status().idle, 0, "discarded connections are dropped");

        // Nothing listens on port 1.
        let dead = ServerPool::new(test_server::config(1), Arc::default());
        assert!(dead.get().await.is_err());
        assert!(dead.backing_off());
        assert!(!dead.status().available);
    }

    #[tokio::test]
    async fn a_server_that_connects_but_does_not_serve_backs_off_longer_each_time() {
        let srv = test_server::start(HashMap::new(), None).await;
        let pool = ServerPool::new(test_server::config(srv.port), Arc::default());
        let failures = || pool.backoff.lock().unwrap().failures;
        for n in 1..=3 {
            let mut c = pool.get().await.unwrap();
            assert!(c.fresh);
            let (_, error) = c.get().bodies(&["code-480@x"]).await;
            c.discard();
            let error = error.unwrap();
            pool.failed(&error);
            pool.failed(&error);
            assert_eq!(failures(), n, "two at once count as one");
            assert!(pool.get().await.is_err(), "backing off");
            pool.backoff.lock().unwrap().until = Some(Instant::now());
        }
        let mut c = pool.get().await.unwrap();
        c.get().date().await.unwrap();
        drop(c);
        assert_eq!(failures(), 0);
    }
}
