//! Push notifications to the phone and TV apps.
//!
//! A self-hosted server can't hold Firebase or APNs keys for an app it didn't
//! build, so pushes go through Expo's push service, which the apps register
//! with: each app sends its Expo push token for its own device
//! (`PUT /api/push/token`), and Playarr posts messages to Expo.
//!
//! - this file: the categories people choose from, who gets what, and
//!   turning `notifications::Event`s into pushes for the right people (not the
//!   admin's Discord and other targets)
//! - `expo`: the queue to Expo, its tickets and receipts; dead tokens are dropped
//! - `media`: notices new episodes of shows people watch and watchlist titles
//!   arriving in Plex
//! - `endpoints`: `/api/push`
//!
//! Tokens live in `push_tokens`, one per device (signing a device out removes
//! it), preferences in `push_preferences`, and what each person was told in
//! `push_sent`, so nothing is sent twice.

pub mod endpoints;
mod expo;
pub mod media;

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use log::debug;
use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use crate::db::Db;
use crate::http_error::Result;
use crate::notifications::{Event, Kind};
use crate::users::{Permission, Users};

pub use expo::EXPO_URL;

/// Longest title and body sent; Expo and the phones cut longer ones anyway.
const TITLE_MAX: usize = 80;
const BODY_MAX: usize = 180;
/// How long what was sent is remembered.
const SENT_KEEP_DAYS: i64 = 90;

/// A kind of push people can turn on or off. The keys are stable: they are
/// stored, and the apps use them as Android notification channels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Category {
    NewEpisodes,
    NewReleases,
    NewMovies,
    Requests,
    RequestsPending,
    Downloads,
    Health,
    Updates,
}

impl Category {
    pub const ALL: &'static [Category] = &[
        Category::NewEpisodes,
        Category::NewReleases,
        Category::NewMovies,
        Category::Requests,
        Category::RequestsPending,
        Category::Downloads,
        Category::Health,
        Category::Updates,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Category::NewEpisodes => "new_episodes",
            Category::NewReleases => "new_releases",
            Category::NewMovies => "new_movies",
            Category::Requests => "requests",
            Category::RequestsPending => "requests_pending",
            Category::Downloads => "downloads",
            Category::Health => "health",
            Category::Updates => "updates",
        }
    }

    pub fn from_key(key: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|c| c.key() == key)
    }

    pub fn label(self) -> &'static str {
        match self {
            Category::NewEpisodes => "New episodes",
            Category::NewReleases => "Watchlist arrivals",
            Category::NewMovies => "Every new movie",
            Category::Requests => "Your requests",
            Category::RequestsPending => "Requests to approve",
            Category::Downloads => "Downloads",
            Category::Health => "Server health",
            Category::Updates => "Updates",
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Category::NewEpisodes => {
                "A new episode of a show you have been watching or have on your watchlist"
            }
            Category::NewReleases => "A movie or show on your watchlist is ready to watch",
            Category::NewMovies => "Any movie added to the libraries",
            Category::Requests => "Your request was approved, denied or is ready to watch",
            Category::RequestsPending => "Someone asked for a title that waits for approval",
            Category::Downloads => "A download finished or failed",
            Category::Health => {
                "A service can't be reached, or Playarr's machine runs short of space or memory"
            }
            Category::Updates => "A new version of Playarr or Plex Media Server",
        }
    }

    pub fn default_on(self) -> bool {
        self != Category::NewMovies
    }

    /// What someone needs to get this kind at all.
    pub fn permission(self) -> Option<Permission> {
        match self {
            Category::RequestsPending => Some(Permission::RequestsManage),
            Category::Downloads => Some(Permission::DownloadsManage),
            Category::Health => Some(Permission::DashboardView),
            Category::Updates => Some(Permission::SettingsManage),
            _ => None,
        }
    }

    fn bit(self) -> u32 {
        1 << (self as u32)
    }

    /// The category an event is pushed in, if any.
    fn of(kind: Kind) -> Option<Self> {
        use Kind::*;
        match kind {
            RequestCreated => Some(Category::RequestsPending),
            RequestApproved | RequestDenied | RequestAvailable => Some(Category::Requests),
            DownloadCompleted | DownloadFailed => Some(Category::Downloads),
            ServiceDown | ServiceUp | HostAlert | HostResolved => Some(Category::Health),
            UpdateAvailable | PlexUpdateAvailable => Some(Category::Updates),
            _ => None,
        }
    }
}

/// Categories that someone with a registered app has on, as bits. Lets the
/// watchers in `notifications::watch` poll only when someone listens.
#[cfg(not(test))]
static WANTED: AtomicU32 = AtomicU32::new(0);

