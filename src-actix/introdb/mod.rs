pub mod client;

use actix_web::{get, web, HttpRequest, HttpResponse, Responder};
use client::{show_id_from_guids, IntroDbClient, SkipData};
use crate::http_error::Result;
use crate::plex::client::PlexClient;

/// Skip timestamps from TheIntroDB for a Plex episode. Returns empty lists
/// for anything that isn't an episode or that TheIntroDB doesn't know.
#[get("/{id}")]
async fn get_segments(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    introdb: web::Data<IntroDbClient>,
    path: web::Path<String>,
) -> Result<impl Responder> {
    let id = crate::plex::plex_id(&path)?;
    if let Some(data) = introdb.cached(id) {
        return Ok(HttpResponse::Ok().json(data));
    }

    let user_token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex.get_json_as_user(&format!("/library/metadata/{}", id), &user_token, &[]).await?;
    let episode = &body["MediaContainer"]["Metadata"][0];

    let (Some("episode"), Some(season), Some(number), Some(show_key)) = (
        episode["type"].as_str(),
        episode["parentIndex"].as_u64(),
        episode["index"].as_u64(),
        episode["grandparentRatingKey"].as_str(),
    ) else {
        return Ok(HttpResponse::Ok().json(SkipData::default()));
    };
    let duration_ms = episode["duration"].as_u64().unwrap_or(0);

    let show = plex.get_json_as_user(&format!("/library/metadata/{}", show_key), &user_token, &[]).await?;
    let Some(show_id) = show_id_from_guids(&show["MediaContainer"]["Metadata"][0]["Guid"]) else {
        introdb.store(id, SkipData::default());
        return Ok(HttpResponse::Ok().json(SkipData::default()));
    };

    let (data, cacheable) = introdb.episode(&show_id, season, number, duration_ms).await;
    if cacheable {
        introdb.store(id, data.clone());
    }
    Ok(HttpResponse::Ok().json(data))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::scope("/introdb").service(get_segments));
}
