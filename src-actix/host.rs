//! The machine Playarr runs on: processor, memory and network use, free space
//! where downloads and media go, and alerts when any of them runs short
//! (`/api/host`).

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, get, put, web};
use log::{info, warn};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sysinfo::{Networks, Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use crate::arr::{Arr, call};
use crate::config::models::MonitoringConfig;
use crate::config::{SharedConfig, config_path, save_config};
use crate::http_error::Result;
use crate::notifications::{Event, Kind, emit};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;
use crate::usenet::failure::human;
use crate::usenet::folders::space;
use crate::users::{self, Permission};

/// How often the machine is measured, and how much of that is kept.
const EVERY: Duration = Duration::from_secs(5);
const KEEP: usize = 3600 / 5;
/// Disks fill slowly, and asking Sonarr and Radarr isn't free.
const DISKS_EVERY: Duration = Duration::from_secs(60);
/// The most points a chart gets; longer spans are averaged down to it.
const MAX_POINTS: usize = 180;
const GIB: u64 = 1024 * 1024 * 1024;

/// One measurement. Processor and memory are percentages of the whole
/// machine, the network is in bytes a second.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
struct Sample {
    /// Unix time.
    at: i64,
    cpu: f32,
    process_cpu: f32,
    memory: f32,
    process_memory: f32,
    received: f64,
    sent: f64,
}

/// What doesn't change while Playarr runs.
#[derive(Clone, Default, Serialize)]
struct Machine {
    name: Option<String>,
    os: Option<String>,
    processor: Option<String>,
    cores: usize,
    memory: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct Folder {
    label: String,
    path: String,
}

/// A disk, with the folders Playarr, Sonarr and Radarr use on it.
#[derive(Clone, Debug, PartialEq, Serialize)]
struct Volume {
    free: u64,
    /// Not known for a folder only Sonarr or Radarr can see on an unlisted disk.
    total: Option<u64>,
    folders: Vec<Folder>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct Alert {
    key: String,
    title: String,
    message: String,
    /// Unix time it started.
    since: i64,
}

/// `(path, free, total)` of an arr's root folders.
type MediaFolders = Vec<(String, u64, Option<u64>)>;

#[derive(Default)]
struct State {
    /// The folders Sonarr and Radarr last answered with.
    tv: MediaFolders,
    movies: MediaFolders,
    samples: VecDeque<Sample>,
    machine: Machine,
    volumes: Vec<Volume>,
    alerts: Vec<Alert>,
}

/// The host monitor, shared as `web::Data<Host>`.
#[derive(Clone)]
pub struct Host {
    config: SharedConfig,
    state: Arc<Mutex<State>>,
}

/// Interfaces that repeat the traffic of a real one, or never leave the machine.
fn is_virtual(interface: &str) -> bool {
    [
        "lo", "docker", "veth", "br-", "virbr", "cni", "flannel", "vnet", "utun", "Loopback",
    ]
    .iter()
    .any(|p| interface.starts_with(p))
}

/// Reads the operating system's counters. Kept between samples, as most of
/// them are only meaningful as a difference.
struct Probe {
    system: System,
    networks: Networks,
    pid: Option<Pid>,
    last: Instant,
}

impl Probe {
    fn new() -> Self {
        let mut probe = Self {
            system: System::new(),
            networks: Networks::new_with_refreshed_list(),
            pid: sysinfo::get_current_pid().ok(),
            last: Instant::now(),
        };
        probe.refresh();
        probe
    }

    fn refresh(&mut self) {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        if let Some(pid) = self.pid {
            self.system.refresh_processes_specifics(
                ProcessesToUpdate::Some(&[pid]),
                true,
                ProcessRefreshKind::nothing().with_cpu().with_memory(),
            );
        }
    }

    fn machine(&self) -> Machine {
        Machine {
            name: System::host_name(),
            os: System::long_os_version(),
            processor: self
                .system
                .cpus()
                .first()
                .map(|c| c.brand().trim().to_string())
                .filter(|b| !b.is_empty()),
            cores: self.system.cpus().len(),
            memory: self.system.total_memory(),
        }
    }

    fn sample(&mut self) -> Sample {
        self.refresh();
        let seconds = self.last.elapsed().as_secs_f64().max(0.001);
        self.last = Instant::now();
        let (mut received, mut sent) = (0, 0);
        self.networks.refresh(true);
        for (_, n) in self.networks.iter().filter(|(name, _)| !is_virtual(name)) {
            received += n.received();
            sent += n.transmitted();
        }
        let total = self.system.total_memory().max(1) as f32;
        let process = self.pid.and_then(|p| self.system.process(p));
        Sample {
            at: chrono::Utc::now().timestamp(),
            cpu: self.system.global_cpu_usage(),
            // A process's use counts each core as 100.
            process_cpu: process.map_or(0.0, |p| p.cpu_usage())
                / self.system.cpus().len().max(1) as f32,
            memory: self.system.used_memory() as f32 / total * 100.0,
            process_memory: process.map_or(0, |p| p.memory()) as f32 / total * 100.0,
            received: received as f64 / seconds,
            sent: sent as f64 / seconds,
        }
    }
}

/// Put a folder with the others on its disk. Disks are told apart by their
/// size and free space, which also works for those another container mounts.
fn add_folder(volumes: &mut Vec<Volume>, label: &str, path: String, free: u64, total: Option<u64>) {
    let folder = Folder {
        label: label.to_string(),
        path,
    };
    let same = |v: &&mut Volume| match (v.total, total) {
        (Some(a), Some(b)) => a == b && v.free.abs_diff(free) < GIB,
        _ => v.free.abs_diff(free) < 64 * 1024 * 1024,
    };
    match volumes.iter_mut().find(same) {
        Some(v) => {
            v.total = v.total.or(total);
            if !v.folders.contains(&folder) {
                v.folders.push(folder);
            }
        }
        None => volumes.push(Volume {
            free,
            total,
            folders: vec![folder],
        }),
    }
}

/// The entry of an arr's disk list a path is on: the longest one it is under.
fn disk_of<'a>(disks: &'a Value, path: &str) -> Option<&'a Value> {
    disks
        .as_array()?
        .iter()
        .filter(|d| {
            let mount = d["path"]
                .as_str()
                .unwrap_or_default()
                .trim_end_matches(['/', '\\']);
            path.strip_prefix(mount)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '\\']))
        })
        .max_by_key(|d| d["path"].as_str().map_or(0, str::len))
}

