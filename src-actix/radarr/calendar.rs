use actix_web::{get, web, Responder};
use serde::Deserialize;
use reqwest::Method;
use crate::arr::forward;
use crate::http_error::Result;
use crate::radarr::client::RadarrClient;

#[derive(Deserialize)]
struct CalendarQuery {
    start: Option<String>,
    end: Option<String>,
}

#[get("/calendar")]
async fn calendar(
    radarr: web::Data<RadarrClient>,
    query: web::Query<CalendarQuery>,
) -> Result<impl Responder> {
    let now = chrono::Utc::now();
    let start = query.start.clone()
        .unwrap_or_else(|| now.format("%Y-%m-%d").to_string());
    let end = query.end.clone()
        .unwrap_or_else(|| (now + chrono::Duration::days(30)).format("%Y-%m-%d").to_string());

    forward::<RadarrClient>(
        radarr
            .request(Method::GET, "/calendar")
            .query(&[("start", start.as_str()), ("end", end.as_str())]),
    )
    .await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(calendar);
}
