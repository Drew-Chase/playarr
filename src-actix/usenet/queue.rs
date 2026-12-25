//! Jobs: the NZBs in the queue and the history of finished ones.
//!
//! Active jobs live in memory (the download engine works from them) and are
//! written to `usenet_jobs`/`usenet_files` as they change, so the queue and
//! each file's progress survive a restart. Finished jobs live only in the
//! database.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::nzb::{self, Nzb, NzbFile};
use crate::config::models::{UsenetConfig, UsenetPriority};

/// Where a job is in its life.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Queued,
    Paused,
    /// Checking that enough articles exist before downloading.
    Checking,
    Downloading,
    Verifying,
    Repairing,
    Unpacking,
    Moving,
    /// Running the category's script.
    Running,
    Completed,
    Failed,
}

impl JobStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Paused => "paused",
            Self::Checking => "checking",
            Self::Downloading => "downloading",
            Self::Verifying => "verifying",
            Self::Repairing => "repairing",
            Self::Unpacking => "unpacking",
            Self::Moving => "moving",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "paused" => Self::Paused,
            "checking" => Self::Checking,
            "downloading" => Self::Downloading,
            "verifying" => Self::Verifying,
            "repairing" => Self::Repairing,
            "unpacking" => Self::Unpacking,
            "moving" => Self::Moving,
            "running" => Self::Running,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            _ => Self::Queued,
        }
    }

    pub fn is_finished(self) -> bool {
        matches!(self, Self::Completed | Self::Failed)
    }

    /// Downloaded and being verified, repaired, unpacked or moved.
    pub fn is_post_processing(self) -> bool {
        matches!(
            self,
            Self::Verifying | Self::Repairing | Self::Unpacking | Self::Moving | Self::Running
        )
    }
}

pub fn priority_str(p: UsenetPriority) -> &'static str {
    match p {
        UsenetPriority::Low => "low",
        UsenetPriority::Normal => "normal",
        UsenetPriority::High => "high",
        UsenetPriority::Force => "force",
    }
}

pub fn parse_priority(s: &str) -> UsenetPriority {
    match s {
        "low" => UsenetPriority::Low,
        "high" => UsenetPriority::High,
        "force" => UsenetPriority::Force,
        _ => UsenetPriority::Normal,
    }
}

/// A fixed-size bit set, stored as little-endian u64 words.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Bits {
    words: Vec<u64>,
    len: usize,
}

impl Bits {
    pub fn new(len: usize) -> Self {
        Self {
            words: vec![0; len.div_ceil(64)],
            len,
        }
    }

    pub fn get(&self, i: usize) -> bool {
        i < self.len && self.words[i / 64] & (1 << (i % 64)) != 0
    }

    pub fn set(&mut self, i: usize, on: bool) {
        if i >= self.len {
            return;
        }
        if on {
            self.words[i / 64] |= 1 << (i % 64);
        } else {
            self.words[i / 64] &= !(1 << (i % 64));
        }
    }

    pub fn count(&self) -> usize {
        self.words.iter().map(|w| w.count_ones() as usize).sum()
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        self.words.iter().flat_map(|w| w.to_le_bytes()).collect()
    }

    /// Restore from `to_bytes`; a stored set of another size is ignored.
    pub fn from_bytes(bytes: &[u8], len: usize) -> Self {
        let mut bits = Self::new(len);
        if bytes.len() == bits.words.len() * 8 {
            for (i, chunk) in bytes.as_chunks::<8>().0.iter().enumerate() {
                bits.words[i] = u64::from_le_bytes(*chunk);
            }
        }
        bits
    }
}

/// What a file is for, from its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case", tag = "kind")]
pub enum FileKind {
    Data,
    /// The small par2 file holding only the file list and checksums.
    Par2Index,
    /// A par2 recovery volume holding `blocks` recovery blocks.
    Par2Volume {
        blocks: u32,
    },
}

impl FileKind {
    pub fn from_name(name: &str) -> Self {
        let lower = name.to_ascii_lowercase();
        if !lower.ends_with(".par2") {
            return Self::Data;
        }
        // name.vol07+08.par2: 8 recovery blocks starting at 7.
        let stem = &lower[..lower.len() - 5];
        if let Some(pos) = stem.rfind(".vol") {
            let spec = &stem[pos + 4..];
            if let Some((_, count)) = spec.split_once(['+', '-'])
                && let Ok(blocks) = count.parse::<u32>()
            {
                return Self::Par2Volume { blocks };
            }
        }
        Self::Par2Index
    }
}

/// A segment that a server didn't have, waiting for another server.
#[derive(Debug, Clone, Copy)]
pub struct Retry {
    pub file: usize,
    pub segment: usize,
    /// Bit per server index (position in the priority-sorted server list).
    pub tried: u64,
    /// Failures of the server that is asked now.
    pub attempts: u8,
}

#[derive(Debug, Clone)]
pub struct JobFile {
    pub nzb: NzbFile,
    pub name: String,
    pub kind: FileKind,
    pub done: Bits,
    pub missing: Bits,
    /// Being downloaded right now (not stored).
    pub inflight: Bits,
    /// Next segment not yet handed to any server.
    pub cursor: usize,
    /// Recovery volume not fetched unless a repair needs it.
    pub deferred: bool,
    pub crc_errors: u32,
    pub bytes_done: u64,
}

