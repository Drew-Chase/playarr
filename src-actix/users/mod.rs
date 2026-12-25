//! Users, roles and permissions.
//!
//! Everyone signs in with Plex. The Plex server owner (`plex.admin_user_id`)
//! can always do everything; everyone else gets a role (a preset or a custom
//! one) plus optional per-user grants and denials. Routes check permissions
//! with [`require`], and the [`audit`] middleware records every successful
//! change made under a permission.
//!
//! Access is cached per user and dropped whenever a user, role or the default
//! role changes, so checks don't hit the database on every request.

pub mod endpoints;
pub mod permissions;
pub mod preferences;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use actix_web::body::MessageBody;
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::middleware::Next;
use actix_web::{HttpMessage, HttpRequest, web};
use dashmap::DashMap;
use log::warn;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::config::SharedConfig;
use crate::db::Db;
use crate::http_error::{Error, Result};
use crate::plex::client::PlexClient;
pub use permissions::Permission;

/// How often a user's "last seen" time is written while they use Playarr.
const SEEN_EVERY: Duration = Duration::from_secs(300);
/// Audit entries kept; older ones are dropped.
const AUDIT_KEEP: i64 = 20_000;

/// What one user may do.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Access {
    pub user_id: i64,
    pub owner: bool,
    pub role_id: String,
    pub role_name: String,
    pub disabled: bool,
    pub permissions: BTreeSet<Permission>,
}

impl Access {
    fn owner(user_id: i64) -> Self {
        Self {
            user_id,
            owner: true,
            role_id: permissions::OWNER.to_string(),
            role_name: "Owner".to_string(),
            disabled: false,
            permissions: permissions::ALL.iter().copied().collect(),
        }
    }

    pub fn can(&self, permission: Permission) -> bool {
        self.owner || (!self.disabled && self.permissions.contains(&permission))
    }
}

/// What Plex tells us about a user, recorded when they sign in or on sync.
#[derive(Debug, Clone, Default)]
pub struct PlexUser {
    pub id: i64,
    pub uuid: Option<String>,
    pub title: String,
    pub username: Option<String>,
    pub email: Option<String>,
    pub thumb: Option<String>,
    /// owner, home, shared or guest; None keeps what is already recorded.
    pub kind: Option<&'static str>,
}

/// The users service, shared as `web::Data<Users>`.
#[derive(Clone)]
pub struct Users {
    pub(crate) db: Db,
    config: SharedConfig,
    cache: Arc<DashMap<i64, Arc<Access>>>,
    /// Counts invalidations, so access read before one is never cached after it.
    changes: Arc<AtomicU64>,
    seen: Arc<DashMap<i64, Instant>>,
    /// When the users list last synced with plex.tv.
    last_sync: Arc<std::sync::Mutex<Option<Instant>>>,
}

impl Users {
    pub fn new(db: Db, config: SharedConfig) -> Self {
        Self {
            db,
            config,
            cache: Arc::new(DashMap::new()),
            changes: Arc::default(),
            seen: Arc::new(DashMap::new()),
            last_sync: Arc::new(std::sync::Mutex::new(None)),
        }
    }

    /// Whether the users list is due a sync with plex.tv (every 15 minutes).
    /// Claims the sync, so concurrent requests don't all run one.
    pub fn sync_due(&self) -> bool {
        let Ok(mut last) = self.last_sync.lock() else { return false };
        if last.is_some_and(|t| t.elapsed() < std::time::Duration::from_secs(15 * 60)) {
            return false;
        }
        *last = Some(Instant::now());
        true
    }

    pub fn owner_id(&self) -> i64 {
        self.config
            .read()
            .map(|c| c.plex.admin_user_id)
            .unwrap_or(-1)
    }

