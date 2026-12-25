//! The download engine: one worker per server connection fetches articles,
//! the blocking pool decodes them, and one writer thread puts each decoded
//! part at its offset in its file.
//!
//! Servers are tried by priority. New articles go to the primary servers
//! (the lowest priority number that is up); an article a server doesn't have
//! (430) goes back on the job's retry list for the next server, and is marked
//! missing once every server has been asked.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use log::{debug, error, warn};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};

use super::Usenet;
use super::failure::human;
use super::nntp::NntpError;
use super::pool::ServerPool;
use super::queue::{Job, JobStatus, Retry};
use super::yenc;
use crate::config::models::{UnwantedAction, UsenetPriority};

/// Times a server may fail over one article before the next one is asked.
const MAX_ATTEMPTS: u8 = 3;

/// One article to fetch.
#[derive(Debug, Clone)]
pub struct Work {
    pub job_id: String,
    pub file: usize,
    pub segment: usize,
    pub message_id: String,
    /// Servers that already said they don't have it.
    pub tried: u64,
    /// Failures of the server it is asked from now.
    pub attempts: u8,
    pub bytes: u64,
}

enum WriterMsg {
    Write {
        work: Work,
        path: PathBuf,
        decoded: yenc::Decoded,
        _permit: OwnedSemaphorePermit,
    },
    /// Close every open file, then reply (post-processing moves files, which
    /// Windows refuses while they are open).
    Flush(oneshot::Sender<()>),
}

/// Engine state shared by the workers, the writer and post-processing.
pub struct Engine {
    writer: Mutex<Option<mpsc::Sender<WriterMsg>>>,
    /// Decoded articles not yet written, in KiB.
    cache: Arc<Semaphore>,
    cache_kib: AtomicU32,
    /// Workers running per server pool (by pool address).
    workers: Mutex<HashMap<usize, u32>>,
    /// Jobs whose post-processing has started.
    pub(crate) post_running: Mutex<HashSet<String>>,
    /// Post-processing runs one job at a time.
    pub(crate) post_lock: tokio::sync::Mutex<()>,
    /// Direct unpacks run one at a time.
    pub(crate) direct_lock: tokio::sync::Mutex<()>,
}

impl Engine {
    pub fn new(cache_mb: u64) -> Self {
        let kib = (cache_mb.clamp(16, 4096) * 1024) as u32;
        Self {
            writer: Mutex::new(None),
            cache: Arc::new(Semaphore::new(kib as usize)),
            cache_kib: AtomicU32::new(kib),
            workers: Mutex::new(HashMap::new()),
            post_running: Mutex::new(HashSet::new()),
            post_lock: tokio::sync::Mutex::new(()),
            direct_lock: tokio::sync::Mutex::new(()),
        }
    }

    /// Decoded data waiting to be written, in bytes.
    pub fn cache_used(&self) -> u64 {
        let total = self.cache_kib.load(Ordering::Relaxed) as u64;
        total.saturating_sub(self.cache.available_permits() as u64) * 1024
    }
}

fn pool_key(pool: &Arc<ServerPool>) -> usize {
    Arc::as_ptr(pool) as usize
}

/// Note in a job's log how its download went. Fetching recovery volumes
/// later doesn't add another line.
fn log_download(job: &mut Job, names: &HashMap<String, String>) {
    if job.post_log.iter().any(|s| s.stage == "download" && s.ok) {
        return;
    }
    let received: u64 = job.servers.values().sum();
    let secs = job.download_secs.max(1) as u64;
    let from: Vec<&str> = job
        .servers
        .keys()
        .filter_map(|id| names.get(id).map(String::as_str))
        .filter(|n| !n.is_empty())
        .collect();
    let mut message = format!(
        "Downloaded {} in {}:{:02} at {}/s",
        human(received),
        secs / 60,
        secs % 60,
        human(received / secs)
    );
    if !from.is_empty() {
        message = format!("{message} from {}", from.join(", "));
    }
    job.log("download", message, true);
}

impl Usenet {
    /// Start the writer thread and the supervisor that keeps one worker per
    /// server connection and moves finished jobs on to post-processing.
    pub fn start_engine(&self) {
        let (tx, rx) = mpsc::channel::<WriterMsg>();
        if let Ok(mut w) = self.engine.writer.lock() {
            *w = Some(tx);
        }
        let this = self.clone();
        if let Err(e) = std::thread::Builder::new()
            .name("usenet-writer".into())
            .spawn(move || this.writer_thread(rx))
        {
            error!("Could not start the Usenet writer: {e}");
            return;
        }
        let this = self.clone();
        actix_web::rt::spawn(async move { this.supervise().await });
    }