impl JobFile {
    fn new(nzb: NzbFile) -> Self {
        let n = nzb.segments.len();
        let name = nzb.name.clone();
        let kind = FileKind::from_name(&name);
        Self {
            nzb,
            name,
            kind,
            done: Bits::new(n),
            missing: Bits::new(n),
            inflight: Bits::new(n),
            cursor: 0,
            deferred: matches!(kind, FileKind::Par2Volume { .. }),
            crc_errors: 0,
            bytes_done: 0,
        }
    }

    pub fn segments(&self) -> usize {
        self.nzb.segments.len()
    }

    /// Every segment downloaded or given up on.
    pub fn is_complete(&self) -> bool {
        (0..self.segments()).all(|i| self.done.get(i) || self.missing.get(i))
    }

    pub fn bytes(&self) -> u64 {
        self.nzb.bytes()
    }

    /// Recompute the cursor and byte count after loading progress.
    fn reset_runtime(&mut self) {
        self.inflight = Bits::new(self.segments());
        self.cursor = 0;
        self.bytes_done = self
            .nzb
            .segments
            .iter()
            .enumerate()
            .filter(|(i, _)| self.done.get(*i))
            .map(|(_, s)| s.bytes)
            .sum();
    }
}

/// One step of post-processing, for the history and job detail.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PostStep {
    pub stage: String,
    pub message: String,
    pub ok: bool,
    pub at: i64,
    /// What a script printed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
}

