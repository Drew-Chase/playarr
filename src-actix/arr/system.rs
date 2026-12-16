//! How Sonarr and Radarr themselves are doing: health checks, disk space,
//! scheduled tasks, backups, updates and their log.

use actix_web::{HttpRequest, HttpResponse, guard, web};
use log::info;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{Arr, call, forward};
use crate::http_error::{Error, Result};
use crate::users::{Permission, require};

/// The arr's version, start time, branch and how it updates.
async fn status<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/system/status")).await
}

/// What the arr's health checks found.
async fn health<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/health")).await
}

/// Run the health checks again now instead of waiting for the next round.
async fn check_health<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    command::<C>(&arr, "CheckHealth").await
}

/// Free and total space of each disk the arr uses.
async fn disks<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/diskspace")).await
}

/// The arr's scheduled tasks, with when each last and next runs.
async fn tasks<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/system/task")).await
}

/// Run one scheduled task now. Only names in the arr's own task list are
/// accepted, so this can't start any other command.
async fn run_task<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    name: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let name = name.into_inner();
    let list = call::<C>(arr.request(Method::GET, "/system/task")).await?;
    let known = list.as_array().is_some_and(|tasks| {
        tasks
            .iter()
            .any(|t| t.get("taskName").and_then(Value::as_str) == Some(name.as_str()))
    });
    if !known {
        return Err(Error::NotFound(format!("{} has no task {name:?}", C::NAME)));
    }
    command::<C>(&arr, &name).await
}

async fn command<C: Arr>(arr: &C, name: &str) -> Result<HttpResponse> {
    info!("{}: running {name}", C::NAME);
    forward::<C>(
        arr.request(Method::POST, "/command")
            .json(&json!({ "name": name })),
    )
    .await
}

/// The arr's backups of its database and settings.
async fn backups<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/system/backup")).await
}

/// Make a backup now.
async fn back_up<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    command::<C>(&arr, "Backup").await
}

/// Versions of the arr: the one installed and any newer ones, with changes.
async fn updates<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    forward::<C>(arr.request(Method::GET, "/update")).await
}

/// How the arr is updated: `builtIn` and `script` are by itself; anything
/// else (`docker`, `apt`, `external`) is by whoever installed it.
fn update_mechanism(status: &Value) -> &str {
    status
        .get("packageUpdateMechanism")
        .or_else(|| status.get("updateMechanism"))
        .and_then(Value::as_str)
        .unwrap_or("builtIn")
}

/// Have the arr install its newest version and restart. Refused when it
/// doesn't update itself (Docker images, package managers), even though it
/// still marks those versions installable.
async fn install_update<C: Arr>(req: HttpRequest, arr: web::Data<C>) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let status = call::<C>(arr.request(Method::GET, "/system/status")).await?;
    let mechanism = update_mechanism(&status);
    if !matches!(mechanism, "builtIn" | "script") {
        return Err(Error::BadRequest(format!(
            "{} is updated through {mechanism}, not by itself",
            C::NAME
        )));
    }
    let list = call::<C>(arr.request(Method::GET, "/update")).await?;
    let installable = list.as_array().is_some_and(|versions| {
        versions.iter().any(|v| {
            v.get("latest").and_then(Value::as_bool) == Some(true)
                && v.get("installable").and_then(Value::as_bool) == Some(true)
                && v.get("installed").and_then(Value::as_bool) != Some(true)
        })
    });
    if !installable {
        return Err(Error::BadRequest(format!(
            "{} has no update it can install itself",
            C::NAME
        )));
    }
    command::<C>(&arr, "ApplicationUpdate").await
}

const LEVELS: [&str; 5] = ["trace", "debug", "info", "warn", "error"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LogQuery {
    page: Option<u32>,
    page_size: Option<u32>,
    level: Option<String>,
}

/// The arr's log, newest first. `level` keeps that level and worse.
async fn logs<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    query: web::Query<LogQuery>,
) -> Result<HttpResponse> {
    require(&req, Permission::ArrManage).await?;
    let level = query.level.as_deref().unwrap_or("info");
    if !LEVELS.contains(&level) {
        return Err(Error::BadRequest(format!("Unknown log level {level:?}")));
    }
    let page = query.page.unwrap_or(1).max(1).to_string();
    let size = query.page_size.unwrap_or(50).clamp(1, 200).to_string();
    forward::<C>(arr.request(Method::GET, "/log").query(&[
        ("page", page.as_str()),
        ("pageSize", size.as_str()),
        ("sortKey", "time"),
        ("sortDirection", "descending"),
        ("level", level),
    ]))
    .await
}

pub fn configure<C: Arr>(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/system/status")
            .guard(guard::Get())
            .to(status::<C>),
    )
    .service(
        web::resource("/system/health")
            .route(web::get().to(health::<C>))
            .route(web::post().to(check_health::<C>)),
    )
    .service(
        web::resource("/system/disks")
            .guard(guard::Get())
            .to(disks::<C>),
    )
    .service(
        web::resource("/system/tasks")
            .guard(guard::Get())
            .to(tasks::<C>),
    )
    .service(
        web::resource("/system/tasks/{name}")
            .guard(guard::Post())
            .to(run_task::<C>),
    )
    .service(
        web::resource("/system/backups")
            .route(web::get().to(backups::<C>))
            .route(web::post().to(back_up::<C>)),
    )
    .service(
        web::resource("/system/updates")
            .route(web::get().to(updates::<C>))
            .route(web::post().to(install_update::<C>)),
    )
    .service(
        web::resource("/system/logs")
            .guard(guard::Get())
            .to(logs::<C>),
    );
}