    /// What `user_id` may do.
    pub async fn access(&self, user_id: i64) -> Result<Arc<Access>> {
        if user_id == self.owner_id() {
            return Ok(Arc::new(Access::owner(user_id)));
        }
        if let Some(cached) = self.cache.get(&user_id).map(|a| a.clone()) {
            return Ok(cached);
        }
        let changes = self.changes.load(Ordering::SeqCst);
        let access = Arc::new(self.db.read(move |c| load_access(c, user_id)).await?);
        // The entry stays locked while the count is checked, so an
        // invalidation after the check waits and then removes it.
        let entry = self.cache.entry(user_id);
        if self.changes.load(Ordering::SeqCst) == changes {
            entry.insert(access.clone());
        }
        Ok(access)
    }

    pub fn invalidate(&self, user_id: i64) {
        self.changes.fetch_add(1, Ordering::SeqCst);
        self.cache.remove(&user_id);
    }

    pub fn invalidate_all(&self) {
        self.changes.fetch_add(1, Ordering::SeqCst);
        self.cache.clear();
    }

    /// Record users, creating rows for new ones. `signed_in` also updates
    /// their last-seen time (a sync from Plex does not).
    pub async fn record(&self, users: Vec<PlexUser>, signed_in: bool) -> Result<usize> {
        let now = chrono::Utc::now().timestamp_millis();
        let ids: Vec<i64> = users.iter().map(|u| u.id).collect();
        let added = self
            .db
            .write(move |c| {
                let tx = c.transaction()?;
                let mut added = 0;
                for u in users {
                    let exists: bool = tx
                        .query_row("SELECT 1 FROM users WHERE id = ?1", [u.id], |_| Ok(true))
                        .optional()?
                        .unwrap_or(false);
                    if !exists {
                        added += 1;
                        // Plex's guest account starts as a Guest; everyone
                        // else gets the default role (NULL).
                        let role = (u.kind == Some("guest")).then_some(permissions::GUEST);
                        tx.execute(
                            "INSERT INTO users (id, uuid, title, username, email, thumb, kind, role_id, first_seen, last_seen)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                            params![
                                u.id,
                                u.uuid,
                                u.title,
                                u.username,
                                u.email,
                                u.thumb,
                                u.kind.unwrap_or("shared"),
                                role,
                                signed_in.then_some(now),
                                signed_in.then_some(now),
                            ],
                        )?;
                    } else {
                        tx.execute(
                            "UPDATE users SET
                                uuid = COALESCE(?2, uuid),
                                title = CASE WHEN ?3 = '' THEN title ELSE ?3 END,
                                username = COALESCE(?4, username),
                                email = COALESCE(?5, email),
                                thumb = COALESCE(?6, thumb),
                                kind = COALESCE(?7, kind),
                                first_seen = CASE WHEN ?8 IS NULL THEN first_seen ELSE COALESCE(first_seen, ?8) END,
                                last_seen = COALESCE(?8, last_seen)
                             WHERE id = ?1",
                            params![
                                u.id,
                                u.uuid,
                                u.title,
                                u.username,
                                u.email,
                                u.thumb,
                                u.kind,
                                signed_in.then_some(now),
                            ],
                        )?;
                    }
                }
                tx.commit()?;
                Ok(added)
            })
            .await?;
        for id in ids {
            self.invalidate(id);
            if signed_in {
                self.seen.insert(id, Instant::now());
            }
        }
        Ok(added)
    }

    /// Whether Playarr has a row for this user.
    pub async fn is_recorded(&self, user_id: i64) -> Result<bool> {
        self.db
            .read(move |c| {
                c.query_row("SELECT 1 FROM users WHERE id = ?1", [user_id], |_| Ok(()))
                    .optional()
                    .map(|r| r.is_some())
            })
            .await
    }

    /// The profile Playarr stored for a user (from their last sign-in or user
    /// sync), shaped like plex.tv's `/api/v2/user`. Used when plex.tv can't
    /// be reached, so a slow plex.tv doesn't sign people out.
    pub async fn profile(&self, user_id: i64) -> Result<Option<serde_json::Value>> {
        self.db
            .read(move |c| {
                c.query_row(
                    "SELECT uuid, title, username, email, thumb FROM users WHERE id = ?1",
                    [user_id],
                    |r| {
                        let text = |i: usize| r.get::<_, Option<String>>(i).map(Option::unwrap_or_default);
                        Ok(serde_json::json!({
                            "id": user_id,
                            "uuid": text(0)?,
                            "title": text(1)?,
                            "username": text(2)?,
                            "email": text(3)?,
                            "thumb": text(4)?,
                        }))
                    },
                )
                .optional()
            })
            .await
    }

    /// Note that a signed-in user is using Playarr. Writes at most every few
    /// minutes per user, in the background.
    pub fn touch(&self, user_id: i64) {
        let due = self
            .seen
            .get(&user_id)
            .is_none_or(|at| at.elapsed() >= SEEN_EVERY);
        if !due {
            return;
        }
        self.seen.insert(user_id, Instant::now());
        let db = self.db.clone();
        actix_web::rt::spawn(async move {
            let now = chrono::Utc::now().timestamp_millis();
            let _ = db
                .write(move |c| {
                    c.execute(
                        "UPDATE users SET last_seen = ?2 WHERE id = ?1",
                        params![user_id, now],
                    )
                })
                .await;
        });
    }

    /// Add an entry to the audit log.
    pub async fn log(&self, user_id: i64, action: String, target: String, detail: String) {
        let now = chrono::Utc::now().timestamp_millis();
        let result = self
            .db
            .write(move |c| {
                let title: String = c
                    .query_row("SELECT title FROM users WHERE id = ?1", [user_id], |r| {
                        r.get(0)
                    })
                    .optional()?
                    .unwrap_or_else(|| format!("User {user_id}"));
                c.execute(
                    "INSERT INTO audit_log (at, user_id, user_title, action, target, detail)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![now, user_id, title, action, target, detail],
                )?;
                let id = c.last_insert_rowid();
                if id % 500 == 0 {
                    c.execute("DELETE FROM audit_log WHERE id <= ?1", [id - AUDIT_KEEP])?;
                }
                Ok(())
            })
            .await;
        if let Err(e) = result {
            warn!("Could not write the audit log: {e}");
        }
    }
}