    async fn supervise(&self) {
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        let mut since_stats = 0u32;
        let mut ticks = 0u32;
        loop {
            tick.tick().await;
            if ticks.is_multiple_of(5) {
                self.check_disk().await;
            }
            ticks = ticks.wrapping_add(1);
            let cfg = self.usenet_config();
            self.follow_schedule(&cfg);
            if cfg.enabled {
                for pool in self.servers().iter() {
                    let want = pool.config.connections.clamp(1, 100);
                    let key = pool_key(pool);
                    let running = self
                        .engine
                        .workers
                        .lock()
                        .map(|w| *w.get(&key).unwrap_or(&0))
                        .unwrap_or(want);
                    for _ in running..want {
                        if let Ok(mut w) = self.engine.workers.lock() {
                            *w.entry(key).or_insert(0) += 1;
                        }
                        let this = self.clone();
                        let pool = pool.clone();
                        actix_web::rt::spawn(async move { this.worker(pool).await });
                    }
                }
            }
            self.tick_jobs();
            since_stats += 1;
            if since_stats >= 60 {
                since_stats = 0;
                self.save_server_stats().await;
            }
        }
    }

    /// Count download time, start direct unpacks and hand finished
    /// downloads to post-processing.
    fn tick_jobs(&self) {
        let mut ready = Vec::new();
        let mut direct = Vec::new();
        let mut inspect = Vec::new();
        let mut checks = Vec::new();
        let mut slices = Vec::new();
        let mut failed = Vec::new();
        let post = self.usenet_config().post;
        let names: HashMap<String, String> = self
            .servers()
            .iter()
            .map(|s| (s.config.id.clone(), s.config.name.clone()))
            .collect();
        if let Ok(mut q) = self.queue.lock() {
            let paused = q.paused;
            for job in q.jobs.iter_mut() {
                if job.needs_check
                    && job.status == JobStatus::Queued
                    && (!paused || job.priority == UsenetPriority::Force)
                {
                    job.status = JobStatus::Checking;
                    checks.push(job.id.clone());
                }
                if post.abort_unrecoverable
                    && job.status == JobStatus::Downloading
                    && let Some(reason) = super::failure::unrecoverable(job)
                {
                    // Stop picking its articles now; finish() records it.
                    job.status = JobStatus::Failed;
                    failed.push((job.id.clone(), reason));
                    continue;
                }
                if post.unwanted_action == UnwantedAction::Fail
                    && matches!(job.status, JobStatus::Queued | JobStatus::Downloading)
                    && job.screened.insert(String::new())
                    && let Some(f) = job.files.iter().find(|f| {
                        super::cleanup::is_unwanted(&f.name, &post.unwanted_extensions)
                    })
                {
                    let reason = format!("It contains an unwanted file: {}", f.name);
                    job.status = JobStatus::Failed;
                    failed.push((job.id.clone(), reason));
                    continue;
                }
                if (post.abort_encrypted || post.unwanted_action == UnwantedAction::Fail)
                    && job.status == JobStatus::Downloading
                {
                    let names: Vec<String> = job.files.iter().map(|f| f.name.clone()).collect();
                    for set in super::unpack::archive_sets(&names) {
                        let first_in = job.files.iter().any(|f| {
                            f.name == set.first
                                && f.is_complete()
                                && f.missing.count() == 0
                                && f.inflight.count() == 0
                        });
                        if first_in && job.screened.insert(set.key.clone()) {
                            inspect.push((job.id.clone(), set, job.work_dir.clone()));
                        }
                    }
                }
                // Read the par2 block size once the index is in, for the
                // missing-data check.
                if job.par2_slice.is_none()
                    && let Some(f) = job.files.iter().find(|f| {
                        f.kind == super::queue::FileKind::Par2Index
                            && f.is_complete()
                            && f.inflight.count() == 0
                    })
                {
                    job.par2_slice = Some(0);
                    slices.push((job.id.clone(), job.work_dir.join(&f.name)));
                }
                if post.unpack
                    && post.direct_unpack
                    && job.status == JobStatus::Downloading
                    && !job.download_complete()
                {
                    let names: Vec<String> = job.files.iter().map(|f| f.name.clone()).collect();
                    for set in super::unpack::archive_sets(&names) {
                        if job.unpacked_sets.contains(&set.first)
                            || job.direct_tried.contains(&set.key)
                        {
                            continue;
                        }
                        let complete = set.volumes.iter().all(|v| {
                            job.files.iter().any(|f| {
                                &f.name == v
                                    && f.is_complete()
                                    && f.missing.count() == 0
                                    && f.crc_errors == 0
                                    && f.inflight.count() == 0
                            })
                        });
                        if complete {
                            job.direct_tried.insert(set.key.clone());
                            direct.push((job.id.clone(), set, job.work_dir.clone()));
                        }
                    }
                }
                let inflight = job.files.iter().any(|f| f.inflight.count() > 0);
                match job.status {
                    JobStatus::Downloading if !inflight && job.download_complete() => {
                        log_download(job, &names);
                        job.status = JobStatus::Verifying;
                        job.dirty = true;
                        ready.push(job.id.clone());
                    }
                    JobStatus::Queued if !inflight && job.download_complete() => {
                        job.status = JobStatus::Verifying;
                        job.dirty = true;
                        ready.push(job.id.clone());
                    }
                    JobStatus::Downloading
                        if !paused || job.priority == UsenetPriority::Force =>
                    {
                        job.download_secs += 1;
                    }
                    s if s.is_post_processing() => ready.push(job.id.clone()),
                    _ => {}
                }
            }
        }
        for (id, path) in slices {
            let this = self.clone();
            actix_web::rt::spawn(async move {
                let slice = tokio::task::spawn_blocking(move || {
                    super::par2::parse(&path).map(|s| s.slice_size).unwrap_or(0)
                })
                .await
                .unwrap_or(0);
                if let Ok(mut q) = this.queue.lock()
                    && let Some(job) = q.get_mut(&id)
                {
                    job.par2_slice = (slice > 0).then_some(slice);
                }
            });
        }
        for id in checks {
            let this = self.clone();
            actix_web::rt::spawn(async move { this.check_availability(id).await });
        }
        for (id, reason) in failed {
            let this = self.clone();
            actix_web::rt::spawn(async move { this.fail(&id, reason, 1).await });
        }
        for (id, set, dir) in inspect {
            let this = self.clone();
            actix_web::rt::spawn(async move {
                this.flush_writer().await;
                this.inspect(id, set, dir).await
            });
        }
        for (id, set, dir) in direct {
            let this = self.clone();
            actix_web::rt::spawn(async move { this.direct_unpack(id, set, dir).await });
        }
        for id in ready {
            let started = self
                .engine
                .post_running
                .lock()
                .map(|mut r| r.insert(id.clone()))
                .unwrap_or(false);
            if started {
                let this = self.clone();
                actix_web::rt::spawn(async move { this.post_process(id).await });
            }
        }
    }

