use actix_web::{get, web, HttpRequest, HttpResponse, Responder};
use crate::http_error::Result;
use super::client::PlexClient;

#[get("")]
async fn list_plex_users(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::UsersManage).await?;

    let friends = plex.fetch_friends().await?;

    let users: Vec<serde_json::Value> = friends.iter().map(|f| {
        serde_json::json!({
            "id": f["id"],
            "username": f["username"].as_str().or(f["title"].as_str()).unwrap_or(""),
            "title": f["title"].as_str().unwrap_or(""),
            "email": f["email"].as_str().unwrap_or(""),
            "thumb": f["thumb"].as_str().unwrap_or(""),
        })
    }).collect();

    Ok(HttpResponse::Ok().json(users))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::scope("/plex/users").service(list_plex_users));
}
