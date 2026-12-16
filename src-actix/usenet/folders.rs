//! The downloader's folders: free space, permissions of finished downloads,
//! what old jobs left behind, and whether Sonarr and Radarr can read the
//! finished folder.

use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};

use actix_web::{HttpRequest, HttpResponse, get, post, web};
use log::{info, warn};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::Usenet;
use super::failure::human;
use super::queue::incomplete_dir;
use crate::arr::{Arr, call};
use crate::config::models::UsenetConfig;
use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::users::{self, Permission};

const GIB: u64 = 1024 * 1024 * 1024;

/// Free space of the download folders, measured every few seconds.
pub struct Disk {
    /// Free bytes where jobs download to; `u64::MAX` when unknown.
    free: AtomicU64,
    /// Bytes that must stay free.
    reserve: AtomicU64,
    /// Why nothing downloads, while space is low.
    low: RwLock<Option<String>>,
}

impl Default for Disk {
    fn default() -> Self {
        Self {
            free: AtomicU64::new(u64::MAX),
            reserve: AtomicU64::new(0),
            low: RwLock::default(),
        }
    }
}

impl Disk {
    pub fn low(&self) -> Option<String> {
        self.low.read().ok().and_then(|l| l.clone())
    }

    pub fn reserve(&self) -> u64 {
        self.reserve.load(Ordering::Relaxed)
    }

    /// Why a job with `bytes` to go can't start, if it can't.
    pub fn lacks(&self, bytes: u64, reserve: u64) -> Option<String> {
        let free = self.free.load(Ordering::Relaxed);
        (bytes.saturating_add(reserve) > free).then(|| {
            format!(
                "Needs {} of disk space, {} is free",
                human(bytes.saturating_add(reserve)),
                human(free)
            )
        })
    }
}

/// Free and total bytes of the disk a folder is on (or will be, when it
/// doesn't exist yet).
pub fn space(path: &Path) -> Option<(u64, u64)> {
    let existing = path.ancestors().find(|p| p.exists())?;
    Some((
        fs4::available_space(existing).ok()?,
        fs4::total_space(existing).ok()?,
    ))
}

/// Octal permissions such as `775` or `0775`.
pub fn parse_permissions(text: &str) -> Option<u32> {
    let text = text.trim();
    if !(3..=4).contains(&text.len()) {
        return None;
    }
    u32::from_str_radix(text, 8).ok()
}

/// Give a finished folder and everything in it the permissions: files get
/// them without the execute bits.
#[cfg(unix)]
pub fn set_permissions(dir: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    for entry in walkdir::WalkDir::new(dir).contents_first(true) {
        let entry = entry?;
        let kind = entry.file_type();
        let mode = if kind.is_dir() {
            mode
        } else if kind.is_file() {
            mode & !0o111
        } else {
            continue;
        };
        std::fs::set_permissions(entry.path(), std::fs::Permissions::from_mode(mode))?;
    }
    Ok(())
}

