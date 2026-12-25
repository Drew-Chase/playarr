use actix_web::{get, web, Responder};
use reqwest::Method;
use crate::arr::forward;
use crate::http_error::Result;
use crate::radarr::client::RadarrClient;

#[get("/qualityprofile")]
async fn quality_profiles(
    radarr: web::Data<RadarrClient>,
) -> Result<impl Responder> {
    forward::<RadarrClient>(
        radarr.request(Method::GET, "/qualityprofile"),
    )
    .await
}

#[get("/rootfolder")]
async fn root_folders(
    radarr: web::Data<RadarrClient>,
) -> Result<impl Responder> {
    forward::<RadarrClient>(
        radarr.request(Method::GET, "/rootfolder"),
    )
    .await
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(quality_profiles).service(root_folders);
}