impl PostStep {
    pub fn new(stage: &str, message: impl Into<String>, ok: bool) -> Self {
        Self {
            stage: stage.to_string(),
            message: message.into(),
            ok,
            at: chrono::Utc::now().timestamp(),
            output: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Job {
    pub id: String,
    pub name: String,
    pub category: String,
    pub priority: UsenetPriority,
    pub status: JobStatus,
    pub position: i64,
    pub password: Option<String>,
    pub nzb_hash: String,
    pub nzb_raw: Vec<u8>,
    pub source: String,
    pub added_at: i64,
    pub started_at: Option<i64>,
    pub download_secs: i64,
    pub work_dir: PathBuf,
    pub files: Vec<JobFile>,
    pub retry: VecDeque<Retry>,
    pub post_log: Vec<PostStep>,
    pub fail_message: Option<String>,
    /// Bytes each server sent, by server id.
    pub servers: BTreeMap<String, u64>,
    /// First volumes of the archive sets already extracted while downloading
    /// (direct unpack).
    pub unpacked_sets: HashSet<String>,
    /// Archive sets a direct unpack was started for (not stored).
    pub direct_tried: HashSet<String>,
    /// Names and archives already checked for unwanted files (not stored).
    pub screened: HashSet<String>,
    /// par2 block size, once the index has been read (not stored).
    pub par2_slice: Option<u64>,
    /// Check article availability before downloading (not stored).
    pub needs_check: bool,
    /// Why the job doesn't start, when something holds it back (not stored).
    pub waiting: Option<String>,
    /// File progress changed since it was last written.
    pub dirty: bool,
}

impl Job {
    pub fn total_bytes(&self) -> u64 {
        self.files
            .iter()
            .filter(|f| !f.deferred)
            .map(JobFile::bytes)
            .sum()
    }

    pub fn downloaded_bytes(&self) -> u64 {
        self.files
            .iter()
            .filter(|f| !f.deferred)
            .map(|f| f.bytes_done)
            .sum()
    }

    pub fn missing_articles(&self) -> usize {
        self.files.iter().map(|f| f.missing.count()).sum()
    }

    /// Every non-deferred file downloaded or given up on.
    pub fn download_complete(&self) -> bool {
        self.files
            .iter()
            .filter(|f| !f.deferred)
            .all(JobFile::is_complete)
    }

    pub fn log(&mut self, stage: &str, message: impl Into<String>, ok: bool) {
        self.post_log.push(PostStep::new(stage, message, ok));
    }
}

/// A new NZB to queue.
#[derive(Debug, Default, Clone)]
pub struct NewJob {
    pub data: Vec<u8>,
    /// File name of the upload or download, used for the job name.
    pub filename: Option<String>,
    /// Overrides the job name.
    pub name: Option<String>,
    pub category: Option<String>,
    pub priority: Option<UsenetPriority>,
    pub password: Option<String>,
    pub paused: bool,
    /// "upload", "url", "watch", "api" or "indexer".
    pub source: String,
}

#[derive(Debug, thiserror::Error)]
pub enum AddError {
    #[error(transparent)]
    Nzb(#[from] nzb::NzbError),
    #[error("duplicate of \"{0}\"")]
    Duplicate(String),
    #[error("the downloader is not set up: {0}")]
    NotConfigured(String),
}

/// SABnzbd-style job ids, which Sonarr and Radarr store as the download id.
pub fn new_job_id() -> String {
    format!(
        "SABnzbd_nzo_{}",
        &uuid::Uuid::new_v4().simple().to_string()[..12]
    )
}

/// Job name and password from an NZB and how it was added. A
/// `name{{password}}` name carries the password, as with SABnzbd.
pub fn job_name(new: &NewJob, nzb: &Nzb) -> (String, Option<String>) {
    let raw = new
        .name
        .clone()
        .filter(|n| !n.trim().is_empty())
        .or_else(|| {
            new.filename.as_ref().map(|f| {
                let f = f.rsplit(['/', '\\']).next().unwrap_or(f);
                let lower = f.to_ascii_lowercase();
                if lower.ends_with(".nzb.gz") {
                    f[..f.len() - 7].to_string()
                } else if lower.ends_with(".nzb") {
                    f[..f.len() - 4].to_string()
                } else {
                    f.to_string()
                }
            })
        })
        .or_else(|| nzb.name.clone())
        .unwrap_or_else(|| nzb.files[0].name.clone());
    let (name, password) = match (raw.find("{{"), raw.rfind("}}")) {
        (Some(start), Some(end)) if end > start => {
            let pw = raw[start + 2..end].to_string();
            let name = format!("{}{}", &raw[..start], &raw[end + 2..]);
            (name, Some(pw).filter(|p| !p.is_empty()))
        }
        _ => (raw.clone(), None),
    };
    // Also accept SABnzbd's "name / password" form.
    let (name, password) = match (password, name.split_once(" / ")) {
        (None, Some((n, p))) if !p.trim().is_empty() => (n.to_string(), Some(p.trim().to_string())),
        (pw, _) => (name, pw),
    };
    let password = new
        .password
        .clone()
        .filter(|p| !p.is_empty())
        .or(password)
        .or_else(|| nzb.password.clone());
    (nzb::sanitize_file_name(name.trim()), password)
}

/// The category a job goes in: the requested one when it exists, else none.
/// Matching is case-insensitive; "*", "default" and "" mean none.
pub fn resolve_category(cfg: &UsenetConfig, requested: Option<&str>) -> String {
    let Some(req) = requested.map(str::trim).filter(|r| !r.is_empty()) else {
        return String::new();
    };
    if req == "*" || req.eq_ignore_ascii_case("default") || req.eq_ignore_ascii_case("none") {
        return String::new();
    }
    cfg.categories
        .iter()
        .find(|c| c.name.eq_ignore_ascii_case(req))
        .map(|c| c.name.clone())
        .unwrap_or_default()
}

pub fn category_priority(cfg: &UsenetConfig, category: &str) -> UsenetPriority {
    cfg.categories
        .iter()
        .find(|c| c.name == category)
        .map(|c| c.priority)
        .unwrap_or_default()
}

/// The in-memory queue.
#[derive(Default)]
pub struct Queue {
    pub jobs: Vec<Job>,
    pub paused: bool,
    /// `paused` as it is in the database.
    pub(super) saved_pause: bool,
    next_position: i64,
}

impl Queue {
    /// Queue order: priority (force first), then position.
    pub fn sort(&mut self) {
        self.jobs.sort_by(|a, b| {
            b.priority
                .cmp(&a.priority)
                .then(a.position.cmp(&b.position))
        });
    }

    pub fn get(&self, id: &str) -> Option<&Job> {
        self.jobs.iter().find(|j| j.id == id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut Job> {
        self.jobs.iter_mut().find(|j| j.id == id)
    }

    /// Replace the queue with jobs loaded from the database.
    pub fn restore(&mut self, jobs: Vec<Job>) {
        self.next_position = jobs.iter().map(|j| j.position).max().unwrap_or(0);
        self.jobs = jobs;
        self.sort();
    }

    pub fn take_position(&mut self) -> i64 {
        self.next_position += 1;
        self.next_position
    }

    /// Whether an NZB with this hash or name is already queued.
    pub fn duplicate_of(&self, hash: &str, name: &str) -> Option<String> {
        self.jobs
            .iter()
            .find(|j| j.nzb_hash == hash || j.name.eq_ignore_ascii_case(name))
            .map(|j| j.name.clone())
    }

    /// Move a job to `index` among jobs of the same priority, as dragging in
    /// the queue does. Positions are renumbered.
    pub fn move_to(&mut self, id: &str, index: usize) -> bool {
        self.sort();
        let Some(from) = self.jobs.iter().position(|j| j.id == id) else {
            return false;
        };
        let job = self.jobs.remove(from);
        let index = index.min(self.jobs.len());
        // Dragging across a priority boundary takes the neighbour's priority,
        // otherwise sorting would put the job straight back.
        let neighbour = self
            .jobs
            .get(index)
            .or_else(|| index.checked_sub(1).and_then(|i| self.jobs.get(i)));
        let priority = match neighbour {
            Some(n) if n.priority != job.priority && job.priority != UsenetPriority::Force => {
                n.priority
            }
            _ => job.priority,
        };
        self.jobs.insert(index, Job { priority, ..job });
        for (i, j) in self.jobs.iter_mut().enumerate() {
            j.position = i as i64;
            j.dirty = true;
        }
        self.next_position = self.jobs.len() as i64;
        self.sort();
        true
    }

    /// Build a job from an NZB, checking for duplicates against the queue.
    /// History duplicates are checked by the caller (they need the database).
    #[cfg(test)]
    pub fn create(&mut self, cfg: &UsenetConfig, new: NewJob) -> Result<Job, AddError> {
        let nzb = nzb::parse(&new.data)?;
        self.create_parsed(cfg, new, nzb)
    }

    /// `create` with the NZB in `new` already parsed, which takes a while for
    /// a big one.
    pub fn create_parsed(
        &mut self,
        cfg: &UsenetConfig,
        new: NewJob,
        nzb: Nzb,
    ) -> Result<Job, AddError> {
        let (name, password) = job_name(&new, &nzb);
        let hash = nzb.hash();
        if let Some(dup) = self.duplicate_of(&hash, &name) {
            return Err(AddError::Duplicate(dup));
        }
        let category = resolve_category(cfg, new.category.as_deref().or(nzb.category.as_deref()));
        let priority = new
            .priority
            .unwrap_or_else(|| category_priority(cfg, &category));
        let work_dir = self.unique_work_dir(cfg, &name)?;
        let mut job = Job {
            id: new_job_id(),
            name,
            category,
            priority,
            status: if new.paused {
                JobStatus::Paused
            } else {
                JobStatus::Queued
            },
            position: self.take_position(),
            password,
            nzb_hash: hash,
            nzb_raw: new.data,
            source: new.source,
            added_at: chrono::Utc::now().timestamp(),
            started_at: None,
            download_secs: 0,
            work_dir,
            files: nzb.files.into_iter().map(JobFile::new).collect(),
            retry: VecDeque::new(),
            post_log: Vec::new(),
            fail_message: None,
            servers: BTreeMap::new(),
            unpacked_sets: HashSet::new(),
            direct_tried: HashSet::new(),
            screened: HashSet::new(),
            needs_check: cfg.post.check_availability,
            par2_slice: None,
            waiting: None,
            dirty: true,
        };
        // Without any par2 index, fetch the volumes too: they are the only
        // way to read the file list.
        if !job.files.iter().any(|f| f.kind == FileKind::Par2Index)
            && let Some(smallest) = job
                .files
                .iter_mut()
                .filter(|f| matches!(f.kind, FileKind::Par2Volume { .. }))
                .min_by_key(|f| f.bytes())
        {
            smallest.deferred = false;
        }
        order_files(&mut job.files);
        // Two files with one name would overwrite each other.
        let mut seen = HashSet::new();
        for f in job.files.iter_mut() {
            let mut name = f.name.clone();
            let mut n = 1;
            while !seen.insert(name.to_lowercase()) {
                name = format!("{}.{n}", f.name);
                n += 1;
            }
            f.name = name;
        }
        job.files.iter_mut().for_each(JobFile::reset_runtime);
        Ok(job)
    }

    fn unique_work_dir(&self, cfg: &UsenetConfig, name: &str) -> Result<PathBuf, AddError> {
        let base = incomplete_dir(cfg)
            .ok_or_else(|| AddError::NotConfigured("no download folder".into()))?;
        let mut dir = base.join(name);
        let mut n = 1;
        while dir.exists() || self.jobs.iter().any(|j| j.work_dir == dir) {
            dir = base.join(format!("{name}.{n}"));
            n += 1;
        }
        Ok(dir)
    }
}

/// Download order: par2 indexes first (they are tiny and tell how much can
/// be repaired), then the NZB order. Stable, so a reloaded job matches.
fn order_files(files: &mut [JobFile]) {
    files.sort_by_key(|f| f.kind != FileKind::Par2Index);
}

/// `incomplete_dir`, or `incomplete` inside `complete_dir` when it is unset.
pub fn incomplete_dir(cfg: &UsenetConfig) -> Option<PathBuf> {
    if !cfg.incomplete_dir.trim().is_empty() {
        Some(PathBuf::from(cfg.incomplete_dir.trim()))
    } else if !cfg.complete_dir.trim().is_empty() {
        Some(PathBuf::from(cfg.complete_dir.trim()).join("incomplete"))
    } else {
        None
    }
}

// ---- Database ----

pub fn insert_job(c: &mut rusqlite::Connection, job: &Job) -> rusqlite::Result<()> {
    let tx = c.transaction()?;
    tx.execute(
        "INSERT INTO usenet_jobs (id, name, category, priority, status, position, password, nzb_hash, nzb,
            source, added_at, total_bytes, work_dir)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            job.id,
            job.name,
            job.category,
            priority_str(job.priority),
            job.status.as_str(),
            job.position,
            job.password,
            job.nzb_hash,
            job.nzb_raw,
            job.source,
            job.added_at,
            job.total_bytes() as i64,
            job.work_dir.to_string_lossy(),
        ],
    )?;
    for (i, f) in job.files.iter().enumerate() {
        tx.execute(
            "INSERT INTO usenet_files (job_id, idx, name, done, missing, deferred, crc_errors)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                job.id,
                i as i64,
                f.name,
                f.done.to_bytes(),
                f.missing.to_bytes(),
                f.deferred,
                f.crc_errors
            ],
        )?;
    }
    tx.commit()
}

/// A file's stored progress: name, done bits, missing bits, deferred, CRC errors.
pub type FileSnapshot = (String, Vec<u8>, Vec<u8>, bool, u32);

/// A failed job's name, category, priority, password and NZB, for a retry.
pub type FailedJobNzb = (String, String, String, Option<String>, Vec<u8>);

/// The parts of a job that change while it runs.
#[derive(Debug, Clone)]
pub struct JobSnapshot {
    pub id: String,
    pub name: String,
    pub category: String,
    pub priority: UsenetPriority,
    pub status: JobStatus,
    pub position: i64,
    pub password: Option<String>,
    pub started_at: Option<i64>,
    pub download_secs: i64,
    pub total_bytes: i64,
    pub downloaded_bytes: i64,
    pub missing_articles: i64,
    pub fail_message: Option<String>,
    pub post_log: String,
    servers: String,
    pub files: Option<Vec<FileSnapshot>>,
}

impl Job {
    /// What to write; file bitmaps only when `with_files`.
    pub fn snapshot(&self, with_files: bool) -> JobSnapshot {
        JobSnapshot {
            id: self.id.clone(),
            name: self.name.clone(),
            category: self.category.clone(),
            priority: self.priority,
            status: self.status,
            position: self.position,
            password: self.password.clone(),
            started_at: self.started_at,
            download_secs: self.download_secs,
            total_bytes: self.total_bytes() as i64,
            downloaded_bytes: self.downloaded_bytes() as i64,
            missing_articles: self.missing_articles() as i64,
            fail_message: self.fail_message.clone(),
            post_log: serde_json::to_string(&self.post_log).unwrap_or_else(|_| "[]".into()),
            servers: serde_json::to_string(&self.servers).unwrap_or_else(|_| "{}".into()),
            files: with_files.then(|| {
                self.files
                    .iter()
                    .map(|f| {
                        (
                            f.name.clone(),
                            f.done.to_bytes(),
                            f.missing.to_bytes(),
                            f.deferred,
                            f.crc_errors,
                        )
                    })
                    .collect()
            }),
        }
    }
}

pub fn save_snapshots(c: &mut rusqlite::Connection, snaps: &[JobSnapshot]) -> rusqlite::Result<()> {
    let tx = c.transaction()?;
    for s in snaps {
        tx.execute(
            "UPDATE usenet_jobs SET name = ?2, category = ?3, priority = ?4, status = ?5, position = ?6,
                password = ?7, started_at = ?8, download_secs = ?9, total_bytes = ?10, downloaded_bytes = ?11,
                missing_articles = ?12, fail_message = ?13, post_log = ?14, servers = ?15
             WHERE id = ?1",
            params![
                s.id,
                s.name,
                s.category,
                priority_str(s.priority),
                s.status.as_str(),
                s.position,
                s.password,
                s.started_at,
                s.download_secs,
                s.total_bytes,
                s.downloaded_bytes,
                s.missing_articles,
                s.fail_message,
                s.post_log,
                s.servers,
            ],
        )?;
        if let Some(files) = &s.files {
            for (i, (name, done, missing, deferred, crc)) in files.iter().enumerate() {
                tx.execute(
                    "UPDATE usenet_files SET name = ?3, done = ?4, missing = ?5, deferred = ?6, crc_errors = ?7
                     WHERE job_id = ?1 AND idx = ?2",
                    params![s.id, i as i64, name, done, missing, deferred, crc],
                )?;
            }
        }
    }
    tx.commit()
}

/// Mark a job finished: it leaves the queue for the history. The NZB is kept
/// for failed jobs (so they can be retried) and dropped for completed ones.
pub fn finish_job(
    c: &mut rusqlite::Connection,
    snap: &JobSnapshot,
    storage: Option<&str>,
) -> rusqlite::Result<()> {
    save_snapshots(c, std::slice::from_ref(snap))?;
    let now = chrono::Utc::now().timestamp();
    c.execute(
        "UPDATE usenet_jobs SET completed_at = ?2, storage = ?3,
            nzb = CASE WHEN ?4 = 'completed' THEN x'' ELSE nzb END
         WHERE id = ?1",
        params![snap.id, now, storage, snap.status.as_str()],
    )?;
    c.execute(
        "DELETE FROM usenet_files WHERE job_id = ?1 AND ?2 = 'completed'",
        params![snap.id, snap.status.as_str()],
    )?;
    Ok(())
}

/// Load unfinished jobs at startup. Jobs that were downloading go back to
/// the queue; jobs that were being post-processed run it again.
pub fn load_active(c: &rusqlite::Connection) -> rusqlite::Result<Vec<Job>> {
    load_jobs(c, "status NOT IN ('completed', 'failed') AND ?1 = ''", "")
}

/// A failed job with its NZB and progress, to work on it again.
pub fn load_failed(c: &rusqlite::Connection, id: &str) -> rusqlite::Result<Option<Job>> {
    let jobs = load_jobs(
        c,
        "status = 'failed' AND length(nzb) > 0 AND id = ?1",
        id,
    )?;
    Ok(jobs.into_iter().next())
}

fn load_jobs(
    c: &rusqlite::Connection,
    filter: &str,
    param: &str,
) -> rusqlite::Result<Vec<Job>> {
    let mut stmt = c.prepare(&format!(
        "SELECT id, name, category, priority, status, position, password, nzb_hash, nzb, source, added_at,
                started_at, download_secs, work_dir, post_log, fail_message, servers
         FROM usenet_jobs WHERE {filter} ORDER BY position",
    ))?;
    let rows = stmt.query_map([param], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, Option<String>>(6)?,
            r.get::<_, String>(7)?,
            r.get::<_, Vec<u8>>(8)?,
            r.get::<_, String>(9)?,
            r.get::<_, i64>(10)?,
            r.get::<_, Option<i64>>(11)?,
            r.get::<_, i64>(12)?,
            r.get::<_, String>(13)?,
            r.get::<_, String>(14)?,
            r.get::<_, Option<String>>(15)?,
            r.get::<_, String>(16)?,
        ))
    })?;
    let mut jobs = Vec::new();
    for row in rows {
        let (
            id,
            name,
            category,
            priority,
            status,
            position,
            password,
            hash,
            raw,
            source,
            added_at,
            started_at,
            secs,
            work_dir,
            post_log,
            fail,
            servers,
        ) = row?;
        let Ok(parsed) = nzb::parse(&raw) else {
            log::warn!("Dropping queued job {name}: its stored NZB no longer parses");
            continue;
        };
        let mut files: Vec<JobFile> = parsed.files.into_iter().map(JobFile::new).collect();
        // Same order as when the job was created, so stored rows line up.
        order_files(&mut files);
        let mut fstmt = c.prepare_cached(
            "SELECT idx, name, done, missing, deferred, crc_errors FROM usenet_files WHERE job_id = ?1",
        )?;
        let stored = fstmt.query_map([&id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, Vec<u8>>(3)?,
                r.get::<_, bool>(4)?,
                r.get::<_, u32>(5)?,
            ))
        })?;
        for s in stored {
            let (idx, fname, done, missing, deferred, crc) = s?;
            if let Some(f) = files.get_mut(idx as usize) {
                let n = f.segments();
                f.name = fname;
                f.kind = FileKind::from_name(&f.name);
                f.done = Bits::from_bytes(&done, n);
                f.missing = Bits::from_bytes(&missing, n);
                f.deferred = deferred;
                f.crc_errors = crc;
            }
        }
        files.iter_mut().for_each(JobFile::reset_runtime);
        let status = match JobStatus::parse(&status) {
            JobStatus::Downloading | JobStatus::Checking => JobStatus::Queued,
            other => other,
        };
        jobs.push(Job {
            id,
            name,
            category,
            priority: parse_priority(&priority),
            status,
            position,
            password,
            nzb_hash: hash,
            nzb_raw: raw,
            source,
            added_at,
            started_at,
            download_secs: secs,
            work_dir: PathBuf::from(work_dir),
            files,
            retry: VecDeque::new(),
            post_log: serde_json::from_str(&post_log).unwrap_or_default(),
            fail_message: fail,
            servers: serde_json::from_str(&servers).unwrap_or_default(),
            unpacked_sets: HashSet::new(),
            direct_tried: HashSet::new(),
            screened: HashSet::new(),
            needs_check: false,
            par2_slice: None,
            waiting: None,
            dirty: false,
        });
    }
    Ok(jobs)
}