/// An arr's root folders, or `None` when it couldn't be asked.
async fn media_folders<C: Arr>(client: &C) -> Option<MediaFolders> {
    let get = async |path| {
        call::<C>(
            client
                .request(Method::GET, path)
                .timeout(Duration::from_secs(10)),
        )
        .await
    };
    let (roots, disks) = tokio::join!(get("/rootfolder"), get("/diskspace"));
    let roots = roots.ok()?;
    let disks_failed = disks.is_err();
    let disks = disks.unwrap_or_default();
    let roots = roots.as_array().map(Vec::as_slice).unwrap_or_default();
    let folders: MediaFolders = roots
        .iter()
        .filter_map(|r| {
            let path = r["path"].as_str()?.to_string();
            let disk = disk_of(&disks, &path);
            let free = r["freeSpace"]
                .as_u64()
                .or_else(|| disk.and_then(|d| d["freeSpace"].as_u64()))?;
            Some((path, free, disk.and_then(|d| d["totalSpace"].as_u64())))
        })
        .collect();
    // A folder only the disk list had the free space of would go missing.
    (!disks_failed || folders.len() == roots.len()).then_some(folders)
}

/// Keep what an arr answered last. One timeout mustn't drop its disks, which
/// would end their alerts and raise them again at the next answer.
fn remember(known: &mut MediaFolders, found: Option<MediaFolders>) {
    let Some(mut found) = found else {
        return;
    };
    for (path, _, total) in &mut found {
        if total.is_none() {
            *total = known.iter().find(|k| k.0 == *path).and_then(|k| k.2);
        }
    }
    *known = found;
}

