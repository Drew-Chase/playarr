//! Playarr's own log and Plex's (`/logs`).
//!
//! Everything Playarr logs also goes to `logs/playarr.log` beside the config
//! file. Tokens and keys are left out of both. A thread writes the file, so
//! logging never waits for the disk. Plex gives its logs as one zip, which is kept for a few
//! minutes while someone reads them.

use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, get, web};
use log::{LevelFilter, Log, Metadata, Record};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Mutex;

use crate::config::config_path;
use crate::http_error::{Error, Result, scrub_secrets};
use crate::plex::client::PlexClient;
use crate::users::{self, Permission};

const NAME: &str = "playarr";
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// Older files, besides the one being written.
const KEEP: usize = 4;
/// Lines waiting for the disk. More are dropped rather than held in memory.
const WAITING: usize = 4096;

const PLEX_KEPT: Duration = Duration::from_secs(5 * 60);
const PLEX_MAX: u64 = 200 * 1024 * 1024;
/// The most that is read of one Plex log.
const PLEX_FILE_MAX: u64 = 64 * 1024 * 1024;

fn folder() -> PathBuf {
    config_path().with_file_name("logs")
}

/* Writing ────────────────────────────────────────────────────────────────── */

struct Tee {
    console: pretty_env_logger::env_logger::Logger,
    file: SyncSender<String>,
}

impl Log for Tee {
    fn enabled(&self, metadata: &Metadata) -> bool {
        self.console.enabled(metadata)
    }

    fn log(&self, record: &Record) {
        if !self.console.matches(record) {
            return;
        }
        let text = scrub_secrets(&record.args().to_string());
        self.console.log(
            &Record::builder()
                .metadata(record.metadata().clone())
                .args(format_args!("{text}"))
                .module_path(record.module_path())
                .file(record.file())
                .line(record.line())
                .build(),
        );
        let _ = self.file.try_send(format!(
            "{} {:<5} [{}] {}\n",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"),
            record.level(),
            record.target(),
            text,
        ));
    }

    fn flush(&self) {
        self.console.flush();
    }
}

/// Log to the console and to the file. `RUST_LOG` is respected as before.
pub fn init(level: LevelFilter) {
    let console = pretty_env_logger::env_logger::builder()
        .filter_level(level)
        // It logs every device it hears on the network (printers and all)
        .filter_module("mdns_sd", LevelFilter::Warn)
        .format_timestamp(None)
        .build();
    let (file, lines) = sync_channel(WAITING);
    let max = console.filter();
    let spawned = std::thread::Builder::new()
        .name("log".into())
        .spawn(move || write(&folder(), MAX_FILE, lines));
    if log::set_boxed_logger(Box::new(Tee { console, file })).is_ok() {
        log::set_max_level(max);
    }
    if let Err(e) = spawned {
        log::warn!("No log file is written: {e}");
    }
}

fn file_name(age: usize) -> String {
    match age {
        0 => format!("{NAME}.log"),
        n => format!("{NAME}.{n}.log"),
    }
}

fn open(folder: &Path) -> std::io::Result<(BufWriter<File>, u64)> {
    fs::create_dir_all(folder)?;
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(folder.join(file_name(0)))?;
    let size = file.metadata()?.len();
    Ok((BufWriter::new(file), size))
}

fn rotate(folder: &Path) {
    let _ = fs::remove_file(folder.join(file_name(KEEP)));
    for age in (0..KEEP).rev() {
        let _ = fs::rename(folder.join(file_name(age)), folder.join(file_name(age + 1)));
    }
}

/// Write lines until the logger is gone. Can't log its own problems; without
/// a file there is still the console.
fn write(folder: &Path, max: u64, lines: Receiver<String>) {
    let Ok((mut file, mut size)) = open(folder) else {
        return;
    };
    while let Ok(line) = lines.recv() {
        let mut next = Some(line);
        while let Some(line) = next {
            if size > 0 && size + line.len() as u64 > max {
                let _ = file.flush();
                // Windows doesn't rename open files
                drop(file);
                rotate(folder);
                match open(folder) {
                    Ok(opened) => (file, size) = opened,
                    Err(_) => return,
                }
            }
            if file.write_all(line.as_bytes()).is_ok() {
                size += line.len() as u64;
            }
            next = lines.try_recv().ok();
        }
        let _ = file.flush();
    }
}