/// The role a user has when none is assigned.
pub(crate) fn default_role(c: &Connection) -> rusqlite::Result<String> {
    Ok(c.query_row(
        "SELECT value FROM settings WHERE key = 'default_role'",
        [],
        |r| r.get::<_, String>(0),
    )
    .optional()?
    .unwrap_or_else(|| permissions::DEFAULT_ROLE.to_string()))
}

/// A role's name and permissions, or None if no such role exists.
pub(crate) fn role(
    c: &Connection,
    id: &str,
) -> rusqlite::Result<Option<(String, BTreeSet<Permission>)>> {
    if let Some(p) = permissions::preset(id) {
        return Ok(Some((
            p.name.to_string(),
            p.permissions.iter().copied().collect(),
        )));
    }
    let Some(name) = c
        .query_row("SELECT name FROM roles WHERE id = ?1", [id], |r| {
            r.get::<_, String>(0)
        })
        .optional()?
    else {
        return Ok(None);
    };
    let mut stmt = c.prepare("SELECT permission FROM role_permissions WHERE role_id = ?1")?;
    let perms = stmt
        .query_map([id], |r| r.get::<_, String>(0))?
        .filter_map(|k| k.ok().and_then(|k| Permission::from_key(&k)))
        .collect();
    Ok(Some((name, perms)))
}

/// Per-user grants (true) and denials (false).
pub(crate) fn overrides(
    c: &Connection,
    user_id: i64,
) -> rusqlite::Result<BTreeMap<Permission, bool>> {
    let mut stmt =
        c.prepare("SELECT permission, allowed FROM user_permissions WHERE user_id = ?1")?;
    let rows = stmt
        .query_map([user_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))
        })?
        .filter_map(|row| {
            let (k, allowed) = row.ok()?;
            Some((Permission::from_key(&k)?, allowed))
        })
        .collect();
    Ok(rows)
}

