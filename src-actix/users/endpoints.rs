//! `/api/users`: the users list, roles editor and audit log. Every route needs
//! the `users.manage` permission.

use std::collections::{BTreeMap, BTreeSet};

use actix_web::{HttpRequest, Responder, delete, get, post, put, web};
use log::{info, warn};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::permissions::{self, ALL, Permission};
use super::{Access, PlexUser, Users, mark_logged, plex_text, require};
use crate::http_error::{Error, Result};
use crate::plex::client::PlexClient;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UserRow {
    id: i64,
    title: String,
    username: Option<String>,
    email: Option<String>,
    thumb: Option<String>,
    kind: String,
    /// The role assigned to the user; None means the default role.
    assigned_role_id: Option<String>,
    /// The role in effect.
    role_id: String,
    role_name: String,
    disabled: bool,
    first_seen: Option<i64>,
    last_seen: Option<i64>,
    overrides: BTreeMap<Permission, bool>,
    permissions: BTreeSet<Permission>,
}

/// Everyone Playarr knows about, the owner first, then by most recently seen.
#[get("")]
async fn list_users(
    req: HttpRequest,
    users: web::Data<Users>,
    plex: Option<web::Data<PlexClient>>,
) -> Result<impl Responder> {
    require(&req, Permission::UsersManage).await?;
    // Keep the list in step with who the server is shared with. Tests never
    // reach plex.tv.
    if !cfg!(test)
        && let Some(plex) = plex
        && users.sync_due()
        && let Err(e) = run_sync(&users, &plex).await
    {
        warn!("Automatic user sync failed: {e}");
    }
    let owner = users.owner_id();
    let mut rows = users
        .db
        .read(move |c| {
            let mut stmt = c.prepare(
                "SELECT id, title, username, email, thumb, kind, role_id, disabled, first_seen, last_seen
                 FROM users",
            )?;
            let rows: Vec<_> = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, Option<String>>(6)?,
                        r.get::<_, bool>(7)?,
                        r.get::<_, Option<i64>>(8)?,
                        r.get::<_, Option<i64>>(9)?,
                    ))
                })?
                .collect::<rusqlite::Result<_>>()?;
            let fallback = super::default_role(c)?;
            let mut out = Vec::with_capacity(rows.len());
            for (id, title, username, email, thumb, kind, assigned, disabled, first_seen, last_seen) in rows {
                let is_owner = id == owner;
                let (role_id, role_name, mut perms) = if is_owner {
                    (permissions::OWNER.to_string(), "Owner".to_string(), ALL.iter().copied().collect())
                } else {
                    let wanted = assigned.clone().unwrap_or_else(|| fallback.clone());
                    match super::role(c, &wanted)? {
                        Some((name, p)) => (wanted, name, p),
                        None => {
                            let (name, p) = super::role(c, permissions::DEFAULT_ROLE)?.unwrap_or_default();
                            (permissions::DEFAULT_ROLE.to_string(), name, p)
                        }
                    }
                };
                let overrides = if is_owner { BTreeMap::new() } else { super::overrides(c, id)? };
                for (p, allowed) in &overrides {
                    if *allowed {
                        perms.insert(*p);
                    } else {
                        perms.remove(p);
                    }
                }
                out.push(UserRow {
                    id,
                    title,
                    username,
                    email,
                    thumb,
                    kind: if is_owner { "owner".to_string() } else { kind },
                    assigned_role_id: if is_owner { None } else { assigned },
                    role_id,
                    role_name,
                    disabled: disabled && !is_owner,
                    first_seen,
                    last_seen,
                    overrides,
                    permissions: perms,
                });
            }
            Ok(out)
        })
        .await?;
    rows.sort_by_key(|u| {
        (
            u.id != owner,
            std::cmp::Reverse(u.last_seen.unwrap_or(0)),
            u.title.to_lowercase(),
        )
    });
    Ok(web::Json(rows))
}

