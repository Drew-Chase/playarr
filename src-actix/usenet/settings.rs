//! `/api/usenet/settings` and `/api/usenet/servers`: the downloader's
//! settings, kept in `config.toml`. Passwords and the API key never leave the
//! server except through the explicit API key endpoint.

use actix_web::{HttpRequest, HttpResponse, Responder, get, post, put, web};
use serde::{Deserialize, Serialize};

use super::Usenet;
use super::pool;
use crate::config::models::{
    NewsServerConfig, PostProcessingConfig, QuotaPeriod, ScheduleEntry, SpeedLimit, UsenetCategory,
    UsenetConfig,
};
use crate::config::save_config;
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

#[derive(Debug, Serialize, Deserialize)]
pub struct RedactedNewsServer {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub tls: bool,
    pub username: String,
    pub has_password: bool,
    pub connections: u32,
    pub priority: u32,
    pub retention_days: u32,
    pub optional: bool,
    pub enabled: bool,
    pub pipelining: u32,
    pub quota_gb: u32,
    pub quota_period: QuotaPeriod,
    pub quota_reset_day: u32,
}

#[derive(Debug, Serialize)]
pub struct RedactedUsenetSettings {
    pub enabled: bool,
    pub servers: Vec<RedactedNewsServer>,
    pub categories: Vec<UsenetCategory>,
    pub incomplete_dir: String,
    pub complete_dir: String,
    pub watch_dir: String,
    pub has_api_key: bool,
    pub article_cache_mb: u64,
    pub min_free_gb: u32,
    pub permissions: String,
    pub line_speed: f64,
    pub speed_limit: SpeedLimit,
    pub schedule: Vec<ScheduleEntry>,
    /// The server's clock, which the schedule goes by.
    pub server_time: String,
    pub post: PostProcessingConfig,
}

pub fn redact(cfg: &UsenetConfig) -> RedactedUsenetSettings {
    RedactedUsenetSettings {
        enabled: cfg.enabled,
        servers: cfg
            .servers
            .iter()
            .map(|s| RedactedNewsServer {
                id: s.id.clone(),
                name: s.name.clone(),
                host: s.host.clone(),
                port: s.port,
                tls: s.tls,
                username: s.username.clone(),
                has_password: !s.password.is_empty(),
                connections: s.connections,
                priority: s.priority,
                retention_days: s.retention_days,
                optional: s.optional,
                enabled: s.enabled,
                pipelining: s.pipelining,
                quota_gb: s.quota_gb,
                quota_period: s.quota_period,
                quota_reset_day: s.quota_reset_day,
            })
            .collect(),
        categories: cfg.categories.clone(),
        incomplete_dir: cfg.incomplete_dir.clone(),
        complete_dir: cfg.complete_dir.clone(),
        watch_dir: cfg.watch_dir.clone(),
        has_api_key: !cfg.api_key.is_empty(),
        article_cache_mb: cfg.article_cache_mb,
        min_free_gb: cfg.min_free_gb,
        permissions: cfg.permissions.clone(),
        line_speed: cfg.line_speed,
        speed_limit: cfg.speed_limit,
        schedule: cfg.schedule.clone(),
        server_time: chrono::Local::now().to_rfc3339(),
        post: cfg.post.clone(),
    }
}

/// What the settings form sends: the whole config, with empty passwords
/// meaning "keep the saved one" (the form never sees saved passwords).
#[derive(Debug, Deserialize)]
pub struct UsenetSettingsUpdate {
    pub enabled: bool,
    #[serde(default)]
    pub servers: Vec<NewsServerConfig>,
    #[serde(default)]
    pub categories: Vec<UsenetCategory>,
    #[serde(default)]
    pub incomplete_dir: String,
    #[serde(default)]
    pub complete_dir: String,
    #[serde(default)]
    pub watch_dir: String,
    #[serde(default)]
    pub article_cache_mb: Option<u64>,
    #[serde(default)]
    pub min_free_gb: Option<u32>,
    #[serde(default)]
    pub permissions: Option<String>,
    #[serde(default)]
    pub line_speed: Option<f64>,
    #[serde(default)]
    pub speed_limit: Option<SpeedLimit>,
    #[serde(default)]
    pub schedule: Option<Vec<ScheduleEntry>>,
    #[serde(default)]
    pub post: Option<PostProcessingConfig>,
}

