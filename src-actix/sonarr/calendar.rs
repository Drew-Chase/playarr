use actix_web::{get, web, Responder};
use serde::Deserialize;
use reqwest::Method;
use crate::arr::forward;
use crate::http_error::Result;
use crate::sonarr::client::SonarrClient;

#[derive(Deserialize)]
struct CalendarQuery {
    start: Option<String>,
    end: Option<String>,
}

#[get("/calendar")]
async fn calendar(
    sonarr: web::Data<SonarrClient>,
    query: web::Query<CalendarQuery>,
) -> Result<impl Responder> {
    let now = chrono::Utc::now();
    let start = query.start.clone()
        .unwrap_or_else(|| now.format("%Y-%m-%d").to_string());
    let end = query.end.clone()
        .unwrap_or_else(|| (now + chrono::Duration::days(14)).format("%Y-%m-%d").to_string());

    forward::<SonarrClient>(
        sonarr
            .request(Method::GET, "/calendar")
            .query(&[("start", start.as_str()), ("end", end.as_str()), ("includeSeries", "true")]),
    )
    .await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(calendar);
}
