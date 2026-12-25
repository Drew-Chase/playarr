//! The speed limit, and the schedule that pauses, resumes or changes it at
//! set times (in the server's local time).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, put, web};
use chrono::{Datelike, Days, Local, NaiveDateTime, NaiveTime, TimeZone};
use log::info;
use serde::Serialize;

use super::Usenet;
use crate::config::models::{LimitUnit, ScheduleAction, ScheduleEntry, SpeedLimit, UsenetConfig};
use crate::config::save_config;
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

const MIB: f64 = 1024.0 * 1024.0;

impl SpeedLimit {
    /// Bytes per second, or 0 for no limit. A percentage means nothing until
    /// the line's speed is known.
    pub fn bytes(&self, line_speed: f64) -> u64 {
        let mib = match self.unit {
            LimitUnit::Mbs => self.value,
            LimitUnit::Percent if self.value < 100.0 => line_speed * self.value / 100.0,
            LimitUnit::Percent => 0.0,
        };
        (mib.max(0.0) * MIB) as u64
    }

    pub fn valid(&self) -> bool {
        self.value.is_finite()
            && self.value >= 0.0
            && self.value
                <= match self.unit {
                    LimitUnit::Mbs => 100_000.0,
                    LimitUnit::Percent => 100.0,
                }
    }
}

/// One token bucket for every connection of every server. An article may
/// start while the bucket isn't in debt; it then takes its whole size, and
/// the next one waits until that is paid back.
pub struct Limiter {
    /// Bytes per second; 0 means no limit.
    rate: AtomicU64,
    bucket: Mutex<(f64, Instant)>,
}

impl Default for Limiter {
    fn default() -> Self {
        Self {
            rate: AtomicU64::new(0),
            bucket: Mutex::new((0.0, Instant::now())),
        }
    }
}

impl Limiter {
    pub fn rate(&self) -> u64 {
        self.rate.load(Ordering::Relaxed)
    }

    fn set(&self, rate: u64) {
        self.rate.store(rate, Ordering::Relaxed);
    }

    /// Take `bytes` now, or say how long to wait before trying again.
    fn try_take(&self, bytes: u64, now: Instant) -> Option<Duration> {
        let rate = self.rate() as f64;
        let Ok(mut bucket) = self.bucket.lock() else {
            return None;
        };
        let (tokens, at) = *bucket;
        if rate == 0.0 {
            *bucket = (0.0, now);
            return None;
        }
        // At most a second's worth is saved up while idle
        let tokens = (tokens + now.duration_since(at).as_secs_f64() * rate).min(rate);
        if tokens < 0.0 {
            *bucket = (tokens, now);
            // Never long, so a changed limit applies at once
            return Some(Duration::from_secs_f64((-tokens / rate).clamp(0.005, 1.0)));
        }
        *bucket = (tokens - bytes as f64, now);
        None
    }

    /// Wait until `bytes` may be downloaded.
    pub async fn take(&self, bytes: u64) {
        while let Some(wait) = self.try_take(bytes, Instant::now()) {
            tokio::time::sleep(wait).await;
        }
    }
}

/// The limit in force: the setting, until the schedule or someone changes it.
#[derive(Default)]
pub struct Limits {
    pub limiter: Limiter,
    current: RwLock<SpeedLimit>,
    /// Up to when the schedule has been followed.
    followed: Mutex<Option<NaiveDateTime>>,
}

/// What the UI shows about the limit.
#[derive(Debug, Serialize)]
pub struct LimitStatus {
    #[serde(flatten)]
    pub limit: SpeedLimit,
    /// Bytes per second; 0 means no limit.
    pub bytes: u64,
    pub line_speed: f64,
    pub next: Option<NextChange>,
}

#[derive(Debug, Serialize)]
pub struct NextChange {
    pub at: i64,
    pub action: ScheduleAction,
    pub limit: Option<SpeedLimit>,
}

fn time_of(entry: &ScheduleEntry) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(&entry.time, "%H:%M").ok()
}

/// Whether every entry makes sense.
pub fn check_schedule(entries: &[ScheduleEntry]) -> Result<()> {
    for e in entries {
        if time_of(e).is_none() {
            return Err(Error::BadRequest(format!("\"{}\" is not a time", e.time)));
        }
        if e.days.iter().any(|d| !(1..=7).contains(d)) {
            return Err(Error::BadRequest("Days go from 1 (Monday) to 7".into()));
        }
        if e.action == ScheduleAction::Limit && !e.limit.is_some_and(|l| l.valid()) {
            return Err(Error::BadRequest(
                "A scheduled speed limit needs a limit".into(),
            ));
        }
    }
    Ok(())
}

