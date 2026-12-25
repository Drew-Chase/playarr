//! Backups of Playarr's settings (`config.toml`) and database (`playarr.db`)
//! as zip files in `backups/` next to the config, made by hand or on a
//! schedule, and restoring one.
//!
//! The database is copied with `VACUUM INTO`, never as a file, so a backup
//! made while Playarr runs is consistent. A backup holds every API key and
//! password in the settings, so downloading, uploading and restoring one is
//! left to the Plex server owner.
//!
//! Restoring can't swap the files under the running server: it unpacks the
//! backup into `restore-pending/`, keeps a backup of the current state, and
//! restarts. `apply_pending` moves the files into place on the next start,
//! before the database is opened.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, guard, web};
use chrono::{NaiveDateTime, TimeZone, Utc};
use log::{info, warn};
use serde::{Deserialize, Serialize};

use crate::config::SharedConfig;
use crate::config::models::{AppConfig, BackupsConfig};
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::users::{self, Access, Permission, require};

fn internal(e: impl std::fmt::Display) -> Error {
    Error::InternalError(color_eyre::eyre::eyre!("{e}"))
}

const PENDING: &str = "restore-pending";
/// Largest backup that may be uploaded.
const MAX_UPLOAD: usize = 1024 * 1024 * 1024;
const SQLITE_HEADER: &[u8] = b"SQLite format 3\0";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Manual,
    Scheduled,
    Uploaded,
    /// Made just before a restore, to go back to.
    PreRestore,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Manual => "manual",
            Kind::Scheduled => "scheduled",
            Kind::Uploaded => "uploaded",
            Kind::PreRestore => "pre-restore",
        }
    }

    fn parse(s: &str) -> Option<Self> {
        [
            Kind::Manual,
            Kind::Scheduled,
            Kind::Uploaded,
            Kind::PreRestore,
        ]
        .into_iter()
        .find(|k| k.as_str() == s)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Backup {
    pub name: String,
    pub kind: Kind,
    pub size: u64,
    /// Unix seconds.
    pub created_at: i64,
}

/// Read a backup's name: `playarr-YYYYMMDD-HHMMSS-kind.zip`. Anything else
/// is refused, so a name can never reach outside the folder.
fn parse_name(name: &str) -> Option<(i64, Kind)> {
    let rest = name.strip_prefix("playarr-")?.strip_suffix(".zip")?;
    let (stamp, kind) = (rest.get(..15)?, rest.get(16..)?);
    if rest.as_bytes().get(15) != Some(&b'-') {
        return None;
    }
    let at = NaiveDateTime::parse_from_str(stamp, "%Y%m%d-%H%M%S").ok()?;
    Some((Utc.from_utc_datetime(&at).timestamp(), Kind::parse(kind)?))
}

/// The service, shared as `web::Data<Backups>`.
#[derive(Clone)]
pub struct Backups {
    /// The folder `config.toml` and `playarr.db` are in.
    root: PathBuf,
    config: SharedConfig,
    db: Db,
    /// One backup or restore at a time.
    busy: std::sync::Arc<tokio::sync::Mutex<()>>,
}

impl Backups {
    pub fn new(root: PathBuf, config: SharedConfig, db: Db) -> Self {
        Self {
            root,
            config,
            db,
            busy: Default::default(),
        }
    }

    fn dir(&self) -> PathBuf {
        self.root.join("backups")
    }

    fn settings(&self) -> BackupsConfig {
        self.config
            .read()
            .map(|c| c.backups.clone())
            .unwrap_or_default()
    }

    /// Every backup in the folder, newest first.
    pub async fn list(&self) -> Vec<Backup> {
        let dir = self.dir();
        tokio::task::spawn_blocking(move || {
            let mut list: Vec<Backup> = std::fs::read_dir(&dir)
                .into_iter()
                .flatten()
                .flatten()
                .filter_map(|e| {
                    let name = e.file_name().to_string_lossy().into_owned();
                    let (created_at, kind) = parse_name(&name)?;
                    Some(Backup {
                        size: e.metadata().ok()?.len(),
                        name,
                        kind,
                        created_at,
                    })
                })
                .collect();
            list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.name.cmp(&a.name)));
            list
        })
        .await
        .unwrap_or_default()
    }

    fn path_of(&self, name: &str) -> Result<PathBuf> {
        parse_name(name).ok_or_else(|| Error::NotFound(format!("No backup called {name}")))?;
        let path = self.dir().join(name);
        if !path.is_file() {
            return Err(Error::NotFound(format!("No backup called {name}")));
        }
        Ok(path)
    }

    /// Make a backup now.
    pub async fn create(&self, kind: Kind) -> Result<Backup> {
        let _busy = self.busy.lock().await;
        self.create_locked(kind).await
    }

    async fn create_locked(&self, kind: Kind) -> Result<Backup> {
        let dir = self.dir();
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(|e| internal(format!("Can't make {}: {e}", dir.display())))?;
        let mut now = Utc::now();
        let mut name = format!(
            "playarr-{}-{}.zip",
            now.format("%Y%m%d-%H%M%S"),
            kind.as_str()
        );
        // Two in the same second: wait for the next one, so names stay unique.
        while dir.join(&name).exists() {
            tokio::time::sleep(Duration::from_millis(300)).await;
            now = Utc::now();
            name = format!(
                "playarr-{}-{}.zip",
                now.format("%Y%m%d-%H%M%S"),
                kind.as_str()
            );
        }
        let info = serde_json::json!({
            "version": env!("CARGO_PKG_VERSION"),
            "created_at": now.timestamp(),
            "kind": kind,
        });
        let target = dir.join(&name);
        let snapshot = dir.join(format!(".{}.db", uuid::Uuid::new_v4().simple()));
        let written = self
            .write_backup(&target, &snapshot, info.to_string())
            .await;
        // Also after a failure, which may leave part of a snapshot.
        let _ = tokio::fs::remove_file(&snapshot).await;
        written?;
        let size = tokio::fs::metadata(&target)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
        info!("Backed up to {name} ({size} bytes)");
        self.prune().await;
        Ok(Backup {
            name,
            kind,
            size,
            created_at: now.timestamp(),
        })
    }

    /// Snapshot the database and zip it up with the settings.
    async fn write_backup(&self, target: &Path, snapshot: &Path, info: String) -> Result<()> {
        self.db.backup(snapshot.to_path_buf()).await?;
        let config = {
            let cfg = self.config.read().map_err(|_| internal("config lock"))?;
            toml::to_string_pretty(&*cfg).map_err(internal)?
        };
        let (target, snapshot) = (target.to_path_buf(), snapshot.to_path_buf());
        tokio::task::spawn_blocking(move || write_zip(&target, &config, &snapshot, &info))
            .await
            .map_err(internal)?
            .map_err(|e| internal(format!("Writing the backup failed: {e}")))
    }

    /// Keep only the newest scheduled backups, as many as the settings say.
    /// Backups made by hand, uploaded or made before a restore stay until
    /// someone deletes them.
    async fn prune(&self) {
        let keep = self.settings().keep.max(1) as usize;
        let old: Vec<Backup> = self
            .list()
            .await
            .into_iter()
            .filter(|b| b.kind == Kind::Scheduled)
            .skip(keep)
            .collect();
        for b in old {
            if let Err(e) = tokio::fs::remove_file(self.dir().join(&b.name)).await {
                warn!("Couldn't remove old backup {}: {e}", b.name);
            }
        }
    }

    pub async fn delete(&self, name: &str) -> Result<()> {
        let path = self.path_of(name)?;
        tokio::fs::remove_file(path).await.map_err(internal)
    }

    /// Keep an uploaded backup, once it checks out.
    async fn upload(&self, bytes: web::Bytes) -> Result<Backup> {
        let _busy = self.busy.lock().await;
        let checked = tokio::task::spawn_blocking({
            let bytes = bytes.clone();
            move || read_backup(std::io::Cursor::new(bytes)).map(|_| ())
        })
        .await
        .map_err(internal)?;
        checked?;
        let dir = self.dir();
        tokio::fs::create_dir_all(&dir).await.map_err(internal)?;
        let now = Utc::now();
        let name = format!("playarr-{}-uploaded.zip", now.format("%Y%m%d-%H%M%S"));
        tokio::fs::write(dir.join(&name), &bytes)
            .await
            .map_err(internal)?;
        Ok(Backup {
            name,
            kind: Kind::Uploaded,
            size: bytes.len() as u64,
            created_at: now.timestamp(),
        })
    }

    /// Get a backup ready to replace the current settings and database at
    /// the next start, after keeping a backup of how things are now.
    pub async fn stage_restore(&self, name: &str) -> Result<Backup> {
        let _busy = self.busy.lock().await;
        let path = self.path_of(name)?;
        let file = std::fs::File::open(&path).map_err(internal)?;
        let (config, db) = tokio::task::spawn_blocking(move || read_backup(file))
            .await
            .map_err(internal)??;
        let before = self.create_locked(Kind::PreRestore).await?;
        let pending = self.root.join(PENDING);
        let _ = tokio::fs::remove_dir_all(&pending).await;
        tokio::fs::create_dir_all(&pending)
            .await
            .map_err(internal)?;
        tokio::fs::write(pending.join("playarr.db"), db)
            .await
            .map_err(internal)?;
        // The config goes last: it marks the folder as complete.
        tokio::fs::write(pending.join("config.toml"), config)
            .await
            .map_err(internal)?;
        info!(
            "Restoring {name} at the next start; the current state is in {}",
            before.name
        );
        Ok(before)
    }

    /// Make the scheduled backups, for as long as the server runs.
    pub async fn run(self) {
        let task = crate::tasks::register(
            "backup",
            "Scheduled backup",
            "Backs up Playarr's settings and database, and keeps the newest few",
            true,
        );
        task.wait(Duration::from_secs(5 * 60)).await;
        loop {
            let settings = self.settings();
            task.set_off(!settings.scheduled);
            let every = settings.every_days.clamp(1, 90) as i64 * 86_400;
            let last = self
                .list()
                .await
                .into_iter()
                .find(|b| b.kind == Kind::Scheduled)
                .map(|b| b.created_at);
            let due = last.map_or(0, |at| at + every);
            let now = Utc::now().timestamp();
            let mut failed = false;
            if settings.scheduled && due <= now {
                let mut run = task.start();
                match self.create(Kind::Scheduled).await {
                    Ok(_) => continue,
                    Err(e) => {
                        warn!("Scheduled backup failed: {e}");
                        run.fail(e);
                        failed = true;
                    }
                }
            }
            // Look again within the hour, in case the settings change.
            let wait = retry_wait(due - now, failed);
            if settings.scheduled {
                task.set_next(Some(if failed { now + wait as i64 } else { due }));
            }
            if tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(wait)) => false,
                _ = task.woken() => true,
            } && !failed
            {
                // After a failure the loop itself tries again.
                let mut run = task.start();
                if let Err(e) = self.create(Kind::Scheduled).await {
                    run.fail(e);
                }
            }
        }
    }
}

