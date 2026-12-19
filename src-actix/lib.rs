use crate::asset_endpoint::AssetsAppConfig;
use actix_web::{App, HttpResponse, HttpServer, middleware, web};
use color_eyre::eyre::Result;
use log::*;
use serde_json::json;
use tokio::sync::oneshot;
use vite_actix::proxy_vite_options::ProxyViteOptions;
use vite_actix::start_vite_server;

use watch_party::websocket::WsMessage;

mod asset_endpoint;
mod db;
mod devices;
mod auth;
mod backup;
pub mod config;
mod discover;
mod downloads;
mod headers;
mod host;
mod ical;
mod tasks;
mod http_error;
mod introdb;
mod notifications;
mod plex;
mod push;
mod arr;
mod radarr;
mod requests;
mod update;
mod logs;
mod settings;
mod sonarr;
mod users;
mod indexers;
mod usenet;

mod watch_party;
mod watchlist;

#[cfg(test)]
mod tests;
mod status_endpoints;
mod discovery;
#[cfg(feature = "tray")]
mod tray;

pub static DEBUG: bool = cfg!(debug_assertions);

/// Starts Playarr. Desktop builds show a system tray icon unless running headless (see `tray::headless`); every
/// other build, and a headless desktop build, just serves until it is stopped.
pub fn main() -> Result<()> {
    update::init();
    #[cfg(all(windows, feature = "tray"))]
    tray::attach_parent_console();
    color_eyre::install()?;
    logs::init(if DEBUG {
        LevelFilter::Debug
    } else {
        LevelFilter::Info
    });

    #[cfg(feature = "tray")]
    if !tray::headless() {
        let url = format!("http://localhost:{}", port());
        return tray::run(url, |shutdown| serve_blocking(Some(shutdown)));
    }
    serve_blocking(None)?;
    if update::restart_requested() {
        return Err(update::restart().into());
    }
    Ok(())
}