    async fn worker(&self, pool: Arc<ServerPool>) {
        let key = pool_key(&pool);
        loop {
            let servers = self.servers();
            let Some(index) = servers.iter().position(|p| Arc::ptr_eq(p, &pool)) else {
                break;
            };
            if !self.usenet_config().enabled {
                break;
            }
            let wakeup = self.work.notified();
            let batch = self.pick(
                &servers,
                index,
                // One at a time under a limit, which keeps the speed even
                if self.limits.limiter.rate() > 0 {
                    1
                } else {
                    pool.config.pipelining.clamp(1, 16) as usize
                },
            );
            if batch.is_empty() {
                tokio::select! {
                    _ = wakeup => {}
                    _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                }
                continue;
            }
            let bytes = batch.iter().map(|w| w.bytes).sum();
            self.limits.limiter.take(bytes).await;
            let mut conn = match pool.get().await {
                Ok(c) => c,
                Err(_) => {
                    // Down: an optional server is skipped for these articles;
                    // a required one is waited for.
                    for w in batch {
                        self.release(
                            w,
                            if pool.config.optional {
                                Some(index)
                            } else {
                                None
                            },
                        );
                    }
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    continue;
                }
            };
            let ids: Vec<&str> = batch.iter().map(|w| w.message_id.as_str()).collect();
            let (bodies, error) = conn.get().bodies(&ids).await;
            let mut batch = batch.into_iter();
            let mut answered: Vec<_> = Vec::with_capacity(bodies.len());
            answered.extend(batch.by_ref().take(bodies.len()).zip(bodies));
            match error {
                None => drop(conn),
                Some(e) => {
                    debug!("{}: {e}", pool.config.name);
                    // An idle connection the server had closed says nothing
                    // about the server or the article
                    let stale = !conn.fresh && matches!(e, NntpError::Io(_));
                    conn.discard();
                    if stale {
                        pool.counters.errors.fetch_add(1, Ordering::Relaxed);
                    } else {
                        pool.failed(&e);
                    }
                    if let Some(mut work) = batch.next() {
                        if !stale && !matches!(e, NntpError::Refused(_)) {
                            work.attempts += 1;
                        }
                        if work.attempts >= MAX_ATTEMPTS {
                            warn!(
                                "{} keeps failing on article {} ({e}); going on without it",
                                pool.config.name, work.message_id
                            );
                            self.article_missing(&servers, &pool, work, index);
                        } else {
                            self.release(work, None);
                        }
                    }
                    for w in batch {
                        self.release(w, None);
                    }
                }
            }
            for (work, body) in answered {
                match body {
                    Some(raw) => self.received(&pool, work, raw).await,
                    None => self.article_missing(&servers, &pool, work, index),
                }
            }
        }
        if let Ok(mut w) = self.engine.workers.lock()
            && let Some(n) = w.get_mut(&key)
        {
            *n = n.saturating_sub(1);
        }
    }

