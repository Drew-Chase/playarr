//! Spotting downloads that can't complete, so Sonarr and Radarr can move on
//! to another release sooner.
//!
//! - Before downloading, ask the servers about a sample of the job's
//!   articles (STAT, no download) and fail the job when too many are gone.
//! - While downloading, fail the job once more data is missing than its par2
//!   recovery volumes could rebuild.
//!
//! Failed jobs keep their NZB, so they can be retried, and show as "Failed"
//! with the reason in the SABnzbd API history, which is what makes Sonarr
//! and Radarr blocklist the release and search again.

use std::sync::Arc;

use log::info;

use super::Usenet;
use super::pool::ServerPool;
use super::queue::{FileKind, Job, JobStatus};

/// Articles checked before a job starts: 1% of them, at least 10, at most 100.
fn sample_size(total: usize) -> usize {
    (total / 100).clamp(10, 100).min(total)
}

/// Data bytes known missing, and bytes of par2 recovery data (fetched or
/// not) that could replace them: each volume's blocks times the block size
/// once the par2 index has been read, else the volume's size. When no file is
/// called par2, some without an extension may still be: all but the largest
/// of those count.
pub fn health(job: &Job) -> (u64, u64) {
    let mut missing = 0;
    let mut recovery = 0u64;
    if !job.files.iter().any(|f| f.kind != FileKind::Data) {
        let unnamed = || {
            job.files
                .iter()
                .filter(|f| super::cleanup::no_real_extension(&f.name))
                .map(|f| f.bytes())
        };
        recovery = unnamed()
            .fold(0, u64::saturating_add)
            .saturating_sub(unnamed().max().unwrap_or(0));
    }
    for f in &job.files {
        match f.kind {
            FileKind::Par2Volume { blocks } => {
                if f.missing.count() > 0 {
                    continue;
                }
                recovery = recovery.saturating_add(match job.par2_slice {
                    Some(slice) => (blocks as u64).saturating_mul(slice),
                    None => f.bytes(),
                });
            }
            FileKind::Par2Index => {}
            FileKind::Data => {
                missing += (0..f.segments())
                    .filter(|i| f.missing.get(*i))
                    .map(|i| f.nzb.segments[i].bytes)
                    .sum::<u64>();
            }
        }
    }
    (missing, recovery)
}

/// Why a downloading job can't succeed, if it can't.
pub fn unrecoverable(job: &Job) -> Option<String> {
    // Wait until the par2 index has been read before judging.
    let has_index = job
        .files
        .iter()
        .any(|f| f.kind == FileKind::Par2Index && f.missing.count() < f.segments());
    if has_index && !job.par2_slice.is_some_and(|s| s > 0) {
        return None;
    }
    let (missing, recovery) = health(job);
    (missing > recovery).then(|| {
        format!(
            "Too many articles are missing: {} missing, {} of par2 recovery data",
            human(missing),
            human(recovery)
        )
    })
}

pub(crate) fn human(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut v = bytes as f64;
    let mut u = 0;
    while v >= 1024.0 && u < UNITS.len() - 1 {
        v /= 1024.0;
        u += 1;
    }
    if u == 0 {
        format!("{bytes} B")
    } else {
        format!("{v:.1} {}", UNITS[u])
    }
}

impl Usenet {
    /// STAT an evenly spread sample of the job's data articles on each server
    /// in priority order. Fails the job when the share missing everywhere
    /// is more than its recovery data covers; otherwise queues it.
    pub(crate) async fn check_availability(&self, id: String) {
        let Some((sample, total_data, recovery)) = self.queue.lock().ok().and_then(|q| {
            let job = q.get(&id)?;
            let data: Vec<(String, u64)> = job
                .files
                .iter()
                .filter(|f| f.kind == FileKind::Data)
                .flat_map(|f| {
                    f.nzb
                        .segments
                        .iter()
                        .map(|s| (s.message_id.clone(), s.bytes))
                })
                .collect();
            let n = sample_size(data.len());
            let step = (data.len() / n.max(1)).max(1);
            let sample: Vec<_> = data.iter().step_by(step).take(n).cloned().collect();
            let total: u64 = data.iter().map(|(_, b)| b).sum();
            Some((sample, total, health(job).1))
        }) else {
            return;
        };

        // A server whose quota is used up can't send what it has
        let servers: Vec<_> = self
            .servers()
            .iter()
            .filter(|s| !s.over_quota())
            .cloned()
            .collect();
        let mut missing = 0usize;
        let mut checked = 0usize;
        let mut unreachable = false;
        for (message_id, _) in &sample {
            match stat_anywhere(&servers, message_id).await {
                Some(true) => checked += 1,
                Some(false) => {
                    checked += 1;
                    missing += 1;
                }
                None => {
                    unreachable = true;
                    break;
                }
            }
        }

        let verdict = if unreachable || checked == 0 {
            // Not every server answered: don't fail the job for that; just download.
            None
        } else {
            let share = missing as f64 / checked as f64;
            let est_missing = (total_data as f64 * share) as u64;
            (missing > 0 && est_missing > recovery).then(|| {
                format!(
                    "Not enough articles are available: {missing} of {checked} sampled are missing \
                     (about {} of data, {} of par2 recovery data)",
                    human(est_missing),
                    human(recovery)
                )
            })
        };

        match verdict {
            Some(reason) => {
                info!("Availability check failed: {reason}");
                self.fail(&id, reason, -1).await;
            }
            None => {
                if let Ok(mut q) = self.queue.lock()
                    && let Some(job) = q.get_mut(&id)
                {
                    job.needs_check = false;
                    if job.status == JobStatus::Checking {
                        job.status = JobStatus::Queued;
                    }
                    if !unreachable {
                        job.log(
                            "check",
                            format!(
                                "{} of {checked} sampled articles available",
                                checked - missing
                            ),
                            missing == 0,
                        );
                    }
                    job.dirty = true;
                }
                self.wake();
            }
        }
    }
}

/// Whether any server has the article; `None` when none of those that
/// answered has it, but one couldn't be asked.
async fn stat_anywhere(servers: &[Arc<ServerPool>], message_id: &str) -> Option<bool> {
    let mut asked = !servers.is_empty();
    for pool in servers {
        if pool.backing_off() {
            asked = false;
            continue;
        }
        let Ok(mut conn) = pool.get().await else {
            asked = false;
            continue;
        };
        match conn.get().stat(message_id).await {
            Ok(true) => return Some(true),
            Ok(false) => {}
            Err(_) => {
                asked = false;
                conn.discard()
            }
        }
    }
    asked.then_some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_sizes() {
        assert_eq!(sample_size(5), 5);
        assert_eq!(sample_size(500), 10);
        assert_eq!(sample_size(5_000), 50);
        assert_eq!(sample_size(500_000), 100);
    }

    #[test]
    fn human_sizes() {
        assert_eq!(human(10), "10 B");
        assert_eq!(human(1536), "1.5 KB");
        assert_eq!(human(3 * 1024 * 1024 * 1024), "3.0 GB");
    }
}