/// A finished job, for the history.
#[derive(Debug, Clone, Serialize)]
pub struct HistoryItem {
    pub id: String,
    pub name: String,
    pub category: String,
    pub status: JobStatus,
    pub size: i64,
    pub downloaded: i64,
    pub added_at: i64,
    pub completed_at: Option<i64>,
    pub download_secs: i64,
    pub fail_message: Option<String>,
    pub storage: Option<String>,
    pub missing_articles: i64,
    pub post_log: Vec<PostStep>,
    pub source: String,
    pub work_dir: String,
    /// Bytes each server sent, by server id.
    pub servers: BTreeMap<String, u64>,
    pub can_retry: bool,
    /// The files are still there, so only what went wrong is done again.
    pub can_reprocess: bool,
    /// Finished files are there for the script to run on again.
    pub can_run_script: bool,
}

const HISTORY_COLUMNS: &str = "id, name, category, status, total_bytes, downloaded_bytes, added_at, completed_at,
    download_secs, fail_message, storage, missing_articles, post_log, source, work_dir, length(nzb) > 0, servers";

fn history_item(r: &rusqlite::Row<'_>) -> rusqlite::Result<HistoryItem> {
    let status = JobStatus::parse(&r.get::<_, String>(3)?);
    let can_retry = status == JobStatus::Failed && r.get::<_, bool>(15)?;
    let storage: Option<String> = r.get(10)?;
    let work_dir: String = r.get(14)?;
    let finished = storage.as_ref().is_some_and(|s| Path::new(s).is_dir());
    Ok(HistoryItem {
        id: r.get(0)?,
        name: r.get(1)?,
        category: r.get(2)?,
        status,
        size: r.get(4)?,
        downloaded: r.get(5)?,
        added_at: r.get(6)?,
        completed_at: r.get(7)?,
        download_secs: r.get(8)?,
        fail_message: r.get(9)?,
        storage,
        missing_articles: r.get(11)?,
        post_log: serde_json::from_str(&r.get::<_, String>(12)?).unwrap_or_default(),
        source: r.get(13)?,
        servers: serde_json::from_str(&r.get::<_, String>(16)?).unwrap_or_default(),
        can_retry,
        can_reprocess: can_retry && !finished && Path::new(&work_dir).is_dir(),
        can_run_script: finished,
        work_dir,
    })
}