    /// Choose up to `max` articles for server `s`.
    pub(crate) fn pick(&self, servers: &[Arc<ServerPool>], s: usize, max: usize) -> Vec<Work> {
        let me = &servers[s];
        let available: Vec<bool> = servers
            .iter()
            .map(|p| !(p.backing_off() && p.config.optional || p.over_quota()))
            .collect();
        let primary = servers
            .iter()
            .zip(&available)
            .filter(|(_, a)| **a)
            .map(|(p, _)| p.config.priority)
            .min();
        let my_priority = me.config.priority;
        let bit = 1u64 << s;
        let all_bits: u64 = available
            .iter()
            .enumerate()
            .filter(|(_, a)| **a)
            .map(|(i, _)| 1u64 << i)
            .sum();
        let exhausted = |tried: u64| tried & all_bits == all_bits;
        let my_turn = |tried: u64| {
            servers.iter().enumerate().all(|(i, p)| {
                p.config.priority >= my_priority || tried & (1 << i) != 0 || !available[i]
            })
        };
        let retention =
            (me.config.retention_days > 0).then(|| me.config.retention_days as i64 * 86_400);
        let now = chrono::Utc::now().timestamp();

        let mut out = Vec::new();
        // Even force priority waits for disk space
        if self.disk.low().is_some() || me.over_quota() || all_bits == 0 {
            return out;
        }
        let reserve = self.disk.reserve();
        let Ok(mut q) = self.queue.lock() else {
            return out;
        };
        let paused = q.paused;
        for job in q.jobs.iter_mut() {
            if !matches!(job.status, JobStatus::Queued | JobStatus::Downloading)
                || job.needs_check
                || (paused && job.priority != UsenetPriority::Force)
            {
                continue;
            }
            if job.status == JobStatus::Queued {
                let left = job.total_bytes().saturating_sub(job.downloaded_bytes());
                job.waiting = self.disk.lacks(left, reserve);
                if job.waiting.is_some() {
                    continue;
                }
            }
            // Articles other servers didn't have.
            let mut k = 0;
            while k < job.retry.len() && out.len() < max {
                let r = job.retry[k];
                if exhausted(r.tried) {
                    job.retry.remove(k);
                    let f = &mut job.files[r.file];
                    f.missing.set(r.segment, true);
                    job.dirty = true;
                } else if r.tried & bit == 0 && my_turn(r.tried) {
                    job.retry.remove(k);
                    let f = &mut job.files[r.file];
                    f.inflight.set(r.segment, true);
                    out.push(Work {
                        job_id: job.id.clone(),
                        file: r.file,
                        segment: r.segment,
                        message_id: f.nzb.segments[r.segment].message_id.clone(),
                        tried: r.tried,
                        attempts: r.attempts,
                        bytes: f.nzb.segments[r.segment].bytes,
                    });
                } else {
                    k += 1;
                }
            }
            // New articles go to the primary servers.
            if primary == Some(my_priority) {
                for (fi, f) in job.files.iter_mut().enumerate() {
                    if f.deferred {
                        continue;
                    }
                    let too_old = retention.is_some_and(|r| f.nzb.date > 0 && now - f.nzb.date > r);
                    while f.cursor < f.segments() && out.len() < max {
                        let si = f.cursor;
                        f.cursor += 1;
                        if f.done.get(si) || f.missing.get(si) || f.inflight.get(si) {
                            continue;
                        }
                        if too_old {
                            // Past this server's retention: straight to the next server.
                            job.retry.push_back(Retry {
                                file: fi,
                                segment: si,
                                tried: bit,
                                attempts: 0,
                            });
                            continue;
                        }
                        f.inflight.set(si, true);
                        out.push(Work {
                            job_id: job.id.clone(),
                            file: fi,
                            segment: si,
                            message_id: f.nzb.segments[si].message_id.clone(),
                            tried: 0,
                            attempts: 0,
                            bytes: f.nzb.segments[si].bytes,
                        });
                    }
                    if out.len() >= max {
                        break;
                    }
                }
            }
            if !out.is_empty() {
                if job.status == JobStatus::Queued {
                    job.status = JobStatus::Downloading;
                    job.started_at.get_or_insert(now);
                    job.dirty = true;
                }
                break;
            }
        }
        out
    }