/// When an entry happens in the 7 days before and after `around`.
fn times(entry: &ScheduleEntry, around: NaiveDateTime) -> impl Iterator<Item = NaiveDateTime> + '_ {
    let at = time_of(entry).filter(|_| entry.enabled);
    (0..=14u64).filter_map(move |d| {
        let day = around
            .date()
            .checked_sub_days(Days::new(7))?
            .checked_add_days(Days::new(d))?;
        let weekday = day.weekday().number_from_monday() as u8;
        (entry.days.is_empty() || entry.days.contains(&weekday)).then_some(day.and_time(at?))
    })
}

/// Entries that happened after `from`, up to and including `to`, in order.
fn due(entries: &[ScheduleEntry], from: NaiveDateTime, to: NaiveDateTime) -> Vec<&ScheduleEntry> {
    let mut out: Vec<(NaiveDateTime, &ScheduleEntry)> = entries
        .iter()
        .flat_map(|e| times(e, to).map(move |t| (t, e)))
        .filter(|(t, _)| *t > from && *t <= to)
        .collect();
    out.sort_by_key(|(t, _)| *t);
    out.into_iter().map(|(_, e)| e).collect()
}

/// The next thing the schedule does.
fn upcoming(
    entries: &[ScheduleEntry],
    now: NaiveDateTime,
) -> Option<(NaiveDateTime, &ScheduleEntry)> {
    entries
        .iter()
        .flat_map(|e| times(e, now).map(move |t| (t, e)))
        .filter(|(t, _)| *t > now)
        .min_by_key(|(t, _)| *t)
}

impl Usenet {
    fn apply_limit(&self, limit: SpeedLimit, line_speed: f64) {
        if let Ok(mut current) = self.limits.current.write() {
            *current = limit;
        }
        self.limits.limiter.set(limit.bytes(line_speed));
    }

    fn follow(&self, entry: &ScheduleEntry, line_speed: f64) {
        match entry.action {
            ScheduleAction::Pause | ScheduleAction::Resume => {
                let _ = self.set_paused(entry.action == ScheduleAction::Pause);
            }
            ScheduleAction::Limit => self.apply_limit(entry.limit.unwrap_or_default(), line_speed),
        }
        info!("Usenet schedule: {:?} at {}", entry.action, entry.time);
    }

    /// Start with the configured limit, then whatever the schedule last did,
    /// so a restart (or a new schedule) leaves things as they should be now.
    pub(crate) fn reset_limits(&self) {
        let cfg = self.usenet_config();
        self.apply_limit(cfg.speed_limit, cfg.line_speed);
        let now = Local::now().naive_local();
        let week = now - chrono::Duration::days(7);
        for entry in due(&cfg.schedule, week, now) {
            self.follow(entry, cfg.line_speed);
        }
        if let Ok(mut f) = self.limits.followed.lock() {
            *f = Some(now);
        }
    }

    /// Whether the schedule paused or resumed the queue after `at` (Unix time).
    pub(crate) fn pause_scheduled_since(&self, at: i64) -> bool {
        let now = Local::now().naive_local();
        let Some(from) = chrono::DateTime::from_timestamp(at, 0) else {
            return false;
        };
        due(
            &self.usenet_config().schedule,
            from.with_timezone(&Local).naive_local(),
            now,
        )
        .iter()
        .any(|e| matches!(e.action, ScheduleAction::Pause | ScheduleAction::Resume))
    }

    /// Do what the schedule asks since the last look; called once a second.
    pub(crate) fn follow_schedule(&self, cfg: &UsenetConfig) {
        let now = Local::now().naive_local();
        let from = self
            .limits
            .followed
            .lock()
            .ok()
            .and_then(|mut f| f.replace(now))
            .unwrap_or(now);
        for entry in due(&cfg.schedule, from, now) {
            self.follow(entry, cfg.line_speed);
        }
    }

    pub fn limit_status(&self) -> LimitStatus {
        let cfg = self.usenet_config();
        let now = Local::now().naive_local();
        LimitStatus {
            limit: self.limits.current.read().map(|l| *l).unwrap_or_default(),
            bytes: self.limits.limiter.rate(),
            line_speed: cfg.line_speed,
            next: upcoming(&cfg.schedule, now).map(|(at, e)| NextChange {
                at: Local
                    .from_local_datetime(&at)
                    .earliest()
                    .map_or_else(|| at.and_utc().timestamp(), |t| t.timestamp()),
                action: e.action,
                limit: e.limit.filter(|_| e.action == ScheduleAction::Limit),
            }),
        }
    }