pub fn load_history_item(
    c: &rusqlite::Connection,
    id: &str,
) -> rusqlite::Result<Option<HistoryItem>> {
    c.query_row(
        &format!(
            "SELECT {HISTORY_COLUMNS} FROM usenet_jobs
             WHERE id = ?1 AND status IN ('completed', 'failed')"
        ),
        [id],
        history_item,
    )
    .optional()
}

pub fn load_history(
    c: &rusqlite::Connection,
    category: Option<&str>,
    search: Option<&str>,
    failed_only: bool,
    start: i64,
    limit: i64,
) -> rusqlite::Result<(Vec<HistoryItem>, i64)> {
    let filter = "status IN ('completed', 'failed')
        AND (?1 IS NULL OR category = ?1 COLLATE NOCASE)
        AND (?2 IS NULL OR name LIKE '%' || ?2 || '%')
        AND (?3 = 0 OR status = 'failed')";
    let total: i64 = c.query_row(
        &format!("SELECT COUNT(*) FROM usenet_jobs WHERE {filter}"),
        params![category, search, failed_only],
        |r| r.get(0),
    )?;
    let mut stmt = c.prepare(&format!(
        "SELECT {HISTORY_COLUMNS} FROM usenet_jobs WHERE {filter}
         ORDER BY completed_at DESC LIMIT ?4 OFFSET ?5"
    ))?;
    let items = stmt
        .query_map(params![category, search, failed_only, limit, start], history_item)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok((items, total))
}