/* Reading ────────────────────────────────────────────────────────────────── */

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, PartialOrd)]
#[serde(rename_all = "lowercase")]
enum Level {
    Error,
    Warn,
    Info,
    Debug,
    Trace,
}

impl Level {
    fn parse(word: &str) -> Option<Self> {
        Some(match word {
            "ERROR" | "CRITICAL" | "FATAL" => Level::Error,
            "WARN" | "WARNING" => Level::Warn,
            "INFO" => Level::Info,
            "DEBUG" => Level::Debug,
            "TRACE" | "VERBOSE" => Level::Trace,
            _ => return None,
        })
    }
}

#[derive(Serialize, Debug, PartialEq)]
struct Line {
    time: Option<String>,
    level: Option<Level>,
    text: String,
}

/// "2026-12-15 23:06:01.123 INFO  [playarr] text", Plex's
/// "Dec 15, 2026 23:06:01.123 [0x7f] DEBUG - text" and what its plugins write,
/// "2026-12-15 23:06:01,123 (7f) :  INFO (sandbox:19) - text".
static FORMAT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?P<time>(?:[A-Z][a-z]{2} \d{1,2}, \d{4}|\d{4}-\d\d-\d\d)[ T]\d\d:\d\d:\d\d(?:[.,]\d+)?)\s+(?:\[\w+\]\s+|\(\w+\)\s*:\s*)?(?P<level>[A-Z]+)\s+(?:- )?(?P<text>.*)$",
    )
    .expect("valid pattern")
});

/// The last `limit` entries of a log at least as serious as `level` that
/// contain `search`, and how many there are. Lines that don't start an entry
/// belong to the one before.
fn read(log: &str, level: Option<Level>, search: &str, limit: usize) -> (Vec<Line>, usize) {
    let search = search.to_lowercase();
    let mut kept: VecDeque<Line> = VecDeque::new();
    let mut total = 0;
    let mut finish = |line: Option<Line>| {
        let Some(line) = line else { return };
        let serious = level.is_none_or(|l| line.level.is_some_and(|is| is <= l));
        if serious && (search.is_empty() || line.text.to_lowercase().contains(&search)) {
            total += 1;
            if kept.len() == limit {
                kept.pop_front();
            }
            kept.push_back(line);
        }
    };
    let mut open: Option<Line> = None;
    for row in log.lines() {
        let found = FORMAT
            .captures(row)
            .and_then(|c| Some((Level::parse(&c["level"])?, c)));
        match (found, &mut open) {
            (Some((level, c)), _) => finish(open.replace(Line {
                time: Some(c["time"].to_string()),
                level: Some(level),
                text: c["text"].to_string(),
            })),
            (None, Some(line)) if line.time.is_some() => {
                line.text.push('\n');
                line.text.push_str(row);
            }
            _ => finish(open.replace(Line {
                time: None,
                level: None,
                text: row.to_string(),
            })),
        }
    }
    finish(open);
    (kept.into(), total)
}

#[derive(Serialize, Debug)]
struct LogFile {
    name: String,
    size: u64,
    /// Seconds since 1970.
    modified: Option<i64>,
}

fn own_files(folder: &Path) -> Vec<LogFile> {
    (0..=KEEP)
        .filter_map(|age| {
            let name = file_name(age);
            let meta = fs::metadata(folder.join(&name)).ok()?;
            let modified = meta
                .modified()
                .ok()
                .map(|t| chrono::DateTime::<chrono::Utc>::from(t).timestamp());
            Some(LogFile {
                name,
                size: meta.len(),
                modified,
            })
        })
        .collect()
}