/// Keep a server's saved password when the form leaves it empty, matching
/// servers by id.
fn merge_passwords(
    mut incoming: Vec<NewsServerConfig>,
    saved: &[NewsServerConfig],
) -> Vec<NewsServerConfig> {
    for server in &mut incoming {
        if server.password.is_empty()
            && let Some(prev) = saved.iter().find(|s| s.id == server.id)
        {
            server.password = prev.password.clone();
        }
    }
    incoming
}

fn validate(update: &UsenetSettingsUpdate) -> Result<()> {
    for s in &update.servers {
        if s.host.trim().is_empty() {
            return Err(Error::BadRequest("Every news server needs a host".into()));
        }
        if s.port == 0 {
            return Err(Error::BadRequest(format!(
                "{}: port must be 1-65535",
                s.host
            )));
        }
        if !(1..=100).contains(&s.connections) {
            return Err(Error::BadRequest(format!(
                "{}: connections must be 1-100",
                s.host
            )));
        }
    }
    let mut names = std::collections::HashSet::new();
    for c in &update.categories {
        let name = c.name.trim().to_lowercase();
        if name.is_empty() || name == "*" {
            return Err(Error::BadRequest(
                "Category names can't be empty or \"*\"".into(),
            ));
        }
        if !names.insert(name) {
            return Err(Error::BadRequest(format!(
                "Category \"{}\" is listed twice",
                c.name
            )));
        }
    }
    if let Some(p) = &update.permissions
        && !p.trim().is_empty()
        && super::folders::parse_permissions(p).is_none()
    {
        return Err(Error::BadRequest(
            "Permissions are three or four octal digits, such as 775".into(),
        ));
    }
    if update.speed_limit.is_some_and(|l| !l.valid())
        || update.line_speed.is_some_and(|s| !(0.0..=100_000.0).contains(&s))
    {
        return Err(Error::BadRequest("Speeds can't be negative".into()));
    }
    if let Some(schedule) = &update.schedule {
        super::limits::check_schedule(schedule)?;
    }
    if update.enabled && update.complete_dir.trim().is_empty() {
        return Err(Error::BadRequest(
            "Choose a folder for completed downloads".into(),
        ));
    }
    Ok(())
}

fn new_api_key() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

#[get("/settings")]
async fn get_settings(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let cfg = usenet
        .config
        .read()
        .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
    Ok(HttpResponse::Ok().json(redact(&cfg.usenet)))
}

#[put("/settings")]
async fn update_settings(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    body: web::Json<UsenetSettingsUpdate>,
) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let update = body.into_inner();
    validate(&update)?;
    let (redacted, limits_changed) = {
        let mut cfg = usenet
            .config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        let saved = cfg.usenet.clone();
        let mut next = UsenetConfig {
            enabled: update.enabled,
            servers: merge_passwords(update.servers, &saved.servers),
            categories: update.categories,
            incomplete_dir: update.incomplete_dir.trim().to_string(),
            complete_dir: update.complete_dir.trim().to_string(),
            watch_dir: update.watch_dir.trim().to_string(),
            api_key: saved.api_key.clone(),
            article_cache_mb: update
                .article_cache_mb
                .unwrap_or(saved.article_cache_mb)
                .clamp(16, 4096),
            min_free_gb: update.min_free_gb.unwrap_or(saved.min_free_gb),
            permissions: update.permissions.map_or(saved.permissions, |p| p.trim().to_string()),
            line_speed: update.line_speed.unwrap_or(saved.line_speed),
            speed_limit: update.speed_limit.unwrap_or(saved.speed_limit),
            schedule: update.schedule.unwrap_or(saved.schedule),
            post: update.post.unwrap_or(saved.post),
        };
        if next.enabled && next.api_key.is_empty() {
            next.api_key = new_api_key();
        }
        let changed = next.line_speed != cfg.usenet.line_speed
            || next.speed_limit != cfg.usenet.speed_limit
            || next.schedule != cfg.usenet.schedule;
        cfg.usenet = next;
        save_config(&cfg)?;
        (redact(&cfg.usenet), changed)
    };
    usenet.save_server_stats().await;
    usenet.reload_servers();
    usenet.load_quotas().await;
    if limits_changed {
        usenet.reset_limits();
    }
    Ok(HttpResponse::Ok().json(redacted))
}