/// Seconds to wait before looking again, `until_due` seconds before the next
/// scheduled backup. A failed one is overdue, so it waits the full hour.
fn retry_wait(until_due: i64, failed: bool) -> u64 {
    if failed {
        3600
    } else {
        until_due.clamp(60, 3600) as u64
    }
}

/// Write the zip beside `target` and move it there once complete; a failed one
/// is removed.
fn write_zip(target: &Path, config: &str, db: &Path, info: &str) -> std::io::Result<()> {
    let partial = target.with_extension("zip.partial");
    let written = write_entries(&partial, config, db, info)
        .and_then(|_| std::fs::rename(&partial, target));
    if written.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    written
}

fn write_entries(partial: &Path, config: &str, db: &Path, info: &str) -> std::io::Result<()> {
    let file = std::fs::File::create(partial)?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(file));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true)
        .last_modified_time(zip_time());
    let fail = |e: zip::result::ZipError| std::io::Error::other(e.to_string());
    zip.start_file("backup.json", options).map_err(fail)?;
    zip.write_all(info.as_bytes())?;
    zip.start_file("config.toml", options).map_err(fail)?;
    zip.write_all(config.as_bytes())?;
    zip.start_file("playarr.db", options).map_err(fail)?;
    std::io::copy(&mut std::fs::File::open(db)?, &mut zip)?;
    zip.finish().map_err(fail)?.flush()
}

