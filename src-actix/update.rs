//! Updates of Playarr itself and of Plex Media Server (`/api/updates`).
//!
//! Playarr looks at its GitHub releases twice a day. Where it can replace its
//! own executable it installs a release and starts again; elsewhere (Docker,
//! a folder it can't write to) it says how to update. The tray uses the same
//! code. Plex looks for, downloads and installs its own updates; Playarr only
//! asks it to.

use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use actix_web::{HttpRequest, HttpResponse, get, post, put, web};
use log::{debug, error, info, warn};
use reqwest::Method;
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::Notify;

use crate::config::{SharedConfig, save_config};
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::notifications::{Notifications, watch};
use crate::plex::client::PlexClient;
use crate::users::{self, Permission};

pub const CURRENT: &str = env!("CARGO_PKG_VERSION");
const RELEASES: &str = "https://api.github.com/repos/Drew-Chase/playarr/releases?per_page=30";
const CHECK_EVERY: Duration = Duration::from_secs(12 * 3600);
/// Releases are some 15 MB.
const MAX_DOWNLOAD: u64 = 200 * 1024 * 1024;
/// How long Plex may take to download an update.
const PLEX_DOWNLOAD: Duration = Duration::from_secs(30 * 60);
/// How long Plex may take to install it and come back.
const PLEX_INSTALL: Duration = Duration::from_secs(10 * 60);

/* Restarting ─────────────────────────────────────────────────────────────── */

static RESTART: AtomicBool = AtomicBool::new(false);
static STOP: LazyLock<Notify> = LazyLock::new(Notify::new);
/// Where this executable is, read before an update replaces it: on Linux the
/// path of a replaced one ends in " (deleted)".
static EXE: LazyLock<Option<PathBuf>> = LazyLock::new(|| std::env::current_exe().ok());

/// Remember where the executable is. Called first thing.
pub fn init() {
    LazyLock::force(&EXE);
}

/// Stop the server, and start this executable again once it has stopped.
pub fn request_restart() {
    RESTART.store(true, Ordering::Release);
    STOP.notify_one();
}

pub fn restart_requested() -> bool {
    RESTART.load(Ordering::Acquire)
}

/// Resolves when a restart is asked for.
pub async fn stopped() {
    STOP.notified().await;
}

/// Start this executable again with the same arguments. Only returns when
/// that fails.
pub fn restart() -> std::io::Error {
    let Some(exe) = EXE.as_ref() else {
        return std::io::Error::other("the executable's path is not known");
    };
    let mut command = std::process::Command::new(exe);
    command.args(std::env::args_os().skip(1));
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Same process id, so whatever supervises Playarr keeps doing so.
        command.exec()
    }
    #[cfg(not(unix))]
    match command.spawn() {
        Ok(_) => std::process::exit(0),
        Err(e) => e,
    }
}

/* Releases ───────────────────────────────────────────────────────────────── */