    /// Put an article back for another try; `skip` marks a server that
    /// shouldn't be asked again.
    fn release(&self, work: Work, skip: Option<usize>) {
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(&work.job_id)
            && let Some(f) = job.files.get_mut(work.file)
        {
            f.inflight.set(work.segment, false);
            let tried = work.tried | skip.map_or(0, |s| 1 << s);
            job.retry.push_front(Retry {
                file: work.file,
                segment: work.segment,
                tried,
                attempts: work.attempts,
            });
        }
        self.wake();
    }

    fn article_missing(
        &self,
        servers: &[Arc<ServerPool>],
        pool: &ServerPool,
        work: Work,
        s: usize,
    ) {
        pool.counters.missing.fetch_add(1, Ordering::Relaxed);
        let tried = work.tried | (1 << s);
        let all = servers
            .iter()
            .enumerate()
            .fold(0u64, |acc, (i, _)| acc | 1 << i);
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(&work.job_id)
            && let Some(f) = job.files.get_mut(work.file)
        {
            f.inflight.set(work.segment, false);
            if tried & all == all {
                f.missing.set(work.segment, true);
                job.dirty = true;
            } else {
                job.retry.push_back(Retry {
                    file: work.file,
                    segment: work.segment,
                    tried,
                    attempts: 0,
                });
            }
        }
        self.wake();
    }

    /// Decode a fetched article off the async threads and queue it for writing.
    async fn received(&self, pool: &ServerPool, work: Work, raw: Vec<u8>) {
        let len = raw.len() as u64;
        pool.counters.bytes.fetch_add(len, Ordering::Relaxed);
        pool.counters.articles.fetch_add(1, Ordering::Relaxed);
        self.speed.total.fetch_add(len, Ordering::Relaxed);
        let decoded = match tokio::task::spawn_blocking(move || yenc::decode(&raw)).await {
            Ok(Ok(d)) => d,
            Ok(Err(e)) => {
                // Not yEnc (or truncated): treat it like a damaged article.
                warn!("Article {} could not be decoded: {e}", work.message_id);
                self.article_failed(work);
                return;
            }
            Err(_) => {
                self.release(work, None);
                return;
            }
        };
        let kib = (decoded.data.len() as u32).div_ceil(1024).max(1);
        let total = self.engine.cache_kib.load(Ordering::Relaxed);
        let Ok(permit) = self
            .engine
            .cache
            .clone()
            .acquire_many_owned(kib.min(total))
            .await
        else {
            self.release(work, None);
            return;
        };
        let path = {
            let Ok(mut q) = self.queue.lock() else { return };
            let Some(job) = q.get_mut(&work.job_id) else {
                return;
            };
            *job.servers.entry(pool.config.id.clone()).or_default() += len;
            let Some(f) = job.files.get(work.file) else {
                return;
            };
            // The NZB's sizes are of the encoded articles, so a real offset is
            // below their sum; a made up one could fill the disk
            let size = f.bytes();
            if size > 0 && decoded.offset > size.saturating_mul(4) {
                drop(q);
                warn!("Article {} is not part of its file", work.message_id);
                self.article_failed(work);
                return;
            }
            job.work_dir.join(&f.name)
        };
        let sent = self.engine.writer.lock().ok().and_then(|w| {
            w.as_ref().map(|tx| {
                tx.send(WriterMsg::Write {
                    work: work.clone(),
                    path,
                    decoded,
                    _permit: permit,
                })
                .is_ok()
            })
        });
        if sent != Some(true) {
            self.release(work, None);
        }
    }