/// Now, in the local time zip files keep.
fn zip_time() -> zip::DateTime {
    use chrono::{Datelike, Timelike};
    let t = chrono::Local::now().naive_local();
    zip::DateTime::from_date_and_time(
        t.year() as u16,
        t.month() as u8,
        t.day() as u8,
        t.hour() as u8,
        t.minute() as u8,
        t.second() as u8,
    )
    .unwrap_or_default()
}

/// The settings and database in a backup, checked: the settings must read
/// as Playarr's, and the database must be SQLite from this version of
/// Playarr or an older one.
fn read_backup<R: Read + std::io::Seek>(reader: R) -> Result<(String, Vec<u8>)> {
    let bad = |why: &str| Error::BadRequest(format!("That isn't a Playarr backup: {why}"));
    let mut zip = zip::ZipArchive::new(reader).map_err(|_| bad("not a zip file"))?;
    let mut config = String::new();
    zip.by_name("config.toml")
        .map_err(|_| bad("config.toml is missing"))?
        .read_to_string(&mut config)
        .map_err(|_| bad("config.toml can't be read"))?;
    toml::from_str::<AppConfig>(&config).map_err(|e| bad(&format!("config.toml: {e}")))?;
    let mut db = Vec::new();
    zip.by_name("playarr.db")
        .map_err(|_| bad("playarr.db is missing"))?
        .read_to_end(&mut db)
        .map_err(|_| bad("playarr.db can't be read"))?;
    if !db.starts_with(SQLITE_HEADER) || db.len() < 100 {
        return Err(bad("playarr.db isn't a database"));
    }
    // SQLite keeps PRAGMA user_version at offset 60; it counts the
    // migrations applied.
    let version = u32::from_be_bytes([db[60], db[61], db[62], db[63]]) as usize;
    if version > crate::db::migrations::count() {
        return Err(Error::BadRequest(
            "That backup is from a newer version of Playarr; update Playarr first".into(),
        ));
    }
    Ok((config, db))
}