/// The logs in Plex's zip, the server's own one first.
fn plex_files(zip: &[u8]) -> std::io::Result<Vec<LogFile>> {
    let mut archive = zip::ZipArchive::new(Cursor::new(zip))?;
    let mut files = Vec::new();
    for i in 0..archive.len() {
        let file = archive.by_index(i)?;
        let name = file.name()?.into_owned();
        if file.is_file() && name.ends_with(".log") {
            files.push(LogFile {
                name,
                size: file.size(),
                modified: None,
            });
        }
    }
    files.sort_by_key(|f| {
        let base = f.name.rsplit('/').next().unwrap_or_default();
        (!base.starts_with("Plex Media Server"), f.name.clone())
    });
    Ok(files)
}

fn plex_file(zip: &[u8], name: &str) -> std::io::Result<Option<String>> {
    let mut archive = zip::ZipArchive::new(Cursor::new(zip))?;
    let Ok(file) = archive.by_name(name) else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take(PLEX_FILE_MAX).read_to_end(&mut bytes)?;
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

/* Endpoints ──────────────────────────────────────────────────────────────── */

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Source {
    Playarr,
    Plex,
}

type Kept = Option<(Instant, Arc<Vec<u8>>)>;

#[derive(Clone)]
pub struct Logs {
    folder: PathBuf,
    plex: Arc<Mutex<Kept>>,
}

impl Logs {
    pub fn new() -> Self {
        Self::at(folder())
    }

    pub fn at(folder: PathBuf) -> Self {
        Self {
            folder,
            plex: Arc::default(),
        }
    }

    /// Plex's logs as it has them now, or a few minutes ago. One reader at a
    /// time fetches them; the others wait for it.
    async fn plex(&self, plex: &PlexClient, refresh: bool) -> Result<Arc<Vec<u8>>> {
        let mut kept = self.plex.lock().await;
        if let Some((at, zip)) = kept.as_ref()
            && !refresh
            && at.elapsed() < PLEX_KEPT
        {
            return Ok(zip.clone());
        }
        *kept = None;
        let failed = |_| Error::UpstreamError("Plex didn't send its logs".to_string());
        let mut response = plex
            .get("/diagnostics/logs")?
            .timeout(Duration::from_secs(120))
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(failed)?;
        let mut zip = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(failed)? {
            if (zip.len() + chunk.len()) as u64 > PLEX_MAX {
                return Err(Error::UpstreamError("Plex's logs are too big".to_string()));
            }
            zip.extend_from_slice(&chunk);
        }
        let zip = Arc::new(zip);
        *kept = Some((Instant::now(), zip.clone()));
        Ok(zip)
    }

    /// One log as text. Plex masks its tokens; what it misses is masked here.
    async fn text(&self, plex: &PlexClient, source: Source, name: &str) -> Result<String> {
        let missing = || Error::NotFound("There is no such log".to_string());
        let name = name.to_string();
        let text = match source {
            Source::Playarr => {
                if !(0..=KEEP).any(|age| file_name(age) == name) {
                    return Err(missing());
                }
                let path = self.folder.join(name);
                blocking(move || Ok(fs::read(path).ok())).await?
            }
            Source::Plex => {
                let zip = self.plex(plex, false).await?;
                blocking(move || {
                    Ok(plex_file(&zip, &name)?.map(|text| {
                        text.lines()
                            .flat_map(|l| [scrub_secrets(l), "\n".to_string()])
                            .collect::<String>()
                            .into_bytes()
                    }))
                })
                .await?
            }
        };
        text.map(|t| String::from_utf8_lossy(&t).into_owned())
            .ok_or_else(missing)
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> std::io::Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| color_eyre::eyre::eyre!("{e}"))?
        .map_err(|e| Error::UpstreamError(format!("The logs can't be read: {e}")))
}

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    refresh: bool,
}

/// The log files there are.
#[get("/{source}")]
async fn list(
    req: HttpRequest,
    logs: web::Data<Logs>,
    plex: web::Data<PlexClient>,
    source: web::Path<Source>,
    query: web::Query<ListQuery>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let files = match *source {
        Source::Playarr => {
            let folder = logs.folder.clone();
            blocking(move || Ok(own_files(&folder))).await?
        }
        Source::Plex => {
            let zip = logs.plex(&plex, query.refresh).await?;
            blocking(move || plex_files(&zip)).await?
        }
    };
    Ok(HttpResponse::Ok().json(files))
}