#[derive(Clone, Debug, Deserialize)]
struct Asset {
    name: String,
    #[serde(default)]
    size: u64,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Release {
    pub version: String,
    /// Markdown.
    pub notes: String,
    pub url: String,
    published_at: Option<String>,
    #[serde(skip)]
    assets: Vec<Asset>,
}

/// The releases after `current`, newest first, without drafts and prereleases.
fn newer(releases: Vec<GithubRelease>, current: &str) -> Vec<Release> {
    let parse = |tag: &str| Version::parse(tag.trim_start_matches('v')).ok();
    let Some(current) = parse(current) else {
        return Vec::new();
    };
    let mut list: Vec<(Version, Release)> = releases
        .into_iter()
        .filter(|r| !r.draft && !r.prerelease)
        .filter_map(|r| {
            let version = parse(&r.tag_name).filter(|v| *v > current)?;
            let release = Release {
                version: version.to_string(),
                notes: r.body.unwrap_or_default(),
                url: Some(r.html_url)
                    .filter(|u| u.starts_with("https://github.com/"))
                    .unwrap_or_default(),
                published_at: r.published_at,
                assets: r.assets,
            };
            Some((version, release))
        })
        .collect();
    list.sort_by(|a, b| b.0.cmp(&a.0));
    list.into_iter().map(|(_, r)| r).collect()
}

/* Whether this copy can update itself ────────────────────────────────────── */

/// Why Playarr can't install an update itself, and what to do instead.
#[derive(Clone, Debug, PartialEq, Serialize)]
struct Blocked {
    /// `development`, `container`, `platform` or `permission`.
    reason: &'static str,
    message: &'static str,
    /// To run in a terminal, where there is one.
    command: Option<String>,
}

/// The release file this build updates from, as `release.yml` names them.
/// Linux has a desktop one, because the tray needs GTK.
fn asset_name() -> Option<String> {
    let arch = std::env::consts::ARCH;
    if cfg!(windows) && arch == "x86_64" {
        Some("playarr-x86_64-pc-windows-msvc.zip".into())
    } else if cfg!(target_os = "macos") {
        Some(format!("playarr-{arch}-apple-darwin.tar.gz"))
    } else if cfg!(all(target_os = "linux", target_env = "gnu"))
        && matches!(arch, "x86_64" | "aarch64")
    {
        let desktop = if cfg!(feature = "tray") {
            "desktop-"
        } else {
            ""
        };
        Some(format!("playarr-{desktop}{arch}-unknown-linux-gnu.tar.gz"))
    } else {
        None
    }
}

fn in_container() -> bool {
    std::env::var_os("PLAYARR_CONTAINER").is_some()
        || std::env::var_os("KUBERNETES_SERVICE_HOST").is_some()
        || Path::new("/.dockerenv").exists()
        || Path::new("/run/.containerenv").exists()
}

/// Replacing the executable takes a new file beside it.
fn can_write_beside(exe: &Path) -> bool {
    let Some(dir) = exe.parent() else {
        return false;
    };
    let probe = dir.join(format!(".playarr-{}", uuid::Uuid::new_v4()));
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

/// The command that updates a Linux install made by `installer.sh`.
fn installer_command() -> Option<String> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    // systemd sets this for its services.
    let service = std::env::var_os("INVOCATION_ID").is_some() && !cfg!(feature = "tray");
    let with = if service {
        format!("PLAYARR_SERVICE=1 PLAYARR_PORT={} ", crate::port())
    } else {
        String::new()
    };
    Some(format!(
        "curl -fsSL https://github.com/Drew-Chase/playarr/releases/latest/download/installer.sh | {with}sh"
    ))
}

/// Looks at the disk: not for the async threads.
fn blocked() -> Option<Blocked> {
    if in_container() {
        return Some(Blocked {
            reason: "container",
            message: "Playarr runs in a container. Pull the new image and start the container again.",
            command: Some("docker pull ghcr.io/drew-chase/playarr:latest".into()),
        });
    }
    if crate::DEBUG {
        return Some(Blocked {
            reason: "development",
            message: "This is a development build. Pull the new code to update it.",
            command: None,
        });
    }
    if asset_name().is_none() {
        return Some(Blocked {
            reason: "platform",
            message: "There is no ready-made build for this machine. Build the new version from source.",
            command: None,
        });
    }
    if !EXE.as_deref().is_some_and(can_write_beside) {
        return Some(Blocked {
            reason: "permission",
            message: if cfg!(target_os = "linux") {
                "Playarr may not write to the folder it is installed in. Run the installer again on its machine."
            } else {
                "Playarr may not write to the folder it is installed in. Download the new version and install it over this one."
            },
            command: installer_command(),
        });
    }
    None
}

/* State ──────────────────────────────────────────────────────────────────── */

/// How far an installation is.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(tag = "step", rename_all = "lowercase")]
enum Progress {
    #[default]
    Idle,
    Downloading {
        received: u64,
        total: u64,
    },
    Installing,
    Restarting,
    Failed {
        error: String,
    },
}

impl Progress {
    fn busy(&self) -> bool {
        !matches!(self, Progress::Idle | Progress::Failed { .. })
    }
}

#[derive(Default)]
struct State {
    releases: Vec<Release>,
    checked_at: Option<i64>,
    error: Option<String>,
    progress: Progress,
    plex: Progress,
}

#[derive(Clone)]
pub struct Updates {
    http: reqwest::Client,
    source: String,
    state: Arc<Mutex<State>>,
}

static SHARED: LazyLock<Updates> = LazyLock::new(|| Updates::new(RELEASES));

/// What went wrong, without the kind of error it is.
fn plain(e: &Error) -> String {
    let text = crate::http_error::scrub_secrets(&e.to_string());
    match text.split_once(": ") {
        Some((_, rest)) if !matches!(e, Error::Conflict(_)) => rest.to_string(),
        _ => text,
    }
}

fn problem(e: impl std::fmt::Display) -> Error {
    Error::UpstreamError(e.to_string())
}

impl Updates {
    fn new(source: &str) -> Self {
        Self {
            http: reqwest::Client::builder()
                .user_agent(concat!("playarr/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(30))
                .build()
                .unwrap_or_default(),
            source: source.to_string(),
            state: Arc::default(),
        }
    }

    /// The one the server and the tray share.
    pub fn shared() -> Self {
        SHARED.clone()
    }

    #[cfg(test)]
    pub fn from(source: &str) -> Self {
        Self::new(source)
    }

    fn with<T>(&self, f: impl FnOnce(&mut State) -> T) -> T {
        f(&mut self.state.lock().unwrap_or_else(|e| e.into_inner()))
    }

    async fn fetch(&self) -> Result<Vec<Release>> {
        let response = self
            .http
            .get(&self.source)
            .header("Accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(|_| problem("GitHub can't be reached"))?;
        if matches!(response.status().as_u16(), 403 | 429) {
            return Err(problem(
                "GitHub answers only so many checks an hour. Try again later",
            ));
        }
        if !response.status().is_success() {
            return Err(problem(format!(
                "GitHub answered with status {}",
                response.status().as_u16()
            )));
        }
        let releases = response
            .json()
            .await
            .map_err(|_| problem("GitHub's answer makes no sense"))?;
        Ok(newer(releases, CURRENT))
    }

    /// Look for newer releases. The newest one, when there is one.
    pub async fn check(&self) -> Result<Option<Release>> {
        let found = self.fetch().await;
        self.with(|s| {
            s.checked_at = Some(chrono::Utc::now().timestamp());
            s.error = found.as_ref().err().map(plain);
            if let Ok(list) = &found {
                s.releases = list.clone();
            }
        });
        Ok(found?.into_iter().next())
    }

    /// Claim the installation, so that there is only one.
    fn begin(&self) -> Result<Release> {
        self.with(|s| {
            if s.progress.busy() {
                return Err(Error::Conflict("An update is being installed".into()));
            }
            let release = s
                .releases
                .first()
                .cloned()
                .ok_or_else(|| Error::BadRequest("Playarr is up to date".into()))?;
            s.progress = Progress::Downloading {
                received: 0,
                total: 0,
            };
            Ok(release)
        })
    }

    /// Download a release, check it, put it in this one's place and restart.
    async fn install(&self, release: Release) -> Result<()> {
        let done = self.replace(&release).await;
        self.with(|s| {
            s.progress = match &done {
                Ok(()) => Progress::Restarting,
                Err(e) => Progress::Failed { error: plain(e) },
            }
        });
        match &done {
            Ok(()) => {
                info!("Updated to v{}, restarting", release.version);
                // Long enough for the page to see it happen.
                tokio::time::sleep(Duration::from_secs(2)).await;
                request_restart();
            }
            Err(e) => error!("Couldn't update to v{}: {e}", release.version),
        }
        done
    }

    /// Install the newest release, for the tray. Whether there was one.
    #[cfg(feature = "tray")]
    pub async fn update(&self, found: impl FnOnce(&str)) -> Result<Option<String>> {
        if let Some(b) = tokio::task::spawn_blocking(blocked).await.unwrap_or(None) {
            return Err(Error::BadRequest(b.message.into()));
        }
        if self.check().await?.is_none() {
            return Ok(None);
        }
        let release = self.begin()?;
        found(&release.version);
        let version = release.version.clone();
        self.install(release).await?;
        Ok(Some(version))
    }

    async fn replace(&self, release: &Release) -> Result<()> {
        let name = asset_name()
            .ok_or_else(|| Error::BadRequest("There is no build for this machine".into()))?;
        let binary = self.download(release, &name).await?;
        self.with(|s| s.progress = Progress::Installing);
        tokio::task::spawn_blocking(move || put_in_place(&binary))
            .await
            .map_err(problem)?
            .map_err(|e| problem(format!("The new version couldn't be installed: {e}")))
    }

    /// The executable out of a release's archive, checked against the release's
    /// checksums.
    async fn download(&self, release: &Release, name: &str) -> Result<Vec<u8>> {
        let find = |name: &str| {
            release
                .assets
                .iter()
                .find(|a| a.name == name)
                .ok_or_else(|| problem(format!("v{} has no {name}", release.version)))
        };
        let (archive, sums) = (find(name)?, find("SHA256SUMS")?);
        let sums = self
            .http
            .get(&sums.browser_download_url)
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| problem("The checksums couldn't be downloaded"))?
            .text()
            .await
            .map_err(|_| problem("The checksums couldn't be downloaded"))?;
        let expected = checksum_of(&sums, name)
            .ok_or_else(|| problem(format!("There is no checksum for {name}")))?
            .to_lowercase();

        let failed = |_| problem("The download failed");
        let mut response = self
            .http
            .get(&archive.browser_download_url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(failed)?;
        let total = response.content_length().unwrap_or(archive.size);
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(failed)? {
            if (bytes.len() + chunk.len()) as u64 > MAX_DOWNLOAD {
                return Err(problem("The download is far larger than a release"));
            }
            bytes.extend_from_slice(&chunk);
            let received = bytes.len() as u64;
            self.with(|s| s.progress = Progress::Downloading { received, total });
        }
        let zip = name.ends_with(".zip");
        tokio::task::spawn_blocking(move || {
            let actual: String = Sha256::digest(&bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            if actual != expected {
                return Err(problem(
                    "The download is damaged: its checksum is not the release's",
                ));
            }
            unpack(&bytes, zip).map_err(|e| problem(format!("The archive can't be read: {e}")))
        })
        .await
        .map_err(problem)?
    }

    /// Look for updates for as long as the server runs.
    pub async fn run(
        self,
        config: SharedConfig,
        plex: web::Data<PlexClient>,
        notifications: web::Data<Notifications>,
        db: Db,
    ) {
        let task = crate::tasks::register(
            "update-check",
            "Update check",
            "Looks for new versions of Playarr and Plex Media Server",
            true,
        );
        task.wait(Duration::from_secs(30)).await;
        loop {
            let on = config.read().is_ok_and(|c| c.updates.check);
            task.set_off(!on);
            if on {
                let mut run = task.start();
                match self.check().await {
                    Ok(Some(release)) => {
                        task.note(format!("Playarr {} is out", release.version));
                        watch::playarr_update(&notifications, &db, &release.version, &release.url)
                            .await;
                    }
                    Ok(None) => {}
                    Err(e) => {
                        debug!("Couldn't check for an update: {e}");
                        run.fail(format!("Playarr: {e}"));
                    }
                }
                match plex_status(&plex, true).await {
                    Ok(PlexUpdate {
                        version,
                        release: Some(new),
                        ..
                    }) => {
                        watch::plex_update(&notifications, &db, &new.version, &version).await;
                    }
                    Ok(_) => {}
                    Err(e) => {
                        debug!("Couldn't check for a Plex update: {e}");
                        run.fail(format!("Plex: {e}"));
                    }
                }
            } else {
                task.set_next(None);
            }
            task.wait(CHECK_EVERY).await;
        }
    }

    /// Have Plex download its update, and install it once it has.
    async fn install_plex(&self, plex: &PlexClient) -> Result<()> {
        plex.send_admin(Method::PUT, "/updater/check", &[("download", "1")], None)
            .await?;
        let give_up = tokio::time::Instant::now() + PLEX_DOWNLOAD;
        loop {
            let status = plex_status(plex, false).await?;
            match status.release.as_ref().map(|r| r.state.as_str()) {
                Some("downloaded" | "tonight") => break,
                Some("error") => return Err(problem("Plex couldn't download the update")),
                None => return Err(problem("Plex has no update to install any more")),
                _ if tokio::time::Instant::now() > give_up => {
                    return Err(problem("Plex took too long to download the update"));
                }
                _ => tokio::time::sleep(Duration::from_secs(3)).await,
            }
        }
        self.with(|s| s.plex = Progress::Installing);
        plex.send_admin(Method::PUT, "/updater/apply", &[], None)
            .await?;
        self.finish_plex(plex, PLEX_INSTALL, Duration::from_secs(5))
            .await
    }

    /// Wait for Plex to come back without the update, so that an installation
    /// that never finishes doesn't stay `Installing`.
    async fn finish_plex(
        &self,
        plex: &PlexClient,
        within: Duration,
        every: Duration,
    ) -> Result<()> {
        let give_up = tokio::time::Instant::now() + within;
        // The overview may see it finished first.
        while self.with(|s| s.plex == Progress::Installing) {
            if tokio::time::Instant::now() > give_up {
                return Err(problem("Plex didn't finish installing the update"));
            }
            tokio::time::sleep(every).await;
            // Errors are expected while Plex restarts.
            if let Ok(PlexUpdate { release: None, .. }) = plex_status(plex, false).await {
                self.with(|s| s.plex = Progress::Idle);
            }
        }
        Ok(())
    }
}

/// `name`'s checksum in a `SHA256SUMS` file.
fn checksum_of<'a>(sums: &'a str, name: &str) -> Option<&'a str> {
    sums.lines().find_map(|line| {
        let (sum, file) = line.split_once(char::is_whitespace)?;
        (file.trim().trim_start_matches('*') == name && sum.len() == 64).then_some(sum)
    })
}

/// The `playarr` executable in a release archive.
fn unpack(bytes: &[u8], zip: bool) -> std::io::Result<Vec<u8>> {
    let missing = || std::io::Error::other("there is no playarr in it");
    let mut out = Vec::new();
    if zip {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
        let file = archive.by_name("playarr.exe").map_err(|_| missing())?;
        file.take(MAX_DOWNLOAD).read_to_end(&mut out)?;
    } else {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes));
        for entry in archive.entries()? {
            let entry = entry?;
            let path = entry.path()?;
            if path.file_name().is_some_and(|n| n == "playarr")
                && entry.header().entry_type().is_file()
            {
                entry.take(MAX_DOWNLOAD).read_to_end(&mut out)?;
                break;
            }
        }
    }
    if out.is_empty() {
        return Err(missing());
    }
    Ok(out)
}

fn put_in_place(binary: &[u8]) -> std::io::Result<()> {
    let new = std::env::temp_dir().join(format!("playarr-{}", uuid::Uuid::new_v4()));
    let replaced = std::fs::write(&new, binary)
        .and_then(|()| {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&new, std::fs::Permissions::from_mode(0o755))?;
            }
            Ok(())
        })
        .and_then(|()| self_replace::self_replace(&new));
    let _ = std::fs::remove_file(&new);
    replaced
}