/// Whether the queue was paused, and since when, as last saved.
pub fn load_pause(c: &rusqlite::Connection) -> rusqlite::Result<Option<(bool, i64)>> {
    let value: Option<String> = c
        .query_row(
            "SELECT value FROM settings WHERE key = 'usenet_paused'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(value.and_then(|v| serde_json::from_str(&v).ok()))
}

pub fn save_pause(c: &rusqlite::Connection, paused: bool, at: i64) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO settings (key, value) VALUES ('usenet_paused', ?1)
         ON CONFLICT (key) DO UPDATE SET value = ?1",
        [serde_json::json!([paused, at]).to_string()],
    )
    .map(|_| ())
}

/// Where a job's finished folder was put before its script ran, to go on from
/// there after a restart.
pub fn save_storage(c: &rusqlite::Connection, id: &str, storage: &str) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE usenet_jobs SET storage = ?2 WHERE id = ?1",
        [id, storage],
    )
    .map(|_| ())
}

pub fn load_storage(c: &rusqlite::Connection, id: &str) -> rusqlite::Result<Option<String>> {
    c.query_row("SELECT storage FROM usenet_jobs WHERE id = ?1", [id], |r| {
        r.get(0)
    })
    .optional()
    .map(Option::flatten)
}

/// A completed job with this hash or name, for duplicate checks.
pub fn completed_duplicate(
    c: &rusqlite::Connection,
    hash: &str,
    name: &str,
) -> rusqlite::Result<Option<String>> {
    c.query_row(
        "SELECT name FROM usenet_jobs WHERE status = 'completed' AND (nzb_hash = ?1 OR name = ?2 COLLATE NOCASE) LIMIT 1",
        params![hash, name],
        |r| r.get(0),
    )
    .optional()
}

