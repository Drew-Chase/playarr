use actix_web::{get, post, put, web, HttpResponse, Responder};
use serde::Deserialize;
use crate::http_error::Result;
use crate::radarr::client::RadarrClient;

#[derive(Deserialize)]
struct LookupQuery {
    term: String,
}

#[get("/lookup")]
async fn lookup(
    radarr: web::Data<RadarrClient>,
    query: web::Query<LookupQuery>,
) -> Result<impl Responder> {
    let resp = radarr
        .get("/movie/lookup")
        .query(&[("term", query.term.as_str())])
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to lookup movie: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse lookup: {}", e))?;

    Ok(HttpResponse::Ok().json(body))
}

#[get("/movie")]
async fn list_movies(
    radarr: web::Data<RadarrClient>,
) -> Result<impl Responder> {
    let resp = radarr
        .get("/movie")
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to fetch movies: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse movies: {}", e))?;

    Ok(HttpResponse::Ok().json(body))
}

#[get("/movie/{id}")]
async fn get_movie(
    radarr: web::Data<RadarrClient>,
    path: web::Path<u64>,
) -> Result<impl Responder> {
    let id = path.into_inner();
    let resp = radarr
        .get(&format!("/movie/{}", id))
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to fetch movie: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to parse movie: {}", e))?;

    Ok(HttpResponse::Ok().json(body))
}

#[post("/movie")]
async fn add_movie(
    req: actix_web::HttpRequest,
    radarr: web::Data<RadarrClient>,
    body: web::Json<serde_json::Value>,
) -> Result<impl Responder> {
    // Others ask through `/requests`, where someone approves it
    crate::users::require(&req, crate::users::Permission::RequestsAuto).await?;
    let resp = radarr
        .post("/movie")
        .json(&body.into_inner())
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to add movie: {}", e))?;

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

#[put("/movie/{id}")]
async fn update_movie(
    req: actix_web::HttpRequest,
    radarr: web::Data<RadarrClient>,
    path: web::Path<u64>,
    move_query: web::Query<MoveFiles>,
    body: web::Json<serde_json::Value>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    let id = path.into_inner();
    let resp = radarr
        .put(&format!("/movie/{}", id))
        .query(&[("moveFiles", if move_query.move_files.unwrap_or(false) { "true" } else { "false" })])
        .json(&body.into_inner())
        .send()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to update movie: {}", e))?;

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
        .service(list_movies)
        .service(get_movie)
        .service(add_movie)
        .service(update_movie);
}
