use actix_web::{get, post, put, web, HttpResponse, Responder};
use serde::Deserialize;
use crate::http_error::Result;
use crate::sonarr::client::SonarrClient;

#[derive(Deserialize)]
struct LookupQuery {
    term: String,
}

#[get("/lookup")]
async fn lookup(
    sonarr: web::Data<SonarrClient>,
    query: web::Query<LookupQuery>,
) -> Result<impl Responder> {
    let resp = sonarr
        .get("/series/lookup")
        .query(&[("term", query.term.as_str())])
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to lookup series: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse lookup: {}", e))?;

    Ok(HttpResponse::Ok().json(body))
}

#[get("/series")]
async fn list_series(
    sonarr: web::Data<SonarrClient>,
) -> Result<impl Responder> {
    let resp = sonarr
        .get("/series")
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to fetch series: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse series: {}", e))?;

    Ok(HttpResponse::Ok().json(body))
}

#[get("/series/{id}")]
async fn get_series(
    sonarr: web::Data<SonarrClient>,
    path: web::Path<u64>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let resp = sonarr
        .get(&format!("/series/{}", id))
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to fetch series: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse series: {}", e))?;

    Ok(HttpResponse::Ok().json(body))
}

#[post("/series")]
async fn add_series(
    req: actix_web::HttpRequest,
    sonarr: web::Data<SonarrClient>,
    body: web::Json<serde_json::Value>,
) -> Result<impl Responder> {
    // Others ask through `/requests`, where someone approves it
    crate::users::require(&req, crate::users::Permission::RequestsAuto).await?;
    let resp = sonarr
        .post("/series")
        .json(&body.into_inner())
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to add series: {}", e))?;

    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse add response: {}", e))?;

    if status.is_success() {
        Ok(HttpResponse::Ok().json(body))
    } else {
        Ok(HttpResponse::BadRequest().json(body))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MoveFiles {
    /// Move the files when the path or root folder changes.
    move_files: Option<bool>,
}

#[put("/series/{id}")]
async fn update_series(
    req: actix_web::HttpRequest,
    sonarr: web::Data<SonarrClient>,
    path: web::Path<u64>,
    move_query: web::Query<MoveFiles>,
    body: web::Json<serde_json::Value>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    let id = path.into_inner();
    let resp = sonarr
        .put(&format!("/series/{}", id))
        .query(&[("moveFiles", if move_query.move_files.unwrap_or(false) { "true" } else { "false" })])
        .json(&body.into_inner())
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to update series: {}", e))?;

    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse update response: {}", e))?;

    if status.is_success() {
        Ok(HttpResponse::Ok().json(body))
    } else {
        Ok(HttpResponse::BadRequest().json(body))
    }
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(lookup)
        .service(list_series)
        .service(get_series)
        .service(add_series)
        .service(update_series);
}