#[cfg(not(unix))]
pub fn set_permissions(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

impl Usenet {
    /// Measure the free space, and hold or resume downloading.
    pub(crate) async fn check_disk(&self) {
        let cfg = self.usenet_config();
        let (Some(incomplete), true) = (incomplete_dir(&cfg), cfg.enabled) else {
            return;
        };
        let complete = PathBuf::from(cfg.complete_dir.trim());
        let reserve = u64::from(cfg.min_free_gb) * GIB;
        let Ok((free, low)) = tokio::task::spawn_blocking(move || {
            let free = space(&incomplete).map_or(u64::MAX, |s| s.0);
            let low = [incomplete, complete].into_iter().find_map(|p| {
                let (free, _) = space(&p)?;
                (free < reserve).then(|| {
                    format!(
                        "{} has only {} free. Downloading goes on once {} is free",
                        p.display(),
                        human(free),
                        human(reserve)
                    )
                })
            });
            (free, low)
        })
        .await
        else {
            return;
        };
        self.disk.free.store(free, Ordering::Relaxed);
        self.disk.reserve.store(reserve, Ordering::Relaxed);
        let Ok(mut held) = self.disk.low.write() else {
            return;
        };
        if held.is_some() != low.is_some() {
            match &low {
                Some(reason) => warn!("Usenet downloads wait: {reason}"),
                None => {
                    info!("Enough disk space again; Usenet downloads go on");
                    self.wake();
                }
            }
        }
        *held = low;
    }
}

#[derive(Serialize)]
struct Folder {
    label: String,
    path: String,
    exists: bool,
    /// Whether Playarr can create files there.
    writable: bool,
    free: Option<u64>,
    total: Option<u64>,
}

fn inspect(label: &str, path: &Path) -> Folder {
    let space = space(path);
    let exists = path.is_dir();
    let probe = path.join(format!(".playarr-{}", uuid::Uuid::new_v4().simple()));
    let writable = exists && std::fs::write(&probe, b"").is_ok();
    if writable {
        let _ = std::fs::remove_file(&probe);
    }
    Folder {
        label: label.to_string(),
        path: path.to_string_lossy().into_owned(),
        exists,
        writable,
        free: space.map(|s| s.0),
        total: space.map(|s| s.1),
    }
}

/// Every folder the downloader uses, by what it is for.
fn folders(cfg: &UsenetConfig) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    if let Some(dir) = incomplete_dir(cfg) {
        out.push(("Downloading".to_string(), dir));
    }
    if !cfg.complete_dir.trim().is_empty() {
        out.push((
            "Finished".to_string(),
            PathBuf::from(cfg.complete_dir.trim()),
        ));
        for c in &cfg.categories {
            out.push((c.name.clone(), super::postproc::category_dir(cfg, &c.name)));
        }
    }
    if !cfg.watch_dir.trim().is_empty() {
        out.push(("Watched".to_string(), PathBuf::from(cfg.watch_dir.trim())));
    }
    out
}

#[derive(Serialize)]
struct Leftover {
    name: String,
    size: u64,
    files: u64,
    modified: Option<i64>,
}

impl Usenet {
    /// Folders in the downloading folder that no queued job uses. Never one
    /// that holds (or is) another of the downloader's folders.
    fn leftover_dirs(&self, cfg: &UsenetConfig) -> Result<Vec<PathBuf>> {
        let Some(base) = incomplete_dir(cfg) else {
            return Ok(Vec::new());
        };
        let used: Vec<PathBuf> = self
            .lock_queue()?
            .jobs
            .iter()
            .map(|j| j.work_dir.clone())
            .chain(folders(cfg).into_iter().map(|(_, p)| p))
            .collect();
        let Ok(entries) = std::fs::read_dir(&base) else {
            return Ok(Vec::new());
        };
        Ok(entries
            .flatten()
            // Links aren't followed, so they count as neither
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .map(|e| e.path())
            .filter(|p| !used.iter().any(|u| u.starts_with(p)))
            .collect())
    }
}

fn measure(dir: &Path) -> Option<Leftover> {
    let (mut size, mut files) = (0, 0);
    for entry in walkdir::WalkDir::new(dir).into_iter().flatten() {
        if entry.file_type().is_file() {
            size += entry.metadata().map(|m| m.len()).unwrap_or(0);
            files += 1;
        }
    }
    Some(Leftover {
        name: dir.file_name()?.to_string_lossy().into_owned(),
        size,
        files,
        modified: dir
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .map(|t| chrono::DateTime::<chrono::Utc>::from(t).timestamp()),
    })
}

/// The downloader's folders with their free space, and what old jobs left.
#[get("/folders")]
async fn get_folders(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let usenet = usenet.get_ref().clone();
    let (folders, leftovers) = tokio::task::spawn_blocking(move || {
        let cfg = usenet.usenet_config();
        let folders: Vec<Folder> = folders(&cfg).iter().map(|(l, p)| inspect(l, p)).collect();
        let leftovers: Vec<Leftover> = usenet
            .leftover_dirs(&cfg)?
            .iter()
            .filter_map(|d| measure(d))
            .collect();
        Ok::<_, Error>((folders, leftovers))
    })
    .await
    .map_err(|e| color_eyre::eyre::eyre!("{e}"))??;
    Ok(HttpResponse::Ok().json(json!({ "folders": folders, "leftovers": leftovers })))
}

#[derive(Deserialize)]
struct Names {
    names: Vec<String>,
}