/// The stored NZB and settings of a failed job, to queue it again.
pub fn failed_job_nzb(
    c: &rusqlite::Connection,
    id: &str,
) -> rusqlite::Result<Option<FailedJobNzb>> {
    c.query_row(
        "SELECT name, category, priority, password, nzb FROM usenet_jobs WHERE id = ?1 AND status = 'failed' AND length(nzb) > 0",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )
    .optional()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::models::UsenetCategory;

    fn cfg() -> UsenetConfig {
        let dir = std::env::temp_dir().join(format!("playarr-q-{}", uuid::Uuid::new_v4()));
        UsenetConfig {
            complete_dir: dir.to_string_lossy().into(),
            categories: vec![UsenetCategory {
                name: "tv".into(),
                priority: UsenetPriority::High,
                folder: String::new(),
                script: String::new(),
            }],
            ..Default::default()
        }
    }

    fn new(name: &str, ids: &[&str]) -> NewJob {
        let files: Vec<(&str, Vec<(&str, u64)>)> = vec![
            ("a.rar", ids.iter().map(|i| (*i, 100)).collect()),
            ("z.par2", vec![("idx@x", 10)]),
            ("a.vol0+1.par2", vec![("vol@x", 50)]),
        ];
        NewJob {
            data: nzb::build(&files, None),
            filename: Some(format!("{name}.nzb")),
            source: "upload".into(),
            ..Default::default()
        }
    }

    #[test]
    fn bits_round_trip() {
        let mut b = Bits::new(70);
        b.set(0, true);
        b.set(69, true);
        b.set(200, true);
        assert_eq!(b.count(), 2);
        let back = Bits::from_bytes(&b.to_bytes(), 70);
        assert_eq!(back, b);
        assert_eq!(
            Bits::from_bytes(&[1, 2], 70).count(),
            0,
            "wrong size ignored"
        );
    }

    #[test]
    fn file_kinds() {
        assert_eq!(FileKind::from_name("x.part01.rar"), FileKind::Data);
        assert_eq!(FileKind::from_name("x.PAR2"), FileKind::Par2Index);
        assert_eq!(
            FileKind::from_name("x.vol07+08.par2"),
            FileKind::Par2Volume { blocks: 8 }
        );
        assert_eq!(
            FileKind::from_name("x.vol000-001.par2"),
            FileKind::Par2Volume { blocks: 1 }
        );
    }

    #[test]
    fn names_passwords_and_categories() {
        let nzb = nzb::parse(&nzb::build(&[("f.bin", vec![("a@b", 1)])], Some("meta"))).unwrap();
        let mut n = NewJob {
            filename: Some("dir/Show.S01E01{{secret}}.nzb".into()),
            ..Default::default()
        };
        assert_eq!(
            job_name(&n, &nzb),
            ("Show.S01E01".into(), Some("secret".into()))
        );
        n.filename = Some("Movie (2020).nzb".into());
        assert_eq!(
            job_name(&n, &nzb),
            ("Movie (2020)".into(), Some("meta".into())),
            "falls back to NZB meta"
        );
        n.password = Some("given".into());
        assert_eq!(job_name(&n, &nzb).1.as_deref(), Some("given"));

        let c = cfg();
        assert_eq!(resolve_category(&c, Some("TV")), "tv");
        assert_eq!(resolve_category(&c, Some("movies")), "");
        assert_eq!(resolve_category(&c, Some("*")), "");
        assert_eq!(category_priority(&c, "tv"), UsenetPriority::High);
    }

    #[test]
    fn creates_jobs_defers_recovery_volumes_and_rejects_duplicates() {
        let c = cfg();
        let mut q = Queue::default();
        let mut n = new("Show", &["s1@x", "s2@x"]);
        n.category = Some("tv".into());
        let job = q.create(&c, n.clone()).unwrap();
        assert_eq!(job.category, "tv");
        assert_eq!(job.priority, UsenetPriority::High, "category priority");
        assert!(job.id.starts_with("SABnzbd_nzo_"));
        let vol = job.files.iter().find(|f| f.name.contains(".vol")).unwrap();
        assert!(vol.deferred, "recovery volumes wait for a repair");
        assert_eq!(job.total_bytes(), 210);
        q.jobs.push(job);

        assert!(
            matches!(q.create(&c, n.clone()), Err(AddError::Duplicate(_))),
            "same hash"
        );
        let mut renamed = new("Show", &["other@x"]);
        renamed.filename = Some("SHOW.nzb".into());
        assert!(
            matches!(q.create(&c, renamed), Err(AddError::Duplicate(_))),
            "same name"
        );
    }

    #[test]
    fn ordering_and_moving() {
        let c = cfg();
        let mut q = Queue::default();
        for (name, prio) in [
            ("a", UsenetPriority::Normal),
            ("b", UsenetPriority::Normal),
            ("c", UsenetPriority::High),
        ] {
            let mut n = new(name, &[&format!("{name}@x")]);
            n.priority = Some(prio);
            let j = q.create(&c, n).unwrap();
            q.jobs.push(j);
        }
        q.sort();
        let names = |q: &Queue| q.jobs.iter().map(|j| j.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&q), ["c", "a", "b"]);
        let b = q.jobs[2].id.clone();
        assert!(q.move_to(&b, 0));
        assert_eq!(
            names(&q),
            ["b", "c", "a"],
            "moving to the top takes the high priority"
        );
        assert_eq!(q.get(&b).unwrap().priority, UsenetPriority::High);
    }

    #[actix_web::test]
    async fn persists_and_reloads_progress() {
        let db = crate::db::Db::open_temporary().unwrap();
        let c = cfg();
        let mut q = Queue::default();
        let mut job = q.create(&c, new("Persist", &["p1@x", "p2@x"])).unwrap();
        let id = job.id.clone();
        let j2 = job.clone();
        db.write(move |conn| insert_job(conn, &j2)).await.unwrap();

        let rar = job.files.iter().position(|f| f.name == "a.rar").unwrap();
        job.files[rar].done.set(1, true);
        job.files[rar].missing.set(0, true);
        job.status = JobStatus::Downloading;
        let snap = job.snapshot(true);
        db.write(move |conn| save_snapshots(conn, &[snap]))
            .await
            .unwrap();

        let loaded = db.read(load_active).await.unwrap();
        assert_eq!(loaded.len(), 1);
        let l = &loaded[0];
        assert_eq!(l.id, id);
        assert_eq!(
            l.status,
            JobStatus::Queued,
            "downloading jobs restart queued"
        );
        assert!(l.files[rar].done.get(1) && l.files[rar].missing.get(0));
        assert_eq!(l.files[rar].bytes_done, 100);

        job.status = JobStatus::Failed;
        job.fail_message = Some("nope".into());
        let snap = job.snapshot(false);
        db.write(move |conn| finish_job(conn, &snap, None))
            .await
            .unwrap();
        assert!(db.read(load_active).await.unwrap().is_empty());
        let (hist, total) = db
            .read(|c| load_history(c, None, None, false, 0, 10))
            .await
            .unwrap();
        assert_eq!(total, 1);
        assert!(hist[0].can_retry, "failed jobs keep their NZB");
        let id2 = id.clone();
        assert!(
            db.read(move |c| failed_job_nzb(c, &id2))
                .await
                .unwrap()
                .is_some()
        );
    }
}