    /// An article that arrived but can't be used: count it as a CRC error and
    /// leave the gap for par2.
    fn article_failed(&self, work: Work) {
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(&work.job_id)
            && let Some(f) = job.files.get_mut(work.file)
        {
            f.inflight.set(work.segment, false);
            f.missing.set(work.segment, true);
            f.crc_errors += 1;
            job.dirty = true;
        }
    }

    fn writer_thread(&self, rx: mpsc::Receiver<WriterMsg>) {
        let mut open: HashMap<PathBuf, File> = HashMap::new();
        for msg in rx {
            match msg {
                WriterMsg::Flush(done) => {
                    for (_, f) in open.drain() {
                        let _ = f.sync_all();
                    }
                    let _ = done.send(());
                }
                WriterMsg::Write {
                    work,
                    path,
                    decoded,
                    _permit,
                } => {
                    let still_queued = self
                        .queue
                        .lock()
                        .map(|q| q.get(&work.job_id).is_some_and(|j| !j.status.is_finished()))
                        .unwrap_or(false);
                    if !still_queued {
                        continue;
                    }
                    if open.len() >= 64 {
                        open.clear();
                    }
                    let result = (|| -> std::io::Result<()> {
                        if !open.contains_key(&path) {
                            if let Some(parent) = path.parent() {
                                std::fs::create_dir_all(parent)?;
                            }
                            let f = std::fs::OpenOptions::new()
                                .create(true)
                                .truncate(false)
                                .write(true)
                                .open(&path)?;
                            open.insert(path.clone(), f);
                        }
                        let f = open.get_mut(&path).expect("just opened");
                        f.seek(SeekFrom::Start(decoded.offset))?;
                        f.write_all(&decoded.data)
                    })();
                    match result {
                        Ok(()) => self.article_written(work, decoded.crc_ok),
                        Err(e) => {
                            error!("Writing {} failed: {e}", path.display());
                            open.remove(&path);
                            self.write_failed(work, e.to_string());
                        }
                    }
                }
            }
        }
    }

    fn article_written(&self, work: Work, crc_ok: bool) {
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(&work.job_id)
            && let Some(f) = job.files.get_mut(work.file)
        {
            f.inflight.set(work.segment, false);
            if !f.done.get(work.segment) {
                f.done.set(work.segment, true);
                f.bytes_done += f.nzb.segments[work.segment].bytes;
            }
            if !crc_ok {
                f.crc_errors += 1;
            }
            job.dirty = true;
        }
    }

    /// The disk refused a write (full, or no permission): pause the job so
    /// it doesn't burn through the rest of the download.
    fn write_failed(&self, work: Work, error: String) {
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(&work.job_id)
        {
            if let Some(f) = job.files.get_mut(work.file) {
                f.inflight.set(work.segment, false);
            }
            job.retry.push_front(Retry {
                file: work.file,
                segment: work.segment,
                tried: work.tried,
                attempts: work.attempts,
            });
            job.status = JobStatus::Paused;
            job.log(
                "download",
                format!("Paused: writing to disk failed ({error})"),
                false,
            );
            job.dirty = true;
        }
        self.persist_soon();
    }

    /// Close the writer's open files and wait until it has.
    pub(crate) async fn flush_writer(&self) {
        let (tx, rx) = oneshot::channel();
        let sent = self
            .engine
            .writer
            .lock()
            .ok()
            .and_then(|w| w.as_ref().map(|w| w.send(WriterMsg::Flush(tx)).is_ok()))
            .unwrap_or(false);
        if sent {
            let _ = tokio::time::timeout(Duration::from_secs(30), rx).await;
        }
    }
}