/// Move a restore that was got ready into place. Called at start, before
/// the config is read and the database opened. The current files are kept
/// beside the restored ones with a `.before-restore` suffix until the next
/// restore.
pub fn apply_pending(root: &Path, config_path: &Path, db_path: &Path) {
    let pending = root.join(PENDING);
    if !pending.join("config.toml").is_file() || !pending.join("playarr.db").is_file() {
        return;
    }
    info!("Restoring a backup");
    // On Windows the old process may still be closing its database; files
    // that are open can't be moved, so try for a while.
    let mut moved = false;
    for _ in 0..60 {
        if set_aside(db_path).is_ok() {
            moved = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    if !moved {
        warn!("The database is still in use; the backup will be restored at the next start");
        return;
    }
    let done = std::fs::rename(pending.join("playarr.db"), db_path)
        .and_then(|_| {
            let _ = std::fs::copy(
                config_path,
                config_path.with_extension("toml.before-restore"),
            );
            std::fs::rename(pending.join("config.toml"), config_path)
        })
        .and_then(|_| std::fs::remove_dir_all(&pending));
    match done {
        Ok(()) => info!("Backup restored"),
        Err(e) => warn!("Restoring the backup failed: {e}"),
    }
}

/// Move the database and its write-ahead log aside, so none of the old
/// state mixes into the restored one.
fn set_aside(db_path: &Path) -> std::io::Result<()> {
    let suffixed = |p: &Path, s: &str| {
        let mut os = p.as_os_str().to_owned();
        os.push(s);
        PathBuf::from(os)
    };
    for extra in ["", "-wal", "-shm"] {
        let from = suffixed(db_path, extra);
        if from.exists() {
            let to = suffixed(db_path, &format!("{extra}.before-restore"));
            let _ = std::fs::remove_file(&to);
            std::fs::rename(&from, &to)?;
        }
    }
    Ok(())
}

/* Routes ─────────────────────────────────────────────────────────────────── */

/// Downloading, uploading and restoring a backup are the Plex server
/// owner's: a backup holds every key and password in the settings.
async fn owner(req: &HttpRequest) -> Result<std::sync::Arc<Access>> {
    let access = users::current(req).await?;
    if !access.owner {
        return Err(Error::Forbidden(
            "Only the server owner can download, upload or restore backups".into(),
        ));
    }
    Ok(access)
}

#[derive(Serialize)]
struct Overview {
    settings: BackupsConfig,
    backups: Vec<Backup>,
    /// Where the backups are kept.
    folder: String,
    /// Whether the signed-in user may download, upload and restore.
    can_restore: bool,
}

async fn overview(req: HttpRequest, backups: web::Data<Backups>) -> Result<HttpResponse> {
    let access = require(&req, Permission::SettingsManage).await?;
    Ok(HttpResponse::Ok().json(Overview {
        settings: backups.settings(),
        backups: backups.list().await,
        folder: backups.dir().display().to_string(),
        can_restore: access.owner,
    }))
}

async fn create(req: HttpRequest, backups: web::Data<Backups>) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    Ok(HttpResponse::Ok().json(backups.create(Kind::Manual).await?))
}

async fn save_settings(
    req: HttpRequest,
    backups: web::Data<Backups>,
    body: web::Json<BackupsConfig>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let mut settings = body.into_inner();
    settings.every_days = settings.every_days.clamp(1, 90);
    settings.keep = settings.keep.clamp(1, 100);
    // Saved under the lock, so saves can't overlap or land out of order.
    {
        let mut cfg = backups
            .config
            .write()
            .map_err(|_| internal("config lock"))?;
        cfg.backups = settings.clone();
        crate::config::save_config(&cfg).map_err(internal)?;
    }
    backups.prune().await;
    Ok(HttpResponse::Ok().json(settings))
}

async fn download(
    req: HttpRequest,
    backups: web::Data<Backups>,
    name: web::Path<String>,
) -> Result<HttpResponse> {
    owner(&req).await?;
    let path = backups.path_of(&name)?;
    let file = actix_files::NamedFile::open(&path)
        .map_err(internal)?
        .set_content_type("application/zip".parse().expect("valid mime"))
        .set_content_disposition(actix_web::http::header::ContentDisposition::attachment(
            name.as_str(),
        ));
    users::mark_logged(&req);
    Ok(file.into_response(&req))
}

async fn delete(
    req: HttpRequest,
    backups: web::Data<Backups>,
    name: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    backups.delete(&name).await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

async fn upload(
    req: HttpRequest,
    backups: web::Data<Backups>,
    body: web::Bytes,
) -> Result<HttpResponse> {
    owner(&req).await?;
    let saved = backups.upload(body).await?;
    users::mark_logged(&req);
    Ok(HttpResponse::Ok().json(saved))
}

#[derive(Serialize)]
struct Restoring {
    /// The backup of how things were, to go back to.
    before: Backup,
    restarting: bool,
}

/// Restore a backup: Playarr restarts and comes back with its settings and
/// database.
async fn restore(
    req: HttpRequest,
    backups: web::Data<Backups>,
    name: web::Path<String>,
) -> Result<HttpResponse> {
    owner(&req).await?;
    let before = backups.stage_restore(&name).await?;
    users::mark_logged(&req);
    if !cfg!(test) {
        // Answer first, then stop.
        actix_web::rt::spawn(async {
            tokio::time::sleep(Duration::from_millis(500)).await;
            crate::update::request_restart();
        });
    }
    Ok(HttpResponse::Ok().json(Restoring {
        before,
        restarting: true,
    }))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/backups")
            .route(web::get().to(overview))
            .route(web::post().to(create)),
    )
    .service(
        web::resource("/backups/settings")
            .guard(guard::Put())
            .to(save_settings),
    )
    .service(
        web::resource("/backups/upload")
            .app_data(web::PayloadConfig::new(MAX_UPLOAD))
            .guard(guard::Post())
            .to(upload),
    )
    .service(
        web::resource("/backups/{name}")
            .route(web::get().to(download))
            .route(web::delete().to(delete)),
    )
    .service(
        web::resource("/backups/{name}/restore")
            .guard(guard::Post())
            .to(restore),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_read_and_nothing_else_passes() {
        let (at, kind) = parse_name("playarr-20261216-140501-scheduled.zip").unwrap();
        assert_eq!(kind, Kind::Scheduled);
        assert_eq!(
            at,
            Utc.with_ymd_and_hms(2026, 12, 16, 14, 5, 1)
                .unwrap()
                .timestamp()
        );
        assert_eq!(
            parse_name("playarr-20261216-140501-pre-restore.zip")
                .unwrap()
                .1,
            Kind::PreRestore
        );
        for bad in [
            "../config.toml",
            "playarr-20261216-140501-manual.zip/../x",
            "playarr-2026-manual.zip",
            "x.zip",
        ] {
            assert!(parse_name(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_failed_backup_waits_and_leaves_no_partial_file() {
        assert_eq!(retry_wait(-500, true), 3600);
        assert_eq!(retry_wait(-500, false), 60);
        let root =
            std::env::temp_dir().join(format!("playarr-partial-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&root).unwrap();
        let target = root.join("playarr-20261216-140501-scheduled.zip");
        assert!(write_zip(&target, "", &root.join("missing.db"), "{}").is_err());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_pending_restore_replaces_the_files_and_keeps_the_old_ones() {
        let root =
            std::env::temp_dir().join(format!("playarr-restore-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(root.join(PENDING)).unwrap();
        let (config, db) = (root.join("config.toml"), root.join("playarr.db"));
        std::fs::write(&config, "old config").unwrap();
        std::fs::write(&db, "old db").unwrap();
        std::fs::write(root.join("playarr.db-wal"), "old wal").unwrap();
        std::fs::write(root.join(PENDING).join("playarr.db"), "new db").unwrap();
        std::fs::write(root.join(PENDING).join("config.toml"), "new config").unwrap();
        apply_pending(&root, &config, &db);
        assert_eq!(std::fs::read_to_string(&db).unwrap(), "new db");
        assert_eq!(std::fs::read_to_string(&config).unwrap(), "new config");
        assert!(
            !root.join("playarr.db-wal").exists(),
            "the old log doesn't mix in"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("playarr.db.before-restore")).unwrap(),
            "old db"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("config.toml.before-restore")).unwrap(),
            "old config"
        );
        assert!(!root.join(PENDING).exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