fn load_access(c: &Connection, user_id: i64) -> rusqlite::Result<Access> {
    let row: Option<(Option<String>, bool)> = c
        .query_row(
            "SELECT role_id, disabled FROM users WHERE id = ?1",
            [user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (assigned, disabled) = row.unwrap_or((None, false));
    let fallback = default_role(c)?;
    let (role_id, (role_name, mut perms)) = match assigned.as_deref().map(|id| (id, role(c, id))) {
        Some((id, Ok(Some(found)))) if id != permissions::OWNER => (id.to_string(), found),
        _ => {
            let found = role(c, &fallback)?
                .or_else(|| role(c, permissions::DEFAULT_ROLE).ok().flatten())
                .unwrap_or_default();
            (fallback, found)
        }
    };
    for (p, allowed) in overrides(c, user_id)? {
        if allowed {
            perms.insert(p);
        } else {
            perms.remove(&p);
        }
    }
    Ok(Access {
        user_id,
        owner: false,
        role_id,
        role_name,
        disabled,
        permissions: perms,
    })
}

/// Record a sign-in. Fails with 403, before any cookie is issued, when the
/// owner has turned this user's access off.
pub async fn signed_in(req: &HttpRequest, user: PlexUser) -> Result<()> {
    let Some(users) = req.app_data::<web::Data<Users>>() else {
        return Ok(());
    };
    let id = user.id;
    if let Err(e) = users.record(vec![user], true).await {
        warn!("Could not record the sign-in of user {id}: {e}");
    }
    if users.access(id).await?.disabled {
        return Err(Error::Forbidden(DISABLED.to_string()));
    }
    Ok(())
}

pub const DISABLED: &str = "The server owner has turned off your access to Playarr";

/// Text field of a plex.tv user object, if present and not empty.
pub fn plex_text(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Marks a request as made under a permission, for the audit log.
#[derive(Clone, Copy)]
struct Audited {
    user_id: i64,
    permission: Permission,
    /// The handler wrote its own, more descriptive entry.
    logged: bool,
}

/// The signed-in user's access, or 401 when nobody is signed in.
pub async fn current(req: &HttpRequest) -> Result<Arc<Access>> {
    let (user_id, _) = PlexClient::user_from_request(req)
        .ok_or_else(|| Error::Unauthorized("Not signed in".to_string()))?;
    match req.app_data::<web::Data<Users>>() {
        Some(users) => users.access(user_id).await,
        None => {
            // Without the users service only the owner can be identified, so
            // everyone else is treated as having no permissions.
            let owner = req
                .app_data::<web::Data<SharedConfig>>()
                .and_then(|c| c.read().ok().map(|c| c.plex.admin_user_id));
            Ok(Arc::new(if owner == Some(user_id) {
                Access::owner(user_id)
            } else {
                Access {
                    user_id,
                    owner: false,
                    role_id: permissions::GUEST.to_string(),
                    role_name: "Guest".to_string(),
                    disabled: false,
                    permissions: BTreeSet::new(),
                }
            }))
        }
    }
}

/// Fail with 403 unless the signed-in user has `permission`.
pub async fn require(req: &HttpRequest, permission: Permission) -> Result<Arc<Access>> {
    let access = current(req).await?;
    if !access.can(permission) {
        return Err(Error::Forbidden(format!(
            "You don't have permission to do this ({})",
            permission.label().to_lowercase()
        )));
    }
    req.extensions_mut().insert(Audited {
        user_id: access.user_id,
        permission,
        logged: false,
    });
    Ok(access)
}

/// Tell the audit middleware that the handler logged this request itself.
pub fn mark_logged(req: &HttpRequest) {
    let mut ext = req.extensions_mut();
    if let Some(a) = ext.get_mut::<Audited>() {
        a.logged = true;
    }
}

/// Middleware for `/api`: records every successful change made under a
/// permission (anything but GET) in the audit log.
pub async fn audit(
    req: ServiceRequest,
    next: Next<impl MessageBody>,
) -> std::result::Result<ServiceResponse<impl MessageBody>, actix_web::Error> {
    let method = req.method().clone();
    let path = req.path().to_string();
    let res = next.call(req).await?;
    if method == actix_web::http::Method::GET || !res.status().is_success() {
        return Ok(res);
    }
    let audited = res.request().extensions().get::<Audited>().copied();
    if let Some(a) = audited.filter(|a| !a.logged)
        && let Some(users) = res.request().app_data::<web::Data<Users>>()
    {
        let users = users.get_ref().clone();
        actix_web::rt::spawn(async move {
            users
                .log(
                    a.user_id,
                    a.permission.label().to_string(),
                    format!("{method} {path}"),
                    a.permission.key().to_string(),
                )
                .await;
        });
    }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::models::AppConfig;
    use std::sync::RwLock;

    fn service() -> Users {
        let mut config = AppConfig::default();
        config.plex.admin_user_id = 1;
        Users::new(Db::open_temporary().unwrap(), Arc::new(RwLock::new(config)))
    }

    fn user(id: i64, kind: Option<&'static str>) -> PlexUser {
        PlexUser {
            id,
            title: format!("User {id}"),
            kind,
            ..Default::default()
        }
    }

    #[actix_web::test]
    async fn owner_can_do_everything_and_new_users_get_the_default_role() {
        let users = service();
        let owner = users.access(1).await.unwrap();
        assert!(owner.owner && permissions::ALL.iter().all(|p| owner.can(*p)));

        users
            .record(vec![user(2, None), user(3, Some("guest"))], true)
            .await
            .unwrap();
        let member = users.access(2).await.unwrap();
        assert_eq!(member.role_id, "user");
        assert!(member.can(Permission::ArrRequest));
        assert!(!member.can(Permission::ArrManage));
        let guest = users.access(3).await.unwrap();
        assert_eq!(guest.role_id, "guest");
        assert!(guest.permissions.is_empty());

        // Someone Playarr has never seen still gets the default role.
        assert_eq!(users.access(99).await.unwrap().role_id, "user");
    }

    #[actix_web::test]
    async fn overrides_and_disabling_change_access() {
        let users = service();
        users.record(vec![user(2, None)], true).await.unwrap();
        users
            .db
            .write(|c| {
                c.execute(
                    "INSERT INTO user_permissions VALUES (2, 'arr.manage', 1), (2, 'arr.request', 0)",
                    [],
                )
            })
            .await
            .unwrap();
        users.invalidate(2);
        let a = users.access(2).await.unwrap();
        assert!(a.can(Permission::ArrManage) && !a.can(Permission::ArrRequest));

        users
            .db
            .write(|c| c.execute("UPDATE users SET disabled = 1 WHERE id = 2", []))
            .await
            .unwrap();
        users.invalidate(2);
        assert!(!users.access(2).await.unwrap().can(Permission::ArrManage));
    }

    #[actix_web::test]
    async fn recording_again_keeps_role_and_first_seen() {
        let users = service();
        users
            .record(vec![user(2, Some("guest"))], true)
            .await
            .unwrap();
        users
            .db
            .write(|c| c.execute("UPDATE users SET role_id = 'manager' WHERE id = 2", []))
            .await
            .unwrap();
        let added = users
            .record(vec![user(2, Some("home"))], false)
            .await
            .unwrap();
        assert_eq!(added, 0);
        let (role, kind, first): (String, String, Option<i64>) = users
            .db
            .read(|c| {
                c.query_row(
                    "SELECT role_id, kind, first_seen FROM users WHERE id = 2",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
            })
            .await
            .unwrap();
        assert_eq!((role.as_str(), kind.as_str()), ("manager", "home"));
        assert!(first.is_some());
    }
}