/// Users from plex.tv: `/api/v2/home/users` may answer with an array or with
/// `{ users: [...] }`.
fn user_list(body: &Value) -> Vec<Value> {
    body.as_array()
        .or_else(|| body.get("users").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default()
}

fn plex_user(v: &Value, kind: &'static str) -> Option<PlexUser> {
    let id = v.get("id").and_then(Value::as_i64)?;
    Some(PlexUser {
        id,
        uuid: plex_text(v, "uuid"),
        title: plex_text(v, "title")
            .or_else(|| plex_text(v, "username"))
            .unwrap_or_else(|| format!("User {id}")),
        username: plex_text(v, "username"),
        email: plex_text(v, "email"),
        thumb: plex_text(v, "thumb"),
        kind: Some(kind),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncResult {
    found: usize,
    added: usize,
    warnings: Vec<String>,
}

/// Attributes of one XML start tag (`<User id="1" title="x">`), with the
/// common entities decoded.
pub(crate) fn xml_attrs(tag: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut rest = tag;
    while let Some(eq) = rest.find("=\"") {
        let name = rest[..eq]
            .rsplit(|c: char| c.is_whitespace())
            .next()
            .unwrap_or("")
            .to_string();
        let after = &rest[eq + 2..];
        let Some(end) = after.find('"') else { break };
        let value = after[..end]
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&");
        out.insert(name, value);
        rest = &after[end + 1..];
    }
    out
}

/// People the owner shares libraries with, from plex.tv's `/api/users` XML
/// (the list Plex Web shows under Manage Library Access). With a machine id,
/// only people sharing that server count.
fn shared_users(xml: &str, machine_id: Option<&str>) -> Vec<PlexUser> {
    let mut found = Vec::new();
    for chunk in xml.split("<User ").skip(1) {
        let head_end = chunk.find('>').unwrap_or(chunk.len());
        let user = xml_attrs(&chunk[..head_end]);
        let body = chunk.split("</User>").next().unwrap_or("");
        let servers: Vec<BTreeMap<String, String>> = body
            .split("<Server ")
            .skip(1)
            .map(|s| xml_attrs(&s[..s.find('>').unwrap_or(s.len())]))
            .collect();
        let shares = match machine_id {
            Some(id) => servers
                .iter()
                .any(|s| s.get("machineIdentifier").map(String::as_str) == Some(id)),
            None => !servers.is_empty(),
        };
        let Some(id) = user.get("id").and_then(|v| v.parse::<i64>().ok()) else {
            continue;
        };
        if !shares || user.get("home").map(String::as_str) == Some("1") {
            continue;
        }
        let text = |k: &str| user.get(k).filter(|v| !v.is_empty()).cloned();
        found.push(PlexUser {
            id,
            uuid: None,
            title: text("title")
                .or_else(|| text("username"))
                .unwrap_or_else(|| format!("User {id}")),
            username: text("username"),
            email: text("email"),
            thumb: text("thumb"),
            kind: Some("shared"),
        });
    }
    found
}

/// Add everyone who can use the Plex server: the owner, Plex Home members
/// (including the guest account) and everyone the server is shared with.
pub(crate) async fn run_sync(users: &Users, plex: &PlexClient) -> Result<SyncResult> {
    let token = plex.token();
    if token.is_empty() {
        return Err(Error::ServiceUnavailable("Plex is not set up".to_string()));
    }
    let mut found = Vec::new();
    let mut warnings = Vec::new();

    let fetch = |path: &'static str| {
        let request = plex.plex_tv_get(path).header("X-Plex-Token", &token);
        async move {
            let resp = request.send().await.map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("plex.tv returned HTTP {}", resp.status().as_u16()));
            }
            resp.json::<Value>().await.map_err(|e| e.to_string())
        }
    };

    match fetch("/api/v2/user").await {
        Ok(me) => found.extend(plex_user(&me, "owner")),
        Err(e) => warnings.push(format!("Couldn't read the owner's account: {e}")),
    }
    match fetch("/api/v2/home/users").await {
        Ok(body) => {
            for u in user_list(&body) {
                if u.get("admin").and_then(Value::as_bool) == Some(true) {
                    continue; // the owner, added above
                }
                let kind = if u.get("guest").and_then(Value::as_bool) == Some(true) {
                    "guest"
                } else {
                    "home"
                };
                found.extend(plex_user(&u, kind));
            }
        }
        Err(e) => warnings.push(format!("Couldn't read Plex Home members: {e}")),
    }
    // Everyone with library access, as Plex Web's Manage Library Access
    // lists them. plex.tv only answers this one in XML.
    let machine_id = plex.get_server_machine_id().await;
    let shared = async {
        let resp = plex
            .plex_tv_get("/api/users")
            .header("X-Plex-Token", &token)
            .header("Accept", "application/xml")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("plex.tv returned HTTP {}", resp.status().as_u16()));
        }
        resp.text().await.map_err(|e| e.to_string())
    };
    match shared.await {
        Ok(xml) => found.extend(shared_users(&xml, machine_id.as_deref())),
        Err(e) => warnings.push(format!("Couldn't read who the server is shared with: {e}")),
    }
    for w in &warnings {
        warn!("User sync: {w}");
    }

    let owner = users.owner_id();
    let mut seen = BTreeSet::new();
    found.retain(|u| seen.insert(u.id));
    for u in &mut found {
        if u.id == owner {
            u.kind = Some("owner");
        }
    }
    let count = found.len();
    let added = users.record(found, false).await?;
    info!("User sync found {count} Plex users, {added} new");
    Ok(SyncResult {
        found: count,
        added,
        warnings,
    })
}

