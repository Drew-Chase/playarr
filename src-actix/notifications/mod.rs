//! Notifications: tells people and other programs what happens, through
//! Discord, Slack, Telegram, ntfy, Gotify, email or a webhook.
//!
//! - this file: the events, and sending each to the targets that want it
//! - `targets`: what each service expects
//! - `watch`: notices what nobody else reports (new media, playback, other
//!   download clients, updates)
//! - `endpoints`: `/api/notifications`

pub mod endpoints;
pub mod targets;
pub mod watch;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use log::{debug, warn};
use serde::Serialize;
use serde_json::Value;
use tokio::sync::{Semaphore, mpsc};

use crate::config::SharedConfig;
use crate::config::models::NotificationTarget;

/// How long to wait before each new attempt when a service can't be reached.
const RETRIES: [Duration; 2] = [Duration::from_secs(5), Duration::from_secs(60)];
/// Messages on their way at once.
const PARALLEL: usize = 4;

macro_rules! events {
    ($($name:ident => $key:literal, $group:literal, $label:literal;)*) => {
        /// What can be told.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        pub enum Kind { $($name,)* Test }

        impl Kind {
            pub const ALL: &'static [Kind] = &[$(Kind::$name,)*];

            /// As written in the settings and in webhooks.
            pub fn key(self) -> &'static str {
                match self { $(Kind::$name => $key,)* Kind::Test => "test" }
            }

            fn group(self) -> &'static str {
                match self { $(Kind::$name => $group,)* Kind::Test => "" }
            }

            fn label(self) -> &'static str {
                match self { $(Kind::$name => $label,)* Kind::Test => "Test" }
            }
        }
    };
}

events! {
    MediaAdded => "media.added", "Library", "Media added";
    PlaybackStarted => "playback.started", "Playback", "Started";
    PlaybackStopped => "playback.stopped", "Playback", "Stopped";
    RequestCreated => "request.created", "Requests", "Created";
    RequestApproved => "request.approved", "Requests", "Approved";
    RequestDenied => "request.denied", "Requests", "Denied";
    RequestAvailable => "request.available", "Requests", "Available";
    DownloadGrabbed => "download.grabbed", "Downloads", "Grabbed";
    DownloadCompleted => "download.completed", "Downloads", "Completed";
    DownloadFailed => "download.failed", "Downloads", "Failed";
    ServiceDown => "service.down", "Services", "Can't be reached";
    ServiceUp => "service.up", "Services", "Reachable again";
    HostAlert => "host.alert", "Playarr's machine", "Runs short of something";
    HostResolved => "host.resolved", "Playarr's machine", "Back to normal";
    UpdateAvailable => "update.available", "Updates", "Playarr";
    PlexUpdateAvailable => "update.plex", "Updates", "Plex Media Server";
    DevicePaired => "device.paired", "Devices", "A TV or app was paired";
}

/// How good the news is; services with colours or priorities show it.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Info,
    Good,
    Bad,
}

#[derive(Clone, Debug)]
pub struct Event {
    pub kind: Kind,
    pub title: String,
    pub message: String,
    pub level: Level,
    /// A public picture, such as a poster on TMDB.
    pub image: Option<String>,
    /// A public page about it.
    pub link: Option<String>,
    /// Unix time.
    pub at: i64,
    /// The facts in a form programs can read, for webhooks.
    pub data: Value,
}

impl Event {
    pub fn new(kind: Kind, title: impl Into<String>, message: impl Into<String>) -> Self {
        use Kind::*;
        Self {
            kind,
            title: title.into(),
            message: message.into(),
            level: match kind {
                RequestDenied | DownloadFailed | ServiceDown | HostAlert => Level::Bad,
                MediaAdded | RequestApproved | RequestAvailable | DownloadCompleted | ServiceUp
                | HostResolved => Level::Good,
                _ => Level::Info,
            },
            image: None,
            link: None,
            at: chrono::Utc::now().timestamp(),
            data: Value::Null,
        }
    }

    pub fn data(mut self, data: Value) -> Self {
        self.data = data;
        self
    }

