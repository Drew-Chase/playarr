//! Playarr's own background jobs, in one list: when each last ran, how long
//! it took, whether it failed, when it runs next, and a short log. Each job
//! keeps its own loop and reports here; "Run now" wakes it early.
//!
//! The list is process-wide (`registry()`), so a job anywhere can register
//! without plumbing.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use actix_web::{HttpRequest, HttpResponse, guard, web};
use dashmap::DashMap;
use log::{info, warn};
use serde::Serialize;
use tokio::sync::Notify;

use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

/// Log lines kept for each task.
const LOG_LINES: usize = 30;

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[derive(Clone, Serialize)]
pub struct LogLine {
    pub at: i64,
    /// info or error
    pub level: &'static str,
    pub message: String,
}

#[derive(Default, Clone, Serialize)]
struct State {
    /// Unix seconds; set while a run is going on.
    running_since: Option<i64>,
    last_started: Option<i64>,
    last_finished: Option<i64>,
    last_ms: Option<u64>,
    /// Why the last run failed; none when it worked.
    last_error: Option<String>,
    next_at: Option<i64>,
    /// Turned off in the settings, so it does nothing for now.
    off: bool,
    runs: u64,
    failures: u64,
    log: VecDeque<LogLine>,
}

pub struct Task {
    key: &'static str,
    name: &'static str,
    description: &'static str,
    /// Whether "Run now" makes sense for it.
    runnable: bool,
    wake: Notify,
    state: Mutex<State>,
}

#[derive(Default)]
pub struct Registry {
    tasks: DashMap<&'static str, Arc<Task>>,
    /// Registration order, for a stable list.
    order: Mutex<Vec<&'static str>>,
}

pub fn registry() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(Registry::default)
}

/// Add a task to the list, or get the one already there by that key.
pub fn register(
    key: &'static str,
    name: &'static str,
    description: &'static str,
    runnable: bool,
) -> Arc<Task> {
    let r = registry();
    r.tasks
        .entry(key)
        .or_insert_with(|| {
            if let Ok(mut order) = r.order.lock() {
                order.push(key);
            }
            Arc::new(Task {
                key,
                name,
                description,
                runnable,
                wake: Notify::new(),
                state: Mutex::new(State::default()),
            })
        })
        .clone()
}

impl Task {
    fn update(&self, change: impl FnOnce(&mut State)) {
        if let Ok(mut s) = self.state.lock() {
            change(&mut s);
        }
    }

    fn push_log(s: &mut State, level: &'static str, message: String) {
        if s.log.len() == LOG_LINES {
            s.log.pop_front();
        }
        s.log.push_back(LogLine {
            at: now(),
            level,
            message,
        });
    }

    /// When the task runs next, if known.
    pub fn set_next(&self, at: Option<i64>) {
        self.update(|s| s.next_at = at);
    }

    /// Whether the task is turned off in the settings for now.
    pub fn set_off(&self, off: bool) {
        self.update(|s| s.off = off);
    }

    /// Wait `period`, or until someone asks for a run now. Returns true when
    /// woken early.
    pub async fn wait(&self, period: Duration) -> bool {
        self.set_next(Some(now() + period.as_secs() as i64));
        tokio::select! {
            _ = tokio::time::sleep(period) => false,
            _ = self.wake.notified() => true,
        }
    }

    /// Wait for the next tick of an interval, or a run now.
    pub async fn tick(&self, interval: &mut tokio::time::Interval) {
        let period = interval.period();
        self.set_next(Some(now() + period.as_secs() as i64));
        tokio::select! {
            _ = interval.tick() => {}
            _ = self.wake.notified() => interval.reset(),
        }
    }

    /// Resolves when someone asks for a run now; for loops that schedule
    /// themselves.
    pub async fn woken(&self) {
        self.wake.notified().await;
    }

    /// Note something worth seeing in the task's log.
    pub fn note(&self, message: impl Into<String>) {
        let message = message.into();
        self.update(|s| Self::push_log(s, "info", message));
    }

    /// Start a run; it ends when the guard is dropped.
    pub fn start(self: &Arc<Self>) -> Run {
        self.update(|s| {
            let t = now();
            s.running_since = Some(t);
            s.last_started = Some(t);
        });
        Run {
            task: self.clone(),
            started: Instant::now(),
            error: None,
        }
    }
}