#[derive(Deserialize)]
struct EntriesQuery {
    file: String,
    level: Option<Level>,
    #[serde(default)]
    q: String,
    limit: Option<usize>,
}

/// The last entries of a log that match, oldest first.
#[get("/{source}/entries")]
async fn entries(
    req: HttpRequest,
    logs: web::Data<Logs>,
    plex: web::Data<PlexClient>,
    source: web::Path<Source>,
    query: web::Query<EntriesQuery>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let text = logs.text(&plex, *source, &query.file).await?;
    let query = query.into_inner();
    let limit = query.limit.unwrap_or(500).clamp(1, 5000);
    let (lines, total) =
        blocking(move || Ok(read(&text, query.level, query.q.trim(), limit))).await?;
    Ok(HttpResponse::Ok().json(json!({ "lines": lines, "total": total })))
}

#[derive(Deserialize)]
struct FileQuery {
    file: String,
}

/// A whole log as a file.
#[get("/{source}/download")]
async fn download(
    req: HttpRequest,
    logs: web::Data<Logs>,
    plex: web::Data<PlexClient>,
    source: web::Path<Source>,
    query: web::Query<FileQuery>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let text = logs.text(&plex, *source, &query.file).await?;
    let name: String = query
        .file
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || " .-_".contains(*c))
        .collect();
    Ok(HttpResponse::Ok()
        .content_type("text/plain; charset=utf-8")
        .insert_header((
            "Content-Disposition",
            format!("attachment; filename=\"{name}\""),
        ))
        .body(text))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/logs")
            .service(list)
            .service(entries)
            .service(download),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOG: &str = "2026-12-15 23:06:01.123 INFO  [playarr_lib] Starting\n\
        2026-12-15 23:06:02.000 ERROR [playarr_lib::db] It broke\n  in two\n\
        Dec 15, 2026 23:06:03.456 [0x7f12] DEBUG - [Req#1] Request: GET /\n\
        2026-12-15 23:06:04,789 (7f1) :  WARNING (sandbox:19) - From a plugin\n";

    #[test]
    fn entries_are_read_in_every_format() {
        let (lines, total) = read(LOG, None, "", 10);
        assert_eq!(total, 4);
        let seen: Vec<_> = lines
            .iter()
            .map(|l| (l.level.unwrap(), l.text.as_str()))
            .collect();
        assert_eq!(
            seen,
            [
                (Level::Info, "[playarr_lib] Starting"),
                (Level::Error, "[playarr_lib::db] It broke\n  in two"),
                (Level::Debug, "[Req#1] Request: GET /"),
                (Level::Warn, "(sandbox:19) - From a plugin"),
            ]
        );
        assert_eq!(lines[2].time.as_deref(), Some("Dec 15, 2026 23:06:03.456"));
    }

    #[test]
    fn entries_are_filtered_and_the_last_are_kept() {
        let (lines, total) = read(LOG, Some(Level::Warn), "", 1);
        assert_eq!((total, lines[0].level), (2, Some(Level::Warn)));
        assert_eq!(read(LOG, None, "IN TWO", 10).1, 1);
        assert_eq!(read("no format\nat all", None, "", 10).1, 2);
        assert_eq!(read("no format", Some(Level::Trace), "", 10).1, 0);
        assert_eq!(read("", None, "", 10).1, 0);
    }

    #[test]
    fn files_rotate() {
        let dir = std::env::temp_dir().join(format!("playarr-logs-{}", uuid::Uuid::new_v4()));
        let (send, lines) = sync_channel(100);
        for i in 0..40 {
            send.send(format!("line {i:03}\n")).unwrap();
        }
        drop(send);
        write(&dir, 45, lines);
        let files = own_files(&dir);
        assert_eq!(files.len(), KEEP + 1);
        assert!(files.iter().all(|f| f.size <= 45));
        let newest = fs::read_to_string(dir.join(file_name(0))).unwrap();
        assert!(newest.ends_with("line 039\n"), "{newest}");
        fs::remove_dir_all(dir).unwrap();
    }
}
