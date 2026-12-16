//! Playarr's SQLite database (`playarr.db`, next to `config.toml`).
//!
//! One thread owns the only write connection and applies the writes sent to it
//! over a channel, one at a time, so writers never wait on each other's locks.
//! Reads use separate read-only connections on the blocking thread pool. WAL
//! mode lets those reads run while a write is in progress.
//!
//! Service settings stay in `config.toml`; the database holds what Playarr
//! records about its users (roles, permissions, the audit log) and will hold
//! the rest of its state as more features need it.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use color_eyre::eyre::{Result, WrapErr, eyre};
use log::{error, info};
use rusqlite::{Connection, OpenFlags};
use tokio::sync::oneshot;

use crate::http_error;

pub(crate) mod migrations;

/// Read connections kept open between reads.
const MAX_IDLE_READERS: usize = 4;
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

type Job = Box<dyn FnOnce(&mut Connection) + Send>;

/// Handle to the database, cheap to clone and shared as `web::Data<Db>`.
#[derive(Clone)]
pub struct Db {
    inner: Arc<Inner>,
}

struct Inner {
    writer: Mutex<mpsc::Sender<Job>>,
    /// The writer thread, joined when the last handle goes away.
    writer_thread: Mutex<Option<std::thread::JoinHandle<()>>>,
    readers: Mutex<Vec<Connection>>,
    path: PathBuf,
    /// Delete the files when the last handle goes away (tests only).
    temporary: bool,
}

impl Drop for Inner {
    fn drop(&mut self) {
        // Close every connection before touching the files: Windows can't
        // delete a file that is still open. Readers go first, then the
        // writer: swapping in a dead sender ends its channel, so the thread
        // finishes the writes already queued and closes the connection.
        if let Ok(mut readers) = self.readers.lock() {
            readers.clear();
        }
        if let Ok(mut writer) = self.writer.lock() {
            *writer = mpsc::channel().0;
        }
        let thread = self.writer_thread.lock().ok().and_then(|mut t| t.take());
        // The last handle can be dropped by a write job on the writer thread
        // itself; joining there would wait forever.
        if let Some(thread) = thread
            && thread.thread().id() != std::thread::current().id()
        {
            let _ = thread.join();
        }
        if self.temporary {
            for suffix in ["", "-wal", "-shm"] {
                let mut name = self.path.clone().into_os_string();
                name.push(suffix);
                let _ = std::fs::remove_file(name);
            }
        }
    }
}

/// The database file: `playarr.db` in the directory that holds `config.toml`.
pub fn database_path() -> PathBuf {
    let config = crate::config::config_path();
    config
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("playarr.db")
}

impl Db {
    /// Open (or create) the database, apply pending migrations and start the
    /// writer thread.
    pub fn open(path: &Path) -> Result<Self> {
        Self::open_with(path, false)
    }

    /// A fresh database in the temp directory, removed when dropped. For tests.
    #[cfg(test)]
    pub fn open_temporary() -> Result<Self> {
        let path = std::env::temp_dir().join(format!("playarr-test-{}.db", uuid::Uuid::new_v4()));
        Self::open_with(&path, true)
    }