// Tests run side by side, each on its own thread with its own database.
#[cfg(test)]
thread_local! {
    static WANTED: AtomicU32 = const { AtomicU32::new(0) };
}

fn wanted_bits() -> u32 {
    #[cfg(not(test))]
    return WANTED.load(Ordering::Relaxed);
    #[cfg(test)]
    return WANTED.with(|w| w.load(Ordering::Relaxed));
}

fn set_wanted_bits(bits: u32) {
    #[cfg(not(test))]
    WANTED.store(bits, Ordering::Relaxed);
    #[cfg(test)]
    WANTED.with(|w| w.store(bits, Ordering::Relaxed));
}

/// Whether anyone's app wants to hear of this kind of event.
pub fn wants(kind: Kind) -> bool {
    Category::of(kind).is_some_and(wants_category)
}

pub fn wants_category(category: Category) -> bool {
    wanted_bits() & category.bit() != 0
}

static INBOX: OnceLock<mpsc::UnboundedSender<Event>> = OnceLock::new();

/// Called by `notifications::emit` for every event. Returns at once.
pub fn forward(event: &Event) {
    if Category::of(event.kind).is_some()
        && let Some(inbox) = INBOX.get()
    {
        let _ = inbox.send(event.clone());
    }
}

/// One push, before it is addressed.
#[derive(Clone, Debug)]
pub struct Message {
    pub category: Option<Category>,
    pub title: String,
    pub body: String,
    /// A `playarr://` link the app opens when the push is tapped.
    pub url: Option<String>,
}

impl Message {
    pub fn new(category: Category, title: impl Into<String>, body: impl Into<String>) -> Self {
        Self {
            category: Some(category),
            title: title.into(),
            body: body.into(),
            url: None,
        }
    }

    pub fn url(mut self, url: impl Into<String>) -> Self {
        self.url = Some(url.into());
        self
    }

    /// What Expo gets, for one device.
    fn expo(&self, token: &str) -> Value {
        let mut data = json!({});
        if let Some(url) = &self.url {
            data["url"] = json!(url);
        }
        data["category"] = json!(self.category.map_or("test", Category::key));
        let mut m = json!({
            "to": token,
            "title": cut(&self.title, TITLE_MAX),
            "body": cut(&self.body, BODY_MAX),
            "data": data,
            "sound": "default",
        });
        if let Some(c) = self.category {
            m["channelId"] = json!(c.key());
        }
        m
    }
}

fn cut(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max - 1).collect();
    out.push('…');
    out
}

/// Who a push is for.
#[derive(Clone, Debug)]
pub enum To {
    User(i64),
    Users(Vec<i64>),
    /// Everyone whose app is registered.
    Everyone,
    /// Everyone but one, such as the person who did it.
    AllBut(i64),
}

/// The push service, shared as `web::Data<Push>`.
#[derive(Clone)]
pub struct Push {
    db: Db,
    users: Users,
    queue: mpsc::UnboundedSender<expo::Outgoing>,
    sender: Arc<Mutex<Option<expo::Sender>>>,
}

impl Push {
    pub fn new(db: Db, users: Users) -> Self {
        Self::with_expo(db, users, EXPO_URL)
    }

    /// With another address for Expo's push service, for tests.
    pub fn with_expo(db: Db, users: Users, url: &str) -> Self {
        let (queue, inbox) = mpsc::unbounded_channel();
        let sender = expo::Sender::new(db.clone(), users.clone(), url, inbox);
        Self {
            db,
            users,
            queue,
            sender: Arc::new(Mutex::new(Some(sender))),
        }
    }

    pub(crate) fn db(&self) -> &Db {
        &self.db
    }

    pub(crate) fn owner_id(&self) -> i64 {
        self.users.owner_id()
    }

    /// Work out again who wants what, after roles, profiles or accounts
    /// changed outside `/api/push`.
    pub(crate) async fn refresh(&self) -> Result<()> {
        refresh_wanted(&self.db, &self.users).await
    }

    /// Deliver pushes and turn events into them, for as long as the server
    /// runs.
    pub async fn run(self) {
        if let Err(e) = refresh_wanted(&self.db, &self.users).await {
            debug!("Couldn't read who wants pushes: {e}");
        }
        if let Some(sender) = self.sender.lock().ok().and_then(|mut s| s.take()) {
            actix_web::rt::spawn(sender.run());
        }
        let (send, mut events) = mpsc::unbounded_channel();
        if INBOX.set(send).is_err() {
            return;
        }
        while let Some(event) = events.recv().await {
            if let Err(e) = self.handle(&event).await {
                debug!("Couldn't push {}: {e}", event.kind.key());
            }
        }
    }