/* Plex ───────────────────────────────────────────────────────────────────── */

#[derive(Clone, Debug, PartialEq, Serialize)]
struct PlexRelease {
    version: String,
    added: Vec<String>,
    fixed: Vec<String>,
    /// `available`, `downloading`, `downloaded`, `installing`, `tonight`, `skipped`, `error`…
    state: String,
    url: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct PlexUpdate {
    version: String,
    /// Plex can install updates itself on Windows and macOS.
    can_install: bool,
    checked_at: Option<i64>,
    release: Option<PlexRelease>,
}

/// Plex's `1.43.6.11212-fa660d0cd` as numbers.
fn plex_version(v: &str) -> Vec<u64> {
    v.split('-')
        .next()
        .unwrap_or_default()
        .split('.')
        .map(|n| n.parse().unwrap_or(0))
        .collect()
}

fn parse_plex(status: &Value, version: &str) -> PlexUpdate {
    let c = &status["MediaContainer"];
    let flag = |v: &Value| match v {
        Value::Bool(b) => *b,
        Value::String(s) => s == "1" || s == "true",
        v => v.as_i64() == Some(1),
    };
    let lines = |v: &Value| -> Vec<String> {
        v.as_str()
            .unwrap_or_default()
            .lines()
            .map(|l| l.trim().trim_start_matches(['-', '*', '•']).trim())
            .filter(|l| !l.is_empty())
            .map(str::to_string)
            .collect()
    };
    let release = c["Release"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let new = r["version"].as_str()?;
            (plex_version(new) > plex_version(version)).then(|| PlexRelease {
                version: new.to_string(),
                added: lines(&r["added"]),
                fixed: lines(&r["fixed"]),
                state: r["state"].as_str().unwrap_or("available").to_string(),
                url: r["downloadURL"]
                    .as_str()
                    .or_else(|| c["downloadURL"].as_str())
                    .filter(|u| u.starts_with("https://"))
                    // Plex may add its token to the address.
                    .and_then(|u| u.split('?').next())
                    .map(str::to_string),
            })
        })
        .max_by_key(|r| plex_version(&r.version));
    PlexUpdate {
        version: version.to_string(),
        can_install: flag(&c["canInstall"]),
        checked_at: c["checkedAt"]
            .as_i64()
            .or_else(|| c["checkedAt"].as_str().and_then(|s| s.parse().ok())),
        release,
    }
}