    fn open_with(path: &Path, temporary: bool) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .wrap_err_with(|| format!("creating {}", parent.display()))?;
        }
        let mut writer = Connection::open(path)
            .wrap_err_with(|| format!("opening database {}", path.display()))?;
        writer.busy_timeout(BUSY_TIMEOUT)?;
        writer.pragma_update(None, "journal_mode", "WAL")?;
        writer.pragma_update(None, "synchronous", "NORMAL")?;
        writer.pragma_update(None, "foreign_keys", true)?;
        let applied = migrations::run(&mut writer).wrap_err("migrating the database")?;
        if applied > 0 {
            info!(
                "Applied {applied} database migration(s) to {}",
                path.display()
            );
        }

        let (tx, rx) = mpsc::channel::<Job>();
        let writer_thread = std::thread::Builder::new()
            .name("playarr-db-writer".to_string())
            .spawn(move || {
                // Ends when every sender (every Db handle) is dropped.
                for job in rx {
                    job(&mut writer);
                }
            })
            .wrap_err("starting the database writer")?;

        Ok(Self {
            inner: Arc::new(Inner {
                writer: Mutex::new(tx),
                writer_thread: Mutex::new(Some(writer_thread)),
                readers: Mutex::new(Vec::new()),
                path: path.to_path_buf(),
                temporary,
            }),
        })
    }

    /// Run `f` on the write connection. Writes run one at a time in the order
    /// they were sent; use `conn.transaction()` inside `f` for several
    /// statements that must apply together.
    pub async fn write<T, F>(&self, f: F) -> http_error::Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
    {
        let (tx, rx) = oneshot::channel();
        let job: Job = Box::new(move |conn| {
            let _ = tx.send(f(conn));
        });
        self.inner
            .writer
            .lock()
            .map_err(|_| eyre!("database writer lock poisoned"))?
            .send(job)
            .map_err(|_| eyre!("the database writer has stopped"))?;
        let result = rx
            .await
            .map_err(|_| eyre!("the database writer dropped a write"))?;
        result.map_err(|e| {
            error!("Database write failed: {e}");
            http_error::Error::InternalError(eyre!("database write failed: {e}"))
        })
    }

    /// Run `f` on a read-only connection, off the async runtime.
    pub async fn read<T, F>(&self, f: F) -> http_error::Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static,
    {
        let inner = self.inner.clone();
        let result = tokio::task::spawn_blocking(move || -> Result<T> {
            let idle = inner.readers.lock().ok().and_then(|mut pool| pool.pop());
            let conn = match idle {
                Some(conn) => conn,
                None => open_reader(&inner.path)?,
            };
            let value = f(&conn).map_err(|e| eyre!("database read failed: {e}"));
            if let Ok(mut pool) = inner.readers.lock()
                && pool.len() < MAX_IDLE_READERS
            {
                pool.push(conn);
            }
            value
        })
        .await
        .map_err(|e| eyre!("database read task failed: {e}"))?;
        result.map_err(|e| {
            error!("{e}");
            http_error::Error::InternalError(e)
        })
    }

    /// Write a consistent copy of the database to `dest` while Playarr keeps
    /// running (`VACUUM INTO`). Copying the file itself could catch it
    /// half-written.
    #[allow(dead_code)]
    pub async fn backup(&self, dest: PathBuf) -> http_error::Result<()> {
        self.write(move |conn| {
            conn.execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])
                .map(|_| ())
        })
        .await
    }
}

fn open_reader(path: &Path) -> Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_NO_MUTEX
            | OpenFlags::SQLITE_OPEN_URI,
    )
    .wrap_err_with(|| format!("opening {} for reading", path.display()))?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[actix_web::test]
    async fn writes_are_visible_to_readers_and_migrations_are_recorded() {
        let db = Db::open_temporary().unwrap();
        let version: i64 = db
            .read(|c| c.query_row("PRAGMA user_version", [], |r| r.get(0)))
            .await
            .unwrap();
        assert_eq!(version as usize, migrations::count());
        let mode: String = db
            .read(|c| c.query_row("PRAGMA journal_mode", [], |r| r.get(0)))
            .await
            .unwrap();
        assert_eq!(mode.to_lowercase(), "wal");

        db.write(|c| c.execute("INSERT INTO settings (key, value) VALUES ('k', 'v')", []))
            .await
            .unwrap();
        let value: String = db
            .read(|c| {
                c.query_row("SELECT value FROM settings WHERE key = 'k'", [], |r| {
                    r.get(0)
                })
            })
            .await
            .unwrap();
        assert_eq!(value, "v");
    }

    #[actix_web::test]
    async fn concurrent_writes_all_apply() {
        let db = Db::open_temporary().unwrap();
        let writes = (0..50).map(|i| {
            let db = db.clone();
            async move {
                db.write(move |c| {
                    c.execute(
                        "INSERT INTO settings (key, value) VALUES (?1, 'x')",
                        [format!("key{i}")],
                    )
                })
                .await
            }
        });
        for result in futures_util::future::join_all(writes).await {
            result.unwrap();
        }
        let count: i64 = db
            .read(|c| c.query_row("SELECT COUNT(*) FROM settings", [], |r| r.get(0)))
            .await
            .unwrap();
        assert_eq!(count, 50);
    }

    #[test]
    fn reopening_does_not_reapply_migrations() {
        let path = std::env::temp_dir().join(format!("playarr-test-{}.db", uuid::Uuid::new_v4()));
        drop(Db::open_with(&path, false).unwrap());
        let db = Db::open_with(&path, true).unwrap();
        drop(db);
        assert!(!path.exists());
    }
}