/// Delete leftovers by name. Only names `GET /folders` lists are accepted.
#[post("/folders/leftovers/delete")]
async fn delete_leftovers(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    body: web::Json<Names>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let names = body.into_inner().names;
    let usenet = usenet.get_ref().clone();
    let deleted = tokio::task::spawn_blocking(move || {
        let cfg = usenet.usenet_config();
        let mut deleted = 0usize;
        for dir in usenet.leftover_dirs(&cfg)? {
            let name = dir.file_name().map(|n| n.to_string_lossy().into_owned());
            if name.is_some_and(|n| names.contains(&n)) {
                std::fs::remove_dir_all(&dir).map_err(|e| {
                    Error::BadRequest(format!("{} could not be deleted: {e}", dir.display()))
                })?;
                deleted += 1;
            }
        }
        Ok::<_, Error>(deleted)
    })
    .await
    .map_err(|e| color_eyre::eyre::eyre!("{e}"))??;
    Ok(HttpResponse::Ok().json(json!({ "deleted": deleted })))
}

/* Sonarr and Radarr ─────────────────────────────────────────────────────── */

/// The host the arr's download client for Playarr's downloader uses, if it
/// has one. Remote path mappings are stored by host.
async fn downloader_host<C: Arr>(arr: &C) -> Result<Option<String>> {
    let clients = call::<C>(arr.request(Method::GET, "/downloadclient")).await?;
    let field = |client: &Value, name: &str| {
        client["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|f| f["name"] == name)
            .and_then(|f| f["value"].as_str())
            .unwrap_or_default()
            .to_string()
    };
    Ok(clients
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["implementation"] == "Sabnzbd")
        .find(|c| field(c, "urlBase").trim_matches('/') == "sabnzbd")
        .map(|c| field(c, "host")))
}

/// Whether the arr finds `path` on its own disk: it lists the folder's parent.
async fn sees<C: Arr>(arr: &C, path: &str) -> Result<bool> {
    let trimmed = path.trim_end_matches(['/', '\\']);
    let Some(cut) = trimmed.rfind(['/', '\\']) else {
        return Ok(false);
    };
    let listing = call::<C>(
        arr.request(Method::GET, "/filesystem")
            .query(&[("path", &trimmed[..=cut]), ("includeFiles", "false")]),
    )
    .await?;
    Ok(listing["directories"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|d| d["path"].as_str())
        .any(|p| p.trim_end_matches(['/', '\\']) == trimmed))
}

/// `path` as Sonarr or Radarr sees it through a remote path mapping.
fn mapped(mappings: &Value, host: &str, path: &str) -> Option<String> {
    mappings.as_array()?.iter().find_map(|m| {
        let remote = m["remotePath"].as_str()?.trim_end_matches(['/', '\\']);
        let local = m["localPath"].as_str()?.trim_end_matches(['/', '\\']);
        let rest = path.strip_prefix(remote)?;
        (m["host"].as_str()?.eq_ignore_ascii_case(host)
            && (rest.is_empty() || rest.starts_with(['/', '\\'])))
        .then(|| format!("{local}{rest}"))
    })
}

async fn check_arr<C: Arr>(arr: &C, path: &str) -> Value {
    let checked = async {
        let Some(host) = downloader_host(arr).await? else {
            return Ok::<_, Error>(json!({ "connected": false }));
        };
        let mappings = call::<C>(arr.request(Method::GET, "/remotepathmapping")).await?;
        let local = mapped(&mappings, &host, path);
        let sees = sees(arr, local.as_deref().unwrap_or(path)).await?;
        Ok(json!({ "connected": true, "mapped_to": local, "sees": sees }))
    };
    let mut out = match checked.await {
        Ok(v) => v,
        Err(e) => json!({ "connected": false, "error": e.to_string() }),
    };
    out["service"] = json!(C::NAME);
    out
}

async fn map_folder<C: Arr>(arr: &C, path: &str, local: &str) -> Result<Value> {
    if local.is_empty() {
        return Err(Error::BadRequest(format!(
            "Enter the folder as {} sees it",
            C::NAME
        )));
    }
    let Some(host) = downloader_host(arr).await? else {
        return Err(Error::BadRequest(format!(
            "{} has no SABnzbd download client for Playarr yet",
            C::NAME
        )));
    };
    let body = json!({ "host": host, "remotePath": path, "localPath": local });
    call::<C>(arr.request(Method::POST, "/remotepathmapping").json(&body)).await?;
    Ok(check_arr(arr, path).await)
}