    /// Start sending what is queued. For tests, which don't call `run`.
    #[cfg(test)]
    pub fn start_sender(&self) {
        if let Some(sender) = self.sender.lock().ok().and_then(|mut s| s.take()) {
            actix_web::rt::spawn(sender.run());
        }
    }

    /* Tokens and preferences ─────────────────────────────────────────────── */

    /// Register (or replace) the push token of a device. A token another
    /// device had moves to this one: it is the same install signed in again.
    pub async fn register(&self, device_id: &str, token: &str, platform: &str) -> Result<()> {
        let (device, token, platform) = (
            device_id.to_string(),
            token.to_string(),
            platform.to_string(),
        );
        let now = chrono::Utc::now().timestamp_millis();
        self.db
            .write(move |c| {
                let tx = c.transaction()?;
                tx.execute(
                    "DELETE FROM push_tokens WHERE token = ?1 AND device_id <> ?2",
                    (&token, &device),
                )?;
                tx.execute(
                    "INSERT INTO push_tokens (device_id, token, platform, updated_at) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT (device_id) DO UPDATE SET token = ?2, platform = ?3, updated_at = ?4",
                    (&device, &token, &platform, now),
                )?;
                tx.commit()
            })
            .await?;
        refresh_wanted(&self.db, &self.users).await
    }

    /// Forget a device's push token. Returns whether it had one.
    pub async fn unregister(&self, device_id: &str) -> Result<bool> {
        let device = device_id.to_string();
        let removed = self
            .db
            .write(move |c| c.execute("DELETE FROM push_tokens WHERE device_id = ?1", [device]))
            .await?;
        refresh_wanted(&self.db, &self.users).await?;
        Ok(removed > 0)
    }

    /// Each category's setting for a user, defaults filled in.
    pub async fn preferences(&self, user_id: i64) -> Result<BTreeMap<Category, bool>> {
        let stored: Vec<(String, bool)> = self
            .db
            .read(move |c| {
                c.prepare("SELECT category, enabled FROM push_preferences WHERE user_id = ?1")?
                    .query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect()
            })
            .await?;
        let mut out: BTreeMap<Category, bool> =
            Category::ALL.iter().map(|c| (*c, c.default_on())).collect();
        for (key, on) in stored {
            if let Some(c) = Category::from_key(&key) {
                out.insert(c, on);
            }
        }
        Ok(out)
    }

    pub async fn save_preferences(
        &self,
        user_id: i64,
        changes: Vec<(Category, bool)>,
    ) -> Result<()> {
        self.db
            .write(move |c| {
                let tx = c.transaction()?;
                for (category, on) in changes {
                    tx.execute(
                        "INSERT INTO push_preferences (user_id, category, enabled) VALUES (?1, ?2, ?3)
                         ON CONFLICT (user_id, category) DO UPDATE SET enabled = ?3",
                        (user_id, category.key(), on),
                    )?;
                }
                tx.commit()
            })
            .await?;
        refresh_wanted(&self.db, &self.users).await
    }

    /// Whether a user may get this category at all.
    pub async fn allowed(&self, user_id: i64, category: Category) -> bool {
        match category.permission() {
            None => true,
            Some(p) => self.users.access(user_id).await.is_ok_and(|a| a.can(p)),
        }
    }

    /// Whether a user is the Home's shared guest account, which gets no push.
    pub async fn is_guest(&self, user_id: i64) -> Result<bool> {
        self.db
            .read(move |c| {
                c.query_row(
                    "SELECT EXISTS (SELECT 1 FROM users WHERE id = ?1 AND kind = 'guest')",
                    [user_id],
                    |r| r.get(0),
                )
            })
            .await
    }

    /* Sending ───────────────────────────────────────────────────────────── */

    /// The registered tokens, by user, guests left out.
    async fn tokens(&self) -> Result<HashMap<i64, Vec<String>>> {
        let rows: Vec<(i64, String)> = self
            .db
            .read(|c| {
                c.prepare(
                    "SELECT d.user_id, p.token FROM push_tokens p
                     JOIN devices d ON d.id = p.device_id
                     LEFT JOIN users u ON u.id = d.user_id
                     WHERE COALESCE(u.kind, '') <> 'guest' AND COALESCE(u.disabled, 0) = 0",
                )?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
            })
            .await?;
        let mut out: HashMap<i64, Vec<String>> = HashMap::new();
        for (user, token) in rows {
            out.entry(user).or_default().push(token);
        }
        Ok(out)
    }

