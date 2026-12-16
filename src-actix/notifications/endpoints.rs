//! `/api/notifications`: where notifications go, and for which events.

use std::collections::HashSet;

use actix_web::{HttpRequest, HttpResponse, get, post, put, web};
use serde::Serialize;

use super::targets::send;
use super::{Delivery, Event, Kind, Notifications};
use crate::config::models::{NotificationTarget, NotifyService};
use crate::config::save_config;
use crate::http_error::{Error, Result};
use crate::users::{self, Permission};

/// A target as the browser sees it: without its secrets.
#[derive(Serialize)]
struct Redacted {
    #[serde(flatten)]
    target: NotificationTarget,
    has_secret: bool,
    has_url: bool,
    last: Option<Delivery>,
}

/// Anyone with a webhook's address can post to it, so it is a secret too.
fn secret_url(service: NotifyService) -> bool {
    matches!(
        service,
        NotifyService::Discord | NotifyService::Slack | NotifyService::Webhook
    )
}

fn redact(mut target: NotificationTarget, last: Option<Delivery>) -> Redacted {
    let (has_secret, has_url) = (!target.secret.is_empty(), !target.url.is_empty());
    target.secret = String::new();
    if secret_url(target.service) {
        target.url = String::new();
    }
    Redacted {
        target,
        has_secret,
        has_url,
        last,
    }
}

/// Fill in the saved secrets the form leaves out. A token stays with the
/// address it was saved for, so it can't be sent to another one.
fn with_secrets(mut t: NotificationTarget, saved: &[NotificationTarget]) -> NotificationTarget {
    let Some(old) = saved
        .iter()
        .find(|s| s.id == t.id && s.service == t.service)
    else {
        return t;
    };
    if secret_url(t.service) && t.url.is_empty() {
        t.url = old.url.clone();
    }
    if t.secret.is_empty() && t.url == old.url {
        t.secret = old.secret.clone();
    }
    t
}

fn check(t: &NotificationTarget) -> Result<()> {
    use NotifyService::*;
    let missing = match t.service {
        Discord | Slack | Webhook if t.url.is_empty() => Some("the webhook's address"),
        Gotify if t.url.is_empty() => Some("the server's address"),
        Email if t.url.is_empty() => Some("the mail server"),
        Email if t.sender.trim().is_empty() => Some("the sender"),
        Telegram if t.secret.is_empty() => Some("the bot's token"),
        Gotify if t.secret.is_empty() => Some("the application's token"),
        Telegram if t.recipient.trim().is_empty() => Some("the chat's id"),
        Ntfy if t.recipient.trim().is_empty() => Some("the topic"),
        Email if t.recipient.trim().is_empty() => Some("who gets it"),
        _ => None,
    };
    let fail = |m: String| Err(Error::BadRequest(m));
    if let Some(what) = missing {
        return fail(format!("{}: enter {what}", t.name));
    }
    if t.service != Email
        && !t.url.is_empty()
        && !reqwest::Url::parse(&t.url).is_ok_and(|u| matches!(u.scheme(), "http" | "https"))
    {
        return fail(format!(
            "{}: the address must start with http:// or https://",
            t.name
        ));
    }
    if t.secret.contains(char::is_control) {
        return fail(format!("{}: the token isn't valid", t.name));
    }
    Ok(())
}

#[derive(Serialize)]
struct EventInfo {
    key: &'static str,
    group: &'static str,
    label: &'static str,
}

#[derive(Serialize)]
struct Overview {
    targets: Vec<Redacted>,
    events: Vec<EventInfo>,
}

fn overview(n: &Notifications) -> HttpResponse {
    let last = n.last.lock().map(|l| l.clone()).unwrap_or_default();
    HttpResponse::Ok().json(Overview {
        targets: n
            .targets()
            .into_iter()
            .map(|t| {
                let last = last.get(&t.id).cloned();
                redact(t, last)
            })
            .collect(),
        events: Kind::ALL
            .iter()
            .map(|k| EventInfo {
                key: k.key(),
                group: k.group(),
                label: k.label(),
            })
            .collect(),
    })
}

#[get("/notifications")]
async fn list(req: HttpRequest, n: web::Data<Notifications>) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    Ok(overview(&n))
}

/// Replace the list of targets. Secrets left empty keep their saved value.
#[put("/notifications")]
async fn update(
    req: HttpRequest,
    n: web::Data<Notifications>,
    body: web::Json<Vec<NotificationTarget>>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    if body.len() > 50 {
        return Err(Error::BadRequest("Too many targets".into()));
    }
    let mut ids = HashSet::new();
    let saved = n.targets();
    let mut next = Vec::new();
    for mut t in body.into_inner() {
        t.name = t.name.trim().to_string();
        t.url = t.url.trim().to_string();
        t.secret = t.secret.trim().to_string();
        if t.name.is_empty() {
            return Err(Error::BadRequest("Every target needs a name".into()));
        }
        let mut t = with_secrets(t, &saved);
        check(&t)?;
        if t.id.is_empty() || !ids.insert(t.id.clone()) {
            t.id = uuid::Uuid::new_v4().to_string();
            ids.insert(t.id.clone());
        }
        t.events.retain(|e| Kind::ALL.iter().any(|k| k.key() == e));
        next.push(t);
    }
    {
        let mut cfg = n
            .config
            .write()
            .map_err(|e| color_eyre::eyre::eyre!("Lock error: {e}"))?;
        cfg.notifications = next;
        save_config(&cfg)?;
    }
    if let Ok(mut last) = n.last.lock() {
        last.retain(|id, _| ids.contains(id));
    }
    Ok(overview(&n))
}

/// Send a test message with the form's settings, saved or not.
#[post("/notifications/test")]
async fn test(
    req: HttpRequest,
    n: web::Data<Notifications>,
    body: web::Json<NotificationTarget>,
) -> Result<HttpResponse> {
    users::require(&req, Permission::SettingsManage).await?;
    users::mark_logged(&req);
    let t = with_secrets(body.into_inner(), &n.targets());
    check(&t)?;
    let event = Event::new(
        Kind::Test,
        "Playarr can reach you",
        "This is a test message.",
    );
    match send(&n.http, &t, &event).await {
        Ok(()) => Ok(HttpResponse::Ok().json(serde_json::json!({ "success": true }))),
        Err(e) => Err(Error::BadRequest(e.message)),
    }
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(list).service(update).service(test);
}