/// Something that may deserve an alert.
struct Reading {
    key: String,
    title: String,
    message: String,
    /// Past the threshold.
    bad: bool,
    /// Clearly back on the good side of it; in between nothing changes, so an
    /// alert doesn't come and go.
    good: bool,
}

fn readings(
    cfg: &MonitoringConfig,
    samples: &VecDeque<Sample>,
    volumes: &[Volume],
) -> Vec<Reading> {
    let mut out = Vec::new();
    let count = cfg.minutes.clamp(1, 60) as usize * 60 / EVERY.as_secs() as usize;
    for (key, name, limit, value) in [
        (
            "cpu",
            "Processor",
            cfg.cpu_percent,
            (|s: &Sample| s.cpu) as fn(&Sample) -> f32,
        ),
        ("memory", "Memory", cfg.memory_percent, |s| s.memory),
    ] {
        // Not before it has been watched for long enough.
        if limit == 0 || samples.len() < count {
            continue;
        }
        let average = samples.iter().rev().take(count).map(value).sum::<f32>() / count as f32;
        out.push(Reading {
            key: key.into(),
            title: format!("{name} use is high"),
            message: format!(
                "{average:.0}% on average over the last {} minutes",
                cfg.minutes
            ),
            bad: average >= limit as f32,
            good: average < limit as f32 - 5.0,
        });
    }
    for v in volumes {
        let by_size = u64::from(cfg.disk_free_gb) * GIB;
        let by_share = v.total.unwrap_or(0) / 100 * u64::from(cfg.disk_free_percent);
        let limit = by_size.max(by_share);
        if limit == 0 {
            continue;
        }
        let Some(folder) = v.folders.first() else {
            continue;
        };
        let others = v.folders.len() - 1;
        out.push(Reading {
            // By folder, as that stays the same while the disk fills.
            key: format!("disk:{}", folder.path),
            title: "Disk space is low".into(),
            message: format!(
                "{} free{} on the disk of {}{}",
                human(v.free),
                v.total
                    .map(|t| format!(" of {}", human(t)))
                    .unwrap_or_default(),
                folder.path,
                match others {
                    0 => String::new(),
                    1 => " and 1 other folder".into(),
                    n => format!(" and {n} other folders"),
                },
            ),
            bad: v.free < limit,
            good: v.free > limit / 10 * 11,
        });
    }
    out
}

/// Bring the alerts up to date; returns those that started and those that ended.
fn update_alerts(
    alerts: &mut Vec<Alert>,
    readings: Vec<Reading>,
    now: i64,
) -> (Vec<Alert>, Vec<Alert>) {
    let (mut started, mut kept) = (Vec::new(), Vec::new());
    let mut old = std::mem::take(alerts);
    for r in readings {
        let held = old
            .iter()
            .position(|a| a.key == r.key)
            .map(|i| old.remove(i));
        let Reading {
            key,
            title,
            message,
            bad,
            good,
        } = r;
        match held {
            // Keep it until things are clearly better.
            Some(a) if !good => kept.push(Alert { message, ..a }),
            Some(a) => old.push(a),
            None if bad => started.push(Alert {
                key,
                title,
                message,
                since: now,
            }),
            None => {}
        }
    }
    kept.extend(started.iter().cloned());
    *alerts = kept;
    // What is left was good again, switched off, or its disk is gone.
    (started, old)
}

