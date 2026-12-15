use crate::http_error::Result;
use crate::users::Users;
use actix_web::{HttpRequest, HttpResponse, Responder, get, web};

/// People the signed-in user can invite to a watch party: everyone Playarr
/// knows from the Plex user sync (Plex Home members and the people the
/// server is shared with), minus disabled users and the requester.
///
/// Any signed-in user may list them, since anyone can create a party. Email
/// addresses are left out; the picker only needs names and avatars.
#[get("")]
async fn list_plex_users(req: HttpRequest, users: web::Data<Users>) -> Result<impl Responder> {
    let me = crate::users::current(&req).await?.user_id;
    let list = users
        .db
        .read(move |c| {
            let mut stmt = c.prepare(
                "SELECT id, title, username, thumb FROM users
                 WHERE disabled = 0 AND id != ?1
                 ORDER BY lower(COALESCE(NULLIF(title, ''), username))",
            )?;
            let rows = stmt.query_map([me], |r| {
                let text = |i: usize| r.get::<_, Option<String>>(i).map(Option::unwrap_or_default);
                let title = text(1)?;
                let username = text(2)?;
                Ok(serde_json::json!({
                    "id": r.get::<_, i64>(0)?,
                    "username": if username.is_empty() { title.clone() } else { username },
                    "title": title,
                    "thumb": text(3)?,
                }))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        })
        .await?;
    Ok(HttpResponse::Ok().json(list))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::scope("/plex/users").service(list_plex_users));
}
