use actix_web::{get, web, Responder};
use serde::Deserialize;
use reqwest::Method;
use crate::arr::forward;
use crate::http_error::Result;
use crate::sonarr::client::SonarrClient;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueuePage {
    page: Option<u32>,
    page_size: Option<u32>,
}

/// The download queue, a page at a time (50 items unless `pageSize` says otherwise).
#[get("/queue")]
async fn queue(
    req: actix_web::HttpRequest,
    sonarr: web::Data<SonarrClient>,
    paging: web::Query<QueuePage>,
) -> Result<impl Responder> {
    crate::users::require(&req, crate::users::Permission::ActivityView).await?;
    let page = paging.page.unwrap_or(1).max(1).to_string();
    let page_size = paging.page_size.unwrap_or(50).clamp(1, 200).to_string();
    forward::<SonarrClient>(
        sonarr
            .request(Method::GET, "/queue")
            .query(&[("page", page.as_str()), ("pageSize", page_size.as_str()), ("includeSeries", "true"), ("includeEpisode", "true")]),
    )
    .await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(queue);
}
