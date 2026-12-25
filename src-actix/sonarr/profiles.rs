use actix_web::{get, web, Responder};
use reqwest::Method;
use crate::arr::forward;
use crate::http_error::Result;
use crate::sonarr::client::SonarrClient;

#[get("/qualityprofile")]
async fn quality_profiles(
    sonarr: web::Data<SonarrClient>,
) -> Result<impl Responder> {
    forward::<SonarrClient>(
        sonarr.request(Method::GET, "/qualityprofile"),
    )
    .await
}

#[get("/rootfolder")]
async fn root_folders(
    sonarr: web::Data<SonarrClient>,
) -> Result<impl Responder> {
    forward::<SonarrClient>(
        sonarr.request(Method::GET, "/rootfolder"),
    )
    .await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(quality_profiles).service(root_folders);
}