    /// The users a push in `category` reaches: registered, allowed and with
    /// the category on.
    pub async fn recipients(&self, category: Category, to: &To) -> Result<Vec<i64>> {
        let tokens = self.tokens().await?;
        let mut users: Vec<i64> = match to {
            To::User(id) => vec![*id],
            To::Users(ids) => ids.clone(),
            To::Everyone => tokens.keys().copied().collect(),
            To::AllBut(id) => tokens.keys().copied().filter(|u| u != id).collect(),
        };
        users.sort_unstable();
        users.dedup();
        users.retain(|u| tokens.contains_key(u));
        let mut out = Vec::with_capacity(users.len());
        for user in users {
            if self.allowed(user, category).await
                && self
                    .preferences(user)
                    .await?
                    .get(&category)
                    .copied()
                    .unwrap_or(false)
            {
                out.push(user);
            }
        }
        Ok(out)
    }

    /// Of `keys`, the ones a user wasn't told about yet, now recorded as told.
    pub async fn fresh(&self, user_id: i64, keys: Vec<String>) -> Result<Vec<String>> {
        if keys.is_empty() {
            return Ok(keys);
        }
        let now = chrono::Utc::now().timestamp();
        self.db
            .write(move |c| {
                let tx = c.transaction()?;
                let mut out = Vec::new();
                for key in keys {
                    let added = tx.execute(
                        "INSERT OR IGNORE INTO push_sent (user_id, key, sent_at) VALUES (?1, ?2, ?3)",
                        (user_id, &key, now),
                    )?;
                    if added > 0 {
                        out.push(key);
                    }
                }
                tx.commit()?;
                Ok(out)
            })
            .await
    }

    /// Queue a push to every registered device of these users. Returns how
    /// many devices it goes to.
    pub async fn deliver(&self, users: &[i64], message: &Message) -> Result<usize> {
        if users.is_empty() {
            return Ok(0);
        }
        let tokens = self.tokens().await?;
        let mut count = 0;
        for token in users.iter().filter_map(|u| tokens.get(u)).flatten() {
            let _ = self.queue.send(expo::Outgoing {
                token: token.clone(),
                message: message.expo(token),
            });
            count += 1;
        }
        Ok(count)
    }

    /// Push to whoever of `to` wants this category. With `once`, each person
    /// gets it at most once ever.
    pub async fn send(&self, to: To, message: Message, once: Option<String>) -> Result<usize> {
        let Some(category) = message.category else {
            return Ok(0);
        };
        let mut users = self.recipients(category, &to).await?;
        if let Some(key) = once {
            let mut first = Vec::with_capacity(users.len());
            for user in users {
                if !self.fresh(user, vec![key.clone()]).await?.is_empty() {
                    first.push(user);
                }
            }
            users = first;
        }
        self.deliver(&users, &message).await
    }

    /// A test push to every device of one user, whatever their settings.
    pub async fn test(&self, user_id: i64) -> Result<usize> {
        let message = Message {
            category: None,
            title: "Playarr".into(),
            body: "Push notifications work on this device".into(),
            url: None,
        };
        self.deliver(&[user_id], &message).await
    }

    /// Forget what was sent long ago.
    pub async fn prune(&self) -> Result<()> {
        let before = chrono::Utc::now().timestamp() - SENT_KEEP_DAYS * 86_400;
        self.db
            .write(move |c| c.execute("DELETE FROM push_sent WHERE sent_at < ?1", [before]))
            .await?;
        Ok(())
    }

    /* Events ────────────────────────────────────────────────────────────── */

    /// Push an event from `notifications` to the people it concerns.
    pub async fn handle(&self, event: &Event) -> Result<usize> {
        let Some(category) = Category::of(event.kind) else {
            return Ok(0);
        };
        if !wants_category(category) {
            return Ok(0);
        }
        let Some((to, message, once)) = plan(event, category) else {
            return Ok(0);
        };
        self.send(to, message, once).await
    }
}

