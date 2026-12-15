//! After a job's articles are in: verify and repair (par2), unpack, move to
//! the completed folder, run the category script, and record the result.

use std::path::{Path, PathBuf};

use log::{info, warn};

use super::Usenet;
use super::queue::{self, JobStatus};
use crate::config::models::UsenetConfig;

/// What post-processing decided.
pub(crate) enum Outcome {
    Completed { storage: PathBuf },
    Failed { reason: String },
    /// More files are needed (par2 recovery volumes): back to downloading.
    NeedsMore,
}

impl Usenet {
    pub(crate) async fn post_process(&self, id: String) {
        let _turn = self.engine.post_lock.lock().await;
        self.flush_writer().await;
        let outcome = self.run_stages(&id).await;
        match outcome {
            Outcome::NeedsMore => {
                if let Ok(mut q) = self.queue.lock()
                    && let Some(job) = q.get_mut(&id)
                {
                    job.status = JobStatus::Queued;
                    job.dirty = true;
                }
                self.persist_soon();
                self.wake();
            }
            Outcome::Completed { storage } => self.finish(&id, JobStatus::Completed, None, Some(storage)).await,
            Outcome::Failed { reason } => self.finish(&id, JobStatus::Failed, Some(reason), None).await,
        }
        if let Ok(mut r) = self.engine.post_running.lock() {
            r.remove(&id);
        }
    }

    pub(crate) fn set_status(&self, id: &str, status: JobStatus) {
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(id)
        {
            job.status = status;
            job.dirty = true;
        }
        self.persist_soon();
    }

    pub(crate) fn log_step(&self, id: &str, stage: &str, message: impl Into<String>, ok: bool) {
        let message = message.into();
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(id)
        {
            info!("{}: {stage}: {message}", job.name);
            job.log(stage, message, ok);
            job.dirty = true;
        }
    }

    async fn run_stages(&self, id: &str) -> Outcome {
        let cfg = self.usenet_config();
        let Some((work_dir, name, category, missing)) = self
            .queue
            .lock()
            .ok()
            .and_then(|q| q.get(id).map(|j| (j.work_dir.clone(), j.name.clone(), j.category.clone(), j.missing_articles())))
        else {
            return Outcome::Failed { reason: "The job disappeared from the queue".into() };
        };
        if !work_dir.exists() {
            return Outcome::Failed { reason: "Nothing was downloaded".into() };
        }
        if missing > 0 {
            self.log_step(id, "download", format!("{missing} article(s) missing"), false);
        }

        self.set_status(id, JobStatus::Moving);
        let dest_root = category_dir(&cfg, &category);
        let work = work_dir.clone();
        let moved = tokio::task::spawn_blocking(move || move_job_folder(&work, &dest_root, &name)).await;
        let storage = match moved {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return Outcome::Failed { reason: format!("Moving to the completed folder failed: {e}") },
            Err(e) => return Outcome::Failed { reason: format!("Moving failed: {e}") },
        };
        self.log_step(id, "move", format!("Moved to {}", storage.display()), true);
        Outcome::Completed { storage }
    }

    /// Record the result, take the job out of the queue and clean up.
    pub(crate) async fn finish(&self, id: &str, status: JobStatus, reason: Option<String>, storage: Option<PathBuf>) {
        let cfg = self.usenet_config();
        let snap = {
            let Ok(mut q) = self.queue.lock() else { return };
            let Some(job) = q.get_mut(id) else { return };
            job.status = status;
            job.fail_message = reason.clone();
            if let Some(r) = &reason {
                job.log("failed", r.clone(), false);
            }
            job.snapshot(false)
        };
        let storage_str = storage.as_ref().map(|p| p.to_string_lossy().into_owned());
        let snap2 = snap.clone();
        if let Err(e) = self.db.write(move |c| queue::finish_job(c, &snap2, storage_str.as_deref())).await {
            warn!("Recording a finished job failed: {e}");
        }
        let work_dir = {
            let Ok(mut q) = self.queue.lock() else { return };
            let pos = q.jobs.iter().position(|j| j.id == id);
            pos.map(|p| q.jobs.remove(p).work_dir)
        };
        if status == JobStatus::Failed
            && !cfg.post.keep_failed_files
            && let Some(dir) = work_dir
        {
            let _ = tokio::task::spawn_blocking(move || std::fs::remove_dir_all(dir)).await;
        }
        match status {
            JobStatus::Completed => info!("Completed \"{}\"", snap.name),
            _ => warn!("Failed \"{}\": {}", snap.name, reason.unwrap_or_default()),
        }
        self.wake();
    }
}

/// Where a category's jobs go: its folder (absolute, or under the completed
/// folder), the category name under the completed folder, or the completed
/// folder itself.
pub fn category_dir(cfg: &UsenetConfig, category: &str) -> PathBuf {
    let complete = PathBuf::from(cfg.complete_dir.trim());
    let folder = cfg
        .categories
        .iter()
        .find(|c| c.name == category)
        .map(|c| c.folder.trim().to_string())
        .unwrap_or_default();
    if !folder.is_empty() {
        let p = PathBuf::from(&folder);
        if p.is_absolute() { p } else { complete.join(p) }
    } else if !category.is_empty() {
        complete.join(super::nzb::sanitize_file_name(category))
    } else {
        complete
    }
}

/// Move `work` to `root/name` (or `name.1`, … when taken): a rename when
/// both are on one file system, otherwise a copy and delete.
pub fn move_job_folder(work: &Path, root: &Path, name: &str) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(root)?;
    let mut dest = root.join(name);
    let mut n = 1;
    while dest.exists() {
        dest = root.join(format!("{name}.{n}"));
        n += 1;
    }
    if std::fs::rename(work, &dest).is_ok() {
        return Ok(dest);
    }
    copy_dir(work, &dest)?;
    std::fs::remove_dir_all(work)?;
    Ok(dest)
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::models::UsenetCategory;

    #[test]
    fn category_folders() {
        let cfg = UsenetConfig {
            complete_dir: "/downloads".into(),
            categories: vec![
                UsenetCategory { name: "tv".into(), folder: String::new(), priority: Default::default(), script: String::new() },
                UsenetCategory { name: "movies".into(), folder: "films".into(), priority: Default::default(), script: String::new() },
            ],
            ..Default::default()
        };
        assert_eq!(category_dir(&cfg, "tv"), PathBuf::from("/downloads").join("tv"));
        assert_eq!(category_dir(&cfg, "movies"), PathBuf::from("/downloads").join("films"));
        assert_eq!(category_dir(&cfg, ""), PathBuf::from("/downloads"));
    }

    #[test]
    fn moves_to_a_free_name() {
        let base = std::env::temp_dir().join(format!("playarr-mv-{}", uuid::Uuid::new_v4()));
        let work = base.join("work");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("a.bin"), b"x").unwrap();
        std::fs::create_dir_all(base.join("done").join("Job")).unwrap();
        let dest = move_job_folder(&work, &base.join("done"), "Job").unwrap();
        assert_eq!(dest, base.join("done").join("Job.1"));
        assert_eq!(std::fs::read(dest.join("a.bin")).unwrap(), b"x");
        assert!(!work.exists());
        std::fs::remove_dir_all(base).unwrap();
    }
}