/// Average a run of samples down to at most `MAX_POINTS`.
fn thin(samples: &[Sample]) -> Vec<Sample> {
    let size = samples.len().div_ceil(MAX_POINTS).max(1);
    samples
        .chunks(size)
        .map(|c| {
            let n = c.len() as f32;
            let mean = |f: fn(&Sample) -> f32| c.iter().map(f).sum::<f32>() / n;
            Sample {
                at: c[c.len() - 1].at,
                cpu: mean(|s| s.cpu),
                process_cpu: mean(|s| s.process_cpu),
                memory: mean(|s| s.memory),
                process_memory: mean(|s| s.process_memory),
                received: c.iter().map(|s| s.received).sum::<f64>() / f64::from(n),
                sent: c.iter().map(|s| s.sent).sum::<f64>() / f64::from(n),
            }
        })
        .collect()
}

impl Host {
    pub fn new(config: SharedConfig) -> Self {
        Self {
            config,
            state: Arc::default(),
        }
    }

    fn monitoring(&self) -> MonitoringConfig {
        self.config
            .read()
            .map(|c| c.monitoring.clone())
            .unwrap_or_default()
    }

    fn with<T>(&self, f: impl FnOnce(&mut State) -> T) -> T {
        f(&mut self.state.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Measure for as long as the server runs.
    pub async fn run(self, sonarr: web::Data<SonarrClient>, radarr: web::Data<RadarrClient>) {
        let disks = self.clone();
        actix_web::rt::spawn(async move {
            let mut tick = tokio::time::interval(DISKS_EVERY);
            let task = crate::tasks::register(
                "disk-space",
                "Disk space check",
                "Measures the disks of Playarr, Sonarr and Radarr, and warns when one runs low",
                true,
            );
            loop {
                task.tick(&mut tick).await;
                let _run = task.start();
                let volumes = disks.measure_disks(&sonarr, &radarr).await;
                disks.with(|s| s.volumes = volumes);
                disks.check();
            }
        });
        let Ok(mut probe) = tokio::task::spawn_blocking(Probe::new).await else {
            return;
        };
        self.with(|s| s.machine = probe.machine());
        let mut tick = tokio::time::interval(EVERY);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        // The first one comes at once, before there is a difference to measure.
        tick.tick().await;
        loop {
            tick.tick().await;
            let Ok((back, sample)) = tokio::task::spawn_blocking(move || {
                let sample = probe.sample();
                (probe, sample)
            })
            .await
            else {
                return;
            };
            probe = back;
            self.with(|s| {
                if s.samples.len() == KEEP {
                    s.samples.pop_front();
                }
                s.samples.push_back(sample);
            });
            self.check();
        }
    }

    /// Compare the latest measurements with the thresholds.
    fn check(&self) {
        let cfg = self.monitoring();
        let (started, ended) = self.with(|s| {
            let readings = readings(&cfg, &s.samples, &s.volumes);
            update_alerts(&mut s.alerts, readings, chrono::Utc::now().timestamp())
        });
        for a in started {
            warn!("{}: {}", a.title, a.message);
            emit(Event::new(Kind::HostAlert, a.title, a.message).data(json!({ "alert": a.key })));
        }
        for a in ended {
            info!("No longer: {} ({})", a.title, a.message);
            emit(Event::new(Kind::HostResolved, format!("No longer: {}", a.title), a.message).data(json!({ "alert": a.key })));
        }
    }

    /// Free space of every folder in use, by disk.
    async fn measure_disks(&self, sonarr: &SonarrClient, radarr: &RadarrClient) -> Vec<Volume> {
        let (usenet, has_sonarr, has_radarr) = match self.config.read() {
            Ok(c) => (
                c.usenet.clone(),
                !c.sonarr.url.is_empty(),
                !c.radarr.url.is_empty(),
            ),
            Err(_) => return Vec::new(),
        };
        let mut local: Vec<(&str, PathBuf)> = Vec::new();
        if usenet.enabled {
            if let Some(dir) = crate::usenet::queue::incomplete_dir(&usenet) {
                local.push(("Downloading", dir));
            }
            local.push((
                "Finished downloads",
                PathBuf::from(usenet.complete_dir.trim()),
            ));
        }
        let config = config_path();
        local.push((
            "Playarr's data",
            config.parent().map(Path::to_path_buf).unwrap_or_default(),
        ));
        let (tv, movies) = tokio::join!(
            async {
                if has_sonarr {
                    media_folders(sonarr).await
                } else {
                    Some(Vec::new())
                }
            },
            async {
                if has_radarr {
                    media_folders(radarr).await
                } else {
                    Some(Vec::new())
                }
            },
        );
        let (tv, movies) = self.with(|s| {
            remember(&mut s.tv, tv);
            remember(&mut s.movies, movies);
            (s.tv.clone(), s.movies.clone())
        });
        tokio::task::spawn_blocking(move || {
            let mut volumes = Vec::new();
            for (label, path) in local {
                if !path.as_os_str().is_empty()
                    && let Some((free, total)) = space(&path)
                {
                    add_folder(
                        &mut volumes,
                        label,
                        path.display().to_string(),
                        free,
                        Some(total),
                    );
                }
            }
            for (label, folders) in [("TV shows", tv), ("Movies", movies)] {
                for (path, free, total) in folders {
                    // Measured here when Playarr sees the same folder.
                    let own = Path::new(&path)
                        .is_dir()
                        .then(|| space(Path::new(&path)))
                        .flatten();
                    let (free, total) = own.map_or((free, total), |(f, t)| (f, Some(t)));
                    add_folder(&mut volumes, label, path, free, total);
                }
            }
            volumes
        })
        .await
        .unwrap_or_default()
    }
}

#[derive(Serialize)]
struct Overview {
    machine: Machine,
    /// Seconds since the machine started.
    uptime: u64,
    samples: Vec<Sample>,
    volumes: Vec<Volume>,
    alerts: Vec<Alert>,
    thresholds: MonitoringConfig,
}

#[derive(Deserialize)]
struct Span {
    minutes: Option<u32>,
}

#[get("/host")]
async fn get_host(
    req: HttpRequest,
    host: web::Data<Host>,
    q: web::Query<Span>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::DashboardView).await?;
    let minutes = q.minutes.unwrap_or(10).clamp(1, 60) as usize;
    let thresholds = host.monitoring();
    Ok(HttpResponse::Ok().json(host.with(|s| {
        let from = s
            .samples
            .len()
            .saturating_sub(minutes * 60 / EVERY.as_secs() as usize);
        Overview {
            machine: s.machine.clone(),
            uptime: System::uptime(),
            samples: thin(&s.samples.make_contiguous()[from..]),
            volumes: s.volumes.clone(),
            alerts: s.alerts.clone(),
            thresholds,
        }
    })))
}

/// When to raise an alert. Zero turns one off.
#[put("/host/thresholds")]
async fn set_thresholds(
    req: HttpRequest,
    host: web::Data<Host>,
    body: web::Json<MonitoringConfig>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    let mut next = body.into_inner();
    next.minutes = next.minutes.clamp(1, 60);
    next.cpu_percent = next.cpu_percent.min(100);
    next.memory_percent = next.memory_percent.min(100);
    next.disk_free_percent = next.disk_free_percent.min(90);
    let mut cfg = host
        .config
        .write()
        .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
    cfg.monitoring = next.clone();
    save_config(&cfg)?;
    Ok(HttpResponse::Ok().json(next))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_host).service(set_thresholds);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample(at: i64, cpu: f32) -> Sample {
        Sample {
            at,
            cpu,
            memory: 50.0,
            ..Default::default()
        }
    }

