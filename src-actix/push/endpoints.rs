//! `/api/push`: an app registers its Expo push token, and each person
//! chooses which kinds of push they get.
//!
//! Any signed-in user may, except the Home's shared guest account. Tokens
//! belong to the device making the request, so only apps signed in with a
//! device token can register one.

use std::collections::HashMap;

use actix_web::{HttpRequest, HttpResponse, delete, get, post, put, web};
use serde::Deserialize;
use serde_json::json;

use super::{Category, CategoryInfo, Push};
use crate::devices::current_device;
use crate::http_error::{Error, Result};
use crate::users;

const TOKEN_MAX: usize = 200;

/// The signed-in user, unless it is the shared guest account.
async fn member(req: &HttpRequest, push: &Push) -> Result<i64> {
    let user_id = users::current(req).await?.user_id;
    if push.is_guest(user_id).await? {
        return Err(Error::Forbidden(
            "The guest account gets no push notifications".to_string(),
        ));
    }
    Ok(user_id)
}

/// The device making the request.
fn device(req: &HttpRequest) -> Result<String> {
    current_device(req).ok_or_else(|| {
        Error::BadRequest(
            "Only apps signed in with a device token can get push notifications".to_string(),
        )
    })
}

/// Whether this looks like an Expo push token: `ExponentPushToken[…]`.
fn valid_token(token: &str) -> bool {
    let inner = token
        .strip_prefix("ExponentPushToken[")
        .or_else(|| token.strip_prefix("ExpoPushToken["))
        .and_then(|t| t.strip_suffix(']'));
    token.len() <= TOKEN_MAX
        && inner.is_some_and(|t| {
            !t.is_empty()
                && t.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
}

#[derive(Deserialize)]
struct Registration {
    token: String,
    platform: Option<String>,
}

/// Register or replace this device's push token.
#[put("/token")]
async fn register(
    req: HttpRequest,
    push: web::Data<Push>,
    body: web::Json<Registration>,
) -> Result<HttpResponse> {
    member(&req, &push).await?;
    let device = device(&req)?;
    let body = body.into_inner();
    let token = body.token.trim();
    if !valid_token(token) {
        return Err(Error::BadRequest(
            "That isn't an Expo push token".to_string(),
        ));
    }
    let platform = match body
        .platform
        .as_deref()
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("ios") => "ios",
        Some("android") | None => "android",
        Some(_) => {
            return Err(Error::BadRequest(
                "platform must be android or ios".to_string(),
            ));
        }
    };
    push.register(&device, token, platform).await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Stop pushes to this device.
#[delete("/token")]
async fn unregister(req: HttpRequest, push: web::Data<Push>) -> Result<HttpResponse> {
    users::current(&req).await?;
    let device = device(&req)?;
    let removed = push.unregister(&device).await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true, "removed": removed })))
}

/// The categories this user can get, and whether each is on.
async fn categories(push: &Push, user_id: i64) -> Result<Vec<CategoryInfo>> {
    let prefs = push.preferences(user_id).await?;
    let mut out = Vec::new();
    for &c in Category::ALL {
        if !push.allowed(user_id, c).await {
            continue;
        }
        out.push(CategoryInfo {
            key: c.key(),
            label: c.label(),
            description: c.description(),
            enabled: prefs.get(&c).copied().unwrap_or(c.default_on()),
            default: c.default_on(),
        });
    }
    Ok(out)
}

#[get("/preferences")]
async fn preferences(req: HttpRequest, push: web::Data<Push>) -> Result<HttpResponse> {
    let user_id = member(&req, &push).await?;
    Ok(HttpResponse::Ok().json(json!({ "categories": categories(&push, user_id).await? })))
}

/// Turn categories on or off: `{ "new_episodes": false, … }`. Categories left
/// out keep their setting.
#[put("/preferences")]
async fn save_preferences(
    req: HttpRequest,
    push: web::Data<Push>,
    body: web::Json<HashMap<String, bool>>,
) -> Result<HttpResponse> {
    let user_id = member(&req, &push).await?;
    let mut changes = Vec::new();
    for (key, on) in body.into_inner() {
        let category = Category::from_key(&key)
            .ok_or_else(|| Error::BadRequest(format!("There is no push category {key}")))?;
        changes.push((category, on));
    }
    push.save_preferences(user_id, changes).await?;
    Ok(HttpResponse::Ok().json(json!({ "categories": categories(&push, user_id).await? })))
}

/// Send a test push to every device of the signed-in user.
#[post("/test")]
async fn test(req: HttpRequest, push: web::Data<Push>) -> Result<HttpResponse> {
    let user_id = member(&req, &push).await?;
    let devices = push.test(user_id).await?;
    Ok(HttpResponse::Ok().json(json!({ "devices": devices })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/push")
            .service(register)
            .service(unregister)
            .service(preferences)
            .service(save_preferences)
            .service(test),
    );
}

#[cfg(test)]
mod tests {
    use super::valid_token;

    #[test]
    fn only_expo_tokens_are_taken() {
        assert!(valid_token("ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"));
        assert!(valid_token("ExpoPushToken[abc-DEF_123]"));
        assert!(!valid_token("ExponentPushToken[]"));
        assert!(!valid_token("ExponentPushToken[a b]"));
        assert!(!valid_token("fcm:abcdef"));
        assert!(!valid_token(&format!(
            "ExponentPushToken[{}]",
            "a".repeat(300)
        )));
    }
}