/// The port Playarr listens on (`PLAYARR_PORT`, 8080 by default).
pub(crate) fn port() -> u16 {
    std::env::var("PLAYARR_PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .unwrap_or(8080)
}

fn serve_blocking(shutdown: Option<oneshot::Receiver<()>>) -> Result<()> {
    actix_web::rt::System::new().block_on(run(shutdown))
}

/// Serves until the process is stopped or, when given, until `shutdown` resolves.
pub async fn run(shutdown: Option<oneshot::Receiver<()>>) -> Result<()> {
    let port = port();

    info!("Starting PlayServer v{}...", env!("CARGO_PKG_VERSION"));
    status_endpoints::START_TIME.get_or_init(|| chrono::Utc::now().timestamp_millis() as u64);

    // A backup restored from the browser goes into place before anything reads the files.
    {
        let config_path = config::config_path();
        let root = config_path.parent().map(std::path::Path::to_path_buf).unwrap_or_default();
        backup::apply_pending(&root, &config_path, &db::database_path());
    }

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
    // Apps find the server on the local network (`[apps] announce`).
    let discovery = web::Data::new(discovery::Discovery::default());
    discovery.apply(shared_config.read().map(|c| c.apps.announce).unwrap_or(true));
    let database = db::Db::open(&db::database_path())?;
    let usenet = web::Data::new(usenet::Usenet::new(shared_config.clone(), database.clone()));
    let indexers = web::Data::new(indexers::Indexers::new(shared_config.clone(), database.clone()));
    let rss = web::Data::new(indexers::rss::Rss::new(indexers.get_ref().clone(), usenet.get_ref().clone()));
    actix_web::rt::spawn(rss.get_ref().clone().run());
    let notifications = web::Data::new(notifications::Notifications::new(shared_config.clone()));
    actix_web::rt::spawn(notifications.get_ref().clone().run());
    notifications::watch::start(&notifications, shared_config.clone(), plex_client.clone());
    let logs = web::Data::new(logs::Logs::new());
    let updates = web::Data::new(update::Updates::shared());
    actix_web::rt::spawn(updates.get_ref().clone().run(
        shared_config.clone(),
        plex_client.clone(),
        notifications.clone(),
        database.clone(),
    ));
    let host = web::Data::new(host::Host::new(shared_config.clone()));
    actix_web::rt::spawn(host.get_ref().clone().run(sonarr_client.clone(), radarr_client.clone()));
    // Samples Plex every minute for the statistics Plex doesn't keep.
    actix_web::rt::spawn(plex::history::run_recorder(plex_client.clone(), database.clone()));
    actix_web::rt::spawn(requests::run(
        database.clone(),
        shared_config.clone(),
        plex_client.clone(),
        radarr_client.clone(),
        sonarr_client.clone(),
    ));
    actix_web::rt::spawn(tasks::run_db_maintenance(database.clone()));
    let backups = web::Data::new(backup::Backups::new(
        db::database_path().parent().map(std::path::Path::to_path_buf).unwrap_or_default(),
        shared_config.clone(),
        database.clone(),
    ));
    actix_web::rt::spawn(backups.get_ref().clone().run());
    let header_index = web::Data::new(headers::HeaderIndex::new(shared_config.clone(), database.clone()));
    actix_web::rt::spawn(header_index.get_ref().clone().run());
    let devices = web::Data::new(devices::Devices::new(database.clone()));
    devices.load().await?;
    let users = web::Data::new(users::Users::new(database, shared_config.clone()));
    // Push notifications to the apps, through Expo's push service.
    let push = web::Data::new(push::Push::new(users.db.clone(), users.get_ref().clone()));
    actix_web::rt::spawn(push.get_ref().clone().run());
    actix_web::rt::spawn(push::media::run(push.get_ref().clone(), plex_client.clone(), shared_config.clone()));
    usenet.start().await?;

    // Spawn download watcher: asks Sonarr/Radarr to import finished downloads promptly
    {
        let cfg = shared_config.clone();
        let sonarr = sonarr_client.clone();
        let radarr = radarr_client.clone();
        let usenet = usenet.clone();
        actix_web::rt::spawn(async move {
            downloads::watcher::run(cfg, sonarr, radarr, usenet).await;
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
            .app_data(users.clone())
            .app_data(usenet.clone())
            .app_data(indexers.clone())
            .app_data(rss.clone())
            .app_data(host.clone())
            .app_data(notifications.clone())
            .app_data(updates.clone())
            .app_data(logs.clone())
            .app_data(backups.clone())
            .app_data(header_index.clone())
            .app_data(devices.clone())
            .app_data(discovery.clone())
            .app_data(push.clone())
            .service(
                web::scope("api")
                    // Every /api route needs a signed session except sign-in, setup and status.
                    // Records successful changes made under a permission.
                    .wrap(middleware::from_fn(users::audit))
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
                    .configure(plex::playlists::configure)
                    .configure(plex::collections::configure)
                    .configure(plex::metadata::configure)
                    .configure(requests::configure)
                    .configure(|cfg: &mut web::ServiceConfig| {
                        cfg.service(
                            web::scope("/sonarr")
                                .configure(sonarr::series::configure)
                                .configure(sonarr::episodes::configure)
                                .configure(sonarr::calendar::configure)
                                .configure(sonarr::queue::configure)
                                .configure(sonarr::profiles::configure)
                                .configure(sonarr::commands::configure)
                                .configure(sonarr::releases::configure)
                                .configure(arr::configure::<sonarr::client::SonarrClient>),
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
                                .configure(radarr::releases::configure)
                                .configure(radarr::collections::configure)
                                .configure(arr::configure::<radarr::client::RadarrClient>),
                        );
                    })
                    .configure(discover::tmdb::configure)
                    .configure(introdb::configure)
                    .configure(downloads::configure)
                    .configure(usenet::configure)
                    .configure(indexers::configure)
                    .configure(host::configure)
                    .configure(notifications::endpoints::configure)
                    .configure(update::configure)
                    .configure(logs::configure)
                    .configure(watch_party::configure)
                    .configure(plex::users::configure)
                    .configure(plex::shares::configure)
                    .configure(plex::sessions::configure)
                    .configure(plex::statistics::configure)
                    .configure(plex::server_settings::configure)
                    .configure(plex::library_admin::configure)
                    .configure(plex::server_maintenance::configure)
                    .configure(plex::optimize::configure)
                    .configure(plex::online_extras::configure)
                    .configure(plex::history::configure)
                    .configure(users::endpoints::configure)
                    .configure(users::preferences::configure)
                    .configure(watchlist::configure)
                    .configure(ical::configure)
                    .configure(devices::configure)
                    .configure(push::endpoints::configure)
                    .configure(tasks::configure)
                    .configure(backup::configure)
                    .configure(headers::configure),
            )
            // Sonarr and Radarr reach the built-in downloader here, by API key, not session.
            .configure(usenet::sabapi::configure)
            // And all of the indexers as one Newznab indexer.
            .configure(indexers::proxy::configure)
            // Calendar apps subscribe here, by the token in the link.
            .configure(ical::configure_public)
            .configure_frontend_routes()
    })
    .workers(4)
    .shutdown_timeout(5)
    .bind(format!("0.0.0.0:{port}", port = port))?
    .run();

    let handle = server.handle();
    actix_web::rt::spawn(async move {
        // Quit or Restart in the tray, or an update from the browser.
        let asked = async {
            match shutdown {
                Some(shutdown) => {
                    if shutdown.await.is_err() {
                        std::future::pending::<()>().await;
                    }
                }
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            () = asked => {}
            () = update::stopped() => {}
        }
        info!("Stopping server...");
        handle.stop(true).await;
    });

    info!(
        "Starting {} server at http://127.0.0.1:{}...",
        if DEBUG { "development" } else { "production" },
        port
    );

    let vite = if DEBUG {
        // The web UI lives in apps/web of the pnpm workspace; vite-actix would
        // only look for vite.config.ts in the working directory and above it.
        ProxyViteOptions::default()
            .working_directory(concat!(env!("CARGO_MANIFEST_DIR"), "/apps/web"))
            .disable_logging()
            .build()
            .map_err(|e| color_eyre::eyre::eyre!("{e}"))?;
        Some(start_vite_server().expect("Failed to start vite server"))
    } else {
        None
    };

    let stop_result = server.await;
    debug!("Server stopped");
    // Quit and Restart from the tray end the server, not the process group, so Vite has to be stopped here.
    if let Some(mut vite) = vite {
        let _ = vite.kill();
        let _ = vite.wait();
    }

    Ok(stop_result?)
}