    #[test]
    fn alerts_start_after_a_while_and_end_when_clearly_better() {
        let cfg = MonitoringConfig {
            cpu_percent: 90,
            minutes: 1,
            ..Default::default()
        };
        let mut samples = VecDeque::new();
        let mut alerts = Vec::new();
        let mut step = |cpu, times| {
            let mut changes = (0, 0);
            for _ in 0..times {
                samples.push_back(sample(samples.len() as i64, cpu));
                let (a, b) = update_alerts(&mut alerts, readings(&cfg, &samples, &[]), 1);
                changes = (changes.0 + a.len(), changes.1 + b.len());
            }
            changes
        };
        assert_eq!(step(100.0, 11), (0, 0), "a short peak is fine");
        assert_eq!(step(100.0, 5), (1, 0));
        assert_eq!(step(88.0, 20), (0, 0), "just below the limit keeps it");
        assert_eq!(step(20.0, 12), (0, 1));
    }

    #[test]
    fn low_disks_alert_by_size_or_share() {
        let mut volumes = Vec::new();
        add_folder(
            &mut volumes,
            "TV shows",
            "/tv".into(),
            30 * GIB,
            Some(1000 * GIB),
        );
        add_folder(
            &mut volumes,
            "Movies",
            "/movies".into(),
            30 * GIB + 4096,
            Some(1000 * GIB),
        );
        add_folder(
            &mut volumes,
            "Playarr's data",
            "/config".into(),
            30 * GIB,
            Some(100 * GIB),
        );
        assert_eq!(volumes.len(), 2);
        let low = |cfg: MonitoringConfig| {
            let mut alerts = Vec::new();
            update_alerts(&mut alerts, readings(&cfg, &VecDeque::new(), &volumes), 1).0
        };
        let none = MonitoringConfig {
            disk_free_gb: 0,
            disk_free_percent: 0,
            ..Default::default()
        };
        assert!(low(none.clone()).is_empty());
        assert_eq!(
            low(MonitoringConfig {
                disk_free_gb: 31,
                ..none.clone()
            })
            .len(),
            2
        );
        let share = low(MonitoringConfig {
            disk_free_percent: 10,
            ..none
        });
        assert_eq!(share.len(), 1);
        assert_eq!(
            share[0].message,
            "30.0 GB free of 1000.0 GB on the disk of /tv and 1 other folder"
        );
    }

