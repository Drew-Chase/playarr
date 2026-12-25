//! Adding, ordering, pausing and removing jobs; the watch folder.

use std::path::Path;
use std::time::Duration;

use log::{info, warn};
use serde::Serialize;

use super::Usenet;
use super::queue::{self, AddError, FileKind, HistoryItem, Job, JobStatus, NewJob};
use crate::config::models::UsenetPriority;
use crate::http_error::{Error, Result};
use crate::notifications::{Event, Kind, emit};

/// NZBs larger than this are refused (the biggest real ones are a few MiB).
pub const MAX_NZB_BYTES: usize = 64 * 1024 * 1024;

/// A queued job, as the UI and the SABnzbd API list it.
#[derive(Debug, Clone, Serialize)]
pub struct QueueJob {
    pub id: String,
    pub index: usize,
    pub name: String,
    pub category: String,
    pub priority: UsenetPriority,
    pub status: JobStatus,
    pub size: u64,
    pub downloaded: u64,
    pub progress: f64,
    /// Seconds left at the current speed, while downloading.
    pub eta: Option<u64>,
    pub speed: u64,
    pub missing_articles: usize,
    pub added_at: i64,
    pub has_password: bool,
    /// Why it doesn't start, when something holds it back.
    pub waiting: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobFileInfo {
    pub index: usize,
    pub name: String,
    pub kind: FileKind,
    pub size: u64,
    pub downloaded: u64,
    pub segments: usize,
    pub done: usize,
    pub missing: usize,
    pub crc_errors: u32,
    pub deferred: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobDetail {
    #[serde(flatten)]
    pub job: QueueJob,
    pub files: Vec<JobFileInfo>,
    pub post_log: Vec<queue::PostStep>,
    pub fail_message: Option<String>,
    pub work_dir: String,
    pub par2: Option<super::par2::Par2Status>,
}

impl Usenet {
    /// Queue an NZB. Returns the new job's id.
    pub async fn add_job(&self, new: NewJob) -> Result<String> {
        if new.data.len() > MAX_NZB_BYTES {
            return Err(Error::BadRequest("NZB is too large".into()));
        }
        let cfg = self.usenet_config();
        let (new, nzb) = tokio::task::spawn_blocking(move || {
            let nzb = super::nzb::parse(&new.data);
            (new, nzb)
        })
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Reading the NZB failed: {e}"))?;
        let nzb = nzb.map_err(|e| Error::BadRequest(e.to_string()))?;
        let _one_at_a_time = self.add_lock.lock().await;
        let job = {
            let mut q = self.lock_queue()?;
            q.create_parsed(&cfg, new, nzb).map_err(|e| match e {
                AddError::Nzb(e) => Error::BadRequest(e.to_string()),
                AddError::Duplicate(name) => {
                    Error::BadRequest(format!("Already downloaded or queued: {name}"))
                }
                AddError::NotConfigured(m) => Error::ServiceUnavailable(m),
            })?
        };
        let name = job.name.clone();
        let (hash, wanted) = (job.nzb_hash.clone(), name.clone());
        if let Some(dup) = self
            .db
            .read(move |c| queue::completed_duplicate(c, &hash, &wanted))
            .await?
        {
            return Err(Error::BadRequest(format!("Already downloaded: {dup}")));
        }
        let stored = job.clone();
        self.db
            .write(move |c| queue::insert_job(c, &stored))
            .await?;
        let id = job.id.clone();
        info!(
            "Queued \"{}\" ({} files, {} bytes)",
            job.name,
            job.files.len(),
            job.total_bytes()
        );
        {
            let mut q = self.lock_queue()?;
            q.jobs.push(job);
            q.sort();
        }
        self.wake();
        emit(
            Event::new(Kind::DownloadGrabbed, "Download started", format!("{name} in Playarr"))
                .data(serde_json::json!({ "name": name, "client": "Playarr" })),
        );
        Ok(id)
    }

    /// Download an NZB from a URL on the server and queue it.
    pub async fn add_url(&self, url: &str, mut new: NewJob) -> Result<String> {
        let parsed =
            reqwest::Url::parse(url).map_err(|_| Error::BadRequest("Not a valid URL".into()))?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err(Error::BadRequest(
                "Only http and https URLs are supported".into(),
            ));
        }
        let (data, filename) = fetch_nzb(&self.http, url).await?;
        if new.filename.is_none() {
            new.filename = filename;
        }
        new.data = data;
        self.add_job(new).await
    }

    pub fn queue_list(&self) -> Result<(bool, Vec<QueueJob>)> {
        let speed = self.current_speed();
        let q = self.lock_queue()?;
        let downloading = q
            .jobs
            .iter()
            .filter(|j| j.status == JobStatus::Downloading)
            .count()
            .max(1) as u64;
        let jobs = q
            .jobs
            .iter()
            .enumerate()
            .map(|(i, j)| {
                summarize(
                    j,
                    i,
                    if j.status == JobStatus::Downloading {
                        speed / downloading
                    } else {
                        0
                    },
                )
            })
            .collect();
        Ok((q.paused, jobs))
    }

    pub fn job_detail(&self, id: &str) -> Result<JobDetail> {
        let speed = self.current_speed();
        let q = self.lock_queue()?;
        let (index, job) = q
            .jobs
            .iter()
            .enumerate()
            .find(|(_, j)| j.id == id)
            .ok_or_else(|| Error::NotFound("No such job in the queue".into()))?;
        Ok(JobDetail {
            job: summarize(
                job,
                index,
                if job.status == JobStatus::Downloading {
                    speed
                } else {
                    0
                },
            ),
            files: job
                .files
                .iter()
                .enumerate()
                .map(|(i, f)| JobFileInfo {
                    index: i,
                    name: f.name.clone(),
                    kind: f.kind,
                    size: f.bytes(),
                    downloaded: f.bytes_done,
                    segments: f.segments(),
                    done: f.done.count(),
                    missing: f.missing.count(),
                    crc_errors: f.crc_errors,
                    deferred: f.deferred,
                })
                .collect(),
            post_log: job.post_log.clone(),
            fail_message: job.fail_message.clone(),
            work_dir: job.work_dir.to_string_lossy().into(),
            par2: self.par2_status(id),
        })
    }

    /// Pause or resume the whole queue. Force-priority jobs ignore it.
    pub fn set_paused(&self, paused: bool) -> Result<()> {
        self.lock_queue()?.paused = paused;
        self.persist_soon();
        self.wake();
        Ok(())
    }

    fn update_job<T>(&self, id: &str, f: impl FnOnce(&mut Job) -> Result<T>) -> Result<T> {
        let out = {
            let mut q = self.lock_queue()?;
            let job = q
                .get_mut(id)
                .ok_or_else(|| Error::NotFound("No such job in the queue".into()))?;
            let out = f(job)?;
            job.dirty = true;
            q.sort();
            out
        };
        self.persist_soon();
        self.wake();
        Ok(out)
    }

    pub fn pause_job(&self, id: &str) -> Result<()> {
        self.update_job(id, |j| {
            if matches!(
                j.status,
                JobStatus::Queued | JobStatus::Downloading | JobStatus::Checking
            ) {
                j.status = JobStatus::Paused;
            }
            Ok(())
        })
    }

    pub fn resume_job(&self, id: &str) -> Result<()> {
        self.update_job(id, |j| {
            if j.status == JobStatus::Paused {
                j.status = JobStatus::Queued;
            }
            Ok(())
        })
    }

    pub fn set_priority(&self, id: &str, priority: UsenetPriority) -> Result<()> {
        self.update_job(id, |j| {
            j.priority = priority;
            Ok(())
        })
    }

    pub fn set_category(&self, id: &str, category: &str) -> Result<()> {
        let category = queue::resolve_category(&self.usenet_config(), Some(category));
        self.update_job(id, |j| {
            j.category = category;
            Ok(())
        })
    }

    pub fn rename_job(&self, id: &str, name: &str, password: Option<String>) -> Result<()> {
        let name = super::nzb::sanitize_file_name(name.trim());
        self.update_job(id, |j| {
            j.name = name;
            if password.is_some() {
                j.password = password.filter(|p| !p.is_empty());
            }
            Ok(())
        })
    }

    /// Move a job to `index` in the queue (0 is the top).
    pub fn move_job(&self, id: &str, index: usize) -> Result<usize> {
        let new_index = {
            let mut q = self.lock_queue()?;
            if !q.move_to(id, index) {
                return Err(Error::NotFound("No such job in the queue".into()));
            }
            q.jobs.iter().position(|j| j.id == id).unwrap_or(index)
        };
        self.persist_soon();
        self.wake();
        Ok(new_index)
    }

    /// Remove a queued job, and its downloaded files when asked.
    pub async fn delete_job(&self, id: &str, delete_files: bool) -> Result<()> {
        let job = {
            let mut q = self.lock_queue()?;
            let pos = q
                .jobs
                .iter()
                .position(|j| j.id == id)
                .ok_or_else(|| Error::NotFound("No such job in the queue".into()))?;
            if q.jobs[pos].status.is_post_processing() {
                return Err(Error::BadRequest(
                    "The job is being post-processed; wait for it to finish".into(),
                ));
            }
            q.jobs.remove(pos)
        };
        let job_id = id.to_string();
        self.db
            .write(move |c| {
                c.execute("DELETE FROM usenet_jobs WHERE id = ?1", [job_id])
                    .map(|_| ())
            })
            .await?;
        // The writer may still have its files open, and would go on writing to
        // the deleted ones when the same NZB is added again
        self.flush_writer().await;
        if delete_files {
            remove_dir(&job.work_dir).await;
        }
        info!("Removed \"{}\" from the queue", job.name);
        Ok(())
    }

    pub async fn history(
        &self,
        category: Option<String>,
        search: Option<String>,
        failed_only: bool,
        start: i64,
        limit: i64,
    ) -> Result<(Vec<HistoryItem>, i64)> {
        self.db
            .read(move |c| {
                queue::load_history(
                    c,
                    category.as_deref(),
                    search.as_deref(),
                    failed_only,
                    start,
                    limit,
                )
            })
            .await
    }

    /// Remove a finished job from the history, and its files when asked.
    pub async fn delete_history(&self, id: &str, delete_files: bool) -> Result<()> {
        let job_id = id.to_string();
        let paths: Option<(String, Option<String>)> = self
            .db
            .read(move |c| {
                use rusqlite::OptionalExtension;
                c.query_row(
                    "SELECT work_dir, storage FROM usenet_jobs WHERE id = ?1 AND status IN ('completed', 'failed')",
                    [job_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
            })
            .await?;
        let Some((work_dir, storage)) = paths else {
            return Err(Error::NotFound("No such job in the history".into()));
        };
        let job_id = id.to_string();
        self.db
            .write(move |c| {
                c.execute("DELETE FROM usenet_jobs WHERE id = ?1", [job_id])
                    .map(|_| ())
            })
            .await?;
        if delete_files {
            remove_dir(Path::new(&work_dir)).await;
            if let Some(storage) = storage.filter(|s| !s.is_empty()) {
                let complete = self.usenet_config().complete_dir;
                // Never remove the completed folder itself or anything outside it.
                let storage = Path::new(&storage);
                if !complete.is_empty()
                    && storage.starts_with(&complete)
                    && storage != Path::new(&complete)
                {
                    remove_dir(storage).await;
                }
            }
        }
        Ok(())
    }

    pub async fn history_item(&self, id: &str) -> Result<HistoryItem> {
        let id = id.to_string();
        self.db
            .read(move |c| queue::load_history_item(c, &id))
            .await?
            .ok_or_else(|| Error::NotFound("No such job in the history".into()))
    }

    /// Work on a finished job again without downloading it anew: a failed
    /// one goes back to the queue with the files it has, a finished one gets
    /// its script run again.
    pub async fn reprocess(&self, id: &str) -> Result<()> {
        let item = self.history_item(id).await?;
        if item.can_run_script {
            return self.rerun_script(item).await;
        }
        if !item.can_reprocess {
            return Err(Error::BadRequest(
                "Its files are gone; retry it to download it again".into(),
            ));
        }
        let job_id = id.to_string();
        let Some(mut job) = self
            .db
            .read(move |c| queue::load_failed(c, &job_id))
            .await?
        else {
            return Err(Error::NotFound("No such failed job".into()));
        };
        job.status = if job.download_complete() {
            JobStatus::Verifying
        } else {
            JobStatus::Queued
        };
        job.fail_message = None;
        job.log("retry", "Going on with the files that are there", true);
        let _one_at_a_time = self.add_lock.lock().await;
        {
            let mut q = self.lock_queue()?;
            if let Some(dup) = q.duplicate_of(&job.nzb_hash, &job.name) {
                return Err(Error::Conflict(format!("\"{dup}\" is already queued")));
            }
            job.position = q.take_position();
            q.jobs.push(job.clone());
            q.sort();
        }
        let snap = job.snapshot(false);
        self.db
            .write(move |c| {
                queue::save_snapshots(c, std::slice::from_ref(&snap))?;
                c.execute(
                    "UPDATE usenet_jobs SET completed_at = NULL, storage = NULL WHERE id = ?1",
                    [&snap.id],
                )
                .map(|_| ())
            })
            .await?;
        self.wake();
        Ok(())
    }

    /// Queue a failed job again from its stored NZB. Returns the new job id.
    pub async fn retry_job(&self, id: &str) -> Result<String> {
        let job_id = id.to_string();
        let stored = self
            .db
            .read(move |c| queue::failed_job_nzb(c, &job_id))
            .await?;
        let Some((name, category, priority, password, nzb)) = stored else {
            return Err(Error::NotFound(
                "No failed job with that id can be retried".into(),
            ));
        };
        let new_id = self
            .add_job(NewJob {
                data: nzb,
                name: Some(name),
                category: Some(category),
                priority: Some(queue::parse_priority(&priority)),
                password,
                source: "retry".into(),
                ..Default::default()
            })
            .await?;
        // Only now: when it can't be queued, the failed job is still there
        let job_id = id.to_string();
        let removed = self
            .db
            .write(move |c| c.execute("DELETE FROM usenet_jobs WHERE id = ?1", [job_id]))
            .await;
        if let Err(e) = removed {
            warn!("Removing a retried job from the history failed: {e}");
        }
        Ok(new_id)
    }
}

fn summarize(job: &Job, index: usize, speed: u64) -> QueueJob {
    let size = job.total_bytes();
    let downloaded = job.downloaded_bytes().min(size);
    let progress = if size == 0 {
        0.0
    } else {
        downloaded as f64 / size as f64 * 100.0
    };
    QueueJob {
        id: job.id.clone(),
        index,
        name: job.name.clone(),
        category: job.category.clone(),
        priority: job.priority,
        status: job.status,
        size,
        downloaded,
        progress,
        eta: (speed > 0).then(|| (size - downloaded) / speed),
        speed,
        missing_articles: job.missing_articles(),
        added_at: job.added_at,
        has_password: job.password.is_some(),
        waiting: job.waiting.clone(),
        source: job.source.clone(),
    }
}

async fn remove_dir(path: &Path) {
    let path = path.to_path_buf();
    let result = tokio::task::spawn_blocking(move || {
        if path.exists() {
            std::fs::remove_dir_all(&path)
        } else {
            Ok(())
        }
    })
    .await;
    if let Ok(Err(e)) = result {
        warn!("Could not delete a job folder: {e}");
    }
}

/// Fetch an NZB over HTTP: refuse error pages and anything that is too big,
/// and take the file name from Content-Disposition or the URL.
pub async fn fetch_nzb(http: &reqwest::Client, url: &str) -> Result<(Vec<u8>, Option<String>)> {
    let resp = http.get(url).send().await.map_err(|e| {
        Error::UpstreamError(crate::http_error::scrub_secrets(&format!(
            "Fetching the NZB failed: {e}"
        )))
    })?;
    if matches!(resp.status().as_u16(), 404 | 410) {
        return Err(Error::NotFound(format!(
            "that NZB is gone (HTTP {})",
            resp.status()
        )));
    }
    if !resp.status().is_success() {
        return Err(Error::UpstreamError(format!(
            "Fetching the NZB failed: HTTP {}",
            resp.status()
        )));
    }
    if resp
        .content_length()
        .is_some_and(|l| l as usize > MAX_NZB_BYTES)
    {
        return Err(Error::BadRequest("NZB is too large".into()));
    }
    let filename = resp
        .headers()
        .get(reqwest::header::CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())
        .and_then(content_disposition_name)
        .or_else(|| {
            resp.url()
                .path_segments()
                .and_then(|mut s| s.next_back().map(str::to_string))
                .filter(|s| s.to_ascii_lowercase().ends_with(".nzb"))
        });
    let mut data = Vec::new();
    let mut resp = resp;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| Error::UpstreamError(crate::http_error::scrub_secrets(&e.to_string())))?
    {
        data.extend_from_slice(&chunk);
        if data.len() > MAX_NZB_BYTES {
            return Err(Error::BadRequest("NZB is too large".into()));
        }
    }
    Ok((data, filename))
}

fn content_disposition_name(header: &str) -> Option<String> {
    let lower = header.to_ascii_lowercase();
    for key in ["filename*=", "filename="] {
        if let Some(pos) = lower.find(key) {
            let value = header[pos + key.len()..]
                .split(';')
                .next()?
                .trim()
                .trim_matches('"');
            let value = value
                .strip_prefix("UTF-8''")
                .or_else(|| value.strip_prefix("utf-8''"))
                .unwrap_or(value);
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

/// Every few seconds, queue NZBs dropped into the watch folder (a sub-folder
/// names the category) and delete them once queued. Files that fail to parse
/// are renamed to `.nzb.bad` so they aren't retried forever.
pub async fn watch_folder(usenet: Usenet) {
    let mut tick = tokio::time::interval(Duration::from_secs(5));
    let task = crate::tasks::register(
        "watch-folder",
        "Watch folder",
        "Queues NZB files dropped into the downloader's watch folder",
        false,
    );
    loop {
        task.tick(&mut tick).await;
        let cfg = usenet.usenet_config();
        let off = !cfg.enabled || cfg.watch_dir.trim().is_empty();
        task.set_off(off);
        if off {
            continue;
        }
        let _run = task.start();
        let dir = std::path::PathBuf::from(cfg.watch_dir.trim());
        let found = tokio::task::spawn_blocking(move || scan_watch_dir(&dir))
            .await
            .unwrap_or_default();
        for (path, category) in found {
            let data = match tokio::fs::read(&path).await {
                Ok(d) => d,
                Err(_) => continue,
            };
            let new = NewJob {
                data,
                filename: path.file_name().map(|n| n.to_string_lossy().into_owned()),
                category,
                source: "watch".into(),
                ..Default::default()
            };
            match usenet.add_job(new).await {
                Ok(_) => {
                    let _ = tokio::fs::remove_file(&path).await;
                }
                Err(e) => {
                    warn!("Watch folder: could not queue {}: {}", path.display(), e);
                    let mut bad = path.clone().into_os_string();
                    bad.push(".bad");
                    let _ = tokio::fs::rename(&path, bad).await;
                }
            }
        }
    }
}

fn scan_watch_dir(dir: &Path) -> Vec<(std::path::PathBuf, Option<String>)> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let category = entry.file_name().to_string_lossy().into_owned();
            if let Ok(sub) = std::fs::read_dir(&path) {
                out.extend(
                    sub.flatten()
                        .map(|e| e.path())
                        .filter(|p| is_settled_nzb(p))
                        .map(|p| (p, Some(category.clone()))),
                );
            }
        } else if is_settled_nzb(&path) {
            out.push((path, None));
        }
    }
    out
}

/// An `.nzb` file that hasn't changed for a couple of seconds (so it isn't
/// still being written).
fn is_settled_nzb(path: &Path) -> bool {
    let is_nzb = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("nzb"));
    let settled = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age > Duration::from_secs(2));
    is_nzb && settled
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_disposition_names() {
        assert_eq!(
            content_disposition_name("attachment; filename=\"Show.S01.nzb\"").as_deref(),
            Some("Show.S01.nzb")
        );
        assert_eq!(
            content_disposition_name("attachment; filename*=UTF-8''A%20B.nzb").as_deref(),
            Some("A%20B.nzb")
        );
        assert_eq!(content_disposition_name("inline"), None);
    }
}