/// One run of a task, recorded when dropped.
pub struct Run {
    task: Arc<Task>,
    started: Instant,
    error: Option<String>,
}

impl Run {
    /// Mark the run as failed, with why.
    pub fn fail(&mut self, error: impl std::fmt::Display) {
        self.error = Some(error.to_string());
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        let ms = self.started.elapsed().as_millis() as u64;
        let error = self.error.take();
        self.task.update(|s| {
            s.running_since = None;
            s.last_finished = Some(now());
            s.last_ms = Some(ms);
            s.runs += 1;
            if let Some(e) = &error {
                s.failures += 1;
                Task::push_log(s, "error", e.clone());
            }
            s.last_error = error;
        });
    }
}

#[derive(Serialize)]
struct TaskView {
    key: &'static str,
    name: &'static str,
    description: &'static str,
    runnable: bool,
    #[serde(flatten)]
    state: State,
}

/// Every task with when it last and next runs and its log.
async fn list(req: HttpRequest) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let r = registry();
    let order = r.order.lock().map(|o| o.clone()).unwrap_or_default();
    let tasks: Vec<TaskView> = order
        .iter()
        .filter_map(|k| r.tasks.get(k).map(|t| t.clone()))
        .map(|t| TaskView {
            key: t.key,
            name: t.name,
            description: t.description,
            runnable: t.runnable,
            state: t.state.lock().map(|s| s.clone()).unwrap_or_default(),
        })
        .collect();
    Ok(HttpResponse::Ok().json(tasks))
}

/// Run a task now instead of waiting for its turn.
async fn run_now(req: HttpRequest, key: web::Path<String>) -> Result<HttpResponse> {
    require(&req, Permission::SettingsManage).await?;
    let key = key.into_inner();
    let Some(task) = registry().tasks.get(key.as_str()).map(|t| t.clone()) else {
        return Err(Error::NotFound(format!("No task {key:?}")));
    };
    if task.state.lock().is_ok_and(|s| s.off) {
        return Err(Error::BadRequest(format!("{} is turned off", task.name)));
    }
    if !task.runnable {
        return Err(Error::BadRequest(format!("{} runs on its own", task.name)));
    }
    if task.state.lock().is_ok_and(|s| s.running_since.is_some()) {
        return Err(Error::Conflict(format!("{} is running already", task.name)));
    }
    info!("Running task {} now", task.key);
    task.update(|s| Task::push_log(s, "info", "Started by hand".into()));
    task.wake.notify_one();
    crate::users::mark_logged(&req);
    Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::resource("/tasks").guard(guard::Get()).to(list))
        .service(
            web::resource("/tasks/{key}/run")
                .guard(guard::Post())
                .to(run_now),
        );
}

/// Tidy the database once a day: let SQLite refresh its query planner's
/// statistics and fold the write-ahead log back into the database file.
pub async fn run_db_maintenance(db: crate::db::Db) {
    let task = register(
        "db-maintenance",
        "Database maintenance",
        "Optimizes Playarr's database and shrinks its write-ahead log",
        true,
    );
    task.wait(Duration::from_secs(10 * 60)).await;
    loop {
        {
            let mut run = task.start();
            let result = db
                .write(|c| {
                    c.execute_batch("PRAGMA optimize;")?;
                    c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
                })
                .await;
            if let Err(e) = result {
                warn!("Database maintenance failed: {e}");
                run.fail(e);
            }
        }
        task.wait(Duration::from_secs(24 * 3600)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn runs_are_recorded_and_can_be_woken() {
        let task = register("test-task", "Test", "A task for the tests", true);
        {
            let mut run = task.start();
            run.fail("boom");
        }
        {
            let _ok = task.start();
        }
        let s = task.state.lock().unwrap().clone();
        assert_eq!((s.runs, s.failures), (2, 1));
        assert!(s.last_error.is_none(), "the last run worked");
        assert_eq!(s.log.back().unwrap().message, "boom");

        let waiter = {
            let task = task.clone();
            tokio::spawn(async move { task.wait(Duration::from_secs(3600)).await })
        };
        tokio::time::sleep(Duration::from_millis(20)).await;
        task.wake.notify_one();
        assert!(waiter.await.unwrap(), "woken early");
    }
}