/// Whether Sonarr and Radarr find the finished folder, for setups where they
/// run in other containers.
#[get("/folders/arr")]
async fn arr_folders(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let cfg = usenet.usenet_config();
    let path = cfg.complete_dir.trim();
    let mut out = Vec::new();
    if !path.is_empty() {
        let set_up = usenet
            .config
            .read()
            .map(|c| (!c.sonarr.url.is_empty(), !c.radarr.url.is_empty()))
            .unwrap_or_default();
        if set_up.0 {
            out.push(check_arr(sonarr.get_ref(), path).await);
        }
        if set_up.1 {
            out.push(check_arr(radarr.get_ref(), path).await);
        }
    }
    Ok(HttpResponse::Ok().json(json!({ "path": path, "services": out })))
}

#[derive(Deserialize)]
struct Mapping {
    /// The finished folder as Sonarr or Radarr sees it.
    local_path: String,
}

/// Add a remote path mapping for the finished folder to Sonarr or Radarr.
#[post("/folders/arr/{service}")]
async fn map_arr_folder(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    sonarr: web::Data<SonarrClient>,
    radarr: web::Data<RadarrClient>,
    service: web::Path<String>,
    body: web::Json<Mapping>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let cfg = usenet.usenet_config();
    let (path, local) = (cfg.complete_dir.trim(), body.local_path.trim());
    let result = match service.as_str() {
        "sonarr" => map_folder(sonarr.get_ref(), path, local).await?,
        "radarr" => map_folder(radarr.get_ref(), path, local).await?,
        _ => return Err(Error::NotFound("Use sonarr or radarr".into())),
    };
    Ok(HttpResponse::Ok().json(result))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_folders)
        .service(delete_leftovers)
        .service(arr_folders)
        .service(map_arr_folder);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permissions_are_octal() {
        assert_eq!(parse_permissions("775"), Some(0o775));
        assert_eq!(parse_permissions(" 0755 "), Some(0o755));
        assert_eq!(parse_permissions("888"), None);
        assert_eq!(parse_permissions("77"), None);
    }

    #[test]
    fn paths_are_mapped_by_host_and_whole_folders() {
        let m = json!([{ "host": "playarr", "remotePath": "/downloads/", "localPath": "/data/usenet/" }]);
        assert_eq!(
            mapped(&m, "Playarr", "/downloads/done").as_deref(),
            Some("/data/usenet/done")
        );
        assert_eq!(mapped(&m, "playarr", "/downloads2"), None);
        assert_eq!(mapped(&m, "other", "/downloads"), None);
    }

    #[actix_web::test]
    async fn a_job_waits_for_disk_space_and_leftovers_spare_folders_in_use() {
        let h = crate::usenet::tests::harness(vec![], |c| {
            c.complete_dir = c.incomplete_dir.clone() + "/done/films";
            c.min_free_gb = u32::MAX;
        })
        .await;
        let base = h.base.join("incomplete");
        for d in ["old", "done/films"] {
            std::fs::create_dir_all(base.join(d)).unwrap();
        }
        assert_eq!(
            h.usenet.leftover_dirs(&h.usenet.usenet_config()).unwrap(),
            vec![base.join("old")],
            "the finished folder is inside \"done\""
        );
        h.usenet.check_disk().await;
        assert!(h.usenet.disk.low().unwrap().contains("free"));
        assert!(h.usenet.disk.lacks(u64::MAX, 0).is_some());
    }

    #[cfg(unix)]
    #[test]
    fn files_get_permissions_without_execute() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("playarr-perm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("sub/a"), b"").unwrap();
        set_permissions(&dir, 0o770).unwrap();
        let mode = |p: PathBuf| p.metadata().unwrap().permissions().mode() & 0o777;
        assert_eq!(
            (mode(dir.join("sub")), mode(dir.join("sub/a"))),
            (0o770, 0o660)
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