    #[test]
    fn folders_of_sonarr_find_their_disk() {
        let disks = json!([{ "path": "/", "totalSpace": 1 }, { "path": "/data", "totalSpace": 2 }, { "path": "/data/tv", "totalSpace": 3 }]);
        for (path, total) in [
            ("/data/tv", 3),
            ("/data/tv2", 2),
            ("/other", 1),
            ("/data/tv/x", 3),
        ] {
            assert_eq!(
                disk_of(&disks, path).unwrap()["totalSpace"],
                total,
                "{path}"
            );
        }
        assert!(disk_of(&json!(null), "/x").is_none());
    }

    #[test]
    fn folders_outlast_a_failed_check() {
        let mut known = Vec::new();
        remember(&mut known, Some(vec![("/tv".into(), 5, Some(100))]));
        remember(&mut known, None);
        assert_eq!(known, [("/tv".to_string(), 5, Some(100))]);
        remember(&mut known, Some(vec![("/tv".into(), 4, None)]));
        assert_eq!(known, [("/tv".to_string(), 4, Some(100))]);
        remember(&mut known, Some(Vec::new()));
        assert!(known.is_empty());
    }

    #[test]
    fn long_spans_are_averaged() {
        let all: Vec<_> = (0..720).map(|i| sample(i, (i % 2 * 100) as f32)).collect();
        let points = thin(&all);
        assert_eq!(points.len(), MAX_POINTS);
        assert!(points.iter().all(|p| p.cpu == 50.0));
        assert_eq!(points.last().unwrap().at, 719);
        assert_eq!(thin(&all[..5]), all[..5]);
        assert!(thin(&[]).is_empty());
    }

    #[test]
    fn this_machine_can_be_measured() {
        let mut probe = Probe::new();
        std::thread::sleep(Duration::from_millis(250));
        let s = probe.sample();
        assert!(
            s.memory > 0.0 && s.memory <= 100.0 && s.process_memory > 0.0,
            "{s:?}"
        );
        assert!(s.cpu >= 0.0 && s.cpu <= 100.0, "{s:?}");
        let m = probe.machine();
        assert!(m.cores > 0 && m.memory > 0);
    }
}