#[post("/sync")]
async fn sync_users(
    req: HttpRequest,
    users: web::Data<Users>,
    plex: web::Data<PlexClient>,
) -> Result<impl Responder> {
    require(&req, Permission::UsersManage).await?;
    Ok(web::Json(run_sync(&users, &plex).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserUpdate {
    /// Some(None) puts the user back on the default role.
    #[serde(default, with = "double_option")]
    role_id: Option<Option<String>>,
    disabled: Option<bool>,
    /// Replaces every override. Keys are permission names.
    overrides: Option<BTreeMap<String, bool>>,
}

/// Tells a missing field (None) from an explicit null (Some(None)).
mod double_option {
    use serde::{Deserialize, Deserializer};
    pub fn deserialize<'de, D: Deserializer<'de>>(
        d: D,
    ) -> Result<Option<Option<String>>, D::Error> {
        Option::<String>::deserialize(d).map(Some)
    }
}

async fn role_exists(users: &Users, id: String) -> Result<bool> {
    if id == permissions::OWNER {
        return Ok(false);
    }
    if permissions::preset(&id).is_some() {
        return Ok(true);
    }
    users
        .db
        .read(move |c| {
            c.query_row("SELECT 1 FROM roles WHERE id = ?1", [id], |_| Ok(()))
                .optional()
                .map(|r| r.is_some())
        })
        .await
}

fn parse_permissions<'a>(keys: impl IntoIterator<Item = &'a String>) -> Result<Vec<Permission>> {
    keys.into_iter()
        .map(|k| {
            Permission::from_key(k)
                .ok_or_else(|| Error::BadRequest(format!("Unknown permission: {k}")))
        })
        .collect()
}

/// Fail unless `me` may hand out what someone gains going from `before` to
/// `after`: only the owner can give permissions they don't have themselves.
fn may_grant(me: &Access, before: &BTreeSet<Permission>, after: &BTreeSet<Permission>) -> Result<()> {
    match after.difference(before).find(|p| !me.can(**p)) {
        Some(p) => Err(Error::Forbidden(format!(
            "You can't give a permission you don't have ({})",
            p.label().to_lowercase()
        ))),
        None => Ok(()),
    }
}

/// Fail when `role` is what gives `me` their own permissions.
fn not_own_role(me: &Access, role: &str) -> Result<()> {
    if !me.owner && me.role_id == role {
        return Err(Error::BadRequest(
            "You can't change your own role; ask the server owner".to_string(),
        ));
    }
    Ok(())
}

/// The permissions a role gives.
async fn role_permissions(users: &Users, id: String) -> Result<BTreeSet<Permission>> {
    Ok(users
        .db
        .read(move |c| super::role(c, &id))
        .await?
        .map(|(_, perms)| perms)
        .unwrap_or_default())
}

/// Change a user's role, access or per-user permissions.
#[put("/{id}")]
async fn update_user(
    req: HttpRequest,
    users: web::Data<Users>,
    path: web::Path<i64>,
    body: web::Json<UserUpdate>,
) -> Result<impl Responder> {
    let me = require(&req, Permission::UsersManage).await?;
    let id = path.into_inner();
    let body = body.into_inner();
    if id == users.owner_id() {
        return Err(Error::BadRequest(
            "The server owner's access can't be changed".to_string(),
        ));
    }
    if id == me.user_id {
        return Err(Error::BadRequest(
            "You can't change your own access; ask the server owner".to_string(),
        ));
    }
    let title: Option<String> = users
        .db
        .read(move |c| {
            c.query_row("SELECT title FROM users WHERE id = ?1", [id], |r| r.get(0))
                .optional()
        })
        .await?;
    let title = title.ok_or_else(|| Error::NotFound("No such user".to_string()))?;

    if let Some(Some(role)) = &body.role_id
        && !role_exists(&users, role.clone()).await?
    {
        return Err(Error::BadRequest("No such role".to_string()));
    }
    let overrides = match &body.overrides {
        Some(map) => Some(
            parse_permissions(map.keys())?
                .into_iter()
                .zip(map.values().copied())
                .collect::<Vec<_>>(),
        ),
        None => None,
    };

    let before = users.access(id).await?;
    let role = match &body.role_id {
        Some(Some(role)) => role.clone(),
        Some(None) => users.db.read(super::default_role).await?,
        None => before.role_id.clone(),
    };
    let mut after = role_permissions(&users, role).await?;
    let exceptions = match &overrides {
        Some(o) => o.clone(),
        None => users.db.read(move |c| super::overrides(c, id)).await?.into_iter().collect(),
    };
    for (p, allowed) in exceptions {
        if allowed {
            after.insert(p);
        } else {
            after.remove(&p);
        }
    }
    may_grant(&me, &before.permissions, &after)?;

    let mut changes = Vec::new();
    if let Some(role) = &body.role_id {
        changes.push(format!("role → {}", role.as_deref().unwrap_or("default")));
    }
    if let Some(d) = body.disabled {
        changes.push(if d {
            "access off".to_string()
        } else {
            "access on".to_string()
        });
    }
    if let Some(o) = &overrides {
        changes.push(format!("{} permission exception(s)", o.len()));
    }

    let UserUpdate {
        role_id, disabled, ..
    } = body;
    users
        .db
        .write(move |c| {
            let tx = c.transaction()?;
            if let Some(role) = role_id {
                tx.execute("UPDATE users SET role_id = ?2 WHERE id = ?1", params![id, role])?;
            }
            if let Some(d) = disabled {
                tx.execute("UPDATE users SET disabled = ?2 WHERE id = ?1", params![id, d])?;
            }
            if let Some(o) = overrides {
                tx.execute("DELETE FROM user_permissions WHERE user_id = ?1", [id])?;
                for (p, allowed) in o {
                    tx.execute(
                        "INSERT INTO user_permissions (user_id, permission, allowed) VALUES (?1, ?2, ?3)",
                        params![id, p.key(), allowed],
                    )?;
                }
            }
            tx.commit()
        })
        .await?;
    users.invalidate(id);
    mark_logged(&req);
    users
        .log(
            me.user_id,
            "Changed a user's access".to_string(),
            title,
            changes.join(", "),
        )
        .await;
    Ok(web::Json(serde_json::json!({ "ok": true })))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RoleRow {
    id: String,
    name: String,
    description: String,
    preset: bool,
    permissions: BTreeSet<Permission>,
    user_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PermissionInfo {
    key: &'static str,
    label: &'static str,
    description: &'static str,
    group: &'static str,
}

/// Every role with its permissions and how many users have it, the
/// permission catalog, and the default role.
#[get("/roles")]
async fn list_roles(req: HttpRequest, users: web::Data<Users>) -> Result<impl Responder> {
    require(&req, Permission::UsersManage).await?;
    let owner = users.owner_id();
    let (roles, default_role) = users
        .db
        .read(move |c| {
            let default_role = super::default_role(c)?;
            let counts: BTreeMap<String, i64> = {
                let mut stmt = c.prepare(
                    "SELECT COALESCE(role_id, ?1), COUNT(*) FROM users WHERE id != ?2 GROUP BY 1",
                )?;
                stmt.query_map(params![default_role, owner], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect::<rusqlite::Result<_>>()?
            };
            let mut roles: Vec<RoleRow> = permissions::PRESETS
                .iter()
                .map(|p| RoleRow {
                    id: p.id.to_string(),
                    name: p.name.to_string(),
                    description: p.description.to_string(),
                    preset: true,
                    permissions: p.permissions.iter().copied().collect(),
                    user_count: if p.id == permissions::OWNER {
                        1
                    } else {
                        counts.get(p.id).copied().unwrap_or(0)
                    },
                })
                .collect();
            let mut stmt =
                c.prepare("SELECT id, name, description FROM roles ORDER BY name COLLATE NOCASE")?;
            let custom: Vec<(String, String, String)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<rusqlite::Result<_>>()?;
            for (id, name, description) in custom {
                let perms = super::role(c, &id)?.map(|(_, p)| p).unwrap_or_default();
                roles.push(RoleRow {
                    user_count: counts.get(&id).copied().unwrap_or(0),
                    id,
                    name,
                    description,
                    preset: false,
                    permissions: perms,
                });
            }
            Ok((roles, default_role))
        })
        .await?;
    let catalog: Vec<PermissionInfo> = ALL
        .iter()
        .map(|p| PermissionInfo {
            key: p.key(),
            label: p.label(),
            description: p.description(),
            group: p.group(),
        })
        .collect();
    Ok(web::Json(serde_json::json!({
        "roles": roles,
        "permissions": catalog,
        "defaultRoleId": default_role,
    })))
}

#[derive(Deserialize)]
struct RoleBody {
    name: String,
    #[serde(default)]
    description: String,
    permissions: Vec<String>,
}

fn validate_role(body: &RoleBody) -> Result<(String, String, Vec<Permission>)> {
    let name = body.name.trim().to_string();
    let description = body.description.trim().to_string();
    if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
        return Err(Error::BadRequest(
            "A role needs a name of up to 40 characters".to_string(),
        ));
    }
    if description.chars().count() > 200 || description.chars().any(char::is_control) {
        return Err(Error::BadRequest(
            "The description must be one line of up to 200 characters".to_string(),
        ));
    }
    if permissions::PRESETS
        .iter()
        .any(|p| p.name.eq_ignore_ascii_case(&name))
    {
        return Err(Error::BadRequest(format!(
            "{name} is a preset role; pick another name"
        )));
    }
    let mut perms = parse_permissions(&body.permissions)?;
    perms.sort();
    perms.dedup();
    Ok((name, description, perms))
}

/// Map a duplicate-name write error to a 400.
fn name_taken(e: Error) -> Error {
    if e.to_string().contains("UNIQUE") {
        Error::BadRequest("Another role already has that name".to_string())
    } else {
        e
    }
}

#[post("/roles")]
async fn create_role(
    req: HttpRequest,
    users: web::Data<Users>,
    body: web::Json<RoleBody>,
) -> Result<impl Responder> {
    let me = require(&req, Permission::UsersManage).await?;
    let (name, description, perms) = validate_role(&body)?;
    may_grant(&me, &BTreeSet::new(), &perms.iter().copied().collect())?;
    let id = uuid::Uuid::new_v4().simple().to_string()[..12].to_string();
    let now = chrono::Utc::now().timestamp_millis();
    let (role_id, role_name) = (id.clone(), name.clone());
    users
        .db
        .write(move |c| {
            let tx = c.transaction()?;
            tx.execute(
                "INSERT INTO roles (id, name, description, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![role_id, role_name, description, now],
            )?;
            for p in perms {
                tx.execute(
                    "INSERT INTO role_permissions (role_id, permission) VALUES (?1, ?2)",
                    params![role_id, p.key()],
                )?;
            }
            tx.commit()
        })
        .await
        .map_err(name_taken)?;
    mark_logged(&req);
    users
        .log(
            me.user_id,
            "Created a role".to_string(),
            name,
            String::new(),
        )
        .await;
    Ok(web::Json(serde_json::json!({ "id": id })))
}

fn custom_role_id(id: &str) -> Result<String> {
    if permissions::preset(id).is_some() {
        return Err(Error::BadRequest(
            "Preset roles can't be changed; make a new role instead".to_string(),
        ));
    }
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err(Error::BadRequest("Invalid role id".to_string()));
    }
    Ok(id.to_string())
}

#[put("/roles/{id}")]
async fn update_role(
    req: HttpRequest,
    users: web::Data<Users>,
    path: web::Path<String>,
    body: web::Json<RoleBody>,
) -> Result<impl Responder> {
    let me = require(&req, Permission::UsersManage).await?;
    let id = custom_role_id(&path)?;
    let (name, description, perms) = validate_role(&body)?;
    not_own_role(&me, &id)?;
    may_grant(&me, &role_permissions(&users, id.clone()).await?, &perms.iter().copied().collect())?;
    let role_name = name.clone();
    let updated = users
        .db
        .write(move |c| {
            let tx = c.transaction()?;
            let n = tx.execute(
                "UPDATE roles SET name = ?2, description = ?3 WHERE id = ?1",
                params![id, role_name, description],
            )?;
            if n > 0 {
                tx.execute("DELETE FROM role_permissions WHERE role_id = ?1", [&id])?;
                for p in perms {
                    tx.execute(
                        "INSERT INTO role_permissions (role_id, permission) VALUES (?1, ?2)",
                        params![id, p.key()],
                    )?;
                }
            }
            tx.commit()?;
            Ok(n > 0)
        })
        .await
        .map_err(name_taken)?;
    if !updated {
        return Err(Error::NotFound("No such role".to_string()));
    }
    users.invalidate_all();
    mark_logged(&req);
    users
        .log(
            me.user_id,
            "Changed a role".to_string(),
            name,
            String::new(),
        )
        .await;
    Ok(web::Json(serde_json::json!({ "ok": true })))
}

/// Delete a custom role. Its users move to the default role, and if it was
/// the default role, the User preset becomes the default.
#[delete("/roles/{id}")]
async fn delete_role(
    req: HttpRequest,
    users: web::Data<Users>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let me = require(&req, Permission::UsersManage).await?;
    let id = custom_role_id(&path)?;
    not_own_role(&me, &id)?;
    let name = users
        .db
        .write(move |c| {
            let tx = c.transaction()?;
            let name: Option<String> = tx
                .query_row("SELECT name FROM roles WHERE id = ?1", [&id], |r| r.get(0))
                .optional()?;
            if name.is_some() {
                tx.execute("UPDATE users SET role_id = NULL WHERE role_id = ?1", [&id])?;
                tx.execute(
                    "DELETE FROM settings WHERE key = 'default_role' AND value = ?1",
                    [&id],
                )?;
                tx.execute("DELETE FROM roles WHERE id = ?1", [&id])?;
            }
            tx.commit()?;
            Ok(name)
        })
        .await?
        .ok_or_else(|| Error::NotFound("No such role".to_string()))?;
    users.invalidate_all();
    mark_logged(&req);
    users
        .log(
            me.user_id,
            "Deleted a role".to_string(),
            name,
            String::new(),
        )
        .await;
    Ok(web::Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DefaultRole {
    role_id: String,
}

/// The role for users who have none assigned, including new ones.
#[put("/default-role")]
async fn set_default_role(
    req: HttpRequest,
    users: web::Data<Users>,
    body: web::Json<DefaultRole>,
) -> Result<impl Responder> {
    let me = require(&req, Permission::UsersManage).await?;
    let role = body.into_inner().role_id;
    if !role_exists(&users, role.clone()).await? {
        return Err(Error::BadRequest("No such role".to_string()));
    }
    let current = users.db.read(super::default_role).await?;
    not_own_role(&me, &current)?;
    may_grant(
        &me,
        &role_permissions(&users, current).await?,
        &role_permissions(&users, role.clone()).await?,
    )?;
    let value = role.clone();
    users
        .db
        .write(move |c| {
            c.execute(
                "INSERT INTO settings (key, value) VALUES ('default_role', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [value],
            )
        })
        .await?;
    users.invalidate_all();
    mark_logged(&req);
    users
        .log(
            me.user_id,
            "Changed the default role".to_string(),
            role,
            String::new(),
        )
        .await;
    Ok(web::Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuditQuery {
    page: Option<i64>,
    page_size: Option<i64>,
    user_id: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuditEntry {
    id: i64,
    at: i64,
    user_id: Option<i64>,
    user_title: String,
    action: String,
    target: String,
    detail: String,
}

/// The audit log, newest first.
#[get("/audit")]
async fn audit_log(
    req: HttpRequest,
    users: web::Data<Users>,
    query: web::Query<AuditQuery>,
) -> Result<impl Responder> {
    require(&req, Permission::UsersManage).await?;
    let page = query.page.unwrap_or(1).max(1);
    let size = query.page_size.unwrap_or(50).clamp(1, 200);
    let user = query.user_id;
    let (total, records) = users
        .db
        .read(move |c| {
            let total: i64 = c.query_row(
                "SELECT COUNT(*) FROM audit_log WHERE ?1 IS NULL OR user_id = ?1",
                [user],
                |r| r.get(0),
            )?;
            let mut stmt = c.prepare(
                "SELECT id, at, user_id, user_title, action, target, detail FROM audit_log
                 WHERE ?1 IS NULL OR user_id = ?1
                 ORDER BY id DESC LIMIT ?2 OFFSET ?3",
            )?;
            let records = stmt
                .query_map(params![user, size, (page - 1) * size], |r| {
                    Ok(AuditEntry {
                        id: r.get(0)?,
                        at: r.get(1)?,
                        user_id: r.get(2)?,
                        user_title: r.get(3)?,
                        action: r.get(4)?,
                        target: r.get(5)?,
                        detail: r.get(6)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok((total, records))
        })
        .await?;
    Ok(web::Json(serde_json::json!({
        "page": page,
        "pageSize": size,
        "total": total,
        "records": records,
    })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/users")
            .service(list_users)
            .service(sync_users)
            .service(list_roles)
            .service(create_role)
            .service(update_role)
            .service(delete_role)
            .service(set_default_role)
            .service(audit_log)
            .service(update_user),
    );
}

#[cfg(test)]
mod shared_user_tests {
    use super::*;

    #[test]
    fn shared_users_come_from_plex_tv_xml() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<MediaContainer friendlyName="myPlex" size="3">
  <User id="11" title="AidenA" username="derpy22" email="a@x.test" thumb="https://plex.tv/a.png" home="0">
    <Server id="1" serverId="9" machineIdentifier="abc" name="phantom" numLibraries="2"/>
  </User>
  <User id="12" title="Bernie &amp; C" username="" home="0">
    <Server machineIdentifier="other" numLibraries="1"/>
  </User>
  <User id="13" title="Kid" home="1">
    <Server machineIdentifier="abc"/>
  </User>
  <User id="14" title="Friend only" home="0"></User>
</MediaContainer>"#;
        let found = shared_users(xml, Some("abc"));
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, 11);
        assert_eq!(found[0].username.as_deref(), Some("derpy22"));
        let any = shared_users(xml, None);
        assert_eq!(any.iter().map(|u| u.id).collect::<Vec<_>>(), [11, 12]);
        assert_eq!(any[1].title, "Bernie & C");
        assert_eq!(any[1].username, None);
    }
}