/// The SABnzbd API key, to paste into Sonarr and Radarr. Shown on request
/// only, to users who may change settings.
#[get("/settings/api-key")]
async fn get_api_key(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let key = {
        let mut cfg = usenet
            .config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        if cfg.usenet.api_key.is_empty() {
            cfg.usenet.api_key = new_api_key();
            save_config(&cfg)?;
        }
        cfg.usenet.api_key.clone()
    };
    Ok(HttpResponse::Ok().json(serde_json::json!({ "api_key": key })))
}

#[post("/settings/api-key")]
async fn regenerate_api_key(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let key = {
        let mut cfg = usenet
            .config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        cfg.usenet.api_key = new_api_key();
        save_config(&cfg)?;
        cfg.usenet.api_key.clone()
    };
    Ok(HttpResponse::Ok().json(serde_json::json!({ "api_key": key })))
}

/// Connect to a server with the given settings (the saved password when the
/// form leaves it empty) and report whether signing in worked.
#[post("/servers/test")]
async fn test_server(
    req: HttpRequest,
    usenet: web::Data<Usenet>,
    body: web::Json<NewsServerConfig>,
) -> Result<impl Responder> {
    users::require(&req, Permission::SettingsManage).await?;
    let mut server = body.into_inner();
    if server.host.trim().is_empty() {
        return Err(Error::BadRequest("Enter the server's host".into()));
    }
    if server.password.is_empty() {
        let cfg = usenet
            .config
            .read()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        if let Some(saved) = cfg.usenet.servers.iter().find(|s| s.id == server.id) {
            server.password = saved.password.clone();
        }
    }
    Ok(
        HttpResponse::Ok().json(match pool::test_server(&server).await {
            Ok(greeting) => serde_json::json!({ "success": true, "message": greeting }),
            Err(e) => serde_json::json!({ "success": false, "message": e.to_string() }),
        }),
    )
}

/// Connections, counters and back-off state of each enabled server.
#[get("/servers/status")]
async fn server_status(req: HttpRequest, usenet: web::Data<Usenet>) -> Result<impl Responder> {
    users::require(&req, Permission::ActivityView).await?;
    let status: Vec<_> = usenet.servers().iter().map(|p| p.status()).collect();
    Ok(HttpResponse::Ok().json(status))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(get_settings)
        .service(update_settings)
        .service(get_api_key)
        .service(regenerate_api_key)
        .service(test_server)
        .service(server_status);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::usenet::nntp::test_server as nntp_server;

    #[test]
    fn empty_password_keeps_the_saved_one_by_id() {
        let mut saved = nntp_server::login_config(1, "u", "old");
        saved.id = "a".into();
        let mut incoming = saved.clone();
        incoming.password.clear();
        incoming.name = "renamed".into();
        let merged = merge_passwords(vec![incoming], &[saved.clone()]);
        assert_eq!(merged[0].password, "old");

        let mut other = saved.clone();
        other.id = "b".into();
        other.password.clear();
        assert_eq!(merge_passwords(vec![other], &[saved])[0].password, "");
    }

    #[test]
    fn redaction_hides_passwords_and_the_api_key() {
        let mut cfg = UsenetConfig {
            api_key: "topsecretkey".into(),
            ..Default::default()
        };
        cfg.servers
            .push(nntp_server::login_config(1, "u", "hunter2"));
        let json = serde_json::to_string(&redact(&cfg)).unwrap();
        assert!(!json.contains("hunter2"), "{json}");
        assert!(!json.contains("topsecretkey"), "{json}");
        assert!(json.contains("\"has_password\":true"));
    }
}