fn int(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// "Dune (2021)" from a request event's data.
fn label(data: &Value) -> String {
    let title = data["title"].as_str().unwrap_or("A title");
    match data["year"].as_i64() {
        Some(year) => format!("{title} ({year})"),
        None => title.to_string(),
    }
}

/// Who gets an event, as what, and whether only once.
fn plan(event: &Event, category: Category) -> Option<(To, Message, Option<String>)> {
    let data = &event.data;
    let requester = int(&data["user_id"]);
    let message = |title: String, body: String| Message::new(category, title, body);
    Some(match event.kind {
        Kind::RequestCreated => {
            // Titles added at once need nobody's approval
            if data["status"].as_str() != Some("pending") {
                return None;
            }
            let to = requester.map_or(To::Everyone, To::AllBut);
            let body = format!(
                "{} asked for {}",
                data["requested_by"].as_str().unwrap_or("Someone"),
                label(data)
            );
            let once = data["id"]
                .as_i64()
                .map(|id| format!("request:{id}:pending"));
            (
                to,
                message("New request".into(), body).url("playarr://requests"),
                once,
            )
        }
        Kind::RequestApproved | Kind::RequestDenied => {
            let user = requester?;
            // Nobody needs to hear that they approved their own request
            if int(&data["decided_by_id"]) == Some(user) {
                return None;
            }
            let (title, mut body) = if event.kind == Kind::RequestApproved {
                ("Request approved", format!("{} is on its way", label(data)))
            } else {
                ("Request denied", label(data))
            };
            if let Some(reason) = data["reason"].as_str().filter(|r| !r.is_empty()) {
                body.push_str(&format!(": {reason}"));
            }
            let once = data["id"]
                .as_i64()
                .map(|id| format!("request:{id}:{}", event.kind.key()));
            (
                To::User(user),
                message(title.into(), body).url("playarr://requests"),
                once,
            )
        }
        Kind::RequestAvailable => {
            let user = requester?;
            let url = match data["rating_key"].as_str() {
                Some(key) => format!("playarr://item/{key}"),
                None => "playarr://requests".into(),
            };
            // The same key as a watchlist arrival, so it isn't told twice
            let once = Some(format!(
                "available:{}:{}",
                data["media_type"].as_str().unwrap_or("movie"),
                data["tmdb_id"]
            ));
            (
                To::User(user),
                message(
                    format!("{} is ready to watch", label(data)),
                    "The title you asked for is on Plex".into(),
                )
                .url(url),
                once,
            )
        }
        Kind::DownloadCompleted | Kind::DownloadFailed => {
            let client = data["client"].as_str().unwrap_or_default();
            let title = if event.kind == Kind::DownloadCompleted {
                "Download finished"
            } else {
                "Download failed"
            };
            let url = if client == "Playarr" {
                "playarr://status/downloader"
            } else {
                "playarr://status/queue"
            };
            let body = data["name"].as_str().unwrap_or(&event.message).to_string();
            (To::Everyone, message(title.into(), body).url(url), None)
        }
        Kind::ServiceDown | Kind::ServiceUp | Kind::HostAlert | Kind::HostResolved => (
            To::Everyone,
            message(event.title.clone(), event.message.clone()).url("playarr://server"),
            None,
        ),
        Kind::UpdateAvailable | Kind::PlexUpdateAvailable => {
            let once = data["version"]
                .as_str()
                .map(|v| format!("{}:{v}", event.kind.key()));
            (
                To::Everyone,
                message(event.title.clone(), event.message.clone()).url("playarr://status/updates"),
                once,
            )
        }
        _ => return None,
    })
}

/// Work out again which categories someone with an app has on and may get.
/// Admin categories count only for people with their permission, so a
/// member's app doesn't keep the download and update watchers polling.
pub(crate) async fn refresh_wanted(db: &Db, users: &Users) -> Result<()> {
    let rows: Vec<(i64, Option<String>, Option<bool>)> = db
        .read(|c| {
            c.prepare(
                "SELECT DISTINCT d.user_id, p.category, p.enabled FROM push_tokens t
                 JOIN devices d ON d.id = t.device_id
                 LEFT JOIN users u ON u.id = d.user_id
                 LEFT JOIN push_preferences p ON p.user_id = d.user_id
                 WHERE COALESCE(u.kind, '') <> 'guest' AND COALESCE(u.disabled, 0) = 0",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect()
        })
        .await?;
    let mut by_user: HashMap<i64, HashMap<String, bool>> = HashMap::new();
    for (user, category, enabled) in rows {
        let prefs = by_user.entry(user).or_default();
        if let (Some(c), Some(on)) = (category, enabled) {
            prefs.insert(c, on);
        }
    }
    let mut bits = 0;
    for (user, prefs) in by_user {
        let access = users.access(user).await.ok();
        for c in Category::ALL {
            if !prefs.get(c.key()).copied().unwrap_or(c.default_on()) {
                continue;
            }
            if let Some(p) = c.permission()
                && !access.as_ref().is_some_and(|a| a.can(p))
            {
                continue;
            }
            bits |= c.bit();
        }
    }
    set_wanted_bits(bits);
    Ok(())
}

/// How a category looks to the app.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInfo {
    pub key: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub enabled: bool,
    pub default: bool,
}

#[cfg(test)]
mod tests;