async fn plex_status(plex: &PlexClient, look: bool) -> Result<PlexUpdate> {
    if look {
        plex.send_admin(Method::PUT, "/updater/check", &[("download", "0")], None)
            .await?;
    }
    let (identity, status) = tokio::join!(
        plex.send_admin(Method::GET, "/identity", &[], None),
        plex.send_admin(Method::GET, "/updater/status", &[], None),
    );
    let version = identity?["MediaContainer"]["version"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    Ok(parse_plex(&status?, &version))
}

/* Endpoints ──────────────────────────────────────────────────────────────── */

async fn overview(updates: &Updates, config: &SharedConfig) -> HttpResponse {
    let blocked = tokio::task::spawn_blocking(blocked).await.unwrap_or(None);
    let check = config.read().is_ok_and(|c| c.updates.check);
    updates.with(|s| {
        HttpResponse::Ok().json(json!({
            "current": CURRENT,
            "releases": s.releases,
            "checked_at": s.checked_at,
            "error": s.error,
            "blocked": blocked,
            "progress": s.progress,
            "check": check,
        }))
    })
}

/// This version, the newer releases, and how far an installation is.
#[get("")]
async fn get_updates(
    req: HttpRequest,
    updates: web::Data<Updates>,
    config: web::Data<SharedConfig>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(overview(&updates, &config).await)
}

/// Look at GitHub now.
#[post("/check")]
async fn check_now(
    req: HttpRequest,
    updates: web::Data<Updates>,
    config: web::Data<SharedConfig>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    users::mark_logged(&req);
    updates.check().await?;
    Ok(overview(&updates, &config).await)
}

#[derive(Deserialize)]
struct Settings {
    check: bool,
}

#[put("/settings")]
async fn save_settings(
    req: HttpRequest,
    updates: web::Data<Updates>,
    config: web::Data<SharedConfig>,
    body: web::Json<Settings>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    {
        let mut cfg = config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        cfg.updates.check = body.check;
        save_config(&cfg)?;
    }
    Ok(overview(&updates, &config).await)
}

/// Install the newest release and restart into it.
#[post("/install")]
async fn install_update(
    req: HttpRequest,
    updates: web::Data<Updates>,
    config: web::Data<SharedConfig>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    if let Some(b) = tokio::task::spawn_blocking(blocked).await.unwrap_or(None) {
        return Err(Error::BadRequest(b.message.into()));
    }
    let release = updates.begin()?;
    let this = updates.get_ref().clone();
    actix_web::rt::spawn(async move {
        let _ = this.install(release).await;
    });
    Ok(overview(&updates, &config).await)
}

#[derive(Serialize)]
struct PlexOverview {
    #[serde(flatten)]
    update: PlexUpdate,
    progress: Progress,
}

fn plex_overview(updates: &Updates, update: PlexUpdate) -> HttpResponse {
    let progress = updates.with(|s| {
        // Plex is back with the new version.
        if s.plex == Progress::Installing && update.release.is_none() {
            s.plex = Progress::Idle;
        }
        s.plex.clone()
    });
    HttpResponse::Ok().json(PlexOverview { update, progress })
}

/// Plex's version, and its update when there is one.
#[get("/plex")]
async fn plex_get(
    req: HttpRequest,
    updates: web::Data<Updates>,
    plex: web::Data<PlexClient>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(plex_overview(&updates, plex_status(&plex, false).await?))
}

/// Have Plex look for an update now.
#[post("/plex/check")]
async fn plex_check(
    req: HttpRequest,
    updates: web::Data<Updates>,
    plex: web::Data<PlexClient>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    users::mark_logged(&req);
    Ok(plex_overview(&updates, plex_status(&plex, true).await?))
}

/// Have Plex download and install its update, which restarts it.
#[post("/plex/install")]
async fn plex_install(
    req: HttpRequest,
    updates: web::Data<Updates>,
    plex: web::Data<PlexClient>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let update = plex_status(&plex, false).await?;
    if update.release.is_none() {
        return Err(Error::BadRequest("Plex is up to date".into()));
    }
    if !update.can_install {
        return Err(Error::BadRequest(
            "Plex can't install updates itself on this machine".into(),
        ));
    }
    updates.with(|s| {
        if s.plex.busy() {
            return Err(Error::Conflict("Plex is being updated".into()));
        }
        s.plex = Progress::Downloading {
            received: 0,
            total: 0,
        };
        Ok(())
    })?;
    let this = updates.get_ref().clone();
    actix_web::rt::spawn(async move {
        if let Err(e) = this.install_plex(&plex).await {
            warn!("Couldn't update Plex: {e}");
            this.with(|s| s.plex = Progress::Failed { error: plain(&e) });
        }
    });
    Ok(plex_overview(&updates, update))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/updates")
            .service(get_updates)
            .service(check_now)
            .service(save_settings)
            .service(install_update)
            .service(plex_get)
            .service(plex_check)
            .service(plex_install),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn tar_gz(name: &str, content: &[u8]) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        let mut header = tar::Header::new_gnu();
        header.set_size(content.len() as u64);
        header.set_mode(0o755);
        header.set_cksum();
        tar.append_data(&mut header, name, content).unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&tar.into_inner().unwrap()).unwrap();
        gz.finish().unwrap()
    }

    #[test]
    fn only_newer_final_releases_count() {
        let release = |tag: &str, prerelease: bool| GithubRelease {
            tag_name: tag.into(),
            body: Some(format!("notes of {tag}")),
            html_url: "https://github.com/Drew-Chase/playarr/releases".into(),
            published_at: None,
            draft: false,
            prerelease,
            assets: Vec::new(),
        };
        let list = newer(
            vec![
                release("v2.3.0", false),
                release("v2.10.0", false),
                release("v3.0.0-beta.1", true),
                release("v2.2.0", false),
                release("nightly", false),
            ],
            "2.2.0",
        );
        let versions: Vec<_> = list.iter().map(|r| r.version.as_str()).collect();
        assert_eq!(versions, ["2.10.0", "2.3.0"]);
    }

    #[test]
    fn checksums_are_found_by_name() {
        let sum = "a".repeat(64);
        let sums = format!("{}  playarr-desktop-x\n{sum} *playarr-x\n", "b".repeat(64));
        assert_eq!(checksum_of(&sums, "playarr-x"), Some(sum.as_str()));
        assert_eq!(checksum_of(&sums, "x"), None);
    }

    #[actix_web::test]
    async fn downloads_are_checked_and_unpacked() {
        let server = MockServer::start().await;
        let archive = tar_gz("playarr", b"new version");
        let sum: String = Sha256::digest(&archive)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let sums = format!("{sum}  good.tar.gz\n{sum}  bad.tar.gz\n");
        let damaged = tar_gz("playarr", b"something else");
        for (name, body) in [
            ("SHA256SUMS", sums.into_bytes()),
            ("good.tar.gz", archive),
            ("bad.tar.gz", damaged),
        ] {
            Mock::given(path(format!("/{name}")))
                .respond_with(ResponseTemplate::new(200).set_body_bytes(body))
                .mount(&server)
                .await;
        }
        let asset = |name: &str| json!({ "name": name, "browser_download_url": format!("{}/{name}", server.uri()) });
        Mock::given(path("/releases"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                { "tag_name": "v99.0.0", "assets": [asset("SHA256SUMS"), asset("good.tar.gz"), asset("bad.tar.gz")] },
            ])))
            .mount(&server)
            .await;
        let updates = Updates::from(&format!("{}/releases", server.uri()));
        assert!(updates.begin().is_err(), "nothing is known yet");
        let release = updates.check().await.unwrap().unwrap();
        assert_eq!(release.version, "99.0.0");
        let binary = updates.download(&release, "good.tar.gz").await.unwrap();
        assert_eq!(binary, b"new version");
        let error = updates
            .download(&release, "bad.tar.gz")
            .await
            .unwrap_err()
            .to_string();
        assert!(error.contains("checksum"), "{error}");
        assert!(updates.download(&release, "none.tar.gz").await.is_err());
        updates.with(|s| s.progress = Progress::Idle);
        assert!(updates.begin().is_ok());
        assert!(updates.begin().is_err(), "one at a time");
    }

    #[test]
    fn archives_without_playarr_are_refused() {
        assert!(unpack(&tar_gz("other", b"x"), false).is_err());
        assert!(unpack(b"not an archive", false).is_err());
        assert!(unpack(b"not an archive", true).is_err());
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("playarr.exe", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"windows").unwrap();
        let zip = zip.finish().unwrap().into_inner();
        assert_eq!(unpack(&zip, true).unwrap(), b"windows");
    }

    #[actix_rt::test]
    async fn a_plex_installation_does_not_stay_installing() {
        let server = MockServer::start().await;
        let answer = |body: Value| ResponseTemplate::new(200).set_body_json(body);
        Mock::given(path("/identity"))
            .respond_with(answer(json!({"MediaContainer": {"version": "1.0"}})))
            .mount(&server)
            .await;
        Mock::given(path("/updater/status"))
            .respond_with(answer(
                json!({"MediaContainer": {"Release": [{"version": "2.0"}]}}),
            ))
            .up_to_n_times(1)
            .mount(&server)
            .await;
        let mut config = crate::config::models::AppConfig::default();
        config.plex.url = server.uri();
        config.plex.token = "token".into();
        let plex = PlexClient::new(Arc::new(std::sync::RwLock::new(config)));
        let updates = Updates::from("http://unused.invalid");
        let ms = Duration::from_millis;

        // The first answer still has the update, later ones fail: give up.
        updates.with(|s| s.plex = Progress::Installing);
        assert!(updates.with(|s| s.plex.busy()));
        assert!(updates.finish_plex(&plex, ms(50), ms(10)).await.is_err());

        // Back without an update: done.
        Mock::given(path("/updater/status"))
            .respond_with(answer(json!({"MediaContainer": {}})))
            .mount(&server)
            .await;
        updates.finish_plex(&plex, ms(5000), ms(10)).await.unwrap();
        assert_eq!(updates.with(|s| s.plex.clone()), Progress::Idle);
    }

    #[test]
    fn plex_updates_are_read() {
        let status = json!({"MediaContainer": {"canInstall": true, "checkedAt": 1765000000, "Release": [
            {"version": "1.44.0.100-abc", "added": "- One\n- Two\n", "fixed": "Three", "state": "available",
             "downloadURL": "https://plex.tv/downloads/latest?X-Plex-Token=secret"},
        ]}});
        let update = parse_plex(&status, "1.43.6.11212-fa660d0cd");
        assert!(update.can_install);
        let release = update.release.unwrap();
        assert_eq!(release.added, ["One", "Two"]);
        assert_eq!(
            release.url.as_deref(),
            Some("https://plex.tv/downloads/latest")
        );
        assert_eq!(parse_plex(&status, "1.44.0.100-abc").release, None);
        assert_eq!(parse_plex(&json!({}), "1.0").release, None);
    }
}
