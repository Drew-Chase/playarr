use crate::asset_endpoint::AssetsAppConfig;
use actix_web::{App, HttpResponse, HttpServer, middleware, web};
use color_eyre::eyre::Result;
use log::*;
use serde_json::json;
use vite_actix::proxy_vite_options::ProxyViteOptions;
use vite_actix::start_vite_server;

use watch_party::websocket::WsMessage;

mod asset_endpoint;
mod auth;
pub mod config;
mod discover;
mod downloads;
mod http_error;
mod introdb;
mod plex;
mod radarr;
mod settings;
mod sonarr;

mod watch_party;

#[cfg(test)]
mod tests;
mod status_endpoints;

pub static DEBUG: bool = cfg!(debug_assertions);

pub async fn run() -> Result<()> {
    color_eyre::install()?;
    let port: u16 = std::env::var("PLAYARR_PORT")
        .unwrap_or("8080".to_string())
        .parse()
        .unwrap_or(8080);
    pretty_env_logger::env_logger::builder()
        .filter_level(if DEBUG {
            LevelFilter::Debug
        } else {
            LevelFilter::Info
        })
        .format_timestamp(None)
        .init();

    info!("Starting PlayServer v{}...", env!("CARGO_PKG_VERSION"));
    status_endpoints::START_TIME.get_or_init(|| chrono::Utc::now().timestamp_millis() as u64);

    // Initialize shared state
    let shared_config = config::init_shared_config();
    let plex_client = web::Data::new(plex::client::PlexClient::new(shared_config.clone()));
    let sonarr_client = web::Data::new(sonarr::client::SonarrClient::new(shared_config.clone()));
    let radarr_client = web::Data::new(radarr::client::RadarrClient::new(shared_config.clone()));
    let room_manager = web::Data::new(watch_party::room::RoomManager::new());
    let introdb_client = web::Data::new(introdb::client::IntroDbClient::new());
    let config_data = web::Data::new(shared_config.clone());
    let session_key = {
        let cfg = shared_config.read().expect("config lock poisoned");
        web::Data::new(
            auth::session::SessionKey::from_hex(&cfg.security.session_secret)
                .expect("session secret is generated at startup"),
        )
    };
    let health_state = web::Data::new(status_endpoints::new_health_state());

    // Spawn download watcher: asks Sonarr/Radarr to import finished downloads promptly
    {
        let cfg = shared_config.clone();
        let sonarr = sonarr_client.clone();
        let radarr = radarr_client.clone();
        actix_web::rt::spawn(async move {
            downloads::watcher::run(cfg, sonarr, radarr).await;
        });
    }

    // Spawn health check task: every 30s, ping all configured services
    {
        let state = health_state.clone();
        let cfg = shared_config;
        let plex = plex_client.clone();
        let sonarr = sonarr_client.clone();
        let radarr = radarr_client.clone();
        actix_web::rt::spawn(async move {
            status_endpoints::run_health_checks(
                state.get_ref().clone(),
                cfg,
                plex,
                sonarr,
                radarr,
            )
            .await;
        });
    }

    // Spawn heartbeat task: broadcast the full playback state to every room with
    // connected users (every 500ms while playing, every 2s otherwise).
    let hb_rooms = room_manager.clone();
    actix_web::rt::spawn(async move {
        let mut interval = actix_web::rt::time::interval(std::time::Duration::from_millis(
            watch_party::room::HEARTBEAT_WATCHING_MS,
        ));
        loop {
            interval.tick().await;
            let ticks = hb_rooms.heartbeat_tick(watch_party::room::now_ms());
            for (room_id, snapshot) in ticks {
                hb_rooms.broadcast(&room_id, &WsMessage::heartbeat(snapshot)).await;
            }
        }
    });

    let server = HttpServer::new(move || {
        App::new()
            .wrap(middleware::Logger::default())
            .app_data(
                web::JsonConfig::default()
                    .limit(262144)
                    .error_handler(|err, _req| {
                        let error = json!({ "error": format!("{}", err) });
                        actix_web::error::InternalError::from_response(
                            err,
                            HttpResponse::BadRequest().json(error),
                        )
                        .into()
                    }),
            )
            .app_data(config_data.clone())
            .app_data(plex_client.clone())
            .app_data(sonarr_client.clone())
            .app_data(radarr_client.clone())
            .app_data(room_manager.clone())
            .app_data(introdb_client.clone())
            .app_data(health_state.clone())
            .app_data(session_key.clone())
            .service(
                web::scope("api")
                    // Every /api route needs a signed session except sign-in, setup and status.
                    .wrap(middleware::from_fn(auth::session::require_session))
                    .configure(status_endpoints::configure)
                    .configure(settings::endpoints::configure)
                    .configure(auth::plex_auth::configure)
                    .configure(auth::plex_auth::configure_setup)
                    .configure(plex::libraries::configure)
                    .configure(plex::media::configure)
                    .configure(plex::hub::configure)
                    .configure(plex::search::configure)
                    .configure(plex::timeline::configure)
                    .configure(|cfg: &mut web::ServiceConfig| {
                        cfg.service(
                            web::scope("/sonarr")
                                .configure(sonarr::series::configure)
                                .configure(sonarr::episodes::configure)
                                .configure(sonarr::calendar::configure)
                                .configure(sonarr::queue::configure)
                                .configure(sonarr::profiles::configure)
                                .configure(sonarr::commands::configure)
                                .configure(sonarr::releases::configure),
                        );
                    })
                    .configure(|cfg: &mut web::ServiceConfig| {
                        cfg.service(
                            web::scope("/radarr")
                                .configure(radarr::movies::configure)
                                .configure(radarr::calendar::configure)
                                .configure(radarr::queue::configure)
                                .configure(radarr::profiles::configure)
                                .configure(radarr::commands::configure)
                                .configure(radarr::releases::configure),
                        );
                    })
                    .configure(discover::tmdb::configure)
                    .configure(introdb::configure)
                    .configure(downloads::configure)

                    .configure(watch_party::configure)
                    .configure(plex::users::configure),
            )
            .configure_frontend_routes()
    })
    .workers(4)
    .bind(format!("0.0.0.0:{port}", port = port))?
    .run();

    info!(
        "Starting {} server at http://127.0.0.1:{}...",
        if DEBUG { "development" } else { "production" },
        port
    );

    if DEBUG {
	    ProxyViteOptions::default().disable_logging().build().map_err(|e| color_eyre::eyre::eyre!("{e}"))?;
        #[allow(clippy::zombie_processes)]
        start_vite_server().expect("Failed to start vite server");
    }

    let stop_result = server.await;
    debug!("Server stopped");

    Ok(stop_result?)
}