    /// Change the limit by hand: it stays until the schedule changes it.
    pub(crate) fn set_limit(&self, limit: SpeedLimit) -> Result<()> {
        if !limit.valid() {
            return Err(Error::BadRequest("That isn't a speed limit".into()));
        }
        let line_speed = {
            let mut cfg = self
                .config
                .write()
                .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
            if limit.unit == LimitUnit::Percent
                && limit.value < 100.0
                && cfg.usenet.line_speed <= 0.0
            {
                return Err(Error::BadRequest(
                    "Set your line's speed in the downloader settings to limit by percentage"
                        .into(),
                ));
            }
            cfg.usenet.speed_limit = limit;
            save_config(&cfg)?;
            cfg.usenet.line_speed
        };
        self.apply_limit(limit, line_speed);
        Ok(())
    }
}

/// Set the speed limit now. The schedule can still change it later.
#[put("/limit")]
async fn put_limit(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    body: web::Json<SpeedLimit>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::DownloadsManage).await?;
    usenet.set_limit(body.into_inner())?;
    Ok(HttpResponse::Ok().json(usenet.limit_status()))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(put_limit);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").unwrap()
    }

    fn entry(days: &[u8], time: &str, action: ScheduleAction) -> ScheduleEntry {
        ScheduleEntry {
            enabled: true,
            days: days.to_vec(),
            time: time.into(),
            action,
            limit: Some(SpeedLimit::default()),
        }
    }

    #[test]
    fn limits_in_either_unit() {
        let l = |value, unit| SpeedLimit { value, unit }.bytes(50.0);
        assert_eq!(l(10.0, LimitUnit::Mbs), 10 * 1024 * 1024);
        assert_eq!(l(50.0, LimitUnit::Percent), 25 * 1024 * 1024);
        assert_eq!(l(100.0, LimitUnit::Percent), 0, "all of it: no limit");
        assert_eq!(l(0.0, LimitUnit::Mbs), 0);
    }

    #[test]
    fn the_bucket_holds_every_connection_to_the_rate() {
        let l = Limiter::default();
        let start = Instant::now();
        assert_eq!(l.try_take(1 << 30, start), None, "no limit");
        l.set(1000);
        assert_eq!(l.try_take(3000, start), None, "the first may start");
        let wait = l.try_take(10, start).unwrap();
        assert_eq!(wait, Duration::from_secs(1), "waits are short");
        assert!(
            l.try_take(10, start + Duration::from_millis(2900))
                .is_some()
        );
        assert_eq!(l.try_take(10, start + Duration::from_millis(3001)), None);
        l.set(0);
        assert_eq!(l.try_take(1 << 30, start + Duration::from_secs(4)), None);
    }

    #[test]
    fn schedules_know_what_happened_and_what_comes_next() {
        // 2026-12-14 is a Monday
        let weekdays = entry(&[1, 2, 3, 4, 5], "08:00", ScheduleAction::Pause);
        let nightly = entry(&[], "23:30", ScheduleAction::Resume);
        let mut off = entry(&[], "12:00", ScheduleAction::Limit);
        off.enabled = false;
        let all = [nightly.clone(), weekdays.clone(), off];
        let actions = |from: &str, to: &str| {
            due(&all, at(from), at(to))
                .iter()
                .map(|e| e.action)
                .collect::<Vec<_>>()
        };
        use ScheduleAction::{Pause, Resume};
        assert_eq!(actions("2026-12-14 07:59", "2026-12-14 08:00"), [Pause]);
        assert!(actions("2026-12-14 08:00", "2026-12-14 08:01").is_empty());
        assert_eq!(
            actions("2026-12-13 07:00", "2026-12-14 09:00"),
            [Resume, Pause],
            "Sunday has no pause"
        );
        let (when, next) = upcoming(&all, at("2026-12-18 23:45")).unwrap();
        assert_eq!((when, next.action), (at("2026-12-19 23:30"), Resume));
    }

    #[test]
    fn nonsense_schedules_are_refused() {
        assert!(check_schedule(&[entry(&[1], "7:5x", ScheduleAction::Pause)]).is_err());
        assert!(check_schedule(&[entry(&[0], "07:00", ScheduleAction::Pause)]).is_err());
        let mut no_limit = entry(&[], "07:00", ScheduleAction::Limit);
        no_limit.limit = None;
        assert!(check_schedule(&[no_limit]).is_err());
        assert!(check_schedule(&[entry(&[7], "07:00", ScheduleAction::Limit)]).is_ok());
    }
}
