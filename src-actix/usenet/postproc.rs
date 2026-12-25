//! After a job's articles are in: verify and repair (par2), unpack, move to
//! the completed folder, run the category script, and record the result.

use std::path::{Path, PathBuf};

use log::{info, warn};

use super::Usenet;
use super::cleanup;
use super::par2::{self, Par2Status};
use super::queue::{self, FileKind, JobStatus};
use super::script::Finished;
use super::unpack;
use crate::config::models::{UnwantedAction, UsenetConfig};
use crate::notifications::{Event, Kind, emit};

enum Par2Result {
    Verified,
    Repaired,
    NoPar2,
    NeedsMore,
    Failed(String),
}

/// What post-processing decided.
pub(crate) enum Outcome {
    Completed {
        storage: PathBuf,
    },
    Failed {
        reason: String,
        /// For scripts: 1 verification failed, 2 unpacking failed, -1 another failure.
        code: i32,
    },
    /// Finished, but its script says it failed.
    ScriptFailed {
        storage: PathBuf,
    },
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
            Outcome::Completed { storage } => {
                self.finish(&id, JobStatus::Completed, None, Some(storage))
                    .await
            }
            Outcome::ScriptFailed { storage } => {
                let reason = "The script after the download failed".to_string();
                self.finish(&id, JobStatus::Failed, Some(reason), Some(storage))
                    .await
            }
            Outcome::Failed { reason, code } => self.fail(&id, reason, code).await,
        }
        if let Ok(mut r) = self.engine.post_running.lock() {
            r.remove(&id);
        }
        if let Ok(mut m) = self.par2.lock() {
            m.remove(&id);
        }
    }

    /// Fail a job: its script runs first when it wants failures too.
    pub(crate) async fn fail(&self, id: &str, reason: String, code: i32) {
        // Its script makes it look like a job to post-process
        let claimed = self
            .engine
            .post_running
            .lock()
            .is_ok_and(|mut r| r.insert(id.to_string()));
        let cfg = self.usenet_config();
        let dir = self.queue.lock().ok().and_then(|mut q| {
            q.get_mut(id).map(|j| {
                // Saved with the job, so it stays failed if Playarr stops
                // while the script runs
                j.fail_message = Some(reason.clone());
                j.work_dir.clone()
            })
        });
        if cfg.post.script_on_failure
            && let Some(dir) = dir.filter(|d| d.exists())
        {
            let finished = Finished {
                dir: &dir,
                status: code,
                fail_message: &reason,
            };
            self.run_script(id, &cfg, finished).await;
        }
        self.finish(id, JobStatus::Failed, Some(reason), None).await;
        // Otherwise post_process gives it back
        if claimed && let Ok(mut r) = self.engine.post_running.lock() {
            r.remove(id);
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
        let Some((work_dir, name, category, missing, failed)) = self.queue.lock().ok().and_then(|q| {
            q.get(id).map(|j| {
                (
                    j.work_dir.clone(),
                    j.name.clone(),
                    j.category.clone(),
                    j.missing_articles(),
                    j.fail_message.clone(),
                )
            })
        }) else {
            return Outcome::Failed {
                reason: "The job disappeared from the queue".into(),
                code: -1,
            };
        };
        if let Some(reason) = failed {
            return Outcome::Failed { reason, code: -1 };
        }
        if !work_dir.exists() {
            // Playarr stopped while the script ran: the files are in place
            let job_id = id.to_string();
            let storage = self
                .db
                .read(move |c| queue::load_storage(c, &job_id))
                .await
                .ok()
                .flatten()
                .map(PathBuf::from)
                .filter(|s| s.is_dir());
            if let Some(storage) = storage {
                return self.script_stage(id, &cfg, storage).await;
            }
            return Outcome::Failed {
                reason: "Nothing was downloaded".into(),
                code: 1,
            };
        }
        if missing > 0 {
            self.log_step(
                id,
                "download",
                format!("{missing} article(s) missing"),
                false,
            );
        }

        self.name_par2(id, &work_dir).await;
        match self.par2_stage(id, &work_dir, &cfg).await {
            Par2Result::Verified => {}
            Par2Result::Repaired => {
                // Repaired volumes must be extracted again.
                if let Ok(mut q) = self.queue.lock()
                    && let Some(job) = q.get_mut(id)
                {
                    job.unpacked_sets.clear();
                }
            }
            Par2Result::NoPar2 => {
                if missing > 0 {
                    return Outcome::Failed {
                        reason: format!(
                            "{missing} article(s) are missing and there is no par2 to repair them"
                        ),
                        code: 1,
                    };
                }
            }
            Par2Result::NeedsMore => return Outcome::NeedsMore,
            Par2Result::Failed(reason) => return Outcome::Failed { reason, code: 1 },
        }

        if let Err(reason) = self.unpack_stage(id, &work_dir, &cfg).await {
            return Outcome::Failed {
                reason: format!("Unpacking failed: {reason}"),
                code: 2,
            };
        }
        if let Err(reason) = self.tidy_stage(id, &work_dir, &name, &cfg).await {
            return Outcome::Failed { reason, code: -1 };
        }

        self.set_status(id, JobStatus::Moving);
        let dest_root = category_dir(&cfg, &category);
        let work = work_dir.clone();
        let moved =
            tokio::task::spawn_blocking(move || move_job_folder(&work, &dest_root, &name)).await;
        let storage = match moved {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => {
                return Outcome::Failed {
                    reason: format!("Moving to the completed folder failed: {e}"),
                    code: -1,
                };
            }
            Err(e) => {
                return Outcome::Failed {
                    reason: format!("Moving failed: {e}"),
                    code: -1,
                };
            }
        };
        self.log_step(id, "move", format!("Moved to {}", storage.display()), true);
        let (job_id, folder) = (id.to_string(), storage.to_string_lossy().into_owned());
        if let Err(e) = self
            .db
            .write(move |c| queue::save_storage(c, &job_id, &folder))
            .await
        {
            warn!("Remembering where a finished job is failed: {e}");
        }
        if let Some(mode) = super::folders::parse_permissions(&cfg.permissions) {
            let folder = storage.clone();
            let done =
                tokio::task::spawn_blocking(move || super::folders::set_permissions(&folder, mode))
                    .await;
            if let Ok(Err(e)) = done {
                self.log_step(id, "move", format!("Setting permissions failed: {e}"), false);
            }
        }
        self.script_stage(id, &cfg, storage).await
    }

    /// Run a finished job's script, if it has one.
    async fn script_stage(&self, id: &str, cfg: &UsenetConfig, storage: PathBuf) -> Outcome {
        let finished = Finished {
            dir: &storage,
            status: 0,
            fail_message: "",
        };
        if !self.run_script(id, cfg, finished).await && cfg.post.script_can_fail {
            return Outcome::ScriptFailed { storage };
        }
        Outcome::Completed { storage }
    }

    /// Obfuscated posts can hide the par2 files' extension too.
    async fn name_par2(&self, id: &str, dir: &Path) {
        let names: Vec<(usize, String)> = self
            .queue
            .lock()
            .ok()
            .and_then(|q| {
                q.get(id).map(|j| {
                    j.files
                        .iter()
                        .enumerate()
                        .filter(|(_, f)| f.kind == FileKind::Data)
                        .map(|(i, f)| (i, f.name.clone()))
                        .collect()
                })
            })
            .unwrap_or_default();
        let dir = dir.to_path_buf();
        let found = tokio::task::spawn_blocking(move || cleanup::name_par2_files(&dir, &names))
            .await
            .unwrap_or_default();
        if found.is_empty() {
            return;
        }
        self.log_step(
            id,
            "verify",
            format!("Found {} par2 file(s) by their contents", found.len()),
            true,
        );
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(id)
        {
            for (i, name, kind) in found {
                if let Some(f) = job.files.get_mut(i) {
                    f.name = name;
                    f.kind = kind;
                }
            }
        }
    }

    /// After unpacking: deal with unwanted files and samples, and give an
    /// obfuscated main file the job's name.
    async fn tidy_stage(
        &self,
        id: &str,
        dir: &Path,
        name: &str,
        cfg: &UsenetConfig,
    ) -> Result<(), String> {
        let (post, dir, name) = (cfg.post.clone(), dir.to_path_buf(), name.to_string());
        let steps = tokio::task::spawn_blocking(move || {
            let mut steps = Vec::new();
            if post.unwanted_action != UnwantedAction::Off {
                let unwanted: Vec<PathBuf> = cleanup::all_files(&dir)
                    .into_iter()
                    .map(|(p, _)| p)
                    .filter(|p| {
                        cleanup::is_unwanted(&p.to_string_lossy(), &post.unwanted_extensions)
                    })
                    .collect();
                if let Some(first) = unwanted.first() {
                    let shown = first.strip_prefix(&dir).unwrap_or(first).display();
                    if post.unwanted_action == UnwantedAction::Fail {
                        return Err(format!("It contains an unwanted file: {shown}"));
                    }
                    for p in &unwanted {
                        std::fs::remove_file(p).map_err(|e| format!("Deleting {shown}: {e}"))?;
                    }
                    steps.push(format!("Deleted {} unwanted file(s)", unwanted.len()));
                }
            }
            if post.remove_samples {
                let n = cleanup::remove_samples(&dir);
                if n > 0 {
                    steps.push(format!("Deleted {n} sample(s)"));
                }
            }
            if post.deobfuscate
                && let Some((old, new)) = cleanup::deobfuscate(&dir, &name)
            {
                steps.push(format!("Renamed {old} to {new}"));
            }
            Ok(steps)
        })
        .await
        .map_err(|e| e.to_string())??;
        for step in steps {
            self.log_step(id, "clean up", step, true);
        }
        Ok(())
    }

    /// Look inside an archive's first volume while the rest downloads: an
    /// encrypted one without a known password, or one with unwanted files,
    /// fails the job now instead of after the whole download.
    pub(crate) async fn inspect(&self, id: String, set: unpack::ArchiveSet, dir: PathBuf) {
        let cfg = self.usenet_config();
        let tools = unpack::Tools::find(&cfg.post.sevenzip_path, &cfg.post.unrar_path);
        let passwords = self.passwords(&id, &cfg);
        let Some(found) = unpack::inspect(&tools, &set, &dir, &passwords).await else {
            return;
        };
        let unwanted = (cfg.post.unwanted_action == UnwantedAction::Fail)
            .then(|| {
                found
                    .names
                    .iter()
                    .find(|n| cleanup::is_unwanted(n, &cfg.post.unwanted_extensions))
            })
            .flatten();
        let reason = if let Some(name) = unwanted {
            format!("It contains an unwanted file: {name}")
        } else if found.locked && cfg.post.unpack && cfg.post.abort_encrypted {
            if passwords.is_empty() {
                format!("{} is encrypted and no password is known", set.first)
            } else {
                format!("{} is encrypted and no known password opens it", set.first)
            }
        } else {
            return;
        };
        let stopped = self.queue.lock().is_ok_and(|mut q| {
            q.get_mut(&id).is_some_and(|job| {
                // Past downloading, unpacking reports the same problem
                let early = matches!(
                    job.status,
                    JobStatus::Queued | JobStatus::Paused | JobStatus::Downloading
                );
                if early {
                    job.status = JobStatus::Failed;
                }
                early
            })
        });
        if stopped {
            self.fail(&id, reason, 2).await;
        }
    }

    /// Passwords to try: the job's own, then the configured list.
    fn passwords(&self, id: &str, cfg: &UsenetConfig) -> Vec<String> {
        let mut out: Vec<String> = self
            .queue
            .lock()
            .ok()
            .and_then(|q| q.get(id).and_then(|j| j.password.clone()))
            .into_iter()
            .collect();
        out.extend(cfg.post.passwords.iter().filter(|p| !p.is_empty()).cloned());
        out
    }

    /// Extract every archive set in the job folder (skipping sets already
    /// extracted while downloading), then archives found inside them, up to
    /// three levels deep. Removes archives and par2 files afterwards when
    /// set to.
    async fn unpack_stage(&self, id: &str, dir: &Path, cfg: &UsenetConfig) -> Result<(), String> {
        if !cfg.post.unpack {
            return Ok(());
        }
        let target = dir.to_path_buf();
        let named = tokio::task::spawn_blocking(move || cleanup::name_archives(&target))
            .await
            .unwrap_or_default();
        if !named.is_empty() {
            let message = format!("Found {} archive(s) by their contents", named.len());
            self.log_step(id, "unpack", message, true);
        }
        // Let a direct unpack that is still running finish first.
        let _direct = self.engine.direct_lock.lock().await;
        let tools = unpack::Tools::find(&cfg.post.sevenzip_path, &cfg.post.unrar_path);
        let passwords = self.passwords(id, cfg);
        let (unpacked, names) = self
            .queue
            .lock()
            .ok()
            .and_then(|q| {
                q.get(id).map(|j| {
                    let names: Vec<String> = j.files.iter().map(|f| f.name.clone()).collect();
                    (j.unpacked_sets.clone(), names)
                })
            })
            .unwrap_or_default();
        // The volumes of archives already extracted. An archive found inside
        // another often shares its base name, so only the files tell them apart.
        let mut volumes: Vec<String> = unpack::archive_sets(&names)
            .into_iter()
            .filter(|s| unpacked.contains(&s.first))
            .flat_map(|s| s.volumes)
            .collect();
        let mut extracted = usize::from(!volumes.is_empty());
        for _depth in 0..3 {
            let files: Vec<String> = unpack::list_files(dir)
                .into_iter()
                .filter(|n| !volumes.contains(n))
                .collect();
            let pending = unpack::archive_sets(&files);
            if pending.is_empty() {
                break;
            }
            self.set_status(id, JobStatus::Unpacking);
            for set in pending {
                let staging = unpack::staging_dir(dir, &set);
                match unpack::extract(&tools, &set, dir, &staging, &passwords).await {
                    Ok(_) => {
                        let (from, to) = (staging.clone(), dir.to_path_buf());
                        let inside = tokio::task::spawn_blocking(move || {
                            let inside = unpack::list_files(&from);
                            unpack::move_contents(&from, &to).map(|()| inside)
                        })
                        .await
                        .map_err(|e| e.to_string())?
                        .map_err(|e| format!("moving extracted files: {e}"))?;
                        self.log_step(
                            id,
                            "unpack",
                            format!("Unpacked {} ({} volume(s))", set.first, set.volumes.len()),
                            true,
                        );
                        volumes.extend(set.volumes);
                        // Files that replaced a volume are new
                        volumes.retain(|v| !inside.contains(v));
                        extracted += 1;
                    }
                    Err(e) => {
                        let _ = tokio::fs::remove_dir_all(&staging).await;
                        return Err(format!("{}: {e}", set.first));
                    }
                }
            }
        }
        if extracted > 0 && cfg.post.delete_archives {
            let dir = dir.to_path_buf();
            tokio::task::spawn_blocking(move || {
                for v in volumes {
                    let _ = std::fs::remove_file(dir.join(v));
                }
                for name in unpack::list_files(&dir) {
                    let lower = name.to_lowercase();
                    if lower.ends_with(".par2")
                        || lower.ends_with(".1") && dir.join(&name[..name.len() - 2]).exists()
                    {
                        let _ = std::fs::remove_file(dir.join(name));
                    }
                }
            })
            .await
            .ok();
        }
        Ok(())
    }

    /// Extract a set as soon as all its volumes are in, while the rest of
    /// the job downloads. A failure here is not final: the set is extracted
    /// again after verification.
    pub(crate) async fn direct_unpack(&self, id: String, set: unpack::ArchiveSet, dir: PathBuf) {
        let _one_at_a_time = self.engine.direct_lock.lock().await;
        let cfg = self.usenet_config();
        let tools = unpack::Tools::find(&cfg.post.sevenzip_path, &cfg.post.unrar_path);
        let passwords = self.passwords(&id, &cfg);
        let staging = unpack::staging_dir(&dir, &set);
        let ok = match unpack::extract(&tools, &set, &dir, &staging, &passwords).await {
            Ok(_) => {
                let (from, to, volumes) = (staging.clone(), dir.clone(), set.volumes.clone());
                matches!(
                    tokio::task::spawn_blocking(move || {
                        // par2 still has to see the volumes
                        if unpack::list_files(&from).iter().any(|n| volumes.contains(n)) {
                            return Err(std::io::Error::other("it holds a file named like itself"));
                        }
                        unpack::move_contents(&from, &to)
                    })
                    .await,
                    Ok(Ok(()))
                )
            }
            Err(e) => {
                log::debug!("Direct unpack of {} failed: {e}", set.first);
                false
            }
        };
        if !ok {
            let _ = tokio::fs::remove_dir_all(&staging).await;
        }
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(&id)
            && ok
        {
            job.unpacked_sets.insert(set.first.clone());
            job.log(
                "unpack",
                format!("Unpacked {} while downloading", set.first),
                true,
            );
            job.dirty = true;
        }
    }

    fn update_par2(&self, id: &str, f: impl FnOnce(&mut Par2Status)) {
        if let Ok(mut m) = self.par2.lock() {
            f(m.entry(id.to_string()).or_default());
        }
    }

    pub fn par2_status(&self, id: &str) -> Option<Par2Status> {
        self.par2.lock().ok().and_then(|m| m.get(id).cloned())
    }

    /// Verify with par2 and repair when needed. Recovery volumes are fetched
    /// only when a repair needs them, and only as many as it needs.
    async fn par2_stage(&self, id: &str, dir: &Path, cfg: &UsenetConfig) -> Par2Result {
        // (index, name, kind, deferred) of every file.
        let files: Vec<(usize, String, FileKind, bool)> =
            match self.queue.lock().ok().and_then(|q| {
                q.get(id).map(|j| {
                    j.files
                        .iter()
                        .enumerate()
                        .map(|(i, f)| (i, f.name.clone(), f.kind, f.deferred))
                        .collect()
                })
            }) {
                Some(f) => f,
                None => return Par2Result::Failed("The job disappeared from the queue".into()),
            };
        let mut indexes: Vec<PathBuf> = files
            .iter()
            .filter(|(_, _, k, d)| *k == FileKind::Par2Index && !d)
            .map(|(_, n, _, _)| dir.join(n))
            .filter(|p| p.exists())
            .collect();
        if indexes.is_empty() {
            indexes = files
                .iter()
                .filter(|(_, _, k, d)| matches!(k, FileKind::Par2Volume { .. }) && !d)
                .map(|(_, n, _, _)| dir.join(n))
                .filter(|p| p.exists())
                .collect();
        }
        if indexes.is_empty() {
            self.log_step(id, "verify", "No par2 files; skipped", true);
            return Par2Result::NoPar2;
        }

        self.set_status(id, JobStatus::Verifying);
        self.update_par2(id, |s| {
            s.stage = "verifying".into();
            s.progress = 0.0;
        });
        let paths = indexes.clone();
        let target = dir.to_path_buf();
        let checked = tokio::task::spawn_blocking(move || {
            // One result per distinct set (several index files can describe the same set).
            let mut seen = std::collections::HashSet::new();
            let mut out = Vec::new();
            for p in paths {
                let Ok(set) = par2::parse(&p) else { continue };
                if set.files.is_empty() || !seen.insert(set.recovery_ids.clone()) {
                    continue;
                }
                let v = par2::verify(&set, &target);
                out.push((p, set.block_count(), v));
            }
            out
        })
        .await
        .unwrap_or_default();
        if checked.is_empty() {
            self.log_step(
                id,
                "verify",
                "The par2 files could not be read; skipped",
                false,
            );
            return Par2Result::NoPar2;
        }
        for (_, _, v) in &checked {
            if !v.renamed.is_empty() {
                self.log_step(
                    id,
                    "verify",
                    format!("Renamed {} file(s) to their par2 names", v.renamed.len()),
                    true,
                );
            }
        }
        let needed: u64 = checked.iter().map(|(_, _, v)| v.damaged_blocks).sum();
        let damaged: Vec<String> = checked
            .iter()
            .flat_map(|(_, _, v)| v.damaged_files.iter().chain(&v.missing_files).cloned())
            .collect();
        if damaged.is_empty() {
            let count: usize = checked.iter().map(|(_, _, v)| v.ok).sum();
            self.log_step(id, "verify", format!("All {count} file(s) verified"), true);
            return Par2Result::Verified;
        }
        self.log_step(
            id,
            "verify",
            format!(
                "{} file(s) damaged or missing; {needed} block(s) to repair",
                damaged.len()
            ),
            false,
        );

        // Recovery blocks on disk, and volumes not fetched yet.
        let have: u64 = files
            .iter()
            .filter_map(|(_, n, k, d)| match k {
                FileKind::Par2Volume { blocks } if !d && dir.join(n).exists() => {
                    Some(*blocks as u64)
                }
                _ => None,
            })
            .sum();
        let deferred: Vec<(usize, u32)> = files
            .iter()
            .filter_map(|(i, _, k, d)| match k {
                FileKind::Par2Volume { blocks } if *d => Some((*i, *blocks)),
                _ => None,
            })
            .collect();
        self.update_par2(id, |s| {
            s.damaged_blocks = needed;
            s.recovery_blocks = have;
        });
        let repaired_before = self.queue.lock().ok().and_then(|q| {
            q.get(id)
                .map(|j| j.post_log.iter().any(|s| s.stage == "repair" && !s.ok))
        }) == Some(true);
        if needed > have || (repaired_before && !deferred.is_empty()) {
            // After a failed repair (damaged volumes), fetch everything left.
            let chosen = if repaired_before {
                Some(deferred.iter().map(|(i, _)| *i).collect())
            } else {
                par2::choose_volumes(&deferred, needed - have)
            };
            let Some(chosen) = chosen else {
                let total = have + deferred.iter().map(|(_, b)| *b as u64).sum::<u64>();
                return Par2Result::Failed(format!(
                    "Repair needs {needed} block(s) but only {total} recovery block(s) exist"
                ));
            };
            let blocks: u64 = deferred
                .iter()
                .filter(|(i, _)| chosen.contains(i))
                .map(|(_, b)| *b as u64)
                .sum();
            if let Ok(mut q) = self.queue.lock()
                && let Some(job) = q.get_mut(id)
            {
                for i in &chosen {
                    if let Some(f) = job.files.get_mut(*i) {
                        f.deferred = false;
                        f.cursor = 0;
                    }
                }
                job.dirty = true;
            }
            self.log_step(
                id,
                "repair",
                format!(
                    "Fetching {} recovery volume(s) ({blocks} blocks)",
                    chosen.len()
                ),
                true,
            );
            return Par2Result::NeedsMore;
        }

        let Some(program) = par2::par2_program(&cfg.post.par2_path) else {
            return Par2Result::Failed(
                "Repair needed but par2 is not installed (set its path in the downloader settings)"
                    .into(),
            );
        };
        self.set_status(id, JobStatus::Repairing);
        self.update_par2(id, |s| {
            s.stage = "repairing".into();
            s.progress = 0.0;
        });
        for (index, _, v) in checked.iter().filter(|(_, _, v)| !v.all_ok()) {
            let this = self.clone();
            let job = id.to_string();
            let result = par2::repair(&program, index, dir, move |p| {
                this.update_par2(&job, |s| s.progress = p)
            })
            .await;
            if let Err(e) = result {
                self.log_step(id, "repair", format!("Repair failed: {e}"), false);
                return if deferred.is_empty() {
                    Par2Result::Failed(format!("Repair failed: {e}"))
                } else {
                    // Maybe a volume was damaged too: fetch the rest and try again.
                    Box::pin(self.par2_stage(id, dir, cfg)).await
                };
            }
            // par2 keeps damaged originals as name.1; they aren't needed now.
            for name in v.damaged_files.iter() {
                let _ = std::fs::remove_file(
                    dir.join(format!("{}.1", super::nzb::sanitize_file_name(name))),
                );
            }
        }
        self.log_step(
            id,
            "repair",
            format!("Repaired {} file(s)", damaged.len()),
            true,
        );
        Par2Result::Repaired
    }

    /// Record the result, take the job out of the queue and clean up.
    pub(crate) async fn finish(
        &self,
        id: &str,
        status: JobStatus,
        reason: Option<String>,
        storage: Option<PathBuf>,
    ) {
        let cfg = self.usenet_config();
        let snap = {
            let Ok(mut q) = self.queue.lock() else { return };
            let Some(job) = q.get_mut(id) else { return };
            job.status = status;
            job.fail_message = reason.clone();
            if let Some(r) = &reason {
                job.log("failed", r.clone(), false);
            }
            // A failed job's progress is kept, to go on from it
            job.snapshot(status == JobStatus::Failed)
        };
        let storage_str = storage.as_ref().map(|p| p.to_string_lossy().into_owned());
        let snap2 = snap.clone();
        if let Err(e) = self
            .db
            .write(move |c| queue::finish_job(c, &snap2, storage_str.as_deref()))
            .await
        {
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
            // Not with the writer's files still open: it would go on writing
            // to them when the job is added again
            self.flush_writer().await;
            let _ = tokio::task::spawn_blocking(move || std::fs::remove_dir_all(dir)).await;
        }
        let name = &snap.name;
        let event = if status == JobStatus::Completed {
            info!("Completed \"{name}\"");
            Event::new(Kind::DownloadCompleted, "Download completed", format!("{name} in Playarr"))
        } else {
            let reason = reason.unwrap_or_default();
            warn!("Failed \"{name}\": {reason}");
            Event::new(Kind::DownloadFailed, "Download failed", format!("{name} in Playarr\n{reason}"))
        };
        emit(event.data(serde_json::json!({ "name": name, "client": "Playarr" })));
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
    copy_job(work, &dest)?;
    Ok(dest)
}

/// Move by copying.
fn copy_job(work: &Path, dest: &Path) -> std::io::Result<()> {
    if let Err(e) = copy_dir(work, dest) {
        // Half a job must not look like a finished one
        let _ = std::fs::remove_dir_all(dest);
        return Err(e);
    }
    if let Err(e) = std::fs::remove_dir_all(work) {
        warn!("Could not delete {} after copying it: {e}", work.display());
    }
    Ok(())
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
                UsenetCategory {
                    name: "tv".into(),
                    folder: String::new(),
                    priority: Default::default(),
                    script: String::new(),
                },
                UsenetCategory {
                    name: "movies".into(),
                    folder: "films".into(),
                    priority: Default::default(),
                    script: String::new(),
                },
            ],
            ..Default::default()
        };
        assert_eq!(
            category_dir(&cfg, "tv"),
            PathBuf::from("/downloads").join("tv")
        );
        assert_eq!(
            category_dir(&cfg, "movies"),
            PathBuf::from("/downloads").join("films")
        );
        assert_eq!(category_dir(&cfg, ""), PathBuf::from("/downloads"));
    }

    /// `rename` always works within one file system, so only the copy is tried.
    #[cfg(unix)]
    #[test]
    fn a_failed_copy_leaves_nothing_behind() {
        let base = std::env::temp_dir().join(format!("playarr-cp-{}", uuid::Uuid::new_v4()));
        let work = base.join("work");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("a.bin"), b"x").unwrap();
        std::os::unix::fs::symlink("nowhere", work.join("b.bin")).unwrap();
        let dest = base.join("Job");
        assert!(copy_job(&work, &dest).is_err());
        assert!(!dest.exists());
        assert!(work.join("a.bin").exists());
        std::fs::remove_file(work.join("b.bin")).unwrap();
        copy_job(&work, &dest).unwrap();
        assert!(dest.join("a.bin").exists() && !work.exists());
        std::fs::remove_dir_all(base).unwrap();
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