    /// `path` is a TMDB poster such as `/abc.jpg`.
    pub fn poster(mut self, path: Option<&str>) -> Self {
        self.image = path.map(|p| format!("https://image.tmdb.org/t/p/w300{p}"));
        self
    }

    pub fn link(mut self, url: Option<&str>) -> Self {
        self.link = url.map(str::to_string);
        self
    }
}

static BUS: OnceLock<mpsc::UnboundedSender<Event>> = OnceLock::new();

/// What tests sent: there is no bus in them.
#[cfg(test)]
pub static SENT: Mutex<Vec<Event>> = Mutex::new(Vec::new());

/// Tell everyone who wants to know. Returns at once; does nothing before the
/// server runs.
pub fn emit(event: Event) {
    #[cfg(test)]
    if let Ok(mut sent) = SENT.lock() {
        sent.push(event.clone());
    }
    // The people it concerns, on their phones
    crate::push::forward(&event);
    if let Some(bus) = BUS.get() {
        let _ = bus.send(event);
    }
}

/// How the last message to a target went.
#[derive(Clone, Debug, Serialize)]
pub struct Delivery {
    event: &'static str,
    at: i64,
    error: Option<String>,
}

/// The notifications service, shared as `web::Data<Notifications>`.
#[derive(Clone)]
pub struct Notifications {
    config: SharedConfig,
    http: reqwest::Client,
    last: Arc<Mutex<HashMap<String, Delivery>>>,
}

impl Notifications {
    pub fn new(config: SharedConfig) -> Self {
        Self {
            config,
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                // A redirect could carry a token somewhere else.
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("playarr")
                .build()
                .unwrap_or_default(),
            last: Arc::default(),
        }
    }

    fn targets(&self) -> Vec<NotificationTarget> {
        self.config
            .read()
            .map(|c| c.notifications.clone())
            .unwrap_or_default()
    }

    /// Whether anyone wants to hear about one of these, through a target or
    /// a push to their phone.
    fn wanted(&self, kinds: &[Kind]) -> bool {
        kinds.iter().any(|k| crate::push::wants(*k))
            || self.config.read().is_ok_and(|c| {
            c.notifications
                .iter()
                .any(|t| t.enabled && kinds.iter().any(|k| t.events.iter().any(|e| e == k.key())))
        })
    }

    /// Deliver events for as long as the server runs.
    pub async fn run(self) {
        let (send, mut events) = mpsc::unbounded_channel();
        if BUS.set(send).is_err() {
            return;
        }
        let slots = Arc::new(Semaphore::new(PARALLEL));
        while let Some(event) = events.recv().await {
            let event = Arc::new(event);
            for target in self.targets() {
                if !target.enabled || !target.events.iter().any(|e| e == event.kind.key()) {
                    continue;
                }
                let (this, event, slots) = (self.clone(), event.clone(), slots.clone());
                actix_web::rt::spawn(async move {
                    for wait in RETRIES.into_iter().map(Some).chain([None]) {
                        let again = {
                            let _slot = slots.acquire().await;
                            this.deliver(&target, &event).await
                        };
                        match (again, wait) {
                            (true, Some(wait)) => tokio::time::sleep(wait).await,
                            _ => break,
                        }
                    }
                });
            }
        }
    }

    /// Send one message and note how it went. Returns whether trying again
    /// later may help.
    async fn deliver(&self, target: &NotificationTarget, event: &Event) -> bool {
        let result = targets::send(&self.http, target, event).await;
        match &result {
            Ok(()) => debug!("Told {} about {}", target.name, event.kind.key()),
            Err(e) => warn!("Couldn't notify {}: {}", target.name, e.message),
        }
        if let Ok(mut last) = self.last.lock() {
            last.insert(
                target.id.clone(),
                Delivery {
                    event: event.kind.key(),
                    at: chrono::Utc::now().timestamp(),
                    error: result.as_ref().err().map(|e| e.message.clone()),
                },
            );
        }
        result.is_err_and(|e| e.temporary)
    }
}
