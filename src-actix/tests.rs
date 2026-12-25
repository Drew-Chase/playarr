use actix_web::{web, App, test};
use serde_json::{json, Value};
use std::sync::{Arc, RwLock};
use wiremock::{Mock, MockServer, ResponseTemplate};
use wiremock::matchers::{body_string_contains, header, method, path, query_param};

use crate::config::models::*;
use crate::config::SharedConfig;
use crate::plex::client::PlexClient;
use crate::sonarr::client::SonarrClient;
use crate::radarr::client::RadarrClient;
use crate::watch_party::room::RoomManager;
use actix_web::cookie::Cookie;

/// Session signing key shared by the test app and test cookies.
fn test_session_key() -> crate::auth::session::SessionKey {
    crate::auth::session::SessionKey::from_hex(&"5a".repeat(64)).unwrap()
}

/// Build a signed admin session cookie for test requests.
/// The mock configs use admin_user_id=0, so the cookie encodes user_id 0.
fn admin_cookie() -> Cookie<'static> {
    crate::auth::session::session_cookie(&test_session_key(), 0, "test-token", "test-token")
}

fn mock_config(plex_url: &str, plex_token: &str) -> SharedConfig {
    Arc::new(RwLock::new(AppConfig {
        plex: PlexConfig {
            url: plex_url.to_string(),
            token: plex_token.to_string(),
            client_id: "test-client-id".to_string(),
            admin_user_id: 0,
        },
        sonarr: SonarrConfig::default(),
        radarr: RadarrConfig::default(),
        download_clients: vec![],
        security: SecurityConfig::default(),
        ..Default::default()
    }))
}

fn full_mock_config(plex_url: &str, sonarr_url: &str, radarr_url: &str) -> SharedConfig {
    Arc::new(RwLock::new(AppConfig {
        plex: PlexConfig {
            url: plex_url.to_string(),
            token: "test-token-abc123".to_string(),
            client_id: "test-client-id".to_string(),
            admin_user_id: 0,
        },
        sonarr: SonarrConfig {
            url: sonarr_url.to_string(),
            api_key: "sonarr-key".to_string(),
        },
        radarr: RadarrConfig {
            url: radarr_url.to_string(),
            api_key: "radarr-key".to_string(),
        },
        download_clients: vec![],
        security: SecurityConfig::default(),
        ..Default::default()
    }))
}

/// Macro to build the test app inline so the compiler can infer all types.
macro_rules! test_app {
    ($config:expr) => {{
        let sc: SharedConfig = $config;
        let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), sc.clone());
        test_app!(sc, users)
    }};
    ($config:expr, $users:expr) => {{
        let sc: SharedConfig = $config;
        let plex_client = web::Data::new(PlexClient::new(sc.clone()));
        let sonarr_client = web::Data::new(SonarrClient::new(sc.clone()));
        let radarr_client = web::Data::new(RadarrClient::new(sc.clone()));
        let room_manager = web::Data::new(RoomManager::new());
        let usenet = web::Data::new(crate::usenet::Usenet::new(sc.clone(), crate::db::Db::open_temporary().unwrap()));
        let indexers = web::Data::new(crate::indexers::Indexers::new(sc.clone(), crate::db::Db::open_temporary().unwrap()));
        let rss = web::Data::new(crate::indexers::rss::Rss::new(indexers.get_ref().clone(), usenet.get_ref().clone()));
        let users = web::Data::new($users.clone());
        let backups = web::Data::new(crate::backup::Backups::new(
            std::env::temp_dir().join(format!("playarr-test-backups-{}", uuid::Uuid::new_v4().simple())),
            sc.clone(),
            crate::db::Db::open_temporary().unwrap(),
        ));
        let config_data = web::Data::new(sc);
        test::init_service(
            App::new()
                .app_data(config_data.clone())
                .app_data(users)
                .app_data(web::Data::new(test_session_key()))
                .app_data(plex_client)
                .app_data(sonarr_client)
                .app_data(radarr_client)
                .app_data(room_manager)
                .app_data(web::Data::new(crate::introdb::client::IntroDbClient::new()))
                .app_data(usenet)
                .app_data(backups)
                .app_data(web::Data::new(crate::devices::Devices::new(crate::db::Db::open_temporary().unwrap())))
                .app_data(web::Data::new(crate::discovery::Discovery::default()))
                .app_data(web::Data::new(crate::headers::HeaderIndex::new(config_data.get_ref().clone(), crate::db::Db::open_temporary().unwrap())))
                .app_data(indexers)
                .app_data(rss)
                .app_data(web::Data::new(crate::notifications::Notifications::new(config_data.get_ref().clone())))
                .app_data(web::Data::new(crate::host::Host::new(config_data.get_ref().clone())))
                .app_data(web::Data::new(crate::update::Updates::from("http://127.0.0.1:9")))
                .app_data(web::Data::new(crate::logs::Logs::at(std::env::temp_dir().join("playarr-no-logs"))))
                .service(
                    web::scope("/api")
                        .wrap(actix_web::middleware::from_fn(crate::users::audit))
                        .wrap(actix_web::middleware::from_fn(crate::auth::session::require_session))
                        .configure(crate::status_endpoints::configure)
                        .configure(crate::settings::endpoints::configure)
                        .configure(crate::auth::plex_auth::configure)
                        .configure(crate::auth::plex_auth::configure_setup)
                        .configure(crate::plex::libraries::configure)
                        .configure(crate::plex::media::configure)
                        .configure(crate::plex::hub::configure)
                        .configure(crate::introdb::configure)
                        .configure(crate::plex::search::configure)
                        .configure(crate::plex::timeline::configure)
                        .configure(crate::plex::playlists::configure)
                        .configure(crate::plex::collections::configure)
                        .configure(crate::plex::metadata::configure)
                        .configure(crate::requests::configure)
                        .configure(crate::usenet::configure)
                        .configure(crate::indexers::configure)
                        .configure(crate::host::configure)
                        .configure(crate::notifications::endpoints::configure)
                        .configure(crate::update::configure)
                        .configure(crate::logs::configure)
                        .configure(crate::plex::sessions::configure)
                        .configure(crate::plex::statistics::configure)
                        .configure(crate::plex::server_settings::configure)
                        .configure(crate::plex::library_admin::configure)
                        .configure(crate::plex::server_maintenance::configure)
                        .configure(crate::plex::optimize::configure)
                        .configure(crate::plex::online_extras::configure)
                        .configure(crate::plex::history::configure)
                        .configure(crate::plex::users::configure)
                        .configure(crate::plex::shares::configure)
                        .configure(|cfg: &mut web::ServiceConfig| {
                            cfg.service(
                                web::scope("/sonarr")
                                    .configure(crate::sonarr::series::configure)
                                    .configure(crate::sonarr::episodes::configure)
                                    .configure(crate::sonarr::calendar::configure)
                                    .configure(crate::sonarr::queue::configure)
                                    .configure(crate::sonarr::commands::configure)
                                    .configure(crate::arr::configure::<SonarrClient>),
                            );
                        })
                        .configure(|cfg: &mut web::ServiceConfig| {
                            cfg.service(
                                web::scope("/radarr")
                                    .configure(crate::radarr::movies::configure)
                                    .configure(crate::radarr::calendar::configure)
                                    .configure(crate::radarr::queue::configure)
                                    .configure(crate::radarr::collections::configure)
                                    .configure(crate::arr::configure::<RadarrClient>),
                            );
                        })
                        .configure(crate::discover::tmdb::configure)
                        .configure(crate::downloads::configure)
                        .configure(crate::watch_party::configure)
                        .configure(crate::users::endpoints::configure)
                        .configure(crate::users::preferences::configure)
                        .configure(crate::watchlist::configure)
                        .configure(crate::ical::configure)
                        .configure(crate::devices::configure)
                        .configure(crate::tasks::configure)
                        .configure(crate::backup::configure)
                        .configure(crate::headers::configure),
                )
                .configure(crate::indexers::proxy::configure)
                .configure(crate::ical::configure_public),
        )
        .await
    }};
}

// ─── Settings ────────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn settings_get_returns_redacted_config() {
    let config = mock_config("http://plex.local:32400", "secret-token");
    let app = test_app!(config);

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/settings").cookie(admin_cookie()).to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["plex"]["has_token"], true);
    assert_eq!(body["plex"]["url"], "http://plex.local:32400");
    // Token itself should NOT appear in redacted output
    assert!(body["plex"].get("token").is_none());
}

// Frontend sends {url, token: token || undefined} — when token input is empty,
// JS `"" || undefined` = `undefined`, which JSON.stringify drops entirely.
// So the real payload is just {"url": "..."} with NO token field.
#[actix_rt::test]
async fn settings_update_plex_frontend_save_url_only() {
    let config = mock_config("http://192.168.1.75:32400/", "valid-plex-auth-token");
    let app = test_app!(config.clone());

    // Exactly what the frontend sends: only the URL, no token field
    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/plex")
        .set_json(json!({ "url": "http://192.168.1.75:32400/" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let cfg = config.read().unwrap();
    assert_eq!(cfg.plex.url, "http://192.168.1.75:32400/");
    assert_eq!(cfg.plex.token, "valid-plex-auth-token", "Token must be preserved when not included in request");
}

// When the user explicitly types both URL and token in the settings form
#[actix_rt::test]
async fn settings_update_plex_with_url_and_token() {
    let config = mock_config("", "");
    let app = test_app!(config.clone());

    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/plex")
        .set_json(json!({ "url": "http://192.168.1.75:32400/", "token": "manually-entered-token" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let cfg = config.read().unwrap();
    assert_eq!(cfg.plex.url, "http://192.168.1.75:32400/");
    assert_eq!(cfg.plex.token, "manually-entered-token");
}

/// How Plex answers a request made with the owner's token from the config.
async fn owner_token_status(config: &SharedConfig) -> u16 {
    use actix_web::ResponseError;
    let plex = PlexClient::new(config.clone());
    let sent = match plex.get("/library/sections") {
        Ok(req) => plex.send_json(req).await,
        Err(e) => Err(e),
    };
    match sent {
        Ok(_) => 200,
        Err(e) => e.status_code().as_u16(),
    }
}

// Simulate the real bug scenario:
// 1. Token exists (from PIN auth)
// 2. User saves settings (URL only) — token must survive
// 3. Plex API call must use the surviving token (verified via header match)
#[actix_rt::test]
async fn settings_save_preserves_token_for_plex_api_calls() {
    let mock_server = MockServer::start().await;

    // Plex mock that REQUIRES the correct token as query parameter
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .and(header("X-Plex-Token", "my-secret-plex-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": {
                "Directory": [
                    {"key": "1", "title": "Movies", "type": "movie"}
                ]
            }
        })))
        .mount(&mock_server).await;

    // Also mount a catch-all that returns 401 for wrong/missing token
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(401).set_body_string("Unauthorized"))
        .mount(&mock_server).await;

    let config = mock_config(&mock_server.uri(), "my-secret-plex-token");
    let app = test_app!(config.clone());

    // Step 1: Verify libraries work BEFORE settings save
    assert_eq!(owner_token_status(&config).await, 200, "Libraries should work before settings save");

    // Step 2: Save settings with URL only (no token) — mimics frontend
    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/plex")
        .set_json(json!({ "url": mock_server.uri() }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    // Step 3: Verify token is still in config
    {
        let cfg = config.read().unwrap();
        assert_eq!(cfg.plex.token, "my-secret-plex-token", "Token must survive settings save");
    }

    // Step 4: Verify libraries STILL work AFTER settings save (token sent correctly)
    assert_eq!(owner_token_status(&config).await, 200, "Libraries must still work after settings save — token must be sent in X-Plex-Token header");
}

// Simulate PIN auth writing token, then settings save, then Plex API
#[actix_rt::test]
async fn pin_auth_then_settings_save_then_plex_api() {
    let mock_server = MockServer::start().await;

    // Plex mock requires the auth token as query parameter
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .and(header("X-Plex-Token", "token-from-pin-auth"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": {
                "Directory": [{"key": "1", "title": "Movies", "type": "movie"}]
            }
        })))
        .mount(&mock_server).await;

    // 401 for wrong token
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(401).set_body_string("Unauthorized"))
        .mount(&mock_server).await;

    // Start with URL set but NO token (user hasn't authenticated yet)
    let config = mock_config(&mock_server.uri(), "");
    let app = test_app!(config.clone());

    // Step 1: Libraries should fail (no token)
    assert_eq!(owner_token_status(&config).await, 401, "Should fail without token");

    // Step 2: Simulate what poll_pin does — write token directly to shared config
    {
        let mut cfg = config.write().unwrap();
        cfg.plex.token = "token-from-pin-auth".to_string();
    }

    // Step 3: Libraries should now work
    assert_eq!(owner_token_status(&config).await, 200, "Should work after PIN auth sets token");

    // Step 4: Frontend saves settings (URL only) — this is the bug scenario
    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/plex")
        .set_json(json!({ "url": mock_server.uri() }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    // Step 5: Libraries must STILL work after settings save
    assert_eq!(owner_token_status(&config).await, 200, "BUG: Settings save wiped the auth token — libraries return 401 after saving URL");
}

#[actix_rt::test]
async fn settings_update_sonarr() {
    let config = mock_config("", "");
    let app = test_app!(config.clone());

    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/sonarr")
        .set_json(json!({ "url": "http://sonarr:8989", "api_key": "test-key" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let cfg = config.read().unwrap();
    assert_eq!(cfg.sonarr.url, "http://sonarr:8989");
    assert_eq!(cfg.sonarr.api_key, "test-key");
}

#[actix_rt::test]
async fn settings_update_radarr() {
    let config = mock_config("", "");
    let app = test_app!(config.clone());

    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/radarr")
        .set_json(json!({ "url": "http://radarr:7878", "api_key": "radarr-key" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let cfg = config.read().unwrap();
    assert_eq!(cfg.radarr.url, "http://radarr:7878");
}

#[actix_rt::test]
async fn settings_update_download_clients() {
    let config = mock_config("", "");
    let app = test_app!(config.clone());

    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/settings/download-clients")
        .set_json(json!([{
            "name": "SABnzbd", "type": "sabnzbd", "url": "http://sab:8080",
            "api_key": "sab-key", "username": "", "password": "", "enabled": true
        }]))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let cfg = config.read().unwrap();
    assert_eq!(cfg.download_clients.len(), 1);
    assert_eq!(cfg.download_clients[0].name, "SABnzbd");
}

#[actix_rt::test]
async fn settings_save_keeps_saved_secrets_when_form_sends_empty() {
    let config = full_mock_config("http://plex.local:32400", "http://sonarr.local", "http://radarr.local");
    config.write().unwrap().download_clients = vec![DownloadClientConfig {
        name: "SAB".into(),
        client_type: DownloadClientType::Sabnzbd,
        url: "http://sab.local".into(),
        api_key: "sab-key".into(),
        username: "user".into(),
        password: "pass".into(),
        enabled: true,
    }];
    let app = test_app!(config.clone());

    // The forms send "" for secrets they can't display.
    for (uri, body) in [
        ("/api/settings/sonarr", json!({"url": "http://sonarr2.local", "api_key": ""})),
        ("/api/settings/radarr", json!({"url": "http://radarr2.local", "api_key": ""})),
        ("/api/settings/plex", json!({"url": "http://plex2.local:32400", "token": ""})),
        ("/api/settings/download-clients", json!([{
            "name": "SAB", "type": "sabnzbd", "url": "http://sab2.local",
            "api_key": "", "username": "", "password": "", "enabled": true
        }])),
    ] {
        let req = test::TestRequest::put().cookie(admin_cookie()).uri(uri).set_json(body).to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 200, "{uri}");
    }

    let cfg = config.read().unwrap();
    assert_eq!(cfg.sonarr.url, "http://sonarr2.local");
    assert_eq!(cfg.sonarr.api_key, "sonarr-key");
    assert_eq!(cfg.radarr.api_key, "radarr-key");
    assert_eq!(cfg.plex.url, "http://plex2.local:32400");
    assert_eq!(cfg.plex.token, "test-token-abc123");
    let sab = &cfg.download_clients[0];
    assert_eq!(sab.url, "http://sab2.local");
    assert_eq!((sab.api_key.as_str(), sab.username.as_str(), sab.password.as_str()), ("sab-key", "user", "pass"));
}

#[actix_rt::test]
async fn settings_save_replaces_secrets_when_provided() {
    let config = full_mock_config("http://plex.local:32400", "http://sonarr.local", "http://radarr.local");
    let app = test_app!(config.clone());

    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/settings/sonarr")
        .set_json(json!({"url": "http://sonarr.local", "api_key": "new-key"})).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    assert_eq!(config.read().unwrap().sonarr.api_key, "new-key");
}

#[actix_rt::test]
async fn settings_test_unknown_service_returns_400() {
    let app = test_app!(mock_config("", ""));

    let req = test::TestRequest::post().cookie(admin_cookie()).uri("/api/settings/test/unknown").cookie(admin_cookie()).set_json(json!({})).to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], false);
}

#[actix_rt::test]
async fn settings_test_plex_unconfigured_returns_400() {
    let app = test_app!(mock_config("", ""));

    let req = test::TestRequest::post().cookie(admin_cookie()).uri("/api/settings/test/plex").cookie(admin_cookie()).set_json(json!({})).to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], false);
    assert!(body["message"].as_str().unwrap().contains("not configured"));
}

// ─── Auth ────────────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn auth_get_user_without_token_returns_401() {
    let app = test_app!(mock_config("http://plex.local:32400", ""));

    let req = test::TestRequest::get().uri("/api/auth/user").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_rt::test]
async fn auth_logout_clears_token() {
    let config = mock_config("http://plex.local:32400", "some-token");
    let app = test_app!(config.clone());

    let req = test::TestRequest::post().cookie(admin_cookie()).uri("/api/auth/logout").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    // Verify the Set-Cookie header clears the token
    let cookie_header = resp.response().headers()
        .get("set-cookie")
        .expect("Logout should set a cookie header")
        .to_str()
        .unwrap()
        .to_string();
    assert!(cookie_header.contains("plex_user_token="), "Should clear plex_user_token cookie");

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], true);
}

#[actix_rt::test]
async fn requests_without_a_session_are_rejected() {
    let app = test_app!(mock_config("http://plex.local:32400", "admin-token"));

    let req = test::TestRequest::get().uri("/api/libraries").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_rt::test]
async fn forged_session_cookie_is_rejected() {
    let app = test_app!(mock_config("http://plex.local:32400", "admin-token"));

    // Claims to be the admin (user 0) without the server's signature.
    for uri in ["/api/settings", "/api/libraries", "/api/watch-party/rooms"] {
        let req = test::TestRequest::get()
            .cookie(Cookie::new("plex_user_token", "0:x:x"))
            .uri(uri)
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 401, "{uri} accepted a forged cookie");
        let cleared = resp.response().headers().get("set-cookie")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with("plex_user_token=;"));
        assert!(cleared, "forged cookie should be cleared");
    }
}

#[actix_rt::test]
async fn public_routes_work_without_a_session() {
    let app = test_app!(mock_config("http://plex.local:32400", ""));

    let req = test::TestRequest::post().uri("/api/auth/logout").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
}

#[actix_rt::test]
async fn health_answers_without_a_session_or_upstreams() {
    // No mock server: the probe must not depend on Plex being reachable.
    let app = test_app!(mock_config("http://127.0.0.1:9", ""));

    let req = test::TestRequest::get().uri("/api/health").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: serde_json::Value = test::read_body_json(resp).await;
    assert_eq!(body["status"], "ok");
    // What apps read to recognize the server and check it is new enough.
    assert_eq!(body["product"], "playarr");
    assert_eq!(body["apiLevel"], crate::status_endpoints::API_LEVEL);
    assert_eq!(body["minAppApiLevel"], crate::status_endpoints::MIN_APP_API_LEVEL);
    assert!(body["version"].is_string() && body["name"].is_string());
}

#[actix_rt::test]
async fn media_proxies_reject_path_traversal() {
    // No mock server: a rejected path must never reach Plex.
    let app = test_app!(mock_config("http://127.0.0.1:9", "admin-token"));

    for uri in [
        "/api/media/transcode/session/%2e%2e/%2e%2e/%2e%2e/library/sections",
        "/api/media/transcode/library/sections",
        "/api/media/stream-proxy/library/parts/%2e%2e/%2e%2e/status/sessions",
        "/api/media/stream-proxy/library/sections",
        "/api/media/image?path=http%3A%2F%2F192.168.1.1%2Fadmin",
        // An encoded slash in the id must not climb out of /library/metadata/ or /playlists/.
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/thumb",
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/art",
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/bif",
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/children",
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/allLeaves",
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/related",
        "/api/media/..%2F..%2F:%2Fprefs%3Fx=/stream",
        "/api/media/..%2F..%2F:%2Fprefs",
        "/api/hubs/playlists/..%2F:%2Fprefs",
        "/api/hubs/playlists/..%2F:%2Fprefs%3Fx=/items",
        "/api/introdb/..%2F..%2F:%2Fprefs",
    ] {
        let req = test::TestRequest::get().cookie(admin_cookie()).uri(uri).to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 400, "{uri} should be rejected");
    }
}

/// What the owner's token may never fetch for a viewer: Plex's settings, by any of the image routes.
#[actix_rt::test]
async fn image_routes_only_pass_images_on() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "secret": 1 })))
        .expect(0)
        .mount(&server).await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/7/thumb"))
        .respond_with(ResponseTemplate::new(200).set_body_raw("jpeg", "image/jpeg"))
        .mount(&server).await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/7/art"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": {} })))
        .mount(&server).await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();

    let resp = test::call_service(&app, get("/api/media/7/thumb")).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.headers().get("content-type").unwrap(), "image/jpeg");
    assert_eq!(test::call_service(&app, get("/api/media/7/art")).await.status(), 404);
    assert_eq!(test::call_service(&app, get("/api/media/..%2F..%2F..%2F:%2Fprefs%3Fx=/thumb")).await.status(), 400);
    server.verify().await;
}

// ─── Plex Libraries ─────────────────────────────────────────────────────────

#[actix_rt::test]
async fn libraries_without_token_returns_401() {
    let app = test_app!(mock_config("http://plex.local:32400", ""));

    let req = test::TestRequest::get().cookie(crate::auth::session::session_cookie(&test_session_key(), 42, "", "")).uri("/api/libraries").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);
}

#[actix_rt::test]
async fn libraries_without_url_returns_503() {
    let app = test_app!(mock_config("", "some-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 503);
}

#[actix_rt::test]
async fn libraries_returns_directory_array() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": {
                "Directory": [
                    {"key": "1", "title": "Movies", "type": "movie"},
                    {"key": "2", "title": "TV Shows", "type": "show"}
                ]
            }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    let dirs = body.as_array().unwrap();
    assert_eq!(dirs.len(), 2);
    assert_eq!(dirs[0]["title"], "Movies");
    assert_eq!(dirs[1]["title"], "TV Shows");
}

#[actix_rt::test]
async fn library_items_returns_paginated() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/all"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": {
                "totalSize": 100, "offset": 0, "size": 2,
                "Metadata": [
                    {"ratingKey": "10", "title": "Movie A"},
                    {"ratingKey": "11", "title": "Movie B"}
                ]
            }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/libraries/1/items?start=0&size=2")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["totalSize"], 100);
    assert_eq!(body["items"].as_array().unwrap().len(), 2);
    assert_eq!(body["items"][0]["title"], "Movie A");
}

#[actix_rt::test]
async fn library_recent_returns_metadata() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/recentlyAdded"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{"ratingKey": "99", "title": "Recent Movie"}] }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries/1/recent").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body.as_array().unwrap()[0]["title"], "Recent Movie");
}

#[actix_rt::test]
async fn library_folders_returns_metadata() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/folder"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{"key": "/folder/1", "title": "Action"}] }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries/1/folders").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body.as_array().unwrap()[0]["title"], "Action");
}

// ─── Plex Media ──────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn media_get_metadata() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/123"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "123", "title": "Test Movie", "year": 2024, "type": "movie"
            }] }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/media/123").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["title"], "Test Movie");
    assert_eq!(body["ratingKey"], "123");
}

#[actix_rt::test]
async fn media_get_children() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/200/children"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [
                {"ratingKey": "201", "title": "Season 1", "index": 1},
                {"ratingKey": "202", "title": "Season 2", "index": 2}
            ] }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/media/200/children").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body.as_array().unwrap().len(), 2);
    assert_eq!(body[0]["title"], "Season 1");
}

#[actix_rt::test]
async fn media_get_related() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/123/similar"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{"ratingKey": "456", "title": "Similar Movie"}] }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/media/123/related").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Similar Movie");
}

#[actix_rt::test]
async fn media_stream_direct_play() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "50",
                "Media": [{ "Part": [{"key": "/library/parts/50/file.mkv", "size": 1000000}], "videoCodec": "h264" }]
            }] }
        })))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/media/50/stream?direct_play=true").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["type"], "direct");
    assert!(body["url"].as_str().unwrap().contains("/library/parts/50/file.mkv"));
    // URL is now a proxy path — token is handled server-side
    assert!(body["url"].as_str().unwrap().starts_with("/api/media/stream-proxy"));
}

#[actix_rt::test]
async fn media_stream_transcode() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "50",
                "Media": [{ "Part": [{"key": "/library/parts/50/file.mkv"}], "videoCodec": "h264" }]
            }] }
        })))
        .mount(&mock_server).await;

    // Mock the decision endpoint (Plex cache-bust, result ignored by backend)
    Mock::given(method("GET"))
        .and(path("/video/:/transcode/universal/decision"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .mount(&mock_server).await;

    // Mock start.m3u8 — return a fake master m3u8 with a session URL
    Mock::given(method("GET"))
        .and(path("/video/:/transcode/universal/start.m3u8"))
        .respond_with(ResponseTemplate::new(200)
            .set_body_string("#EXTM3U\nsession/abc-123/base/index.m3u8"))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/media/50/stream?direct_play=false&quality=720p")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["type"], "hls");
    assert!(body["url"].as_str().unwrap().contains("/api/media/transcode/"));
    assert!(body["session"].as_str().is_some(), "transcode should include session id");
}

#[actix_rt::test]
async fn media_stream_directstream() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "50",
                "Media": [{ "Part": [{"key": "/library/parts/50/file.mkv"}], "videoCodec": "h264", "audioCodec": "truehd", "container": "mkv" }]
            }] }
        })))
        .mount(&mock_server).await;

    // Mock the decision endpoint — directstream must also call this to bust Plex cache
    Mock::given(method("GET"))
        .and(path("/video/:/transcode/universal/decision"))
        .and(query_param("directStream", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .expect(1)
        .mount(&mock_server).await;

    // Mock start.m3u8 for directstream
    Mock::given(method("GET"))
        .and(path("/video/:/transcode/universal/start.m3u8"))
        .and(query_param("directStream", "1"))
        .respond_with(ResponseTemplate::new(200)
            .set_body_string("#EXTM3U\nsession/ds-456/base/index.m3u8"))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/media/50/stream?direct_play=false&direct_stream=true&quality=original")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["type"], "directstream");
    assert!(body["url"].as_str().unwrap().contains("/api/media/transcode/"));
    assert!(body["session"].as_str().is_some(), "directstream should include session id");
}

// ─── Plex Hubs ───────────────────────────────────────────────────────────────

/// One movie library, key 1, for routes that keep only movie and show libraries.
async fn mount_video_sections(server: &MockServer) {
    Mock::given(method("GET")).and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Directory": [{ "key": "1", "type": "movie" }] } })))
        .mount(server).await;
}

#[actix_rt::test]
async fn hubs_continue_watching() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/hubs/continueWatching"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Hub": [{
                "title": "Continue Watching",
                "Metadata": [{"ratingKey": "1", "type": "movie", "librarySectionID": 1, "title": "In Progress Movie"}, {"ratingKey": "2", "type": "track", "title": "Song"}]
            }] }
        })))
        .mount(&mock_server).await;

    mount_video_sections(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/hubs/continue-watching").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "In Progress Movie");
    assert_eq!(body.as_array().unwrap().len(), 1);
}

#[actix_rt::test]
async fn hubs_continue_watching_empty() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/hubs/continueWatching"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Hub": [] }
        })))
        .mount(&mock_server).await;

    mount_video_sections(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/hubs/continue-watching").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body, json!([]));
}

#[actix_rt::test]
async fn hubs_on_deck() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/onDeck"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{"ratingKey": "5", "type": "episode", "librarySectionID": "1", "title": "Next Episode"}] }
        })))
        .mount(&mock_server).await;

    mount_video_sections(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/hubs/on-deck").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Next Episode");
}

#[actix_rt::test]
async fn hubs_recently_added() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/recentlyAdded"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{"ratingKey": "98", "type": "movie", "librarySectionID": 7, "title": "Home video"}, {"ratingKey": "99", "type": "movie", "librarySectionID": 1, "title": "Just Added"}] }
        })))
        .mount(&mock_server).await;

    mount_video_sections(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/hubs/recently-added").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Just Added");
    assert_eq!(body.as_array().unwrap().len(), 1);
}

// ─── Plex Search ─────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn search_returns_hub_results() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/hubs/search"))
        .and(query_param("query", "batman"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Hub": [{
                "type": "movie", "title": "Movies",
                "Metadata": [{"type": "movie", "librarySectionID": 1, "title": "Batman Begins"}]
            }, { "type": "artist", "title": "Artists", "Metadata": [{"type": "artist", "title": "Batman OST"}] }] }
        })))
        .mount(&mock_server).await;

    mount_video_sections(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/search?q=batman").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Movies");
    assert_eq!(body.as_array().unwrap().len(), 1);
}

#[actix_rt::test]
async fn search_lists_people_genres_collections_and_playlists_from_video_libraries() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET")).and(path("/hubs/search"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Hub": [
            { "type": "actor", "Directory": [{ "tag": "Ana", "librarySectionID": 1 }, { "tag": "Singer", "librarySectionID": 3 }] },
            { "type": "genre", "Directory": [{ "tag": "Jazz", "librarySectionID": 3 }] },
            { "type": "collection", "Metadata": [{ "type": "collection", "title": "Heists", "librarySectionID": 1 }] },
            { "type": "playlist", "Metadata": [{ "title": "Road trip", "playlistType": "audio" }, { "title": "Movie night", "playlistType": "video" }] },
            { "type": "album", "Metadata": [{ "title": "An album" }] },
        ] } })))
        .mount(&mock_server).await;
    mount_video_sections(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));
    let search = |uri: &str| test::TestRequest::get().cookie(admin_cookie()).uri(uri).to_request();
    let body: Value = test::call_and_read_body_json(&app, search("/api/search?q=a")).await;
    let kinds: Vec<&str> = body.as_array().unwrap().iter().map(|h| h["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["actor", "collection", "playlist"]);
    assert_eq!(body[0]["Directory"].as_array().unwrap().len(), 1);
    assert_eq!(body[2]["Metadata"][0]["title"], "Movie night");
    // Plex ignores a library in search, so Playarr keeps to it: playlists belong to none.
    let body: Value = test::call_and_read_body_json(&app, search("/api/search?q=a&section=1")).await;
    let kinds: Vec<&str> = body.as_array().unwrap().iter().map(|h| h["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["actor", "collection"]);
    let body: Value = test::call_and_read_body_json(&app, search("/api/search?q=a&section=2")).await;
    assert_eq!(body, json!([]));
    let bad = test::TestRequest::get().cookie(admin_cookie()).uri("/api/search?q=a&section=x").to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

// ─── Plex Timeline / Scrobble ────────────────────────────────────────────────

#[actix_rt::test]
async fn timeline_update() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/timeline"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::put().cookie(admin_cookie())
        .uri("/api/player/timeline")
        .set_json(json!({
            "ratingKey": "123", "key": "/library/metadata/123",
            "state": "playing", "time": 60000, "duration": 7200000
        }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], true);
}

#[actix_rt::test]
async fn scrobble_marks_watched() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/scrobble"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/player/scrobble/123").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], true);
}

#[actix_rt::test]
async fn unscrobble_marks_unwatched() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/unscrobble"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/player/unscrobble/123").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], true);
}

#[actix_rt::test]
async fn rating_sends_plex_its_ten_point_scale() {
    let plex = MockServer::start().await;
    for rating in ["7", "-1"] {
        Mock::given(method("PUT")).and(path("/:/rate")).and(query_param("key", "123")).and(query_param("rating", rating))
            .respond_with(ResponseTemplate::new(200)).expect(1).mount(&plex).await;
    }
    let app = test_app!(mock_config(&plex.uri(), "valid-token"));
    let rate = |uri: &str, body: Value| test::TestRequest::put().cookie(admin_cookie()).uri(uri).set_json(body).to_request();
    assert_eq!(test::call_service(&app, rate("/api/player/rate/123", json!({ "stars": 3.5 }))).await.status(), 200);
    assert_eq!(test::call_service(&app, rate("/api/player/rate/123", json!({ "stars": null }))).await.status(), 200);
    for bad in [json!({ "stars": 6 }), json!({ "stars": 2.25 }), json!({ "stars": 0 })] {
        assert_eq!(test::call_service(&app, rate("/api/player/rate/123", bad)).await.status(), 400);
    }
    assert_eq!(test::call_service(&app, rate("/api/player/rate/abc", json!({ "stars": 1 }))).await.status(), 400);
}

#[actix_rt::test]
async fn removing_from_continue_watching_asks_plex_as_the_viewer() {
    let plex = MockServer::start().await;
    Mock::given(method("PUT")).and(path("/actions/removeFromContinueWatching")).and(query_param("ratingKey", "42"))
        .and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let remove = |uri: &str| test::TestRequest::delete().cookie(shared_user_cookie()).uri(uri).to_request();
    assert_eq!(test::call_service(&app, remove("/api/hubs/continue-watching/42")).await.status(), 200);
    assert_eq!(test::call_service(&app, remove("/api/hubs/continue-watching/4x")).await.status(), 400);
}

#[actix_rt::test]
async fn theme_music_plays_the_shows_theme_for_people_who_can_see_it() {
    let plex = MockServer::start().await;
    // The episode is read with the viewer's token; it carries its show's theme.
    Mock::given(method("GET")).and(path("/library/metadata/7")).and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "type": "episode", "grandparentTheme": "/library/metadata/5/theme/1700" }] } })))
        .mount(&plex).await;
    Mock::given(method("GET")).and(path("/library/metadata/8"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "type": "movie" }] } })))
        .mount(&plex).await;
    Mock::given(method("GET")).and(path("/library/metadata/5/theme/1700"))
        .respond_with(ResponseTemplate::new(200).insert_header("content-type", "audio/mpeg").set_body_bytes(b"ID3song".to_vec()))
        .mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
    let resp = test::call_service(&app, get("/api/media/7/theme")).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.headers().get("content-type").unwrap(), "audio/mpeg");
    assert_eq!(test::read_body(resp).await.as_ref(), b"ID3song");
    assert_eq!(test::call_service(&app, get("/api/media/8/theme")).await.status(), 404);
    assert_eq!(test::call_service(&app, get("/api/media/x/theme")).await.status(), 400);
}

#[actix_rt::test]
async fn cinema_trailers_are_what_plex_queues_before_the_movie() {
    let plex = MockServer::start().await;
    mount_machine_id(&plex).await;
    Mock::given(method("POST")).and(path("/playQueues")).and(header("X-Plex-Token", "user-token"))
        .and(query_param("extrasPrefixCount", "3"))
        .and(query_param("uri", "server://mid123/com.plexapp.plugins.library/library/metadata/42"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "ratingKey": "900", "title": "Dune", "type": "clip", "subtype": "trailer", "extraType": 1, "duration": 150000, "year": 2021 },
            { "ratingKey": 901, "title": "Welcome", "type": "clip", "duration": 20000 },
            { "ratingKey": "42", "title": "Heat", "type": "movie", "duration": 10000000 }
        ] } })))
        .expect(1).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
    let body: Value = test::read_body_json(test::call_service(&app, get("/api/media/42/cinema?count=3")).await).await;
    assert_eq!(body, json!([
        { "ratingKey": "900", "title": "Dune", "kind": "trailer", "duration": 150000, "thumb": null, "year": 2021 },
        { "ratingKey": "901", "title": "Welcome", "kind": "preroll", "duration": 20000, "thumb": null, "year": null }
    ]));
    assert_eq!(test::call_service(&app, get("/api/media/4x/cinema")).await.status(), 400);
}

#[actix_rt::test]
async fn downloads_stream_the_original_file_as_the_viewer() {
    let plex = MockServer::start().await;
    Mock::given(method("GET")).and(path("/library/metadata/42")).and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "title": "Heat", "Media": [
            { "container": "mkv", "Part": [{ "id": 7, "key": "/library/parts/7/1650000000/file.mkv", "file": "/mnt/Movies/Heat (1995).mkv" }] }
        ] }] } })))
        .mount(&plex).await;
    // Plex decides who may download: it is asked as the viewer, with download=1
    Mock::given(method("GET")).and(path("/library/parts/7/1650000000/file.mkv"))
        .and(header("X-Plex-Token", "user-token")).and(query_param("download", "1")).and(header("Range", "bytes=0-3"))
        .respond_with(ResponseTemplate::new(206).insert_header("content-type", "video/x-matroska")
            .insert_header("content-range", "bytes 0-3/100").set_body_bytes(b"\x1aE\xdf\xa3".to_vec()))
        .expect(1).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).insert_header(("Range", "bytes=0-3")).to_request();

    let resp = test::call_service(&app, get("/api/media/42/download/7")).await;
    assert_eq!(resp.status(), 206);
    assert_eq!(resp.headers().get("content-range").unwrap(), "bytes 0-3/100");
    assert!(resp.headers().get("content-disposition").unwrap().to_str().unwrap().contains("filename=\"Heat (1995).mkv\""));
    assert_eq!(test::read_body(resp).await.as_ref(), b"\x1aE\xdf\xa3");
    // Only the item's own files, by id
    assert_eq!(test::call_service(&app, get("/api/media/42/download/8")).await.status(), 404);
    assert_eq!(test::call_service(&app, get("/api/media/42/download/x")).await.status(), 400);
}

// ─── Plex Error Handling ─────────────────────────────────────────────────────

#[actix_rt::test]
async fn plex_401_returns_unauthorized() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(
            ResponseTemplate::new(401)
                .set_body_string("<html><body><h1>401 Unauthorized</h1></body></html>"),
        )
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "bad-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 401);

    let body: Value = test::read_body_json(resp).await;
    assert!(body["error"].as_str().unwrap().contains("auth token"));
}

#[actix_rt::test]
async fn plex_500_returns_internal_error() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(500).set_body_string("Internal Server Error"))
        .mount(&mock_server).await;

    let app = test_app!(mock_config(&mock_server.uri(), "valid-token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 500);
}

#[actix_rt::test]
async fn library_list_leaves_out_music_photos_and_home_videos() {
    let plex = MockServer::start().await;
    Mock::given(method("GET")).and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Directory": [
            { "key": "1", "type": "movie", "agent": "tv.plex.agents.movie" },
            { "key": "2", "type": "show", "agent": "tv.plex.agents.series" },
            { "key": "3", "type": "artist", "agent": "tv.plex.agents.music" },
            { "key": "4", "type": "photo", "agent": "com.plexapp.agents.none" },
            { "key": "5", "type": "movie", "agent": "tv.plex.agents.none" },
        ] } }))).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/libraries").to_request();
    let v: Value = test::call_and_read_body_json(&app, req).await;
    let keys: Vec<&str> = v.as_array().unwrap().iter().map(|s| s["key"].as_str().unwrap()).collect();
    assert_eq!(keys, ["1", "2"]);
}

// ─── Sonarr ──────────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn sonarr_lookup() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/series/lookup"))
        .and(query_param("term", "breaking"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            {"title": "Breaking Bad", "tvdbId": 81189}
        ])))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", &mock_server.uri(), ""));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/lookup?term=breaking").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Breaking Bad");
}

#[actix_rt::test]
async fn sonarr_calendar() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/calendar"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            {"seriesId": 1, "title": "S01E05", "airDate": "2026-02-15"}
        ])))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", &mock_server.uri(), ""));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/calendar").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert!(!body.as_array().unwrap().is_empty());
}

#[actix_rt::test]
async fn sonarr_queue() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/queue"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "records": [], "totalRecords": 0
        })))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", &mock_server.uri(), ""));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/queue").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
}

#[actix_rt::test]
async fn sonarr_episodes() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/episode"))
        .and(query_param("seriesId", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            {"id": 1, "title": "Pilot", "seasonNumber": 1, "episodeNumber": 1}
        ])))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", &mock_server.uri(), ""));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/episodes?seriesId=1").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Pilot");
}

// ─── Radarr ──────────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn radarr_lookup() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/movie/lookup"))
        .and(query_param("term", "inception"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            {"title": "Inception", "tmdbId": 27205}
        ])))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", "", &mock_server.uri()));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/radarr/lookup?term=inception").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body[0]["title"], "Inception");
}

#[actix_rt::test]
async fn radarr_calendar() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/calendar"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            {"title": "Upcoming Movie", "tmdbId": 12345}
        ])))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", "", &mock_server.uri()));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/radarr/calendar").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
}

#[actix_rt::test]
async fn radarr_queue() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/queue"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "records": [], "totalRecords": 0
        })))
        .mount(&mock_server).await;

    let app = test_app!(full_mock_config("http://unused", "", &mock_server.uri()));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/radarr/queue").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
}

// ─── Downloads ───────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn downloads_empty_returns_empty() {
    let app = test_app!(mock_config("http://plex.local:32400", "token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/downloads").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["queue_size"], 0);
    assert_eq!(body["total_speed"], 0);
    assert_eq!(body["queue"].as_array().unwrap().len(), 0);
}

#[actix_rt::test]
async fn downloads_status_returns_count() {
    let app = test_app!(mock_config("http://plex.local:32400", "token"));

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/downloads/status").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["configured_clients"], 0);
}

#[actix_rt::test]
async fn nzbget_sends_credentials_as_basic_auth() {
    let nzbget = MockServer::start().await;
    // "user:pass" in base64; the URL must be plain host:port/jsonrpc.
    Mock::given(method("POST"))
        .and(path("/jsonrpc"))
        .and(header("Authorization", "Basic dXNlcjpwYXNz"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"result": []})))
        .expect(3)
        .mount(&nzbget).await;

    let config = mock_config("http://plex.local:32400", "token");
    config.write().unwrap().download_clients = vec![DownloadClientConfig {
        name: "NZBGet".into(),
        client_type: DownloadClientType::Nzbget,
        url: nzbget.uri(),
        api_key: String::new(),
        username: "user".into(),
        password: "pass".into(),
        enabled: true,
    }];
    let app = test_app!(config);

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/downloads").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    // Dropping the mock server verifies all three RPC calls arrived with basic auth.
}

#[actix_rt::test]
async fn a_paused_client_with_nothing_queued_still_shows_as_paused() {
    let sab = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api"))
        .and(query_param("mode", "queue"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"queue": {"paused": true, "kbpersec": "0", "slots": []}})))
        .mount(&sab).await;
    Mock::given(method("GET"))
        .and(path("/api"))
        .and(query_param("mode", "history"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"history": {"slots": []}})))
        .mount(&sab).await;

    let config = mock_config("http://plex.local:32400", "token");
    config.write().unwrap().download_clients = vec![DownloadClientConfig {
        name: "SABnzbd".into(),
        client_type: DownloadClientType::Sabnzbd,
        url: sab.uri(),
        api_key: "key".into(),
        username: String::new(),
        password: String::new(),
        enabled: true,
    }];
    let app = test_app!(config);

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/downloads").to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(body["queue_size"], 0);
    assert_eq!(body["paused"], true, "an empty but paused SABnzbd must be resumable");
}

// ─── Watch Party ─────────────────────────────────────────────────────────────

#[actix_rt::test]
async fn watch_party_create_room() {
    let app = test_app!(mock_config("http://plex.local:32400", "token"));

    let req = test::TestRequest::post().cookie(admin_cookie())
        .uri("/api/watch-party/rooms")
        .set_json(json!({"accessMode": "everyone"}))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let body: Value = test::read_body_json(resp).await;
    // fetch_user_info falls back to "User {id}" when plex.tv is unreachable
    assert_eq!(body["host_username"], "User 0");
    assert!(body["id"].as_str().is_some());
    assert_eq!(body["participants"].as_array().unwrap().len(), 1);
}

#[actix_rt::test]
async fn watch_party_get_room() {
    let app = test_app!(mock_config("http://plex.local:32400", "token"));

    // Create room
    let create_req = test::TestRequest::post().cookie(admin_cookie())
        .uri("/api/watch-party/rooms")
        .set_json(json!({"accessMode": "everyone"}))
        .to_request();
    let create_resp = test::call_service(&app, create_req).await;
    let created: Value = test::read_body_json(create_resp).await;
    let room_id = created["id"].as_str().unwrap();

    // Fetch it
    let get_req = test::TestRequest::get().cookie(admin_cookie())
        .uri(&format!("/api/watch-party/rooms/{}", room_id))
        .to_request();
    let get_resp = test::call_service(&app, get_req).await;
    assert_eq!(get_resp.status(), 200);

    let body: Value = test::read_body_json(get_resp).await;
    assert_eq!(body["host_username"], "User 0");
}

#[actix_rt::test]
async fn watch_party_nonexistent_room_returns_404() {
    let app = test_app!(mock_config("http://plex.local:32400", "token"));

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/watch-party/rooms/00000000-0000-0000-0000-000000000000")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 404);
}

#[actix_rt::test]
async fn watch_party_invalid_id_returns_400() {
    let app = test_app!(mock_config("http://plex.local:32400", "token"));

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/watch-party/rooms/not-a-uuid")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 400);
}

// ─── Watch Party room state ──────────────────────────────────────────────────

mod room_state {
    use crate::watch_party::room::{
        Participant, RoomAccessMode, RoomManager, RoomStatus, HEARTBEAT_IDLE_MS,
    };
    use uuid::Uuid;

    const HOST: i64 = 1;
    const GUEST: i64 = 2;

    /// A room with the host and one guest, both connected.
    fn room_with_two_users() -> (RoomManager, Uuid) {
        let rooms = RoomManager::new();
        let room = rooms.create_room(
            None, HOST, "host".into(), String::new(), RoomAccessMode::Everyone, vec![],
        );
        rooms.add_participant(&room.id, Participant {
            user_id: GUEST,
            username: "guest".into(),
            thumb: String::new(),
            joined_at: chrono::Utc::now(),
        });
        rooms.register_presence(&room.id, HOST);
        rooms.register_presence(&room.id, GUEST);
        (rooms, room.id)
    }

    fn status(rooms: &RoomManager, id: &Uuid) -> RoomStatus {
        rooms.get_room(id).unwrap().status
    }

    #[test]
    fn stale_connection_cleanup_keeps_newer_connection() {
        let rooms = RoomManager::new();
        let room = rooms.create_room(None, HOST, "host".into(), String::new(), RoomAccessMode::Everyone, vec![]);
        let (old_conn, _) = rooms.register_presence(&room.id, HOST);
        let (new_conn, replaced) = rooms.register_presence(&room.id, HOST);
        assert_eq!(replaced, Some(old_conn));

        // The old socket closing must not remove the reconnected one.
        assert!(!rooms.unregister_presence(&room.id, HOST, old_conn));
        assert!(rooms.is_connected(&room.id, HOST));
        assert!(rooms.unregister_presence(&room.id, HOST, new_conn));
        assert!(!rooms.is_connected(&room.id, HOST));
    }

    #[test]
    fn reconnect_within_grace_cancels_leave() {
        let (rooms, id) = room_with_two_users();
        let (conn, _) = rooms.register_presence(&id, GUEST);
        assert!(rooms.unregister_presence(&id, GUEST, conn));
        let token = rooms.schedule_leave(&id, GUEST);

        rooms.register_presence(&id, GUEST);
        assert!(rooms.cancel_pending_leave(&id, GUEST));
        assert!(!rooms.take_pending_leave(&id, GUEST, token));
        // Rejoining an existing participant is not announced as a new join.
        assert!(rooms.find_participant(&id, GUEST).is_some());
    }

    #[test]
    fn newer_disconnect_supersedes_older_grace_timer() {
        let (rooms, id) = room_with_two_users();
        let (conn, _) = rooms.register_presence(&id, GUEST);
        rooms.unregister_presence(&id, GUEST, conn);
        let first = rooms.schedule_leave(&id, GUEST);
        let second = rooms.schedule_leave(&id, GUEST);
        assert!(!rooms.take_pending_leave(&id, GUEST, first));
        assert!(rooms.take_pending_leave(&id, GUEST, second));
    }

    #[test]
    fn media_change_waits_for_everyone_then_starts_at_resume_point() {
        let (rooms, id) = room_with_two_users();
        let t = rooms.change_media(&id, "42".into(), None, None, 0, 60_000).unwrap();
        assert_eq!(t.position_ms, 60_000);
        assert_eq!(status(&rooms, &id), RoomStatus::Loading);

        // Same media again is a no-op (no reset to 0).
        assert!(rooms.change_media(&id, "42".into(), None, None, 0, 0).is_none());
        // Another version of the same title is a change, and everyone is told which.
        assert!(rooms.change_media(&id, "42".into(), Some(7), None, 0, 0).is_some());
        assert_eq!(rooms.snapshot(&id).unwrap().media_version, Some(7));
        rooms.change_media(&id, "42".into(), None, None, 0, 60_000).unwrap();

        assert!(rooms.mark_ready(&id, HOST, "42").is_none());
        assert!(rooms.mark_ready(&id, GUEST, "stale-media").is_none());
        let start = rooms.mark_ready(&id, GUEST, "42").unwrap();
        assert_eq!(start.position_ms, 60_000);
        assert_eq!(status(&rooms, &id), RoomStatus::Watching);
    }

    #[test]
    fn held_first_start_waits_paused_then_later_media_plays() {
        let (rooms, id) = room_with_two_users();
        rooms.hold_first_start(&id);
        rooms.change_media(&id, "42".into(), None, None, 0, 30_000).unwrap();
        rooms.mark_ready(&id, HOST, "42");
        let start = rooms.mark_ready(&id, GUEST, "42").unwrap();
        assert_eq!(start.position_ms, 30_000);
        assert!(rooms.is_paused(&id));

        // Play or pause before the first start ends the hold: later media plays
        let (rooms, id) = room_with_two_users();
        rooms.hold_first_start(&id);
        rooms.change_media(&id, "42".into(), None, None, 0, 0).unwrap();
        rooms.user_play(&id, 0);
        rooms.change_media(&id, "43".into(), None, None, 0, 0).unwrap();
        rooms.mark_ready(&id, HOST, "43");
        rooms.mark_ready(&id, GUEST, "43").unwrap();
        assert_eq!(status(&rooms, &id), RoomStatus::Watching);
        let (rooms, id) = room_with_two_users();
        rooms.hold_first_start(&id);
        rooms.change_media(&id, "42".into(), None, None, 0, 0).unwrap();
        rooms.mark_ready(&id, HOST, "42");
        let _ = rooms.mark_ready(&id, GUEST, "42").unwrap();
        assert!(rooms.is_paused(&id));

        // Only the first start is held
        rooms.change_media(&id, "43".into(), None, None, 0, 0).unwrap();
        rooms.mark_ready(&id, HOST, "43");
        rooms.mark_ready(&id, GUEST, "43").unwrap();
        assert_eq!(status(&rooms, &id), RoomStatus::Watching);
    }

    #[test]
    fn disconnect_of_last_unready_user_starts_playback() {
        let (rooms, id) = room_with_two_users();
        rooms.change_media(&id, "42".into(), None, None, 0, 0);
        rooms.mark_ready(&id, HOST, "42");

        let (conn, _) = rooms.register_presence(&id, GUEST);
        rooms.unregister_presence(&id, GUEST, conn);
        let outcome = rooms.handle_disconnect(&id, GUEST);
        assert!(outcome.paused.is_none());
        assert!(outcome.started.is_some());
        assert_eq!(status(&rooms, &id), RoomStatus::Watching);
    }

    #[test]
    fn disconnect_while_watching_pauses_room() {
        let (rooms, id) = room_with_two_users();
        rooms.user_play(&id, 5_000);
        let (conn, _) = rooms.register_presence(&id, GUEST);
        rooms.unregister_presence(&id, GUEST, conn);
        let outcome = rooms.handle_disconnect(&id, GUEST);
        assert!(outcome.paused.unwrap().position_ms >= 5_000);
        assert_eq!(status(&rooms, &id), RoomStatus::Paused);
    }

    #[test]
    fn buffering_recovery_resumes_only_if_room_wanted_to_play() {
        let (rooms, id) = room_with_two_users();
        rooms.user_play(&id, 0);

        let change = rooms.set_buffering(&id, GUEST, true).unwrap();
        assert_eq!(change.user_ids, vec![GUEST]);
        assert_eq!(status(&rooms, &id), RoomStatus::Buffering);
        // Repeating the same state changes nothing.
        assert!(rooms.set_buffering(&id, GUEST, true).is_none());

        let change = rooms.set_buffering(&id, GUEST, false).unwrap();
        assert!(change.resumed.is_some());
        assert_eq!(status(&rooms, &id), RoomStatus::Watching);

        // Someone pauses while a user buffers: recovery must not unpause.
        rooms.set_buffering(&id, GUEST, true);
        rooms.user_pause(&id, 10_000);
        let change = rooms.set_buffering(&id, GUEST, false).unwrap();
        assert!(change.resumed.is_none());
        assert_eq!(status(&rooms, &id), RoomStatus::Paused);
    }

    #[test]
    fn play_while_someone_buffers_waits_for_them() {
        let (rooms, id) = room_with_two_users();
        rooms.set_buffering(&id, GUEST, true);
        rooms.user_play(&id, 1_000);
        assert_eq!(status(&rooms, &id), RoomStatus::Buffering);
        assert!(rooms.snapshot(&id).unwrap().is_paused);

        let change = rooms.set_buffering(&id, GUEST, false).unwrap();
        assert_eq!(change.resumed.unwrap().position_ms, 1_000);
    }

    #[test]
    fn seq_increases_on_every_transition() {
        let (rooms, id) = room_with_two_users();
        let mut seqs = vec![
            rooms.change_media(&id, "1".into(), None, None, 0, 0).unwrap().seq,
            rooms.user_play(&id, 0).unwrap().seq,
            rooms.user_seek(&id, 30_000).unwrap().seq,
            rooms.set_buffering(&id, GUEST, true).unwrap().seq,
            rooms.set_buffering(&id, GUEST, false).unwrap().seq,
            rooms.user_pause(&id, 31_000).unwrap().seq,
        ];
        seqs.push(rooms.snapshot(&id).unwrap().seq);
        assert!(seqs.windows(2).take(5).all(|w| w[0] < w[1]), "{seqs:?}");
        assert_eq!(seqs[5], seqs[6]);
    }

    #[test]
    fn heartbeat_cadence_depends_on_status() {
        let (rooms, id) = room_with_two_users();
        let t0 = 1_000_000;
        // Paused/idle rooms beat every 2s.
        assert_eq!(rooms.heartbeat_tick(t0).len(), 1);
        assert!(rooms.heartbeat_tick(t0 + 500).is_empty());
        assert_eq!(rooms.heartbeat_tick(t0 + HEARTBEAT_IDLE_MS).len(), 1);

        // Playing rooms beat every 500ms.
        rooms.user_play(&id, 0);
        let t1 = t0 + HEARTBEAT_IDLE_MS;
        assert_eq!(rooms.heartbeat_tick(t1 + 500).len(), 1);
        assert_eq!(rooms.heartbeat_tick(t1 + 1_000).len(), 1);

        // Rooms with nobody connected get no heartbeats.
        let empty = RoomManager::new();
        empty.create_room(None, HOST, "h".into(), String::new(), RoomAccessMode::Everyone, vec![]);
        assert!(empty.heartbeat_tick(t0).is_empty());
    }
}

// ─── Live Plex Integration Tests ─────────────────────────────────────────────
// These tests require a running Plex server with valid config at the default
// config path. Run with: cargo test -- --ignored

/// Result of a transcode attempt: the master m3u8, variant m3u8, and sessions JSON.
#[allow(dead_code)]
struct TranscodeResult {
    master_m3u8: String,
    variant_m3u8: String,
    sessions: String,
    transcode_url: String,
    session_id: String,
}

/// Helper: build a transcode start URL for a given quality, fetch the variant
/// m3u8 to trigger the actual transcode, then check sessions.
async fn start_transcode(
    plex: &PlexClient,
    base_url: &str,
    token: &str,
    client_id: &str,
    media_id: &str,
    quality: &str,
) -> TranscodeResult {
    let (bitrate, resolution) = match quality {
        "1080p" => ("10000", "1920x1080"),
        "720p" => ("4000", "1280x720"),
        "480p" => ("1500", "720x480"),
        _ => ("10000", "1920x1080"),
    };
    let height = resolution.split('x').nth(1).unwrap();
    let session = uuid::Uuid::new_v4().to_string();

    let profile_extra = format!(
        "add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
        &name=video.bitrate&value={bitrate}&replace=true)\
        +add-limitation(scope=videoCodec&scopeName=*&type=upperBound\
        &name=video.height&value={height}&replace=true)\
        +append-transcode-target-codec(type=videoProfile&context=streaming\
        &videoCodec=h264&audioCodec=aac&protocol=hls)"
    );

    let media_path = format!("/library/metadata/{}", media_id);
    let transcode_params: Vec<(&str, &str)> = vec![
        ("hasMDE", "1"),
        ("path", &media_path),
        ("mediaIndex", "0"),
        ("partIndex", "0"),
        ("protocol", "hls"),
        ("fastSeek", "1"),
        ("directPlay", "0"),
        ("directStream", "0"),
        ("directStreamAudio", "0"),
        ("videoResolution", resolution),
        ("videoQuality", "100"),
        ("maxVideoBitrate", bitrate),
        ("autoAdjustQuality", "0"),
        ("subtitleSize", "100"),
        ("audioBoost", "100"),
        ("mediaBufferSize", "102400"),
        ("location", "lan"),
        ("session", &session),
        ("X-Plex-Client-Profile-Extra", &profile_extra),
        ("X-Plex-Token", token),
        ("X-Plex-Client-Identifier", client_id),
        ("X-Plex-Product", "Playarr"),
        ("X-Plex-Platform", "Chrome"),
    ];

    // Step 1: Call the decision endpoint to update the transcode decision.
    // Plex caches transcode decisions per client identifier; without this,
    // start.m3u8 reuses the old quality settings.
    let decision_url = format!("{}/video/:/transcode/universal/decision", base_url);
    let _ = plex.http
        .get(&decision_url)
        .query(&transcode_params)
        .header("Accept", "application/json")
        .send()
        .await;

    // Step 2: Request the HLS manifest
    let start_url = format!("{}/video/:/transcode/universal/start.m3u8", base_url);
    let resp = plex.http
        .get(&start_url)
        .query(&transcode_params)
        .send()
        .await
        .expect("Transcode request failed");

    let actual_url = resp.url().to_string();
    assert!(
        resp.status().is_success(),
        "Plex transcode returned {} for quality {}\nURL: {}",
        resp.status(),
        quality,
        actual_url,
    );

    let master_m3u8 = resp.text().await.expect("Failed to read m3u8");

    // Extract variant URL from master m3u8 (first non-comment, non-empty line)
    let variant_path = master_m3u8
        .lines()
        .find(|line| !line.starts_with('#') && !line.is_empty())
        .expect("No variant URL in master m3u8");

    // Fetch the variant m3u8
    let variant_url = if variant_path.starts_with("http") {
        variant_path.to_string()
    } else {
        format!(
            "{}/video/:/transcode/universal/{}",
            base_url, variant_path
        )
    };

    println!("  Fetching variant: {}", variant_url);
    let variant_resp = plex.http
        .get(&variant_url)
        .query(&[("X-Plex-Token", token)])
        .header("X-Plex-Client-Identifier", client_id)
        .header("X-Plex-Product", "Playarr")
        .send()
        .await
        .expect("Variant m3u8 request failed");

    let variant_m3u8 = if variant_resp.status().is_success() {
        variant_resp.text().await.unwrap_or_default()
    } else {
        format!("ERROR: {}", variant_resp.status())
    };

    // Extract the session base URL (e.g., session/{uuid}/base/)
    let session_base = variant_path.trim_end_matches("index.m3u8");

    // Find the first .ts segment in the variant m3u8 and fetch it to trigger
    // the actual transcode. Plex only starts transcoding when segments are
    // requested, not when the m3u8 playlists are fetched.
    let first_segment = variant_m3u8
        .lines()
        .find(|line| line.ends_with(".ts"));

    if let Some(seg) = first_segment {
        let seg_url = format!(
            "{}/video/:/transcode/universal/{}{}",
            base_url, session_base, seg
        );
        println!("  Fetching segment to trigger transcode: {}", seg_url);
        let seg_resp = plex.http
            .get(&seg_url)
            .query(&[("X-Plex-Token", token)])
            .header("X-Plex-Client-Identifier", client_id)
            .header("X-Plex-Product", "Playarr")
            .send()
            .await;
        if let Ok(resp) = seg_resp {
            let status = resp.status();
            let size = resp.bytes().await.map(|b| b.len()).unwrap_or(0);
            println!("  Segment response: status={}, size={} bytes", status, size);
        }
    }

    // Wait for Plex to register the transcode session
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;

    // Fetch active sessions to see what Plex is actually doing
    let sessions_resp = plex.http
        .get(format!("{}/status/sessions", base_url))
        .query(&[("X-Plex-Token", token)])
        .header("Accept", "application/json")
        .send()
        .await
        .expect("Sessions request failed");

    let sessions_body = sessions_resp.text().await.unwrap_or_default();

    // Stop the transcode session so we don't leave junk running
    let _ = plex.http
        .get(format!(
            "{}/video/:/transcode/universal/stop",
            base_url
        ))
        .query(&[
            ("session", session.as_str()),
            ("X-Plex-Token", token),
            ("X-Plex-Client-Identifier", client_id),
        ])
        .send()
        .await;

    // Small delay to let the session fully stop before the next test
    tokio::time::sleep(std::time::Duration::from_secs(1)).await;

    TranscodeResult {
        master_m3u8,
        variant_m3u8,
        sessions: sessions_body,
        transcode_url: actual_url,
        session_id: session,
    }
}

#[actix_rt::test]
#[ignore] // Requires live Plex server — run with: cargo test -- --ignored
async fn live_plex_transcode_resolution_changes() {
    let config = crate::config::load_config();
    let base_url = config.plex.url.trim_end_matches('/').to_string();
    let token = config.plex.token.clone();
    let client_id = config.plex.client_id.clone();

    assert!(!base_url.is_empty(), "Plex URL not configured");
    assert!(!token.is_empty(), "Plex token not configured");

    let shared = Arc::new(RwLock::new(config));
    let plex = PlexClient::new(shared);

    // ── Step 1: Find a video item to test with ──────────────────────────
    let libs_req = plex.get("/library/sections").expect("build libs request");
    let libs = plex.send_json(libs_req).await.expect("fetch libraries");
    let sections = libs["MediaContainer"]["Directory"]
        .as_array()
        .expect("No libraries found");

    // Find a movie or show library
    let video_section = sections
        .iter()
        .find(|s| {
            let t = s["type"].as_str().unwrap_or("");
            t == "movie" || t == "show"
        })
        .expect("No movie or show library found");

    let section_key = video_section["key"].as_str().unwrap();
    let section_type = video_section["type"].as_str().unwrap();
    println!(
        "Using library: {} (type={}, key={})",
        video_section["title"].as_str().unwrap_or("?"),
        section_type,
        section_key
    );

    // Get items from this library
    let items_req = plex
        .get(&format!(
            "/library/sections/{}/all?X-Plex-Container-Start=0&X-Plex-Container-Size=5",
            section_key
        ))
        .expect("build items request");
    let items = plex.send_json(items_req).await.expect("fetch items");
    let metadata = items["MediaContainer"]["Metadata"]
        .as_array()
        .expect("No items in library");

    assert!(!metadata.is_empty(), "Library is empty");

    // For shows, drill down to an episode
    let media_id = if section_type == "show" {
        let show_key = metadata[0]["ratingKey"].as_str().unwrap();
        // Get seasons
        let seasons_req = plex
            .get(&format!("/library/metadata/{}/children", show_key))
            .expect("build seasons request");
        let seasons = plex.send_json(seasons_req).await.expect("fetch seasons");
        let season_key = seasons["MediaContainer"]["Metadata"]
            .as_array()
            .and_then(|s| s.iter().find(|s| s["index"].as_i64().unwrap_or(0) > 0))
            .expect("No seasons found")["ratingKey"]
            .as_str()
            .unwrap()
            .to_string();

        // Get episodes
        let eps_req = plex
            .get(&format!("/library/metadata/{}/children", season_key))
            .expect("build eps request");
        let eps = plex.send_json(eps_req).await.expect("fetch episodes");
        eps["MediaContainer"]["Metadata"]
            .as_array()
            .expect("No episodes")[0]["ratingKey"]
            .as_str()
            .unwrap()
            .to_string()
    } else {
        metadata[0]["ratingKey"].as_str().unwrap().to_string()
    };

    println!("Testing with media ratingKey: {}", media_id);

    // ── Step 2: Fetch metadata to see original resolution ───────────────
    let meta_req = plex
        .get(&format!("/library/metadata/{}", media_id))
        .expect("build meta request");
    let meta = plex.send_json(meta_req).await.expect("fetch metadata");
    let source_height = meta["MediaContainer"]["Metadata"][0]["Media"][0]["videoResolution"]
        .as_str()
        .unwrap_or("unknown");
    let source_width = meta["MediaContainer"]["Metadata"][0]["Media"][0]["width"]
        .as_i64()
        .unwrap_or(0);
    let source_h = meta["MediaContainer"]["Metadata"][0]["Media"][0]["height"]
        .as_i64()
        .unwrap_or(0);
    println!(
        "Source resolution: {}p ({}x{})",
        source_height, source_width, source_h
    );

    // ── Step 3: Start transcode at 1080p ────────────────────────────────
    println!("\n--- Requesting 1080p transcode ---");
    let r1080 =
        start_transcode(&plex, &base_url, &token, &client_id, &media_id, "1080p").await;

    println!("1080p URL:\n  {}", r1080.transcode_url);
    println!("1080p master m3u8:\n{}", r1080.master_m3u8);
    println!("1080p variant m3u8 (first 500 chars):\n{}", &r1080.variant_m3u8[..r1080.variant_m3u8.len().min(500)]);
    println!("Sessions after 1080p:\n{}", r1080.sessions);

    // ── Step 4: Start transcode at 480p ─────────────────────────────────
    println!("\n--- Requesting 480p transcode ---");
    let r480 =
        start_transcode(&plex, &base_url, &token, &client_id, &media_id, "480p").await;

    println!("480p URL:\n  {}", r480.transcode_url);
    println!("480p master m3u8:\n{}", r480.master_m3u8);
    println!("480p variant m3u8 (first 500 chars):\n{}", &r480.variant_m3u8[..r480.variant_m3u8.len().min(500)]);
    println!("Sessions after 480p:\n{}", r480.sessions);

    // ── Step 5: Parse and compare ───────────────────────────────────────
    fn extract_resolution(m3u8: &str) -> Option<String> {
        for line in m3u8.lines() {
            if line.contains("RESOLUTION=") {
                let res = line
                    .split("RESOLUTION=")
                    .nth(1)?
                    .split(|c: char| c == ',' || c.is_whitespace())
                    .next()?;
                return Some(res.to_string());
            }
        }
        None
    }

    fn extract_bandwidth(m3u8: &str) -> Option<u64> {
        for line in m3u8.lines() {
            if line.contains("BANDWIDTH=") {
                let bw = line
                    .split("BANDWIDTH=")
                    .nth(1)?
                    .split(|c: char| c == ',' || c.is_whitespace())
                    .next()?;
                return bw.parse().ok();
            }
        }
        None
    }

    /// Extract transcode session info from Plex /status/sessions response
    fn extract_session_info(sessions_json: &str) -> Vec<serde_json::Value> {
        let parsed: serde_json::Value =
            serde_json::from_str(sessions_json).unwrap_or(json!({}));
        parsed["MediaContainer"]["Metadata"]
            .as_array()
            .cloned()
            .unwrap_or_default()
    }

    let res_1080 = extract_resolution(&r1080.master_m3u8);
    let res_480 = extract_resolution(&r480.master_m3u8);
    let bw_1080 = extract_bandwidth(&r1080.master_m3u8);
    let bw_480 = extract_bandwidth(&r480.master_m3u8);

    println!("\n=== MASTER M3U8 RESULTS ===");
    println!("1080p: resolution={:?}, bandwidth={:?}", res_1080, bw_1080);
    println!("480p:  resolution={:?}, bandwidth={:?}", res_480, bw_480);

    let sessions_1080 = extract_session_info(&r1080.sessions);
    let sessions_480 = extract_session_info(&r480.sessions);

    println!("\n=== SESSION INFO ===");
    for s in &sessions_1080 {
        println!("1080p session: videoDecision={}, width={}, height={}, throttled={}, speed={}",
            s["TranscodeSession"]["videoDecision"],
            s["TranscodeSession"]["width"],
            s["TranscodeSession"]["height"],
            s["TranscodeSession"]["throttled"],
            s["TranscodeSession"]["speed"],
        );
    }
    for s in &sessions_480 {
        println!("480p session:  videoDecision={}, width={}, height={}, throttled={}, speed={}",
            s["TranscodeSession"]["videoDecision"],
            s["TranscodeSession"]["width"],
            s["TranscodeSession"]["height"],
            s["TranscodeSession"]["throttled"],
            s["TranscodeSession"]["speed"],
        );
    }

    // Primary assertion: master m3u8 should show different resolutions/bandwidths
    let has_resolution_info = res_1080.is_some() && res_480.is_some();
    if has_resolution_info {
        assert_ne!(
            res_1080.as_deref(),
            res_480.as_deref(),
            "Master m3u8 resolutions should differ: 1080p={:?}, 480p={:?}",
            res_1080,
            res_480
        );
    }

    if let (Some(bw1), Some(bw2)) = (bw_1080, bw_480) {
        assert!(
            bw1 > bw2,
            "Expected 1080p bandwidth ({}) > 480p bandwidth ({})",
            bw1,
            bw2
        );
    }

    // Fallback: if master m3u8 doesn't differ, check sessions
    if !has_resolution_info || res_1080 == res_480 {
        // At least one session should have been captured and show "transcode" decision
        let any_transcode = sessions_480.iter().any(|s| {
            s["TranscodeSession"]["videoDecision"].as_str() == Some("transcode")
        });
        assert!(
            any_transcode,
            "No transcode sessions detected for 480p. Plex is ignoring quality parameters.\n\
            Sessions 480p: {:?}",
            sessions_480
        );
    }
}

// ─── Playlist, collection and metadata editing ───────────────────────────────

/// A signed session for a shared (non-admin) Plex user.
fn shared_user_cookie() -> Cookie<'static> {
    crate::auth::session::session_cookie(&test_session_key(), 42, "user-token", "user-token")
}

/// Mount the PMS root, which reports the machineIdentifier used in item URIs.
async fn mount_machine_id(server: &MockServer) {
    Mock::given(method("GET"))
        .and(path("/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "machineIdentifier": "mid123" }
        })))
        .mount(server)
        .await;
}

#[actix_rt::test]
async fn playlist_create_uses_the_users_token_and_item_uri() {
    let mock_server = MockServer::start().await;
    mount_machine_id(&mock_server).await;
    Mock::given(method("POST"))
        .and(path("/playlists"))
        .and(header("X-Plex-Token", "user-token"))
        .and(query_param("title", "Road trip"))
        .and(query_param("type", "video"))
        .and(query_param(
            "uri",
            "server://mid123/com.plexapp.plugins.library/library/metadata/10,11",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{ "ratingKey": "900", "title": "Road trip" }] }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::post()
        .cookie(shared_user_cookie())
        .uri("/api/playlists")
        .set_json(json!({ "title": "  Road trip ", "ratingKeys": ["10", "11"] }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["ratingKey"], "900");
}

#[actix_rt::test]
async fn playlist_routes_reject_non_numeric_ids() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let req = test::TestRequest::delete()
        .cookie(admin_cookie())
        .uri("/api/playlists/1%2F..%2Fsections")
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);

    let req = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/playlists/5/items/7/move")
        .set_json(json!({ "after": "1&x=y" }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
}

#[actix_rt::test]
async fn playlist_move_item_passes_after() {
    let mock_server = MockServer::start().await;
    Mock::given(method("PUT"))
        .and(path("/playlists/5/items/7/move"))
        .and(query_param("after", "3"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/playlists/5/items/7/move")
        .set_json(json!({ "after": "3" }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
}

#[actix_rt::test]
async fn collections_and_metadata_are_admin_only() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let requests = [
        test::TestRequest::post().uri("/api/collections").set_json(
            json!({ "sectionId": "1", "title": "X", "itemType": "movie", "ratingKeys": ["1"] }),
        ),
        test::TestRequest::delete().uri("/api/collections/5"),
        test::TestRequest::put()
            .uri("/api/metadata/5")
            .set_json(json!({ "fields": { "title": "X" } })),
        test::TestRequest::get().uri("/api/metadata/5/artwork/poster"),
    ];
    for req in requests {
        let resp = test::call_service(&app, req.cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(resp.status(), 403);
    }
}

#[actix_rt::test]
async fn collection_create_uses_admin_token_and_section() {
    let mock_server = MockServer::start().await;
    mount_machine_id(&mock_server).await;
    Mock::given(method("POST"))
        .and(path("/library/collections"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("type", "1"))
        .and(query_param("sectionId", "3"))
        .and(query_param("title", "Heists"))
        .and(query_param(
            "uri",
            "server://mid123/com.plexapp.plugins.library/library/metadata/10",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{ "ratingKey": "77", "title": "Heists" }] }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/collections")
        .set_json(json!({ "sectionId": "3", "title": "Heists", "itemType": "movie", "ratingKeys": ["10"] }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["ratingKey"], "77");
}

#[actix_rt::test]
async fn smart_collection_is_built_from_checked_rules() {
    let mock_server = MockServer::start().await;
    mount_machine_id(&mock_server).await;
    Mock::given(method("POST"))
        .and(path("/library/collections"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("smart", "1"))
        .and(query_param("sectionId", "3"))
        .and(query_param(
            "uri",
            "server://mid123/com.plexapp.plugins.library/library/sections/3/all?type=1&sort=year%3Adesc&limit=20&push=1&genre=4&or=1&year>>=1990&pop=1",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{ "ratingKey": "78", "title": "Recent sci-fi" }] }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let filter = json!({
        "sectionId": "3", "itemType": "movie", "matchAny": true, "sort": "year:desc", "limit": 20,
        "rules": [{ "field": "genre", "op": "=", "value": "4" }, { "field": "year", "op": ">>=", "value": "1990" }]
    });
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/collections/smart")
        .set_json(json!({ "title": "Recent sci-fi", "filter": filter }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    // A rule that would smuggle extra query parameters is refused before Plex sees it.
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/collections/smart")
        .set_json(json!({ "title": "X", "filter": { "sectionId": "3", "itemType": "movie",
            "rules": [{ "field": "genre&X-Plex-Token=1", "op": "=", "value": "4" }] } }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);

    // Smart collections, collection settings and library setup need their permissions.
    let requests = [
        test::TestRequest::post().uri("/api/collections/smart").set_json(json!({ "title": "X", "filter": filter })),
        test::TestRequest::get().uri("/api/collections/5/settings"),
        test::TestRequest::get().uri("/api/plex/libraries/browse"),
        test::TestRequest::delete().uri("/api/plex/libraries/3"),
    ];
    for req in requests {
        let resp = test::call_service(&app, req.cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(resp.status(), 403);
    }
}

#[actix_rt::test]
async fn collection_items_come_from_the_collection_endpoint() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/collections/78/children"))
        .and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{ "ratingKey": "5", "title": "Gotham" }] }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/collections/79/children"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "size": 0 } })))
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/collections/78/items").to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(body[0]["title"], "Gotham");
    // An empty collection is an empty list, not null.
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/collections/79/items").to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(body, json!([]));
}

#[actix_rt::test]
async fn collection_settings_come_from_the_metadata_preferences() {
    // Plex answers 404 to GET /library/metadata/{id}/prefs for collections, so
    // the settings are read from the metadata with includePreferences=1.
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/80"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("includePreferences", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "80", "type": "collection", "librarySectionID": 3,
                "Preferences": { "Setting": [
                    { "id": "collectionMode", "type": "text", "value": "2" },
                    { "id": "collectionSort", "type": "text", "value": "1" }
                ] }
            }] }
        })))
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/80/prefs"))
        .respond_with(ResponseTemplate::new(404))
        .expect(0)
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/hubs/sections/3/manage"))
        .and(query_param("metadataItemId", "80"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Hub": [{ "identifier": "custom.collection.3.80", "promotedToRecommended": true }] }
        })))
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/library/metadata/80/prefs"))
        .and(query_param("collectionSort", "2"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/hubs/sections/3/manage/custom.collection.3.80"))
        .and(query_param("promotedToOwnHome", "1"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/collections/80/settings").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(
        body,
        json!({
            "collectionMode": 2, "collectionSort": 1, "promotedToRecommended": true,
            "promotedToOwnHome": false, "promotedToSharedHome": false
        })
    );

    let req = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/collections/80/settings")
        .set_json(json!({ "collectionSort": 2, "promotedToOwnHome": true }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
}

#[actix_rt::test]
async fn library_create_sends_every_folder_and_checked_settings() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Setting": [
            { "id": "enableCinemaTrailers", "label": "Cinema trailers", "type": "bool", "value": true, "default": true, "hidden": false, "advanced": false, "group": "" }
        ] } })))
        .mount(&mock_server)
        .await;
    Mock::given(method("POST"))
        .and(path("/library/sections"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("name", "Films"))
        .and(query_param("type", "movie"))
        .and(query_param("agent", "tv.plex.agents.movie"))
        .and(query_param("scanner", "Plex Movie"))
        .and(query_param("location", "/media/films"))
        .and(query_param("location", "/media/more films"))
        .and(query_param("prefs[enableCinemaTrailers]", "0"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Directory": [{ "key": "9", "title": "Films" }] }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/plex/libraries")
        .set_json(json!({ "name": " Films ", "type": "movie", "locations": ["/media/films", "/media/more films"],
            "settings": { "enableCinemaTrailers": false } }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);

    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/plex/libraries")
        .set_json(json!({ "name": "Films", "type": "movie", "locations": ["/media/films"], "settings": { "PlexOnlineToken": "x" } }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
}

#[actix_rt::test]
async fn metadata_edit_goes_through_the_section_bulk_edit() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/55"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "55", "type": "movie", "librarySectionID": 3, "title": "Old",
                "Genre": [{ "tag": "Drama" }]
            }] }
        })))
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/library/sections/3/all"))
        .and(query_param("type", "1"))
        .and(query_param("id", "55"))
        .and(query_param("title.value", "New"))
        .and(query_param("title.locked", "1"))
        .and(query_param("genre[0].tag.tag", "Heist"))
        .and(query_param("genre[].tag.tag-", "Drama"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/metadata/55")
        .set_json(json!({
            "fields": { "title": "New" },
            "locks": { "title": true },
            "tags": { "genre": ["Heist"] }
        }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
}

#[actix_rt::test]
async fn artwork_upload_checks_type_and_forwards_bytes() {
    let mock_server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/library/metadata/55/posters"))
        .and(header("Content-Type", "image/png"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/55"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{ "ratingKey": "55", "type": "movie", "librarySectionID": 3 }] }
        })))
        .mount(&mock_server).await;
    Mock::given(method("PUT"))
        .and(path("/library/sections/3/all"))
        .and(query_param("thumb.locked", "1"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/metadata/55/artwork/poster/upload")
        .insert_header(("Content-Type", "text/html"))
        .set_payload("<html>")
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);

    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/metadata/55/artwork/poster/upload")
        .insert_header(("Content-Type", "image/png"))
        .set_payload(vec![0x89, b'P', b'N', b'G'])
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
}

#[actix_rt::test]
async fn artwork_from_url_only_accepts_web_addresses() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    for url in ["file:///etc/passwd", "not a url", "ftp://example.com/a.jpg"] {
        let req = test::TestRequest::post()
            .cookie(admin_cookie())
            .uri("/api/metadata/55/artwork/poster/url")
            .set_json(json!({ "url": url }))
            .to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 400, "{url}");
    }
}


// ─── Match, show settings, and Sonarr/Radarr management ──────────────────────

#[actix_rt::test]
async fn match_and_prefs_are_admin_only() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let requests = [
        test::TestRequest::get().uri("/api/metadata/5/matches?title=Heat"),
        test::TestRequest::put()
            .uri("/api/metadata/5/match")
            .set_json(json!({ "guid": "plex://movie/abc", "name": "Heat" })),
        test::TestRequest::put().uri("/api/metadata/5/unmatch"),
        test::TestRequest::get().uri("/api/metadata/5/prefs"),
    ];
    for req in requests {
        let resp = test::call_service(&app, req.cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(resp.status(), 403);
    }
}

#[actix_rt::test]
async fn apply_match_forwards_the_guid() {
    let mock_server = MockServer::start().await;
    Mock::given(method("PUT"))
        .and(path("/library/metadata/55/match"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("guid", "plex://movie/5d776825880197001ec967c1"))
        .and(query_param("name", "Heat"))
        .and(query_param("year", "1995"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/metadata/55/match")
        .set_json(json!({ "guid": "plex://movie/5d776825880197001ec967c1", "name": "Heat", "year": 1995 }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);

    let bad = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/metadata/55/match")
        .set_json(json!({ "guid": "javascript:alert(1)", "name": "Heat" }))
        .to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

#[actix_rt::test]
async fn show_prefs_only_accept_settings_the_server_lists() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/9"))
        .and(query_param("includePreferences", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{
                "ratingKey": "9", "type": "show",
                "Preferences": { "Setting": [
                    { "id": "showOrdering", "type": "text", "value": "", "default": "",
                      "enumValues": ":Library default|aired:TheTVDB (Aired)|absolute:TheTVDB (Absolute)" },
                    { "id": "secret", "type": "text", "hidden": true }
                ] }
            }] }
        })))
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/library/metadata/9/prefs"))
        .and(query_param("showOrdering", "absolute"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let get = test::TestRequest::get().cookie(admin_cookie()).uri("/api/metadata/9/prefs").to_request();
    let settings: Value = test::read_body_json(test::call_service(&app, get).await).await;
    assert_eq!(settings.as_array().map(Vec::len), Some(1), "hidden settings are left out");

    let ok = test::TestRequest::put()
        .cookie(admin_cookie())
        .uri("/api/metadata/9/prefs")
        .set_json(json!({ "prefs": { "showOrdering": "absolute" } }))
        .to_request();
    assert_eq!(test::call_service(&app, ok).await.status(), 200);

    for prefs in [json!({ "showOrdering": "dvd" }), json!({ "secret": "x" }), json!({ "title": "x" })] {
        let req = test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/metadata/9/prefs")
            .set_json(json!({ "prefs": prefs }))
            .to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 400);
    }
}

#[actix_rt::test]
async fn arr_removals_are_admin_only() {
    let config = full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid");
    let app = test_app!(config);
    let requests = [
        test::TestRequest::delete().uri("/api/sonarr/queue/3"),
        test::TestRequest::post().uri("/api/radarr/queue/grab/3"),
        test::TestRequest::delete().uri("/api/sonarr/series/3?deleteFiles=true"),
        test::TestRequest::delete().uri("/api/radarr/movie/3"),
        test::TestRequest::post().uri("/api/sonarr/tag").set_json(json!({ "label": "x" })),
    ];
    for req in requests {
        let resp = test::call_service(&app, req.cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(resp.status(), 403);
    }
}

#[actix_rt::test]
async fn queue_removal_forwards_its_options() {
    let sonarr = MockServer::start().await;
    Mock::given(method("DELETE"))
        .and(path("/api/v3/queue/12"))
        .and(header("X-Api-Key", "sonarr-key"))
        .and(query_param("removeFromClient", "false"))
        .and(query_param("blocklist", "true"))
        .and(query_param("skipRedownload", "false"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&sonarr)
        .await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "http://radarr.invalid"));
    let req = test::TestRequest::delete()
        .cookie(admin_cookie())
        .uri("/api/sonarr/queue/12?removeFromClient=false&blocklist=true")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["success"], true);
}

#[actix_rt::test]
async fn deleting_media_uses_each_arrs_exclusion_parameter() {
    let sonarr = MockServer::start().await;
    let radarr = MockServer::start().await;
    Mock::given(method("DELETE"))
        .and(path("/api/v3/series/4"))
        .and(query_param("deleteFiles", "true"))
        .and(query_param("addImportListExclusion", "true"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&sonarr)
        .await;
    Mock::given(method("DELETE"))
        .and(path("/api/v3/movie/8"))
        .and(query_param("deleteFiles", "false"))
        .and(query_param("addImportExclusion", "true"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&radarr)
        .await;
    // GET on the same path still reaches the existing handler.
    Mock::given(method("GET"))
        .and(path("/api/v3/series/4"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "id": 4, "title": "Show" })))
        .mount(&sonarr)
        .await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", &sonarr.uri(), &radarr.uri()));
    let series = test::TestRequest::delete()
        .cookie(admin_cookie())
        .uri("/api/sonarr/series/4?deleteFiles=true&addExclusion=true")
        .to_request();
    assert_eq!(test::call_service(&app, series).await.status(), 200);
    let movie = test::TestRequest::delete()
        .cookie(admin_cookie())
        .uri("/api/radarr/movie/8?addExclusion=true")
        .to_request();
    assert_eq!(test::call_service(&app, movie).await.status(), 200);
    let get = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/series/4").to_request();
    let body: Value = test::read_body_json(test::call_service(&app, get).await).await;
    assert_eq!(body["title"], "Show");
}

#[actix_rt::test]
async fn wanted_lists_page_and_include_series() {
    let sonarr = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/wanted/cutoff"))
        .and(query_param("page", "2"))
        .and(query_param("pageSize", "25"))
        .and(query_param("monitored", "true"))
        .and(query_param("includeSeries", "true"))
        .and(query_param("includeEpisodeFile", "true"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "page": 2, "totalRecords": 30, "records": [] })))
        .expect(1)
        .mount(&sonarr)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v3/wanted/missing"))
        .respond_with(ResponseTemplate::new(404).set_body_json(json!({ "message": "Not Found" })))
        .mount(&sonarr)
        .await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "http://radarr.invalid"));
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/wanted/cutoff?page=2").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["totalRecords"], 30);

    let missing = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/wanted/missing").to_request();
    assert_eq!(test::call_service(&app, missing).await.status(), 404);
    let unknown = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/wanted/everything").to_request();
    assert_eq!(test::call_service(&app, unknown).await.status(), 404);
}

#[actix_rt::test]
async fn now_playing_is_admin_only_and_uses_the_admin_token() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/status/sessions"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "size": 2, "Metadata": [
                { "sessionKey": "1", "ratingKey": "10", "type": "movie", "title": "Heat", "viewOffset": 1000,
                  "User": { "title": "sam" }, "Player": { "title": "TV", "state": "playing" } },
                { "sessionKey": "2", "ratingKey": "20", "type": "movie", "title": "Ronin", "viewOffset": 9000,
                  "User": { "title": "alex" }, "Player": { "title": "Phone", "state": "paused" } }
            ] }
        })))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let denied = test::TestRequest::get()
        .cookie(shared_user_cookie())
        .uri("/api/plex/sessions")
        .to_request();
    assert_eq!(test::call_service(&app, denied).await.status(), 403);

    let req = test::TestRequest::get()
        .cookie(admin_cookie())
        .uri("/api/plex/sessions")
        .to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body.as_array().unwrap().len(), 2);
    assert_eq!(body[0]["title"], "Ronin", "longest-running session first");
    assert_eq!(body[0]["state"], "paused");
    assert_eq!(body[1]["user"], "sam");
}

#[actix_rt::test]
async fn maintenance_and_stream_actions_are_admin_only() {
    let config = full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid");
    let app = test_app!(config);
    let requests = [
        test::TestRequest::put().uri("/api/metadata/5/refresh"),
        test::TestRequest::put().uri("/api/metadata/5/analyze"),
        test::TestRequest::get().uri("/api/metadata/5/deletion"),
        test::TestRequest::delete().uri("/api/metadata/5"),
        test::TestRequest::put().uri("/api/libraries/1/refresh"),
        test::TestRequest::put().uri("/api/libraries/1/analyze"),
        test::TestRequest::put().uri("/api/libraries/1/empty-trash"),
        test::TestRequest::post().uri("/api/plex/maintenance/clean-bundles"),
        test::TestRequest::post().uri("/api/plex/maintenance/optimize"),
        test::TestRequest::get().uri("/api/plex/maintenance/activities"),
        test::TestRequest::post().uri("/api/plex/sessions/abc/terminate"),
        test::TestRequest::post().uri("/api/sonarr/history/failed/3"),
        test::TestRequest::get().uri("/api/radarr/manualimport?downloadId=X"),
        test::TestRequest::post()
            .uri("/api/sonarr/manualimport")
            .set_json(json!({ "files": [{ "path": "/d/a.mkv" }] })),
    ];
    for req in requests {
        let resp = test::call_service(&app, req.cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(resp.status(), 403);
    }
}

#[actix_rt::test]
async fn preferences_belong_to_each_user() {
    let app = test_app!(mock_config("http://127.0.0.1:9", "admin-token"));
    let nav = json!({ "order": ["2", "1"], "pinned": ["2"], "hidden": [] });
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/preferences/navigation").set_json(&nav).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/preferences").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["navigation"], nav);

    // Someone else sees none of it, and can keep their own.
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/preferences").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body, json!({}));
    let req = test::TestRequest::put().cookie(shared_user_cookie()).uri("/api/preferences/home")
        .set_json(json!({ "order": ["trending-movies"], "hidden": ["upcoming"] })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);

    // Unknown keys, non-objects and huge values are refused.
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/preferences/theme").set_json(json!({})).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/preferences/home").set_json(json!([1, 2])).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/preferences/home")
        .set_json(json!({ "order": ["x".repeat(20_000)] })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);

    let req = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/preferences/navigation").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/preferences").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert!(body.get("navigation").is_none());

    let req = test::TestRequest::get().uri("/api/preferences").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
}

#[actix_rt::test]
async fn library_recommendations_are_managed_in_plex() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/hubs/sections/1/manage"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Hub": [
            { "identifier": "movie.recentlyadded", "title": "Recently Added Movies", "promotedToRecommended": true, "promotedToOwnHome": true }
        ] } })))
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/hubs/sections/1/manage/movie.recentlyadded"))
        .and(query_param("promotedToRecommended", "1"))
        .and(query_param("promotedToOwnHome", "0"))
        .and(query_param("promotedToSharedHome", "1"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/hubs/sections/1/manage/movie.recentlyadded/move"))
        .and(query_param("after", "movie.inprogress"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/plex/libraries/1/hubs").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body[0]["own_home"], true);
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/plex/libraries/1/hubs/movie.recentlyadded")
        .set_json(json!({ "recommended": true, "own_home": false, "shared_home": true })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/plex/libraries/1/hubs/movie.recentlyadded/move")
        .set_json(json!({ "after": "movie.inprogress" })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/plex/libraries/1/hubs/movie.recentlyadded/move")
        .set_json(json!({ "after": "../x" })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/plex/libraries/1/hubs").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 403);
}

#[actix_rt::test]
async fn remote_access_settings_can_be_saved_but_the_token_cannot() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Setting": [
            { "id": "WanPerStreamMaxUploadRate", "type": "int", "value": 0, "hidden": true, "enumValues": "0:Original|8000:8 Mbps" },
            { "id": "PlexOnlineToken", "type": "text", "value": "secret", "hidden": true }
        ] } })))
        .mount(&mock_server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/:/prefs"))
        .and(query_param("WanPerStreamMaxUploadRate", "8000"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/plex/settings")
        .set_json(json!({ "WanPerStreamMaxUploadRate": 8000 })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/plex/settings")
        .set_json(json!({ "PlexOnlineToken": "x" })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/plex/settings").to_request();
    let body = test::call_and_read_body(&app, req).await;
    assert!(!String::from_utf8_lossy(&body).contains("secret"));
}

#[actix_rt::test]
async fn activities_and_butler_tasks_reach_plex() {
    let mock_server = MockServer::start().await;
    Mock::given(method("DELETE"))
        .and(path("/activities/0f6c-1a8e"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("POST"))
        .and(path("/butler/BackupDatabase"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/butler"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "ButlerTasks": { "ButlerTask": [
            { "name": "BackupDatabase", "title": "Backup Database", "enabled": true, "interval": 3 }
        ] } })))
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Setting": [
            { "id": "ButlerStartHour", "value": 2 }, { "id": "ButlerEndHour", "value": 5 }
        ] } })))
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/plex/maintenance/butler").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["tasks"][0]["name"], "BackupDatabase");
    assert_eq!((body["start_hour"].as_i64(), body["end_hour"].as_i64()), (Some(2), Some(5)));
    for req in [
        test::TestRequest::delete().uri("/api/plex/maintenance/activities/0f6c-1a8e"),
        test::TestRequest::post().uri("/api/plex/maintenance/butler/BackupDatabase"),
    ] {
        let resp = test::call_service(&app, req.cookie(admin_cookie()).to_request()).await;
        assert_eq!(resp.status(), 200);
    }
    let req = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/plex/maintenance/activities/zz-not-hex").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
    for req in [
        test::TestRequest::get().uri("/api/plex/maintenance/butler"),
        test::TestRequest::post().uri("/api/plex/maintenance/butler/BackupDatabase"),
        test::TestRequest::delete().uri("/api/plex/maintenance/activities/0f6c-1a8e"),
    ] {
        let resp = test::call_service(&app, req.cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(resp.status(), 403);
    }
}

#[actix_rt::test]
async fn library_maintenance_reaches_plex_with_the_admin_token() {
    let mock_server = MockServer::start().await;
    for (verb, route) in [
        ("PUT", "/library/sections/2/emptyTrash"),
        ("PUT", "/library/clean/bundles"),
        ("PUT", "/library/optimize"),
    ] {
        Mock::given(method(verb))
            .and(path(route))
            .and(header("X-Plex-Token", "admin-token"))
            .respond_with(ResponseTemplate::new(200))
            .expect(1)
            .mount(&mock_server)
            .await;
    }
    Mock::given(method("GET"))
        .and(path("/activities"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "size": 1, "Activity": [
            { "uuid": "u1", "type": "library.update.section", "title": "Scanning Movies", "subtitle": "", "progress": 12,
              "cancellable": false, "Context": { "librarySectionID": "2" } }
        ] } })))
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    for req in [
        test::TestRequest::put().uri("/api/libraries/2/empty-trash"),
        test::TestRequest::post().uri("/api/plex/maintenance/clean-bundles"),
        test::TestRequest::post().uri("/api/plex/maintenance/optimize"),
    ] {
        let resp = test::call_service(&app, req.cookie(admin_cookie()).to_request()).await;
        assert_eq!(resp.status(), 200);
    }
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/plex/maintenance/activities").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body[0]["library_key"], "2");
    assert_eq!(body[0]["progress"], 12);
}

async fn mount_history(mock_server: &MockServer) {
    Mock::given(method("GET"))
        .and(path("/status/sessions/history/all"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("accountID", "7"))
        .and(query_param("librarySectionID", "2"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "size": 1, "totalSize": 31, "Metadata": [
            { "historyKey": "/status/sessions/history/5", "ratingKey": "500", "type": "episode", "title": "Pilot",
              "grandparentTitle": "The Show", "grandparentKey": "/library/metadata/40", "parentIndex": 1, "index": 1,
              "viewedAt": chrono::Utc::now().timestamp() - 600, "accountID": 7, "deviceID": 3, "librarySectionID": "2" }
        ] } })))
        .mount(mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/accounts"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Account": [{ "id": 7, "name": "sam" }] } })))
        .mount(mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/devices"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Device": [{ "id": 3, "name": "TV", "platform": "Roku" }] } })))
        .mount(mock_server)
        .await;
}

#[actix_rt::test]
async fn watch_history_names_users_and_devices() {
    let mock_server = MockServer::start().await;
    mount_history(&mock_server).await;
    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/plex/history?account=7&library=2&size=10").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["total"], 31);
    assert_eq!(body["items"][0]["user"], "sam");
    assert_eq!(body["items"][0]["platform"], "Roku");
    assert_eq!(body["items"][0]["group_title"], "The Show");

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/plex/history/stats?account=7&library=2&days=7&tz=0").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["plays"], 1);
    assert_eq!(body["truncated"], true);
    assert_eq!(body["by_day"].as_array().unwrap().len(), 7);
    assert_eq!(body["top_titles"][0]["title"], "The Show");
    assert_eq!(body["top_titles"][0]["kind"], "show");

    let req = test::TestRequest::get().cookie(admin_cookie())
        .uri("/api/plex/history?library=../x").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
    for uri in ["/api/plex/history", "/api/plex/history/stats"] {
        let req = test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 403);
    }
}

#[actix_rt::test]
async fn the_recorder_keeps_peak_streams_and_library_sizes() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/status/sessions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "size": 3 } })))
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Directory": [
            { "key": "1", "title": "Movies", "type": "movie" }
        ] } })))
        .expect(1)
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/all"))
        .and(query_param("X-Plex-Container-Size", "0"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "size": 0, "totalSize": 1794 } })))
        .mount(&mock_server)
        .await;

    let plex = PlexClient::new(mock_config(&mock_server.uri(), "admin-token"));
    let db = crate::db::Db::open_temporary().unwrap();
    let now = 1_765_800_000;
    let mut last_day = None;
    crate::plex::history::record_once(&plex, &db, now, &mut last_day).await;
    // A second pass the same day only samples the streams.
    crate::plex::history::record_once(&plex, &db, now + 60, &mut last_day).await;
    let (peak, items): (i64, i64) = db
        .read(|c| {
            let peak = c.query_row("SELECT max(peak) FROM stream_peaks", [], |r| r.get(0))?;
            let items = c.query_row("SELECT items FROM library_sizes WHERE section_key = '1'", [], |r| r.get(0))?;
            Ok((peak, items))
        })
        .await
        .unwrap();
    assert_eq!((peak, items), (3, 1794));
}

fn media_deletion_prefs(allowed: bool) -> Value {
    json!({ "MediaContainer": { "Setting": [
        { "id": "FriendlyName", "value": "Plex" },
        { "id": "allowMediaDeletion", "value": allowed }
    ] } })
}

#[actix_rt::test]
async fn deleting_media_needs_the_servers_permission() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(media_deletion_prefs(false)))
        .mount(&mock_server)
        .await;
    Mock::given(method("DELETE"))
        .and(path("/library/metadata/7"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::delete()
        .cookie(admin_cookie())
        .uri("/api/metadata/7")
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);
}

#[actix_rt::test]
async fn deleting_media_removes_the_item_when_allowed() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(media_deletion_prefs(true)))
        .mount(&mock_server)
        .await;
    Mock::given(method("DELETE"))
        .and(path("/library/metadata/7"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::delete()
        .cookie(admin_cookie())
        .uri("/api/metadata/7")
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
}

#[actix_rt::test]
async fn deletion_preview_totals_a_shows_episodes() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(media_deletion_prefs(true)))
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/30"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [{ "ratingKey": "30", "type": "show", "title": "Severance" }] }
        })))
        .mount(&mock_server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/30/allLeaves"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Metadata": [
                { "Media": [{ "Part": [{ "file": "/tv/Severance/S01E01.mkv", "size": 1000 }] }] },
                { "Media": [{ "Part": [{ "file": "/tv/Severance/S01E02.mkv", "size": 2500 }] }] }
            ] }
        })))
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::get()
        .cookie(admin_cookie())
        .uri("/api/metadata/30/deletion")
        .to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["allowed"], true);
    assert_eq!(body["type"], "show");
    assert_eq!(body["fileCount"], 2);
    assert_eq!(body["totalSize"], 3500);
    assert_eq!(body["files"][1]["path"], "/tv/Severance/S01E02.mkv");
}

#[actix_rt::test]
async fn terminating_a_stream_sends_the_reason() {
    let mock_server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/status/sessions/terminate"))
        .and(header("X-Plex-Token", "admin-token"))
        .and(query_param("sessionId", "abc-123"))
        .and(query_param("reason", "Server maintenance"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&mock_server)
        .await;

    let app = test_app!(mock_config(&mock_server.uri(), "admin-token"));
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/plex/sessions/abc-123/terminate")
        .set_json(json!({ "reason": "Server maintenance" }))
        .to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);

    let bad = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/plex/sessions/abc;rm/terminate")
        .to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

#[actix_rt::test]
async fn history_maps_filters_onto_each_arr() {
    let sonarr = MockServer::start().await;
    let radarr = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/history"))
        .and(query_param("eventType", "2"))
        .and(query_param("seriesIds", "9"))
        .and(query_param("includeSeries", "true"))
        .and(query_param("includeEpisode", "true"))
        .and(query_param("sortKey", "date"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "page": 1, "totalRecords": 0, "records": [] })))
        .expect(1)
        .mount(&sonarr)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v3/history"))
        .and(query_param("eventType", "4"))
        .and(query_param("movieIds", "5"))
        .and(query_param("includeMovie", "true"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "page": 1, "totalRecords": 0, "records": [] })))
        .expect(1)
        .mount(&radarr)
        .await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", &sonarr.uri(), &radarr.uri()));
    for uri in ["/api/sonarr/history?event=imported&mediaId=9", "/api/radarr/history?event=failed&mediaId=5"] {
        let req = test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 200, "{uri}");
    }
    let bad = test::TestRequest::get()
        .cookie(shared_user_cookie())
        .uri("/api/sonarr/history?event=everything")
        .to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

#[actix_rt::test]
async fn blocklist_is_listed_and_cleared_through_each_arr() {
    let sonarr = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/blocklist"))
        .and(query_param("page", "2"))
        .and(query_param("pageSize", "10"))
        .and(query_param("sortKey", "date"))
        .and(query_param("includeSeries", "true"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "page": 2, "totalRecords": 11, "records": [{ "id": 4 }] })))
        .expect(1)
        .mount(&sonarr)
        .await;
    Mock::given(method("DELETE")).and(path("/api/v3/blocklist/4"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&sonarr).await;
    Mock::given(method("DELETE")).and(path("/api/v3/blocklist/bulk"))
        .and(wiremock::matchers::body_json(json!({ "ids": [4, 5] })))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&sonarr).await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "http://radarr.invalid"));
    let list = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/sonarr/blocklist?page=2&pageSize=10").to_request();
    let body: Value = test::call_and_read_body_json(&app, list).await;
    assert_eq!(body["totalRecords"], 11);

    // Taking releases off is for people who manage the arrs
    let shared = test::TestRequest::delete().cookie(shared_user_cookie()).uri("/api/sonarr/blocklist/4").to_request();
    assert_eq!(test::call_service(&app, shared).await.status(), 403);
    let one = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/sonarr/blocklist/4").to_request();
    assert_eq!(test::call_service(&app, one).await.status(), 200);
    let many = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/sonarr/blocklist/bulk").set_json(json!({ "ids": [4, 5] })).to_request();
    assert_eq!(test::call_service(&app, many).await.status(), 200);
    let none = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/sonarr/blocklist/bulk").set_json(json!({ "ids": [] })).to_request();
    assert_eq!(test::call_service(&app, none).await.status(), 400);
}

#[actix_rt::test]
async fn existing_folders_are_listed_and_imported_only_from_root_folders() {
    let radarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/rootfolder"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{
            "id": 3, "path": "/mnt/movies",
            "unmappedFolders": [
                { "name": ".Trash-1000", "path": "/mnt/movies/.Trash-1000", "relativePath": ".Trash-1000" },
                { "name": "Heat (1995)", "path": "/mnt/movies/Heat (1995)", "relativePath": "Heat (1995)" }
            ]
        }])))
        .mount(&radarr)
        .await;
    Mock::given(method("POST")).and(path("/api/v3/movie/import"))
        .and(wiremock::matchers::body_partial_json(json!([{ "path": "/mnt/movies/Heat (1995)", "tmdbId": 949 }])))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!([{ "id": 12, "title": "Heat" }])))
        .expect(1)
        .mount(&radarr)
        .await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", &radarr.uri()));
    let list = test::TestRequest::get().cookie(admin_cookie()).uri("/api/radarr/import").to_request();
    let body: Value = test::call_and_read_body_json(&app, list).await;
    let folders = body[0]["unmappedFolders"].as_array().unwrap();
    assert_eq!(folders.len(), 1, "hidden folders are left out");
    assert_eq!(folders[0]["name"], "Heat (1995)");

    let item = json!({ "title": "Heat", "tmdbId": 949, "path": "/mnt/movies/Heat (1995)", "qualityProfileId": 1, "rootFolderPath": "/mnt/movies" });
    let shared = test::TestRequest::post().cookie(shared_user_cookie()).uri("/api/radarr/import").set_json(json!([item])).to_request();
    assert_eq!(test::call_service(&app, shared).await.status(), 403);
    let ok = test::TestRequest::post().cookie(admin_cookie()).uri("/api/radarr/import").set_json(json!([item])).to_request();
    let added: Value = test::call_and_read_body_json(&app, ok).await;
    assert_eq!(added[0]["id"], 12);

    // Only folders the arr lists as unmapped may be pointed at
    for path in ["/etc", "/mnt/movies/.Trash-1000", "/mnt/movies/Heat (1995)/.."] {
        let bad = test::TestRequest::post().cookie(admin_cookie()).uri("/api/radarr/import")
            .set_json(json!([{ "title": "Heat", "path": path, "qualityProfileId": 1 }])).to_request();
        assert_eq!(test::call_service(&app, bad).await.status(), 400, "{path}");
    }
    let no_profile = test::TestRequest::post().cookie(admin_cookie()).uri("/api/radarr/import")
        .set_json(json!([{ "title": "Heat", "path": "/mnt/movies/Heat (1995)" }])).to_request();
    assert_eq!(test::call_service(&app, no_profile).await.status(), 400);
    let none = test::TestRequest::post().cookie(admin_cookie()).uri("/api/radarr/import").set_json(json!([])).to_request();
    assert_eq!(test::call_service(&app, none).await.status(), 400);
}

#[actix_rt::test]
async fn arr_system_pages_run_only_known_tasks_and_installable_updates() {
    let sonarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/system/task"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "id": 1, "name": "Refresh Monitored Downloads", "taskName": "RefreshMonitoredDownloads" }])))
        .mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/update"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "version": "4.0.2", "latest": true, "installed": false, "installable": true }])))
        .mount(&sonarr).await;
    // Docker images still call updates installable; they're refused all the same
    Mock::given(method("GET")).and(path("/api/v3/system/status"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "version": "4.0.1", "packageUpdateMechanism": "docker" })))
        .mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/health"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "type": "warning", "message": "Indexers unavailable" }])))
        .mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/log"))
        .and(query_param("level", "warn")).and(query_param("pageSize", "200")).and(query_param("sortDirection", "descending"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "totalRecords": 0, "records": [] })))
        .expect(1).mount(&sonarr).await;
    Mock::given(method("POST")).and(path("/api/v3/command"))
        .and(wiremock::matchers::body_json(json!({ "name": "RefreshMonitoredDownloads" })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 9 })))
        .expect(1).mount(&sonarr).await;
    Mock::given(method("POST")).and(path("/api/v3/command"))
        .and(wiremock::matchers::body_json(json!({ "name": "Backup" })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 10 })))
        .expect(1).mount(&sonarr).await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "http://radarr.invalid"));
    let health = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/system/health").to_request();
    let body: Value = test::call_and_read_body_json(&app, health).await;
    assert_eq!(body[0]["message"], "Indexers unavailable");
    let shared = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/sonarr/system/health").to_request();
    assert_eq!(test::call_service(&app, shared).await.status(), 403);

    let run = test::TestRequest::post().cookie(admin_cookie()).uri("/api/sonarr/system/tasks/RefreshMonitoredDownloads").to_request();
    assert_eq!(test::call_service(&app, run).await.status(), 200);
    // Anything outside the task list is refused, so no other command can be started
    let other = test::TestRequest::post().cookie(admin_cookie()).uri("/api/sonarr/system/tasks/DeleteSeries").to_request();
    assert_eq!(test::call_service(&app, other).await.status(), 404);
    let backup = test::TestRequest::post().cookie(admin_cookie()).uri("/api/sonarr/system/backups").to_request();
    assert_eq!(test::call_service(&app, backup).await.status(), 200);
    let update = test::TestRequest::post().cookie(admin_cookie()).uri("/api/sonarr/system/updates").to_request();
    assert_eq!(test::call_service(&app, update).await.status(), 400);

    let logs = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/system/logs?level=warn&pageSize=999").to_request();
    assert_eq!(test::call_service(&app, logs).await.status(), 200);
    let bad = test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/system/logs?level=loud").to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

#[actix_rt::test]
async fn manual_import_sends_the_command() {
    let radarr = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v3/command"))
        .and(wiremock::matchers::body_partial_json(json!({
            "name": "ManualImport",
            "importMode": "copy",
            "files": [{ "path": "/downloads/Heat.mkv", "movieId": 5 }]
        })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 77, "name": "ManualImport" })))
        .expect(1)
        .mount(&radarr)
        .await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", &radarr.uri()));
    let req = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/radarr/manualimport")
        .set_json(json!({ "importMode": "copy", "files": [{ "path": "/downloads/Heat.mkv", "movieId": 5 }] }))
        .to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["id"], 77);

    let bad = test::TestRequest::post()
        .cookie(admin_cookie())
        .uri("/api/radarr/manualimport")
        .set_json(json!({ "importMode": "symlink", "files": [{ "path": "/downloads/Heat.mkv" }] }))
        .to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

// ── Users, roles and permissions ────────────────────────────────────

fn user_cookie(id: i64) -> Cookie<'static> {
    crate::auth::session::session_cookie(&test_session_key(), id, "user-token", "user-token")
}

#[actix_rt::test]
async fn roles_decide_what_users_can_do() {
    let sonarr = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v3/queue"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "records": [], "totalRecords": 0 })))
        .mount(&sonarr)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v3/command"))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 1 })))
        .mount(&sonarr)
        .await;
    let app = test_app!(full_mock_config("http://unused", &sonarr.uri(), ""));
    let command = || json!({ "name": "RefreshSeries" });

    // Someone Playarr has never seen has the default role, User: they can
    // follow the queue but not run commands.
    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(user_cookie(5)).uri("/api/sonarr/queue").to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .cookie(user_cookie(5))
            .uri("/api/sonarr/command")
            .set_json(command())
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 403);

    // Users Playarr hasn't recorded can't be changed.
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/5")
            .set_json(json!({ "roleId": "manager" }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 404);
}

#[actix_rt::test]
async fn role_changes_and_turning_access_off_apply_at_once() {
    let sonarr = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v3/command"))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 1 })))
        .mount(&sonarr)
        .await;
    let config = full_mock_config("http://unused", &sonarr.uri(), "");
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    users
        .record(
            vec![crate::users::PlexUser { id: 5, title: "Sam".into(), ..Default::default() }],
            true,
        )
        .await
        .unwrap();
    let app = test_app!(config, users);
    let command = || {
        test::TestRequest::post()
            .cookie(user_cookie(5))
            .uri("/api/sonarr/command")
            .set_json(json!({ "name": "RefreshSeries" }))
            .to_request()
    };
    assert_eq!(test::call_service(&app, command()).await.status(), 403);

    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/5")
            .set_json(json!({ "roleId": "manager" }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert_eq!(test::call_service(&app, command()).await.status(), 200);

    // A per-user denial wins over the role.
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/5")
            .set_json(json!({ "overrides": { "arr.manage": false } }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert_eq!(test::call_service(&app, command()).await.status(), 403);

    // The list shows the effective permissions.
    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(admin_cookie()).uri("/api/users").to_request(),
    )
    .await;
    let list: Value = test::read_body_json(resp).await;
    let sam = list.as_array().unwrap().iter().find(|u| u["id"] == 5).unwrap();
    assert_eq!(sam["roleName"], "Manager");
    assert_eq!(sam["overrides"], json!({ "arr.manage": false }));
    assert!(!sam["permissions"].as_array().unwrap().contains(&json!("arr.manage")));

    // Turning access off signs them out of every route.
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/5")
            .set_json(json!({ "disabled": true }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(user_cookie(5)).uri("/api/libraries").to_request(),
    )
    .await;
    assert_eq!(resp.status(), 403);

    // Nobody can change their own access.
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(user_cookie(5))
            .uri("/api/users/5")
            .set_json(json!({ "disabled": false }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 403);
}

#[actix_rt::test]
async fn permitted_changes_are_audited() {
    let sonarr = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v3/command"))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 1 })))
        .mount(&sonarr)
        .await;
    let config = full_mock_config("http://unused", &sonarr.uri(), "");
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    let app = test_app!(config, users);
    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .cookie(admin_cookie())
            .uri("/api/sonarr/command")
            .set_json(json!({ "name": "RefreshSeries" }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    // The middleware writes in the background.
    for _ in 0..50 {
        let count: i64 = users
            .db
            .read(|c| c.query_row("SELECT COUNT(*) FROM audit_log", [], |r| r.get(0)))
            .await
            .unwrap();
        if count > 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    let (action, target): (String, String) = users
        .db
        .read(|c| c.query_row("SELECT action, target FROM audit_log", [], |r| Ok((r.get(0)?, r.get(1)?))))
        .await
        .unwrap();
    assert_eq!(action, "Manage Sonarr and Radarr");
    assert_eq!(target, "POST /api/sonarr/command");
}

#[actix_rt::test]
async fn managing_users_roles_and_the_audit_log() {
    let app = test_app!(mock_config("http://unused", "tok"));

    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(user_cookie(7)).uri("/api/users").to_request(),
    )
    .await;
    assert_eq!(resp.status(), 403, "users without users.manage can't list users");

    // Create a custom role and make it the default.
    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .cookie(admin_cookie())
            .uri("/api/users/roles")
            .set_json(json!({ "name": "Curator", "permissions": ["metadata.edit", "collections.manage"] }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let id = test::read_body_json::<Value, _>(resp).await["id"].as_str().unwrap().to_string();

    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .cookie(admin_cookie())
            .uri("/api/users/roles")
            .set_json(json!({ "name": "curator", "permissions": [] }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 400, "role names are unique, ignoring case");

    let resp = test::call_service(
        &app,
        test::TestRequest::post()
            .cookie(admin_cookie())
            .uri("/api/users/roles")
            .set_json(json!({ "name": "Bad", "permissions": ["root"] }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 400, "unknown permissions are refused");

    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/default-role")
            .set_json(json!({ "roleId": id }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);

    // A new user now gets the custom role's permissions.
    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(admin_cookie()).uri("/api/users/roles").to_request(),
    )
    .await;
    let roles: Value = test::read_body_json(resp).await;
    assert_eq!(roles["defaultRoleId"], json!(id));
    let curator = roles["roles"].as_array().unwrap().iter().find(|r| r["id"] == json!(id)).unwrap();
    assert_eq!(curator["permissions"], json!(["metadata.edit", "collections.manage"]));
    assert!(roles["permissions"].as_array().unwrap().len() >= 12);

    // Presets can't be edited and the owner role can't be the default.
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/roles/admin")
            .set_json(json!({ "name": "Boss", "permissions": [] }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 400);
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/default-role")
            .set_json(json!({ "roleId": "owner" }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 400);

    // Deleting the default role falls back to User.
    let resp = test::call_service(
        &app,
        test::TestRequest::delete()
            .cookie(admin_cookie())
            .uri(&format!("/api/users/roles/{id}"))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(admin_cookie()).uri("/api/users/roles").to_request(),
    )
    .await;
    assert_eq!(test::read_body_json::<Value, _>(resp).await["defaultRoleId"], "user");

    // Every change above is in the audit log, newest first. Writes from the
    // handlers finish before they answer.
    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(admin_cookie()).uri("/api/users/audit").to_request(),
    )
    .await;
    let log: Value = test::read_body_json(resp).await;
    let actions: Vec<&str> = log["records"].as_array().unwrap().iter().map(|r| r["action"].as_str().unwrap()).collect();
    assert_eq!(actions, ["Deleted a role", "Changed the default role", "Created a role"]);
}

#[actix_rt::test]
async fn the_owner_cannot_be_changed_and_owner_only_routes_need_permissions() {
    let app = test_app!(mock_config("http://unused", "tok"));
    let resp = test::call_service(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/users/0")
            .set_json(json!({ "disabled": true }))
            .to_request(),
    )
    .await;
    assert_eq!(resp.status(), 400);

    for (method, uri) in [
        ("GET", "/api/settings"),
        ("PUT", "/api/metadata/1/refresh"),
        ("GET", "/api/plex/sessions"),
        ("POST", "/api/downloads/pause"),
    ] {
        let req = test::TestRequest::default()
            .method(method.parse().unwrap())
            .cookie(user_cookie(9))
            .uri(uri)
            .set_json(json!({ "action": "pause" }))
            .to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 403, "{method} {uri}");
    }
}

#[actix_rt::test]
async fn arr_settings_hide_secrets_and_keep_them_on_save() {
    let sonarr = MockServer::start().await;
    let stored = json!({ "id": 4, "name": "Indexer", "fields": [
        { "name": "baseUrl", "value": "https://indexer" },
        { "name": "apiKey", "value": "real-key", "privacy": "apiKey" }
    ]});
    Mock::given(method("GET"))
        .and(path("/api/v3/indexer"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([stored.clone()])))
        .mount(&sonarr)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v3/indexer/4"))
        .respond_with(ResponseTemplate::new(200).set_body_json(stored.clone()))
        .mount(&sonarr)
        .await;
    Mock::given(method("PUT"))
        .and(path("/api/v3/indexer/4"))
        .and(wiremock::matchers::body_partial_json(json!({ "fields": [
            { "name": "baseUrl", "value": "https://new" },
            { "name": "apiKey", "value": "real-key" }
        ]})))
        .respond_with(ResponseTemplate::new(202).set_body_json(stored.clone()))
        .expect(1)
        .mount(&sonarr)
        .await;
    let app = test_app!(full_mock_config("http://unused", &sonarr.uri(), ""));

    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(user_cookie(7)).uri("/api/sonarr/settings/indexer").to_request(),
    )
    .await;
    assert_eq!(resp.status(), 403, "settings need settings.manage");

    let resp = test::call_service(
        &app,
        test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/settings/config/host").to_request(),
    )
    .await;
    assert_eq!(resp.status(), 404, "the arr's own host settings stay out of reach");

    let list: Value = test::call_and_read_body_json(
        &app,
        test::TestRequest::get().cookie(admin_cookie()).uri("/api/sonarr/settings/indexer").to_request(),
    )
    .await;
    assert_eq!(list[0]["fields"][1]["value"], crate::arr::settings::MASK);

    let mut edited = list[0].clone();
    edited["fields"][0]["value"] = json!("https://new");
    let saved: Value = test::call_and_read_body_json(
        &app,
        test::TestRequest::put()
            .cookie(admin_cookie())
            .uri("/api/sonarr/settings/indexer/4")
            .set_json(edited)
            .to_request(),
    )
    .await;
    assert_eq!(saved["fields"][1]["value"], crate::arr::settings::MASK);
}

// ─── Staying signed in ──────────────────────────────────────────────────────

/// A signed-in shared user whose profile Playarr already stored.
async fn users_with_profile(config: &SharedConfig) -> crate::users::Users {
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    users
        .record(
            vec![crate::users::PlexUser {
                id: 42,
                title: "Sam".to_string(),
                username: Some("sam".to_string()),
                kind: Some("shared"),
                ..Default::default()
            }],
            true,
        )
        .await
        .unwrap();
    users
}

#[actix_rt::test]
async fn watch_party_user_picker_lists_known_users() {
    let config = mock_config("http://127.0.0.1:9", "admin-token");
    let users = users_with_profile(&config).await;
    let person = |id: i64, title: &str, username: Option<&str>| crate::users::PlexUser {
        id,
        title: title.to_string(),
        username: username.map(str::to_string),
        email: Some(format!("{title}@example.com")),
        kind: Some("shared"),
        ..Default::default()
    };
    users
        .record(vec![person(0, "Owner", Some("owner")), person(7, "Alex", None), person(8, "Gone", Some("gone"))], false)
        .await
        .unwrap();
    users.db.write(|c| c.execute("UPDATE users SET disabled = 1 WHERE id = 8", [])).await.unwrap();
    let app = test_app!(config, users);

    // A shared user (no users.manage) sees everyone else, sorted, without
    // emails, and never themselves or disabled users.
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/plex/users").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(
        body,
        json!([
            { "id": 7, "username": "Alex", "title": "Alex", "thumb": "" },
            { "id": 0, "username": "owner", "title": "Owner", "thumb": "" },
        ])
    );

    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/plex/users").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    let ids: Vec<i64> = body.as_array().unwrap().iter().map(|u| u["id"].as_i64().unwrap()).collect();
    assert_eq!(ids, vec![7, 42]);

    let req = test::TestRequest::get().uri("/api/plex/users").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
}

#[actix_rt::test]
async fn current_user_survives_plex_tv_failures() {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    Mock::given(method("GET"))
        .and(path("/api/v2/user"))
        .respond_with(ResponseTemplate::new(503).set_body_string("<html>busy</html>"))
        .mount(&plex_tv)
        .await;

    let config = mock_config("http://plex.invalid:32400", "admin-token");
    let users = users_with_profile(&config).await;
    let app = test_app!(config, users);
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/auth/user").to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200, "a plex.tv outage must not sign the user out");
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["title"], "Sam");
    assert_eq!(body["isGuest"], false);
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn current_user_is_signed_out_when_plex_rejects_the_token() {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    Mock::given(method("GET"))
        .and(path("/api/v2/user"))
        .respond_with(ResponseTemplate::new(401))
        .mount(&plex_tv)
        .await;

    let config = mock_config("http://plex.invalid:32400", "admin-token");
    let users = users_with_profile(&config).await;
    let app = test_app!(config, users);
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/auth/user").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn libraries_are_read_with_the_viewers_token() {
    let server = MockServer::start().await;
    // Only the user's token is answered, so any use of the owner's fails.
    for p in [
        "/library/sections",
        "/library/sections/1/all",
        "/library/sections/1/genre",
        "/library/sections/1/folder",
        "/library/sections/1/collections",
        "/library/metadata/9/similar",
    ] {
        Mock::given(method("GET"))
            .and(path(p))
            .and(header("X-Plex-Token", "user-token"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "MediaContainer": { "Directory": [{"key": "1", "type": "movie"}], "Metadata": [{"ratingKey": "9"}] }
            })))
            .expect(1..)
            .mount(&server)
            .await;
    }
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    for uri in [
        "/api/libraries",
        "/api/libraries/1/items",
        "/api/libraries/1/genres",
        "/api/libraries/1/by-genre?genres=Action",
        "/api/libraries/1/folders",
        "/api/libraries/1/collections",
        "/api/media/9/related",
    ] {
        let req = test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
        let resp = test::call_service(&app, req).await;
        assert_eq!(resp.status(), 200, "{uri}");
        let body: Value = test::read_body_json(resp).await;
        assert_ne!(body, json!([]), "{uri} fell back to nothing");
    }
}

#[actix_rt::test]
async fn titles_the_viewer_cannot_see_do_not_stream() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/9"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200))
        .expect(0)
        .mount(&server)
        .await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/media/9/stream").to_request();
    assert!(!test::call_service(&app, req).await.status().is_success());
}

#[actix_rt::test]
async fn online_extras_play_through_the_proxy() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/services/iva/assets/5/video.mp4"))
        .and(query_param("fmt", "4"))
        .and(query_param("bitrate", "5000"))
        .and(header("Range", "bytes=0-3"))
        .respond_with(ResponseTemplate::new(206).insert_header("content-range", "bytes 0-3/9").set_body_string("clip"))
        .mount(&server)
        .await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |uri: &str| {
        test::TestRequest::get()
            .cookie(shared_user_cookie())
            .insert_header(("Range", "bytes=0-3"))
            .uri(uri)
            .to_request()
    };
    let resp = test::call_service(
        &app,
        get("/api/media/stream-proxy/services/iva/assets/5/video.mp4?fmt=4&bitrate=5000&X-Plex-Token=nope"),
    )
    .await;
    assert_eq!(resp.status(), 206);
    assert_eq!(test::read_body(resp).await, "clip");

    for uri in [
        "/api/media/stream-proxy/services/other",
        "/api/media/stream-proxy/services/iva/assets/%2e%2e/%2e%2e/%2e%2e/accounts",
    ] {
        assert_eq!(test::call_service(&app, get(uri)).await.status(), 400, "{uri}");
    }
}

#[actix_rt::test]
async fn online_trailers_are_found_by_tmdb_id_and_stream_without_the_token() {
    let provider = MockServer::start().await;
    crate::plex::online_extras::PROVIDER_URL.with(|u| *u.borrow_mut() = Some(provider.uri()));
    Mock::given(method("GET"))
        .and(path("/library/metadata/matches"))
        .and(query_param("type", "1"))
        .and(query_param("guid", "tmdb://424242"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "ratingKey": "abc123" },
        ]}})))
        .mount(&provider)
        .await;
    let clip = |title: &str, subtype: &str, id: &str| json!({
        "title": title, "subtype": subtype, "duration": 1000,
        "thumb": "https://metadata-static.plex.tv/extras/iva/1/x.jpg",
        "Media": [
            { "container": "mp4", "videoResolution": "1080", "Part": [{ "key": format!("/library/metadata/abc123/extras/{id}/parts/mp4-5000") }] },
            { "container": "mp4", "videoResolution": "720", "Part": [{ "key": format!("/library/metadata/abc123/extras/{id}/parts/mp4-2500") }] },
        ],
    });
    Mock::given(method("GET"))
        .and(path("/library/metadata/abc123/extras"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            clip("Featurette", "featurette", "f1"),
            clip("Trailer", "trailer", "t1"),
            clip("Odd one", "trailer", "../../accounts"),
        ]}})))
        .mount(&provider)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/abc123/extras/t1/parts/mp4-5000"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(302).insert_header("location", format!("{}/cdn/t1.mp4", provider.uri())))
        .mount(&provider)
        .await;
    // The token never reaches the CDN
    Mock::given(method("GET"))
        .and(path("/cdn/t1.mp4"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(500))
        .expect(0)
        .mount(&provider)
        .await;
    Mock::given(method("GET"))
        .and(path("/cdn/t1.mp4"))
        .and(header("Range", "bytes=2-5"))
        .respond_with(ResponseTemplate::new(206).insert_header("content-range", "bytes 2-5/9").set_body_string("clip"))
        .mount(&provider)
        .await;

    let plex = MockServer::start().await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/plex/online-extras/424242?type=movie").to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    let keys: Vec<&str> = body.as_array().unwrap().iter().map(|e| e["key"].as_str().unwrap()).collect();
    assert_eq!(keys, ["abc123/t1/mp4-5000", "abc123/f1/mp4-5000"], "trailers first, the best file, odd ids dropped");
    assert_eq!(body[0]["resolution"], "1080");

    let req = test::TestRequest::get()
        .cookie(shared_user_cookie())
        .insert_header(("Range", "bytes=2-5"))
        .uri("/api/plex/online-extras/stream/abc123/t1/mp4-5000")
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 206);
    assert_eq!(resp.headers().get("content-range").unwrap(), "bytes 2-5/9");
    assert_eq!(test::read_body(resp).await, "clip");

    for uri in ["/api/plex/online-extras/424242?type=music", "/api/plex/online-extras/stream/abc123/t1/mp4%2E%2E%2F5000"] {
        let req = test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 400, "{uri}");
    }
    crate::plex::online_extras::PROVIDER_URL.with(|u| *u.borrow_mut() = None);
}

/// plex.tv with a Plex Home: the owner (0, PIN), Sam (42), a kid (50, PIN 1234)
/// and the guest account (60).
async fn plex_home() -> MockServer {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    Mock::given(method("GET"))
        .and(path("/api/v2/home/users"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "users": [
            { "id": 0, "title": "Owner", "admin": true, "protected": true },
            { "id": 42, "title": "Sam", "protected": false },
            { "id": 50, "title": "Kid", "protected": true, "restricted": true },
            { "id": 60, "title": "Guest", "guest": true },
        ]})))
        .mount(&plex_tv)
        .await;
    plex_tv
}

fn switch_to(id: i64, cookie: Cookie<'static>, body: Value) -> test::TestRequest {
    test::TestRequest::post()
        .cookie(cookie)
        .uri(&format!("/api/auth/profiles/{id}/switch"))
        .set_json(body)
}

#[actix_rt::test]
async fn home_members_switch_profiles_with_the_pin() {
    let plex_tv = plex_home().await;
    Mock::given(method("POST"))
        .and(path("/api/home/users/50/switch"))
        .and(query_param("pin", "1234"))
        .respond_with(ResponseTemplate::new(201).set_body_string(r#"<user id="50" authenticationToken="kid-token"/>"#))
        .mount(&plex_tv)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/home/users/50/switch"))
        .respond_with(ResponseTemplate::new(403))
        .with_priority(10)
        .mount(&plex_tv)
        .await;
    let config = mock_config("http://plex.invalid:32400", "admin-token");
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    let app = test_app!(config, users);

    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/auth/profiles").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    let ids: Vec<i64> = body.as_array().unwrap().iter().map(|u| u["id"].as_i64().unwrap()).collect();
    assert_eq!(ids, vec![0, 42, 50], "the guest account is not offered");
    assert_eq!(body[1]["current"], true);
    assert_eq!(body[2]["protected"], true);

    // No PIN, and a wrong one, issue no cookie
    for pin in [json!({}), json!({ "pin": "0000" }), json!({ "pin": "12&x" })] {
        let resp = test::call_service(&app, switch_to(50, shared_user_cookie(), pin).to_request()).await;
        assert_eq!(resp.status(), 400);
        assert!(resp.response().headers().get("set-cookie").is_none());
    }
    let resp = test::call_service(&app, switch_to(50, shared_user_cookie(), json!({ "pin": "1234" })).to_request()).await;
    assert_eq!(resp.status(), 200);
    let cookie = resp.response().cookies().find(|c| c.name() == "plex_user_token").unwrap().into_owned();
    let req = test::TestRequest::get().cookie(cookie).uri("/api/auth/profiles").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body[2]["current"], true);
    assert_eq!(users.access(50).await.unwrap().role_id, crate::users::permissions::DEFAULT_ROLE);

    // Nobody outside the Home
    assert_eq!(test::call_service(&app, switch_to(99, shared_user_cookie(), json!({})).to_request()).await.status(), 404);
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn guests_and_outsiders_cannot_switch_profiles() {
    let plex_tv = plex_home().await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(201).set_body_string(r#"<user authenticationToken="t"/>"#))
        .expect(0)
        .mount(&plex_tv)
        .await;
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    for id in [60, 777] {
        let req = test::TestRequest::get().cookie(user_cookie(id)).uri("/api/auth/profiles").to_request();
        let body: Value = test::call_and_read_body_json(&app, req).await;
        assert_eq!(body, json!([]));
        let resp = test::call_service(&app, switch_to(42, user_cookie(id), json!({})).to_request()).await;
        assert_eq!(resp.status(), 404);
    }
    let req = test::TestRequest::get().uri("/api/auth/profiles").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    let req = test::TestRequest::post().uri("/api/auth/profiles/42/switch").set_json(json!({})).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    plex_tv.verify().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn too_many_wrong_pins_are_stopped() {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    // An id of its own: the count is kept for the whole process
    Mock::given(method("GET"))
        .and(path("/api/v2/home/users"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            { "id": 42, "title": "Sam" }, { "id": 5151, "title": "Locked", "protected": true },
        ])))
        .mount(&plex_tv)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/home/users/5151/switch"))
        .respond_with(ResponseTemplate::new(401))
        .expect(5)
        .mount(&plex_tv)
        .await;
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    for _ in 0..7 {
        let resp = test::call_service(&app, switch_to(5151, shared_user_cookie(), json!({ "pin": "1111" })).to_request()).await;
        assert_eq!(resp.status(), 400);
    }
    plex_tv.verify().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn sharing_is_managed_through_plex_tv() {
    let plex = MockServer::start().await;
    mount_machine_id(&plex).await;
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    let xml = |m: &str, p: &str, body: &str| {
        Mock::given(method(m))
            .and(path(p))
            .and(header("X-Plex-Token", "admin-token"))
            .respond_with(ResponseTemplate::new(200).set_body_string(body.to_string()))
    };
    xml("GET", "/api/servers/mid123", r#"<MediaContainer><Server name="s"><Section id="101" key="1" title="Movies" type="movie"/><Section id="102" key="2" title="TV" type="show"/></Server></MediaContainer>"#)
        .mount(&plex_tv).await;
    xml("GET", "/api/servers/mid123/shared_servers", r#"<MediaContainer><SharedServer id="7" userID="42" username="sam" accessToken="secret" allLibraries="0"><Section id="101" shared="1"/><Section id="102" shared="0"/></SharedServer></MediaContainer>"#)
        .mount(&plex_tv).await;
    xml("GET", "/api/invites/requested", r#"<MediaContainer><Invite id="new@example.com" email="new@example.com" friend="1" home="0" server="1"><Server machineIdentifier="mid123"/></Invite></MediaContainer>"#)
        .mount(&plex_tv).await;
    Mock::given(method("POST"))
        .and(path("/api/servers/mid123/shared_servers"))
        .and(wiremock::matchers::body_partial_json(json!({
            "server_id": "mid123",
            "shared_server": { "library_section_ids": [101], "invited_email": "pal@example.com" },
        })))
        .respond_with(ResponseTemplate::new(201))
        .expect(1)
        .mount(&plex_tv)
        .await;
    Mock::given(method("PUT"))
        .and(path("/api/servers/mid123/shared_servers/7"))
        .and(wiremock::matchers::body_partial_json(json!({ "shared_server": { "library_section_ids": [102] } })))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&plex_tv)
        .await;
    xml("DELETE", "/api/servers/mid123/shared_servers/7", "").expect(1).mount(&plex_tv).await;
    xml("GET", "/api/users", r#"<MediaContainer><User id="42" filterMovies="contentRating=G%2CPG|label!=Horror" filterTelevision="" allowSync="1"/></MediaContainer>"#)
        .mount(&plex_tv).await;
    // Restrictions: downloads on the share, labels and ratings on the friend
    Mock::given(method("PUT"))
        .and(path("/api/servers/mid123/shared_servers/7"))
        .and(wiremock::matchers::body_partial_json(json!({ "shared_server": { "library_section_ids": [101] }, "sharing_settings": { "allowSync": "0" } })))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&plex_tv)
        .await;
    Mock::given(method("PUT"))
        .and(path("/api/friends/42"))
        .and(query_param("filterMovies", "contentRating=G%2CPG%2CPG-13"))
        .and(query_param("filterTelevision", "label!=Gore"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&plex_tv)
        .await;
    Mock::given(method("DELETE"))
        .and(path("/api/invites/requested/new%40example.com"))
        .and(query_param("friend", "1"))
        .and(query_param("home", "0"))
        .and(query_param("server", "1"))
        .respond_with(ResponseTemplate::new(200))
        .expect(1)
        .mount(&plex_tv)
        .await;

    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(admin_cookie()).uri("/api/plex/shares").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body["libraries"][1]["title"], "TV");
    assert_eq!(body["shares"][0]["libraryIds"], json!([101]));
    assert_eq!(body["invites"][0]["id"], "new@example.com");
    assert_eq!(body["shares"][0]["restrictions"]["movies"]["allowedRatings"], json!(["G", "PG"]));
    assert_eq!(body["shares"][0]["restrictions"]["movies"]["excludedLabels"], json!(["Horror"]));
    assert_eq!(body["shares"][0]["allowDownloads"], true);
    assert!(!body.to_string().contains("secret"));

    let send = |m: actix_web::http::Method, uri: &str, cookie: Cookie<'static>, body: Value| {
        test::TestRequest::default().method(m).cookie(cookie).uri(uri).set_json(body).to_request()
    };
    use actix_web::http::Method as M;
    for (m, uri, body, status) in [
        (M::POST, "/api/plex/shares", json!({ "invitee": "pal@example.com", "libraryIds": [101] }), 200),
        // An empty list would mean every library to plex.tv
        (M::POST, "/api/plex/shares", json!({ "invitee": "pal@example.com", "libraryIds": [] }), 400),
        (M::POST, "/api/plex/shares", json!({ "invitee": "pal@example.com", "libraryIds": [999] }), 400),
        (M::POST, "/api/plex/shares", json!({ "invitee": " ", "libraryIds": [101] }), 400),
        (M::PUT, "/api/plex/shares/7", json!({ "libraryIds": [102] }), 200),
        (M::PUT, "/api/plex/shares/7", json!({ "libraryIds": [] }), 400),
        (M::PUT, "/api/plex/shares/7", json!({ "libraryIds": [101], "allowDownloads": false, "restrictions": {
            "movies": { "allowedRatings": ["G", "PG", "PG-13"] }, "television": { "excludedLabels": ["Gore"] } } }), 200),
        (M::PUT, "/api/plex/shares/7", json!({ "libraryIds": [101], "restrictions": { "movies": { "allowedLabels": ["a|b"] } } }), 400),
        (M::DELETE, "/api/plex/shares/7", json!({}), 200),
        (M::DELETE, "/api/plex/shares/invites/new@example.com", json!({}), 200),
        (M::DELETE, "/api/plex/shares/invites/123", json!({}), 404),
    ] {
        let resp = test::call_service(&app, send(m.clone(), uri, admin_cookie(), body.clone())).await;
        assert_eq!(resp.status(), status, "{m} {uri} {body}");
        let resp = test::call_service(&app, send(m.clone(), uri, shared_user_cookie(), body)).await;
        assert_eq!(resp.status(), 403, "{m} {uri} needs users.manage");
    }
    plex_tv.verify().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn libraries_are_browsed_in_filtered_pages() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/all"))
        .and(header("X-Plex-Token", "user-token"))
        .and(query_param("type", "1"))
        .and(query_param("genre", "4"))
        .and(query_param("unwatched", "1"))
        .and(query_param("X-Plex-Container-Start", "200"))
        .and(query_param("X-Plex-Container-Size", "100"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "size": 1, "totalSize": 201, "Metadata": [{"ratingKey": "9"}] }
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/firstCharacter"))
        .and(header("X-Plex-Token", "user-token"))
        .and(query_param("genre", "4"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "MediaContainer": { "Directory": [{"key": "%23", "title": "#", "size": 3}, {"key": "A", "title": "A", "size": 198}] }
        })))
        .mount(&server)
        .await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let post = |uri: &str, section: &str| {
        test::TestRequest::post().cookie(shared_user_cookie()).uri(uri).set_json(json!({
            "filter": { "sectionId": section, "itemType": "movie", "rules": [{"field": "genre", "op": "=", "value": "4"}] },
            "watch": "unwatched", "start": 200, "size": 100,
        })).to_request()
    };
    let body: Value = test::call_and_read_body_json(&app, post("/api/libraries/1/browse", "1")).await;
    assert_eq!(body["total"], 201);
    assert_eq!(body["items"][0]["ratingKey"], "9");
    let body: Value = test::call_and_read_body_json(&app, post("/api/libraries/1/letters", "1")).await;
    assert_eq!(body, json!([{"letter": "#", "size": 3}, {"letter": "A", "size": 198}]));
    assert_eq!(test::call_service(&app, post("/api/libraries/1/browse", "2")).await.status(), 400);
}

#[actix_rt::test]
async fn library_rows_and_folders_are_read_as_the_viewer() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/hubs/sections/1"))
        .and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Hub": [
            { "hubIdentifier": "movie.recent", "title": "Recently Added", "Metadata": [{"ratingKey": "9"}] },
            { "hubIdentifier": "movie.empty", "title": "Nothing" },
        ]}})))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/sections/1/folder"))
        .and(query_param("parent", "13"))
        .and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "key": "/library/sections/1/folder?parent=14", "title": "Extras" },
            { "key": "/library/metadata/9", "ratingKey": "9", "title": "Heat" },
        ]}})))
        .mount(&server)
        .await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(shared_user_cookie()).uri(uri).to_request();
    let body: Value = test::call_and_read_body_json(&app, get("/api/libraries/1/hubs")).await;
    assert_eq!(body, json!([{"id": "movie.recent", "title": "Recently Added", "items": [{"ratingKey": "9"}]}]));
    let body: Value = test::call_and_read_body_json(&app, get("/api/libraries/1/folders?parent=13")).await;
    assert_eq!(body[0], json!({"folder": "14", "title": "Extras"}));
    assert_eq!(body[1]["ratingKey"], "9");
    assert_eq!(test::call_service(&app, get("/api/libraries/1/folders?parent=1%2F2")).await.status(), 400);
}

#[actix_rt::test]
async fn watchlists_hold_plex_and_tmdb_titles_per_user() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/10"))
        .and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "ratingKey": "10", "type": "movie", "title": "Heat", "year": 1995, "Guid": [{ "id": "tmdb://949" }] }
        ] } })))
        .mount(&server).await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/11"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "ratingKey": "11", "type": "episode", "title": "Pilot" }
        ] } })))
        .mount(&server).await;
    Mock::given(method("GET"))
        .and(path("/hubs/search"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Hub": [{ "Metadata": [
            { "ratingKey": "10", "type": "movie", "Guid": [{ "id": "tmdb://949" }] }
        ] }] } })))
        .mount(&server).await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let add = |body: Value| test::TestRequest::post().cookie(shared_user_cookie()).uri("/api/watchlist").set_json(body).to_request();

    // Plex has this TMDB title, so it is linked to the Plex item at once.
    let heat: Value = test::call_and_read_body_json(&app, add(json!({ "mediaType": "movie", "tmdbId": 949, "title": "Heat" }))).await;
    assert_eq!(heat["ratingKey"], "10");
    // The same title from Plex is the same entry.
    let again: Value = test::call_and_read_body_json(&app, add(json!({ "ratingKey": "10" }))).await;
    assert_eq!(again["id"], heat["id"]);
    // Same number, but a show: another title, and one Plex doesn't have.
    let show: Value = test::call_and_read_body_json(
        &app, add(json!({ "mediaType": "tv", "tmdbId": 949, "title": "Some show", "poster": "/../x.jpg" })),
    ).await;
    assert_eq!(show["ratingKey"], Value::Null);
    assert_eq!(show["poster"], Value::Null);
    assert!(show["checkedAt"].is_i64());

    for bad in [json!({}), json!({ "ratingKey": "1/x" }), json!({ "ratingKey": "11" }), json!({ "mediaType": "person", "tmdbId": 1, "title": "x" })] {
        assert_eq!(test::call_service(&app, add(bad)).await.status(), 400);
    }

    let get = |cookie| test::TestRequest::get().cookie(cookie).uri("/api/watchlist").to_request();
    let list: Value = test::call_and_read_body_json(&app, get(shared_user_cookie())).await;
    assert_eq!(list.as_array().unwrap().len(), 2);
    let plex_titles: Vec<&Value> = list.as_array().unwrap().iter().map(|e| &e["plex"]["title"]).collect();
    assert_eq!(plex_titles, [&Value::Null, &json!("Heat")]);

    // Nobody else sees it or can change it.
    let other: Value = test::call_and_read_body_json(&app, get(admin_cookie())).await;
    assert_eq!(other, json!([]));
    let uri = format!("/api/watchlist/{}", heat["id"]);
    let req = test::TestRequest::delete().cookie(admin_cookie()).uri(&uri).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 404);
    let req = test::TestRequest::delete().cookie(shared_user_cookie()).uri(&uri).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let list: Value = test::call_and_read_body_json(&app, get(shared_user_cookie())).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    let req = test::TestRequest::get().uri("/api/watchlist").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
}

#[actix_rt::test]
async fn watchlist_titles_turn_up_once_plex_has_them_and_guests_have_none() {
    let server = MockServer::start().await;
    let config = mock_config(&server.uri(), "admin-token");
    let db = crate::db::Db::open_temporary().unwrap();
    let users = crate::users::Users::new(db.clone(), config.clone());
    let app = test_app!(config, users);
    let get = || test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/watchlist").to_request();

    // Plex can't be searched yet, so whether it has the title is unknown.
    let req = test::TestRequest::post().cookie(shared_user_cookie()).uri("/api/watchlist")
        .set_json(json!({ "mediaType": "movie", "tmdbId": 949, "title": "Heat" })).to_request();
    let added: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(added["checkedAt"], Value::Null);

    Mock::given(method("GET")).and(path("/hubs/search"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Hub": [{ "Metadata": [
            { "ratingKey": "10", "type": "movie", "Guid": [{ "id": "tmdb://949" }] }
        ] }] } })))
        .expect(1)
        .mount(&server).await;
    Mock::given(method("GET")).and(path("/library/metadata/10"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "ratingKey": "10", "title": "Heat" }] } })))
        .mount(&server).await;
    for _ in 0..2 {
        let list: Value = test::call_and_read_body_json(&app, get()).await;
        assert_eq!(list[0]["plex"]["title"], "Heat");
        assert_eq!(list[0]["ratingKey"], "10");
    }

    db.write(|c| c.execute(
        "INSERT INTO users (id, title, kind, role_id, first_seen) VALUES (42, 'Guest', 'guest', 'guest', 0)
         ON CONFLICT(id) DO UPDATE SET kind = 'guest'", [],
    )).await.unwrap();
    assert_eq!(test::call_service(&app, get()).await.status(), 403);
}

#[actix_rt::test]
async fn streams_use_the_wanted_version_and_the_viewers_own_tracks() {
    let server = MockServer::start().await;
    let audio = |id: u64, selected: bool| json!({ "id": id, "streamType": 2, "selected": selected });
    Mock::given(method("GET")).and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "ratingKey": "50", "Media": [
            { "id": 1, "Part": [{ "id": 11, "key": "/library/parts/11/a.mp4", "Stream": [audio(1, true)] }] },
            { "id": 2, "Part": [{ "id": 12, "key": "/library/parts/12/b.mp4", "Stream": [audio(2, true)] }] },
            { "id": 3, "Part": [{ "id": 13, "key": "/library/parts/13/c.mp4", "Stream": [audio(3, false), audio(4, true)] }] }
        ] }] } })))
        .mount(&server).await;
    // Plex picks tracks by account, so it must be the viewer's token.
    for (name, body) in [("decision", "{}"), ("start.m3u8", "#EXTM3U\nsession/s1/base/index.m3u8")] {
        Mock::given(method("GET")).and(path(format!("/video/:/transcode/universal/{name}")))
            .and(query_param("X-Plex-Token", "user-token"))
            .and(query_param("mediaIndex", "2"))
            .and(query_param("directStream", "1"))
            .respond_with(ResponseTemplate::new(200).set_body_string(body))
            .expect(1)
            .mount(&server).await;
    }
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |q: &str| test::TestRequest::get().cookie(shared_user_cookie()).uri(&format!("/api/media/50/stream?{q}")).to_request();

    let first: Value = test::call_and_read_body_json(&app, get("")).await;
    assert_eq!(first["url"], "/api/media/stream-proxy/library/parts/11/a.mp4");
    let second: Value = test::call_and_read_body_json(&app, get("version=2")).await;
    assert_eq!(second["url"], "/api/media/stream-proxy/library/parts/12/b.mp4");
    assert_eq!(second["media"]["id"], 2);
    // The browser can't switch to the second audio track of a file, so Plex does.
    let third: Value = test::call_and_read_body_json(&app, get("version=3")).await;
    assert_eq!(third["type"], "directstream");
    assert_eq!(third["url"], "/api/media/transcode/session/s1/base/index.m3u8");
}

#[actix_rt::test]
async fn editions_are_the_other_items_with_the_same_guid() {
    let server = MockServer::start().await;
    let item = |key: &str, edition: Option<&str>| json!({ "ratingKey": key, "type": "movie", "title": "Alien", "guid": "plex://movie/a", "editionTitle": edition });
    Mock::given(method("GET")).and(path("/library/metadata/1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [item("1", None)] } })))
        .mount(&server).await;
    Mock::given(method("GET")).and(path("/library/all")).and(query_param("guid", "plex://movie/a"))
        .and(header("X-Plex-Token", "user-token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [item("1", None), item("2", Some("Director's Cut"))] } })))
        .mount(&server).await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let req = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/media/1/editions").to_request();
    let body: Value = test::call_and_read_body_json(&app, req).await;
    assert_eq!(body, json!([{ "ratingKey": "2", "title": "Alien", "editionTitle": "Director's Cut" }]));
}

#[actix_rt::test]
async fn text_subtitles_come_with_the_playlist_and_are_burned_in_when_plex_cannot() {
    let server = MockServer::start().await;
    let item = |id: &str| json!({ "MediaContainer": { "Metadata": [{ "ratingKey": id, "Media": [{ "id": 1, "Part": [{ "id": 11, "key": "/library/parts/11/a.mkv",
        "Stream": [{ "id": 3, "streamType": 3, "codec": "srt", "selected": true }] }] }] }] } });
    for id in ["1", "2"] {
        Mock::given(method("GET")).and(path(format!("/library/metadata/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(item(id))).mount(&server).await;
        let decision = if id == "1" { "transcode" } else { "unavailable" };
        Mock::given(method("GET")).and(path("/video/:/transcode/universal/decision")).and(query_param("subtitles", "segmented"))
            .and(query_param("path", format!("/library/metadata/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "Media": [{ "Part": [{
                "Stream": [{ "streamType": 3, "decision": decision }] }] }] }] } })))
            .expect(1).mount(&server).await;
    }
    Mock::given(method("GET")).and(path("/video/:/transcode/universal/decision")).and(query_param("subtitles", "burn"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({}))).expect(2).mount(&server).await;
    Mock::given(method("GET")).and(path("/video/:/transcode/universal/start.m3u8")).and(query_param("subtitles", "segmented"))
        .respond_with(ResponseTemplate::new(200).set_body_string("#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI=\"session/s/vtt-base/index.m3u8\"\nsession/s/base/index.m3u8"))
        .expect(1).mount(&server).await;
    Mock::given(method("GET")).and(path("/video/:/transcode/universal/start.m3u8")).and(query_param("subtitles", "burn"))
        .and(query_param("subtitleSize", "150"))
        .respond_with(ResponseTemplate::new(200).set_body_string("#EXTM3U\nsession/b/base/index.m3u8"))
        .expect(2).mount(&server).await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |id: &str, q: &str| test::TestRequest::get().cookie(shared_user_cookie())
        .uri(&format!("/api/media/{id}/stream?direct_stream=true&subtitle_size=150{q}")).to_request();

    let text: Value = test::call_and_read_body_json(&app, get("1", "&text_subtitles=true")).await;
    assert_eq!(text["subtitles"], "text");
    assert!(text["playlist"].as_str().unwrap().contains("URI=\"/api/media/transcode/session/s/vtt-base/index.m3u8\""));
    // Players that don't draw subtitles, and tracks Plex can't convert.
    for (id, q) in [("1", ""), ("2", "&text_subtitles=true")] {
        let burned: Value = test::call_and_read_body_json(&app, get(id, q)).await;
        assert_eq!(burned["subtitles"], "burned");
        assert!(burned["playlist"].is_null());
        assert_eq!(burned["url"], "/api/media/transcode/session/b/base/index.m3u8");
    }
}

#[actix_rt::test]
async fn videos_start_in_the_viewers_languages_until_a_track_is_picked() {
    let server = MockServer::start().await;
    let track = |id: u64, kind: u64, lang: &str, selected: bool| json!({ "id": id, "streamType": kind, "languageTag": lang, "codec": "srt", "selected": selected });
    Mock::given(method("GET")).and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "ratingKey": "50", "Media": [{ "id": 1, "Part": [{ "id": 11, "key": "/library/parts/11/a.mkv",
            "Stream": [track(1, 2, "en", true), track(2, 2, "ja", false), track(3, 3, "en", false)] }] }] }] } })))
        .mount(&server).await;
    // Once for the languages; the pick below is a request of its own.
    Mock::given(method("PUT")).and(path("/library/parts/11")).and(header("X-Plex-Token", "user-token"))
        .and(query_param("audioStreamID", "2")).and(query_param("subtitleStreamID", "3"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&server).await;
    Mock::given(method("PUT")).and(path("/library/parts/11")).and(query_param("subtitleStreamID", "0"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&server).await;
    Mock::given(method("PUT")).and(path("/library/parts/11")).and(query_param("audioStreamID", "1"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&server).await;
    for (name, body) in [("decision", "{}"), ("start.m3u8", "session/s/base/index.m3u8")] {
        Mock::given(method("GET")).and(path(format!("/video/:/transcode/universal/{name}")))
            .respond_with(ResponseTemplate::new(200).set_body_string(body)).mount(&server).await;
    }
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let play = || test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/media/50/stream").to_request();

    let before: Value = test::call_and_read_body_json(&app, play()).await;
    assert_eq!(before["type"], "direct");

    let save = test::TestRequest::put().cookie(shared_user_cookie()).uri("/api/preferences/languages")
        .set_json(json!({ "audio": "ja", "subtitles": "en", "mode": "foreign" })).to_request();
    assert_eq!(test::call_service(&app, save).await.status(), 200);
    let after: Value = test::call_and_read_body_json(&app, play()).await;
    assert_eq!(after["type"], "directstream");
    let selected: Vec<_> = after["part"]["Stream"].as_array().unwrap().iter().filter(|s| s["selected"] == true).map(|s| s["id"].as_u64().unwrap()).collect();
    assert_eq!(selected, [2, 3]);

    for pick in [json!({ "subtitle_stream_id": 0 }), json!({ "audio_stream_id": 1 })] {
        let req = test::TestRequest::put().cookie(shared_user_cookie()).uri("/api/media/parts/11/streams").set_json(pick).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 200);
    }
    let picked: Value = test::call_and_read_body_json(&app, play()).await;
    assert_eq!(picked["type"], "direct");
}

#[actix_rt::test]
async fn subtitles_are_searched_downloaded_and_uploaded_with_the_permission() {
    let server = MockServer::start().await;
    let item = |subs: Vec<Value>| json!({ "MediaContainer": { "Metadata": [{ "ratingKey": "50", "type": "movie", "Media": [{ "id": 1, "Part": [{ "id": 11, "Stream": subs }] }] }] } });
    let sub = |id: u64| json!({ "id": id, "streamType": 3, "codec": "srt" });
    // Plex has the new track from the second look on.
    Mock::given(method("GET")).and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(item(vec![sub(3)]))).up_to_n_times(1).with_priority(1).mount(&server).await;
    Mock::given(method("GET")).and(path("/library/metadata/50"))
        .respond_with(ResponseTemplate::new(200).set_body_json(item(vec![sub(3), sub(4)]))).with_priority(2).mount(&server).await;
    Mock::given(method("PUT")).and(path("/library/metadata/50/subtitles")).and(query_param("key", "/library/streams/77"))
        .and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&server).await;
    Mock::given(method("GET")).and(path("/library/metadata/50/subtitles")).and(query_param("language", "fr")).and(query_param("hearingImpaired", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Stream": [{ "key": "/library/streams/77", "title": "A", "providerTitle": "OpenSubtitles", "codec": "srt", "score": "12" }] } })))
        .mount(&server).await;
    Mock::given(method("POST")).and(path("/library/metadata/50/subtitles")).and(query_param("format", "srt")).and(query_param("title", "a.SRT")).and(query_param("language", "fr"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&server).await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));

    let post = |uri: &str| test::TestRequest::post().uri(uri);
    let resp = test::call_service(&app, post("/api/metadata/50/subtitles/download").cookie(shared_user_cookie()).set_json(json!({ "key": "/library/streams/77" })).to_request()).await;
    assert_eq!(resp.status(), 403);

    let resp = test::call_service(&app, post("/api/metadata/50/subtitles/download").cookie(admin_cookie()).set_json(json!({ "key": "/library/sections" })).to_request()).await;
    assert_eq!(resp.status(), 400);
    let added: Value = test::call_and_read_body_json(&app, post("/api/metadata/50/subtitles/download").cookie(admin_cookie()).set_json(json!({ "key": "/library/streams/77" })).to_request()).await;
    assert_eq!(added, json!({ "partId": 11, "streamId": 4 }));

    let found: Value = test::call_and_read_body_json(&app, test::TestRequest::get().cookie(admin_cookie()).uri("/api/metadata/50/subtitles?language=fr&sdh=true&forced=false").to_request()).await;
    assert_eq!(found[0]["key"], "/library/streams/77");
    assert_eq!(found[0]["downloads"], 12);

    for (uri, body) in [("name=a.exe&language=fr", "1"), ("name=a.srt&language=fr", "a\0b"), ("name=a.srt&language=french", "1")] {
        let resp = test::call_service(&app, post(&format!("/api/metadata/50/subtitles/upload?{uri}")).cookie(admin_cookie()).set_payload(body).to_request()).await;
        assert_eq!(resp.status(), 400, "{uri}");
    }
    // Nothing new ever appears here, so this doesn't wait for the answer.
    let upload = post("/api/metadata/50/subtitles/upload?name=a.SRT&language=fr").cookie(admin_cookie()).set_payload("1\n00:00:01,000 --> 00:00:02,000\nHi").to_request();
    let _ = tokio::time::timeout(std::time::Duration::from_millis(400), test::call_service(&app, upload)).await;
}

/// Radarr with one profile and folder, where movie 603 can be added once.
async fn mock_radarr() -> MockServer {
    let radarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/movie/lookup/tmdb")).and(query_param("tmdbId", "603"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "title": "The Matrix", "year": 1999, "tmdbId": 603 }))).mount(&radarr).await;
    Mock::given(method("GET")).and(path("/api/v3/movie/lookup/tmdb")).and(query_param("tmdbId", "604"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "title": "Reloaded", "year": 2003, "tmdbId": 604 }))).mount(&radarr).await;
    Mock::given(method("GET")).and(path("/api/v3/qualityprofile")).respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "id": 4 }]))).mount(&radarr).await;
    Mock::given(method("GET")).and(path("/api/v3/rootfolder")).respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "path": "/movies" }]))).mount(&radarr).await;
    radarr
}

#[actix_rt::test]
async fn requests_wait_for_approval_and_say_when_they_arrive() {
    let (plex, radarr) = (MockServer::start().await, mock_radarr().await);
    let added = |profile: u64| wiremock::matchers::body_partial_json(json!({ "tmdbId": 603, "qualityProfileId": profile, "rootFolderPath": "/movies" }));
    // Radarr refuses the first try.
    Mock::given(method("POST")).and(path("/api/v3/movie")).and(added(4))
        .respond_with(ResponseTemplate::new(400).set_body_json(json!([{ "errorMessage": "No space" }]))).expect(1).mount(&radarr).await;
    Mock::given(method("POST")).and(path("/api/v3/movie")).and(added(7))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 12 }))).expect(1).mount(&radarr).await;
    let config = full_mock_config(&plex.uri(), "http://127.0.0.1:9", &radarr.uri());
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    let app = test_app!(config.clone(), users);
    let member = shared_user_cookie;
    let ask = |tmdb: u64| test::TestRequest::post().uri("/api/requests").set_json(json!({ "mediaType": "movie", "tmdbId": tmdb, "options": { "qualityProfileId": 99, "monitor": "movieOnly" } }));
    let post = |uri: &str| test::TestRequest::post().uri(uri);

    // The User role can't go around approval.
    let direct = post("/api/radarr/movie").cookie(member()).set_json(json!({ "tmdbId": 603 })).to_request();
    assert_eq!(test::call_service(&app, direct).await.status(), 403);

    let r: Value = test::call_and_read_body_json(&app, ask(603).cookie(member()).to_request()).await;
    assert_eq!((r["status"].as_str(), r["title"].as_str()), (Some("pending"), Some("The Matrix")));
    // The quality is for whoever approves it.
    assert_eq!(r["options"], json!({ "monitor": "movieOnly" }));
    let id = r["id"].as_i64().unwrap();
    assert_eq!(test::call_service(&app, ask(603).cookie(member()).to_request()).await.status(), 409);

    // Nobody approves their own.
    let approve = || post(&format!("/api/requests/{id}/approve"));
    assert_eq!(test::call_service(&app, approve().cookie(member()).to_request()).await.status(), 403);
    assert_eq!(test::call_service(&app, test::TestRequest::get().uri("/api/requests").cookie(member()).to_request()).await.status(), 403);

    let summary = |cookie| test::TestRequest::get().uri("/api/requests/summary").cookie(cookie).to_request();
    let s: Value = test::call_and_read_body_json(&app, summary(admin_cookie())).await;
    assert_eq!(s["pending"], 1);

    // A failed approval leaves it waiting, with the reason in the answer.
    let resp = test::call_service(&app, approve().cookie(admin_cookie()).to_request()).await;
    assert_eq!(resp.status(), 502);
    let body: Value = test::read_body_json(resp).await;
    assert!(body["error"].as_str().unwrap().contains("No space"));
    let edit = test::TestRequest::put().uri(&format!("/api/requests/{id}")).cookie(admin_cookie()).set_json(json!({ "qualityProfileId": 7 })).to_request();
    assert_eq!(test::call_service(&app, edit).await.status(), 200);
    let r: Value = test::call_and_read_body_json(&app, approve().cookie(admin_cookie()).to_request()).await;
    assert_eq!(r["status"], "approved");
    assert_eq!(test::call_service(&app, approve().cookie(admin_cookie()).to_request()).await.status(), 409);

    let s: Value = test::call_and_read_body_json(&app, summary(member())).await;
    assert_eq!(s["notices"][0]["status"], "approved");
    let seen = post("/api/requests/notices/seen").cookie(member()).set_json(json!({ "ids": [id] })).to_request();
    test::call_service(&app, seen).await;
    let s: Value = test::call_and_read_body_json(&app, summary(member())).await;
    assert_eq!(s["notices"], json!([]));

    // It has a file, and Plex has found it.
    Mock::given(method("GET")).and(path("/api/v3/movie")).respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "id": 12, "hasFile": true }]))).mount(&radarr).await;
    Mock::given(method("GET")).and(path("/hubs/search"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Hub": [{ "Metadata": [{ "type": "movie", "ratingKey": "9", "Guid": [{ "id": "tmdb://603" }] }] }] } }))).mount(&plex).await;
    crate::requests::check_arrivals(&users.db, &PlexClient::new(config.clone()), &RadarrClient::new(config.clone()), &SonarrClient::new(config.clone())).await.unwrap();
    let s: Value = test::call_and_read_body_json(&app, summary(member())).await;
    assert_eq!(s["notices"][0]["status"], "available");
    let sent: Vec<&str> = crate::notifications::SENT.lock().unwrap().iter().map(|e| e.kind.key()).collect();
    for kind in ["request.created", "request.approved", "request.available"] {
        assert!(sent.contains(&kind), "{kind}");
    }
}

#[actix_rt::test]
async fn requests_can_be_denied_taken_back_limited_and_automatic() {
    let radarr = mock_radarr().await;
    Mock::given(method("POST")).and(path("/api/v3/movie")).respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 12 }))).expect(1).mount(&radarr).await;
    let config = full_mock_config("http://127.0.0.1:9", "http://127.0.0.1:9", &radarr.uri());
    let app = test_app!(config);
    let ask = |tmdb: u64, cookie| test::TestRequest::post().uri("/api/requests").cookie(cookie).set_json(json!({ "mediaType": "movie", "tmdbId": tmdb })).to_request();
    let limit = |movies: Option<u32>| test::TestRequest::put().uri("/api/requests/limits/role:user").cookie(admin_cookie()).set_json(json!({ "movies": movies, "shows": null, "days": 7 })).to_request();
    let delete = |id: &Value, cookie| test::TestRequest::delete().uri(&format!("/api/requests/{id}")).cookie(cookie).to_request();

    assert_eq!(test::call_service(&app, limit(Some(1))).await.status(), 200);
    let first: Value = test::call_and_read_body_json(&app, ask(603, shared_user_cookie())).await;
    let resp = test::call_service(&app, ask(604, shared_user_cookie())).await;
    assert_eq!(resp.status(), 409);
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["error"], "You can request 1 movie every 7 days, and have reached that");

    // A denied request doesn't count, and keeps its reason.
    let deny = test::TestRequest::post().uri(&format!("/api/requests/{}/deny", first["id"])).cookie(admin_cookie()).set_json(json!({ "reason": " Too long " })).to_request();
    let denied: Value = test::call_and_read_body_json(&app, deny).await;
    assert_eq!((denied["status"].as_str(), denied["reason"].as_str()), (Some("denied"), Some("Too long")));
    let second: Value = test::call_and_read_body_json(&app, ask(604, shared_user_cookie())).await;
    let quota: Value = test::call_and_read_body_json(&app, test::TestRequest::get().uri("/api/requests/quota").cookie(shared_user_cookie()).to_request()).await;
    assert_eq!(quota, json!({ "automatic": false, "movies": { "limit": 1, "used": 1 }, "shows": null, "days": 7 }));

    // Only a waiting request can be taken back.
    assert_eq!(test::call_service(&app, delete(&first["id"], shared_user_cookie())).await.status(), 403);
    assert_eq!(test::call_service(&app, delete(&second["id"], shared_user_cookie())).await.status(), 200);

    // The owner's go straight to Radarr.
    let own: Value = test::call_and_read_body_json(&app, ask(603, admin_cookie())).await;
    assert_eq!(own["status"], "approved");
    let bad = test::TestRequest::post().uri("/api/requests").cookie(admin_cookie()).set_json(json!({ "mediaType": "movie", "tmdbId": 603, "options": { "monitor": "x" } })).to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
}

#[actix_rt::test]
async fn sonarr_is_asked_whether_it_reads_the_finished_folder() {
    let sonarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/downloadclient"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "implementation": "Sabnzbd", "fields": [{ "name": "host", "value": "playarr" }, { "name": "urlBase", "value": "/sabnzbd" }] }]))).mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/remotepathmapping")).respond_with(ResponseTemplate::new(200).set_body_json(json!([]))).up_to_n_times(1).mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/remotepathmapping"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "host": "playarr", "remotePath": "/downloads/done/", "localPath": "/data/done/" }]))).mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/filesystem")).and(query_param("path", "/downloads/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "directories": [] }))).mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/filesystem")).and(query_param("path", "/data/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "directories": [{ "path": "/data/done/" }] }))).mount(&sonarr).await;
    Mock::given(method("POST")).and(path("/api/v3/remotepathmapping"))
        .and(wiremock::matchers::body_json(json!({ "host": "playarr", "remotePath": "/downloads/done", "localPath": "/data/done" })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 1 }))).expect(1).mount(&sonarr).await;
    let config = full_mock_config("http://127.0.0.1:9", &sonarr.uri(), "");
    config.write().unwrap().usenet.complete_dir = "/downloads/done".into();
    let app = test_app!(config);
    let get = test::TestRequest::get().uri("/api/usenet/folders/arr").cookie(admin_cookie()).to_request();
    let v: Value = test::call_and_read_body_json(&app, get).await;
    assert_eq!((&v["services"][0]["connected"], &v["services"][0]["sees"]), (&json!(true), &json!(false)));
    let map = test::TestRequest::post().uri("/api/usenet/folders/arr/sonarr").cookie(admin_cookie()).set_json(json!({ "local_path": "/data/done" })).to_request();
    let v: Value = test::call_and_read_body_json(&app, map).await;
    assert_eq!((&v["mapped_to"], &v["sees"]), (&json!("/data/done"), &json!(true)));
}

/// A mock arr that answers one request and checks its body.
async fn arr_expecting(verb: &str, at: &str, body: Value) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method(verb))
        .and(path(at))
        .and(wiremock::matchers::body_json(body))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
        .expect(1)
        .mount(&server)
        .await;
    server
}

#[actix_rt::test]
async fn arr_files_renames_and_bulk_edits_reach_each_arrs_own_endpoints() {
    let quality = json!({ "quality": { "id": 7, "name": "Bluray-1080p" }, "revision": { "version": 1, "real": 0 } });
    let cases = [
        ("PUT", "/sonarr/files", json!({ "ids": [5, 6], "quality": quality, "releaseGroup": " NTb " }),
            "/episodefile/editor", json!({ "episodeFileIds": [5, 6], "quality": quality, "releaseGroup": "NTb" })),
        ("PUT", "/radarr/files", json!({ "ids": [5], "languages": [{ "id": 1, "name": "English" }] }),
            "/moviefile/editor", json!({ "movieFileIds": [5], "languages": [{ "id": 1, "name": "English" }] })),
        ("DELETE", "/sonarr/files", json!({ "ids": [5] }), "/episodefile/bulk", json!({ "episodeFileIds": [5] })),
        ("POST", "/radarr/rename", json!({ "mediaId": 3, "files": [9] }),
            "/command", json!({ "name": "RenameFiles", "movieId": 3, "files": [9] })),
        ("PUT", "/sonarr/editor", json!({ "ids": [1, 2], "seriesType": "anime", "minimumAvailability": "released", "tags": [4] }),
            "/series/editor", json!({ "seriesIds": [1, 2], "seriesType": "anime", "tags": [4], "applyTags": "add", "moveFiles": false })),
        ("PUT", "/radarr/editor", json!({ "ids": [1], "rootFolderPath": "/films", "moveFiles": true }),
            "/movie/editor", json!({ "movieIds": [1], "rootFolderPath": "/films", "moveFiles": true })),
        ("DELETE", "/radarr/editor", json!({ "ids": [1], "deleteFiles": true }),
            "/movie/editor", json!({ "movieIds": [1], "deleteFiles": true, "addImportExclusion": false })),
        ("POST", "/sonarr/seasonpass", json!({ "series": [{ "id": 1, "seasons": [{ "seasonNumber": 2, "monitored": false }] }] }),
            "/seasonpass", json!({ "series": [{ "id": 1, "seasons": [{ "seasonNumber": 2, "monitored": false }] }] })),
        ("POST", "/sonarr/seasonpass", json!({ "series": [{ "id": 1 }], "monitor": "firstSeason" }),
            "/seasonpass", json!({ "series": [{ "id": 1 }], "monitoringOptions": { "monitor": "firstSeason" } })),
    ];
    for (verb, uri, body, upstream, sent) in cases {
        let arr = arr_expecting(verb, &format!("/api/v3{upstream}"), sent).await;
        let app = test_app!(full_mock_config("http://plex.invalid:32400", &arr.uri(), &arr.uri()));
        let request = || {
            test::TestRequest::default()
                .method(verb.parse().unwrap())
                .uri(&format!("/api{uri}"))
                .set_json(&body)
        };
        let denied = test::call_service(&app, request().cookie(shared_user_cookie()).to_request()).await;
        assert_eq!(denied.status(), 403, "{verb} {uri}");
        let resp = test::call_service(&app, request().cookie(admin_cookie()).to_request()).await;
        assert_eq!(resp.status(), 200, "{verb} {uri}");
    }
}

#[actix_rt::test]
async fn arr_bulk_requests_are_checked_first() {
    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid"));
    for (verb, uri, body) in [
        ("DELETE", "/sonarr/files", json!({ "ids": [] })),
        ("PUT", "/sonarr/files", json!({ "ids": [1] })),
        ("PUT", "/radarr/editor", json!({ "ids": [1], "seriesType": "anime" })),
        ("PUT", "/radarr/editor", json!({ "ids": [1], "tags": [1], "applyTags": "shred" })),
        ("POST", "/sonarr/seasonpass", json!({ "series": [{ "id": 1 }], "monitor": "everything" })),
    ] {
        let req = test::TestRequest::default()
            .method(verb.parse().unwrap())
            .uri(&format!("/api{uri}"))
            .set_json(&body)
            .cookie(admin_cookie())
            .to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 400, "{verb} {uri} {body}");
    }
}

#[actix_rt::test]
async fn arr_file_lists_and_naming_previews_are_read() {
    let arr = MockServer::start().await;
    for (at, param, value) in [
        ("/api/v3/episodefile", "seriesId", "4"),
        ("/api/v3/rename", "seriesId", "4"),
        ("/api/v3/config/naming/examples", "standardEpisodeFormat", "{Series Title} - S{season:00}"),
    ] {
        Mock::given(method("GET"))
            .and(path(at))
            .and(query_param(param, value))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "at": at })))
            .expect(1)
            .mount(&arr)
            .await;
    }
    let app = test_app!(full_mock_config("http://plex.invalid:32400", &arr.uri(), "http://radarr.invalid"));
    for req in [
        test::TestRequest::get().uri("/api/sonarr/files?mediaId=4"),
        test::TestRequest::get().uri("/api/sonarr/rename?mediaId=4"),
        test::TestRequest::post().uri("/api/sonarr/naming/examples")
            .set_json(json!({ "renameEpisodes": true, "standardEpisodeFormat": "{Series Title} - S{season:00}", "x": null })),
    ] {
        assert_eq!(test::call_service(&app, req.cookie(admin_cookie()).to_request()).await.status(), 200);
    }
}

const INDEXER_CAPS: &str = r#"<caps><limits max="100" default="100"/><searching><search available="yes" supportedParams="q"/><tv-search available="yes" supportedParams="q,season,ep"/><movie-search available="no"/></searching><categories><category id="5000" name="TV"/></categories></caps>"#;

/// An indexer that knows no ids and has one release, whose link carries its key.
async fn mock_indexer() -> MockServer {
    let server = MockServer::start().await;
    let rss = format!(
        r#"<rss><channel><item><title>Bad.Monkey.S01E02-GRP</title><guid>g1</guid><link>{}/nzb/1?apikey=SECRET</link><pubDate>Mon, 14 Dec 2026 10:00:00 +0000</pubDate></item></channel></rss>"#,
        server.uri()
    );
    for (param, value, body) in [
        ("t", "caps", INDEXER_CAPS),
        // Searched by the title Sonarr has for the id
        ("q", "Bad Monkey", rss.as_str()),
        ("t", "search", rss.as_str()),
    ] {
        Mock::given(method("GET")).and(path("/api")).and(query_param(param, value))
            .respond_with(ResponseTemplate::new(200).set_body_string(body)).mount(&server).await;
    }
    Mock::given(method("GET")).and(path("/nzb/1")).and(query_param("apikey", "SECRET"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(crate::usenet::nzb::build(&[("a.mkv", vec![("1@x", 10)])], None)))
        .mount(&server).await;
    server
}

fn add_indexer(config: &SharedConfig, url: String) {
    let mut c = config.write().unwrap();
    c.security.newznab_key = "k3y".into();
    c.indexers = vec![IndexerConfig { id: "a".into(), name: "A".into(), url, grab_limit: Some(1), ..Default::default() }];
}

#[actix_rt::test]
async fn the_indexers_answer_as_one_newznab_indexer() {
    let indexer = mock_indexer().await;
    let sonarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/series")).and(query_param("tvdbId", "77"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "title": "Bad Monkey" }]))).mount(&sonarr).await;
    let config = full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "http://radarr.invalid");
    let app = test_app!(config.clone());
    let get = |q: &str| test::TestRequest::get().uri(&format!("/newznab/api?{q}")).insert_header(("Host", "playarr:3698")).to_request();
    macro_rules! text { ($q:expr) => { String::from_utf8(test::call_and_read_body(&app, get($q)).await.to_vec()).unwrap() } }

    // Off until there is a key, and never without the right one
    assert!(text!("t=caps&apikey=").contains("code=\"100\""));
    add_indexer(&config, indexer.uri());
    for q in ["t=caps", "t=caps&apikey=nope", "t=get&id=x", "t=search&q=x&apikey="] {
        assert!(text!(q).contains("code=\"100\""), "{q}");
    }
    assert!(text!("t=caps&apikey=k3y").contains("tv-search available=\"yes\" supportedParams=\"q,season,ep\""));

    let found = text!("t=tvsearch&tvdbid=77&season=1&ep=2&apikey=k3y");
    assert!(!found.contains("SECRET"), "{found}");
    let releases = crate::indexers::newznab::parse_results(found.as_bytes()).unwrap();
    assert_eq!(releases.len(), 1);
    let link = releases[0].link.strip_prefix("http://playarr:3698/newznab/api?").unwrap().to_string();

    // The same id from RSS, and nothing on a second page
    let rss = crate::indexers::newznab::parse_results(text!("t=search&cat=5000&apikey=k3y").as_bytes()).unwrap();
    assert_eq!(rss[0].guid, releases[0].guid);
    assert!(crate::indexers::newznab::parse_results(text!("t=search&offset=100&apikey=k3y").as_bytes()).unwrap().is_empty());
    config.write().unwrap().indexers[0].enable_rss = false;
    assert!(crate::indexers::newznab::parse_results(text!("t=search&apikey=k3y").as_bytes()).unwrap().is_empty());

    let nzb = test::call_service(&app, get(&link)).await;
    assert_eq!(nzb.status(), 200);
    assert_eq!(nzb.headers().get("content-disposition").unwrap(), "attachment; filename=\"Bad.Monkey.S01E02-GRP.nzb\"");
    assert!(String::from_utf8(test::read_body(nzb).await.to_vec()).unwrap().contains("<nzb"));
    assert_eq!(test::call_service(&app, get(&link)).await.status(), 429, "past the grab limit");
    assert_eq!(test::call_service(&app, get("t=get&id=none&apikey=k3y")).await.status(), 404);
}

#[actix_rt::test]
async fn playarr_is_added_to_sonarr_as_an_indexer() {
    let entry = |id: Value, url: &str, key: &str| json!({
        "id": id, "name": "Playarr", "implementation": "Newznab", "protocol": "usenet", "enableRss": true, "enableAutomaticSearch": true, "enableInteractiveSearch": true,
        "fields": [{ "name": "baseUrl", "value": url }, { "name": "apiPath", "value": "/api" }, { "name": "apiKey", "value": key }, { "name": "categories", "value": [5030] }],
    });
    let other = json!({ "id": 4, "implementation": "Newznab", "protocol": "usenet", "enableRss": true, "fields": [{ "name": "baseUrl", "value": "https://indexer" }] });
    let sonarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/indexer")).respond_with(ResponseTemplate::new(200).set_body_json(json!([other]))).up_to_n_times(1).mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/indexer"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([other, entry(json!(9), "http://playarr:3698/newznab", "********")]))).mount(&sonarr).await;
    Mock::given(method("GET")).and(path("/api/v3/indexer/schema")).respond_with(ResponseTemplate::new(200).set_body_json(json!([
        { "implementation": "Torznab", "fields": [] },
        { "implementation": "Newznab", "protocol": "usenet", "presets": [{}], "fields": [{ "name": "baseUrl" }, { "name": "apiPath", "value": "/api" }, { "name": "apiKey" }, { "name": "categories", "value": [5030] }] },
    ]))).mount(&sonarr).await;
    let mut added = entry(Value::Null, "http://playarr:3698/newznab", "k3y");
    added.as_object_mut().unwrap().remove("id");
    // Refused over a warning first, then forced
    Mock::given(method("POST")).and(path("/api/v3/indexer")).and(query_param("forceSave", "true")).and(wiremock::matchers::body_json(&added))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 9 }))).expect(1).mount(&sonarr).await;
    Mock::given(method("POST")).and(path("/api/v3/indexer"))
        .respond_with(ResponseTemplate::new(400).set_body_json(json!([{ "isWarning": true, "errorMessage": "no results" }]))).expect(1).with_priority(9).mount(&sonarr).await;
    Mock::given(method("PUT")).and(path("/api/v3/indexer/9")).and(wiremock::matchers::body_json(entry(json!(9), "https://media/newznab", "k3y")))
        .respond_with(ResponseTemplate::new(400).set_body_json(json!([{ "isWarning": false, "errorMessage": "Unable to connect to indexer" }]))).expect(1).mount(&sonarr).await;
    Mock::given(method("DELETE")).and(path("/api/v3/indexer/9")).respond_with(ResponseTemplate::new(200)).expect(1).mount(&sonarr).await;

    let config = full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "");
    let app = test_app!(config.clone());
    let connect = |url: &str, cookie| test::TestRequest::post().uri("/api/indexers/apps/sonarr").cookie(cookie).set_json(json!({ "url": url })).to_request();
    assert_eq!(test::call_service(&app, connect("http://playarr:3698", admin_cookie())).await.status(), 400, "no indexers yet");
    add_indexer(&config, "http://indexer.invalid".into());
    assert_eq!(test::call_service(&app, connect("http://playarr:3698", shared_user_cookie())).await.status(), 403);
    assert_eq!(test::call_service(&app, connect("playarr:3698", admin_cookie())).await.status(), 400);

    let v: Value = test::call_and_read_body_json(&app, connect("http://playarr:3698/", admin_cookie())).await;
    assert_eq!(v, json!({ "service": "Sonarr", "connected": true, "enabled": true, "url": "http://playarr:3698", "others": 1 }));
    let v: Value = test::call_and_read_body_json(&app, connect("https://media", admin_cookie())).await;
    assert_eq!(v["error"], "bad request: Sonarr: Unable to connect to indexer");
    let list = test::TestRequest::get().uri("/api/indexers/apps").cookie(admin_cookie()).to_request();
    let v: Value = test::call_and_read_body_json(&app, list).await;
    assert_eq!(v.as_array().unwrap().len(), 1, "Radarr isn't set up");
    let remove = test::TestRequest::delete().uri("/api/indexers/apps/sonarr").cookie(admin_cookie()).to_request();
    assert_eq!(test::call_service(&app, remove).await.status(), 200);

    for (verb, status) in [("GET", 200), ("POST", 200)] {
        let key = |cookie| test::TestRequest::default().method(verb.parse().unwrap()).uri("/api/indexers/api-key").cookie(cookie).to_request();
        assert_eq!(test::call_service(&app, key(shared_user_cookie())).await.status(), 403);
        assert_eq!(test::call_service(&app, key(admin_cookie())).await.status(), status);
    }
    assert_ne!(config.read().unwrap().security.newznab_key, "k3y");
}

#[actix_rt::test]
async fn rss_rules_are_checked_and_previewed() {
    let indexer = mock_indexer().await;
    let config = full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "");
    add_indexer(&config, indexer.uri());
    let app = test_app!(config.clone());
    let put = |rules: Value, cookie| test::TestRequest::put().uri("/api/indexers/rss").cookie(cookie)
        .set_json(json!({ "enabled": true, "interval_minutes": 1, "rules": rules })).to_request();
    let rule = json!({ "name": "Monkeys", "must_match": "monkey", "categories": [], "min_size_mb": null });
    assert_eq!(test::call_service(&app, put(json!([rule]), shared_user_cookie())).await.status(), 403);
    for bad in [
        json!({ "name": "", "must_match": "x" }),
        json!({ "name": "Everything" }),
        json!({ "name": "Broken", "must_match": "[" }),
        json!({ "name": "Sizes", "must_match": "x", "min_size_mb": 5, "max_size_mb": 2 }),
    ] {
        assert_eq!(test::call_service(&app, put(json!([bad]), admin_cookie())).await.status(), 400, "{bad}");
    }
    let saved: Value = test::call_and_read_body_json(&app, put(json!([rule]), admin_cookie())).await;
    assert_eq!(saved["interval_minutes"], 10);
    assert!(!saved["rules"][0]["id"].as_str().unwrap().is_empty());
    let preview = test::TestRequest::post().uri("/api/indexers/rss/preview").cookie(admin_cookie()).set_json(&rule).to_request();
    let v: Value = test::call_and_read_body_json(&app, preview).await;
    assert_eq!((&v["checked"], &v["matches"][0]["title"]), (&json!(1), &json!("Bad.Monkey.S01E02-GRP")));
    assert!(!v.to_string().contains("SECRET"));
}

#[actix_rt::test]
async fn host_thresholds_need_the_settings_permission() {
    let config = full_mock_config("http://plex.invalid:32400", "", "");
    let app = test_app!(config.clone());
    let put = |cookie| test::TestRequest::put().uri("/api/host/thresholds").cookie(cookie)
        .set_json(json!({ "disk_free_gb": 50, "memory_percent": 400, "minutes": 0 })).to_request();
    assert_eq!(test::call_service(&app, put(shared_user_cookie())).await.status(), 403);
    let saved: Value = test::call_and_read_body_json(&app, put(admin_cookie())).await;
    assert_eq!((&saved["disk_free_gb"], &saved["memory_percent"], &saved["minutes"]), (&json!(50), &json!(100), &json!(1)));
    let get = |cookie| test::TestRequest::get().uri("/api/host").cookie(cookie).to_request();
    assert_eq!(test::call_service(&app, get(shared_user_cookie())).await.status(), 403);
    let v: Value = test::call_and_read_body_json(&app, get(admin_cookie())).await;
    assert_eq!(v["thresholds"], saved);
    assert_eq!(config.read().unwrap().monitoring.disk_free_gb, 50);
}

#[actix_rt::test]
async fn notification_secrets_stay_on_the_server() {
    let hook = MockServer::start().await;
    Mock::given(method("POST")).and(path("/hook")).and(header("Authorization", "TOKEN"))
        .and(wiremock::matchers::body_partial_json(json!({ "event": "test" })))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&hook).await;
    let config = full_mock_config("http://plex.invalid:32400", "", "");
    let app = test_app!(config.clone());
    let address = format!("{}/hook", hook.uri());
    let put = |list: Value, cookie| test::TestRequest::put().uri("/api/notifications").cookie(cookie).set_json(list).to_request();
    let target = json!({ "id": "t", "name": "Mine", "enabled": true, "service": "webhook", "url": address, "secret": "TOKEN", "events": ["request.created", "nonsense"] });
    assert_eq!(test::call_service(&app, put(json!([target]), shared_user_cookie())).await.status(), 403);
    assert_eq!(test::call_service(&app, put(json!([{ "name": "No address", "service": "discord" }]), admin_cookie())).await.status(), 400);
    let saved: Value = test::call_and_read_body_json(&app, put(json!([target]), admin_cookie())).await;
    let text = saved.to_string();
    assert!(!text.contains("TOKEN") && !text.contains("/hook"), "{text}");
    assert_eq!(saved["targets"][0]["events"], json!(["request.created"]));
    assert!(saved["events"].as_array().unwrap().len() > 10);

    // The form sends back what it got: the saved secrets are used
    let mut form = saved["targets"][0].clone();
    let try_it = |form: &Value| test::TestRequest::post().uri("/api/notifications/test").cookie(admin_cookie()).set_json(form).to_request();
    assert_eq!(test::call_service(&app, try_it(&form)).await.status(), 200);
    test::call_service(&app, put(json!([form]), admin_cookie())).await;
    assert_eq!(config.read().unwrap().notifications[0].secret, "TOKEN");
    // ... but never at another address
    form["url"] = json!(format!("{}/elsewhere", hook.uri()));
    assert_eq!(test::call_service(&app, try_it(&form)).await.status(), 400);
    let other = hook.received_requests().await.unwrap();
    assert!(other.iter().filter(|r| r.url.path() == "/elsewhere").all(|r| !r.headers.contains_key("authorization")));
}

#[actix_rt::test]
async fn updates_need_the_settings_permission() {
    let plex = MockServer::start().await;
    Mock::given(method("GET")).and(path("/identity"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "version": "1.43.0.1-a" } }))).mount(&plex).await;
    Mock::given(method("GET")).and(path("/updater/status"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "canInstall": false, "Release": [{ "version": "1.44.0.1-b", "state": "available", "fixed": "A bug" }] } }))).mount(&plex).await;
    Mock::given(method("PUT")).and(path("/updater/apply")).respond_with(ResponseTemplate::new(200)).expect(0).mount(&plex).await;
    let config = full_mock_config(&plex.uri(), "", "");
    let app = test_app!(config.clone());
    let get = |uri: &str, cookie| test::TestRequest::get().uri(uri).cookie(cookie).to_request();
    let post = |uri: &str, cookie| test::TestRequest::post().uri(uri).cookie(cookie).to_request();
    for uri in ["/api/updates", "/api/updates/plex"] {
        assert_eq!(test::call_service(&app, get(uri, shared_user_cookie())).await.status(), 403, "{uri}");
    }
    for uri in ["/api/updates/check", "/api/updates/install", "/api/updates/plex/check", "/api/updates/plex/install"] {
        assert_eq!(test::call_service(&app, post(uri, shared_user_cookie())).await.status(), 403, "{uri}");
    }
    let v: Value = test::call_and_read_body_json(&app, get("/api/updates", admin_cookie())).await;
    assert_eq!((&v["current"], &v["progress"]["step"], &v["check"]), (&json!(env!("CARGO_PKG_VERSION")), &json!("idle"), &json!(true)));
    // Tests are development builds, which never replace themselves
    assert!(v["blocked"]["reason"].is_string());
    assert_eq!(test::call_service(&app, post("/api/updates/install", admin_cookie())).await.status(), 400);
    let off = test::TestRequest::put().uri("/api/updates/settings").cookie(admin_cookie()).set_json(json!({ "check": false })).to_request();
    assert_eq!(test::call_service(&app, off).await.status(), 200);
    assert!(!config.read().unwrap().updates.check);

    let v: Value = test::call_and_read_body_json(&app, get("/api/updates/plex", admin_cookie())).await;
    assert_eq!((&v["version"], &v["release"]["fixed"]), (&json!("1.43.0.1-a"), &json!(["A bug"])));
    assert_eq!(test::call_service(&app, post("/api/updates/plex/install", admin_cookie())).await.status(), 400, "it can't install");
}

#[actix_rt::test]
async fn items_are_merged_and_split() {
    let plex = MockServer::start().await;
    let movie = |id: &str, section: u32| json!({ "ratingKey": id, "type": "movie", "librarySectionID": section });
    for (ids, found) in [
        ("5,6,7", json!([movie("5", 1), movie("6", 1), movie("7", 1)])),
        ("5,8", json!([movie("5", 1), movie("8", 2)])),
        ("5,9", json!([movie("5", 1)])),
    ] {
        Mock::given(method("GET")).and(path(format!("/library/metadata/{ids}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": found } }))).mount(&plex).await;
    }
    Mock::given(method("PUT")).and(path("/library/metadata/5/merge")).and(query_param("ids", "6,7")).and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&plex).await;
    Mock::given(method("PUT")).and(path("/library/metadata/5/split"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let merge = |ids: Value, cookie| test::TestRequest::put().uri("/api/metadata/5/merge").cookie(cookie).set_json(json!({ "ids": ids })).to_request();
    let split = |cookie| test::TestRequest::put().uri("/api/metadata/5/split").cookie(cookie).to_request();
    assert_eq!(test::call_service(&app, merge(json!(["6"]), shared_user_cookie())).await.status(), 403);
    assert_eq!(test::call_service(&app, split(shared_user_cookie())).await.status(), 403);
    assert_eq!(test::call_service(&app, merge(json!(["7", "6", "7"]), admin_cookie())).await.status(), 200);
    assert_eq!(test::call_service(&app, split(admin_cookie())).await.status(), 200);
    for (ids, status) in [(json!([]), 400), (json!(["5"]), 400), (json!(["8"]), 400), (json!(["9"]), 404), (json!(["6/x"]), 400)] {
        assert_eq!(test::call_service(&app, merge(ids.clone(), admin_cookie())).await.status(), status, "{ids}");
    }
}

#[actix_rt::test]
async fn a_version_is_deleted_but_never_the_last() {
    let plex = MockServer::start().await;
    Mock::given(method("GET")).and(path("/:/prefs"))
        .respond_with(ResponseTemplate::new(200).set_body_json(media_deletion_prefs(true))).mount(&plex).await;
    for (id, media) in [("5", json!([{ "id": 50 }, { "id": 51 }])), ("6", json!([{ "id": 60 }]))] {
        Mock::given(method("GET")).and(path(format!("/library/metadata/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [{ "ratingKey": id, "Media": media }] } }))).mount(&plex).await;
    }
    Mock::given(method("DELETE")).and(path("/library/metadata/5/media/51"))
        .respond_with(ResponseTemplate::new(200)).expect(1).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let delete = |uri: &str, cookie| test::TestRequest::delete().uri(uri).cookie(cookie).to_request();
    assert_eq!(test::call_service(&app, delete("/api/metadata/5/media/51", shared_user_cookie())).await.status(), 403);
    for (uri, status) in [("/api/metadata/5/media/51", 200), ("/api/metadata/5/media/99", 404), ("/api/metadata/6/media/60", 400)] {
        assert_eq!(test::call_service(&app, delete(uri, admin_cookie())).await.status(), status, "{uri}");
    }
}

#[actix_rt::test]
async fn unmatched_and_duplicate_items_are_listed() {
    let plex = MockServer::start().await;
    Mock::given(method("GET")).and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Directory": [{ "key": "2", "type": "show" }, { "key": "3", "type": "artist" }] } }))).mount(&plex).await;
    for (kind, number, total) in [("unmatched", "2", 1), ("duplicate", "4", 120)] {
        Mock::given(method("GET")).and(path("/library/sections/2/all")).and(query_param(kind, "1")).and(query_param("type", number))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "size": 1, "totalSize": total, "Metadata": [{ "ratingKey": "9" }] } }))).mount(&plex).await;
    }
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let get = |uri: &str, cookie| test::TestRequest::get().uri(uri).cookie(cookie).to_request();
    assert_eq!(test::call_service(&app, get("/api/libraries/2/cleanup?kind=unmatched&size=5", shared_user_cookie())).await.status(), 403);
    for (kind, total) in [("unmatched", 1), ("duplicates", 120)] {
        let v: Value = test::call_and_read_body_json(&app, get(&format!("/api/libraries/2/cleanup?kind={kind}&size=5"), admin_cookie())).await;
        assert_eq!((&v["total"], &v["items"][0]["ratingKey"]), (&json!(total), &json!("9")));
    }
    assert_eq!(test::call_service(&app, get("/api/libraries/3/cleanup?kind=unmatched", admin_cookie())).await.status(), 400);
    assert_eq!(test::call_service(&app, get("/api/libraries/8/cleanup?kind=unmatched", admin_cookie())).await.status(), 404);
}

#[actix_rt::test]
async fn optimized_versions_are_made_and_managed() {
    let plex = MockServer::start().await;
    let get = |at: &str, body: Value| Mock::given(method("GET")).and(path(at)).respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": body })));
    get("/playlists", json!({ "Metadata": [{ "key": "/playlists/90/items" }] })).mount(&plex).await;
    get("/library/tags", json!({ "Directory": [{ "id": 101, "tag": "Optimized for Mobile" }] })).mount(&plex).await;
    get("/playlists/90/items", json!({ "Item": [{ "id": 3, "title": "Heat", "targetTagID": 101, "Status": { "itemsCount": 1, "itemsCompleteCount": "1", "state": "complete" } }] })).mount(&plex).await;
    get("/playlists/90/items/3/items", json!({ "Metadata": [{ "title": "Heat", "Media": [{ "proxyType": 42, "Part": [{ "file": "/m/h.mp4", "size": 5 }] }] }] })).mount(&plex).await;
    get("/:/prefs", json!({ "Setting": [{ "id": "BackgroundQueueIdlePaused", "value": true }] })).mount(&plex).await;
    get("/library/sections", json!({ "Directory": [{ "key": "1", "type": "movie", "title": "Movies", "uuid": "u-1", "Location": [{ "id": 4, "path": "/movies" }] }] })).mount(&plex).await;
    get("/library/metadata/5", json!({ "Metadata": [{ "ratingKey": "5", "type": "movie", "title": "Heat", "librarySectionID": 1 }] })).mount(&plex).await;
    let put = |at: &str| Mock::given(method("PUT")).and(path(at)).and(header("X-Plex-Token", "admin-token"));
    let ok = || ResponseTemplate::new(200);
    put("/playlists/90/items").and(query_param("Item[targetTagID]", "101")).and(query_param("Item[locationID]", "4"))
        .and(query_param("Item[Location][uri]", "library://u-1/item/%2Flibrary%2Fmetadata%2F5")).respond_with(ok()).expect(1).mount(&plex).await;
    put("/playlists/90/items").and(query_param("Item[Device][profile]", "Android")).and(query_param("Item[MediaSettings][videoResolution]", "1280x720"))
        .and(query_param("Item[Policy][scope]", "count")).and(query_param("Item[Policy][value]", "5"))
        .and(query_param("Item[Location][uri]", "library://u-1/directory/%2Flibrary%2Fsections%2F1%2Fall%3Ftype%3D1")).respond_with(ok()).expect(1).mount(&plex).await;
    put("/playlists/9/items/2/70/disable").respond_with(ok()).expect(1).mount(&plex).await;
    put("/playQueues/1/items/4/move").and(query_param("after", "-1")).respond_with(ok()).expect(1).mount(&plex).await;
    put("/:/prefs").and(query_param("BackgroundQueueIdlePaused", "0")).respond_with(ok()).expect(1).mount(&plex).await;
    Mock::given(method("DELETE")).and(path("/playlists/90/items/3")).respond_with(ok()).expect(1).mount(&plex).await;

    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let call = |m: Method, uri: &str, body: Value| test::TestRequest::default().method(m).uri(&format!("/api/plex/optimize{uri}")).set_json(body);
    use actix_web::http::Method;
    for (m, uri) in [(Method::GET, ""), (Method::POST, ""), (Method::DELETE, "/3"), (Method::PUT, "/paused"), (Method::PUT, "/queue/4/first"), (Method::DELETE, "/queue/9/2/70")] {
        let body = json!({ "rating_key": "5", "preset": "tv", "paused": true });
        assert_eq!(test::call_service(&app, call(m, uri, body).cookie(shared_user_cookie()).to_request()).await.status(), 403, "{uri}");
    }
    // Nothing is queued: Plex has no queue then
    let v: Value = test::call_and_read_body_json(&app, call(Method::GET, "", json!(null)).cookie(admin_cookie()).to_request()).await;
    assert_eq!((&v["paused"], &v["queue"], &v["items"][0]["target"], &v["items"][0]["done"]), (&json!(true), &json!([]), &json!("Optimized for Mobile"), &json!(1)));
    let v: Value = test::call_and_read_body_json(&app, call(Method::GET, "/3", json!(null)).cookie(admin_cookie()).to_request()).await;
    assert_eq!(v["size"], 5);
    for (m, uri, body, status) in [
        (Method::POST, "", json!({ "rating_key": "5", "preset": "mobile", "folder": 4 }), 200),
        (Method::POST, "", json!({ "library": "1", "preset": "custom", "device": "Android", "bitrate": 3000, "limit": 5 }), 200),
        (Method::POST, "", json!({ "rating_key": "5", "preset": "mobile", "folder": 8 }), 400),
        (Method::POST, "", json!({ "rating_key": "5", "preset": "custom", "device": "Toaster" }), 400),
        (Method::POST, "", json!({ "preset": "tv" }), 400),
        (Method::DELETE, "/queue/9/2/70", json!(null), 200),
        (Method::PUT, "/queue/4/first", json!(null), 200),
        (Method::PUT, "/paused", json!({ "paused": false }), 200),
        (Method::DELETE, "/3", json!(null), 200),
    ] {
        let name = format!("{m} {uri} {body}");
        assert_eq!(test::call_service(&app, call(m, uri, body).cookie(admin_cookie()).to_request()).await.status(), status, "{name}");
    }
}

#[actix_rt::test]
async fn plex_logs_are_read_without_tokens() {
    use std::io::Write;
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, text) in [
        ("PMS Plugin Logs/a.log", "x"),
        ("Plex Media Server.log", "Dec 15, 2026 23:06:03.456 [12] INFO - one\nDec 15, 2026 23:06:04.456 [12] ERROR - GET /?X-Plex-Token=SECRET&a=1\n"),
        ("notes.txt", "no log"),
    ] {
        zip.start_file(name, options).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    let zip = zip.finish().unwrap().into_inner();
    let plex = MockServer::start().await;
    // Once: the zip is kept for the requests after it
    Mock::given(method("GET")).and(path("/diagnostics/logs")).and(header("X-Plex-Token", "admin-token"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(zip)).expect(1).mount(&plex).await;
    let app = test_app!(mock_config(&plex.uri(), "admin-token"));
    let get = |uri: &str, cookie| test::TestRequest::get().uri(&format!("/api/logs/{uri}")).cookie(cookie).to_request();
    let file = "file=Plex%20Media%20Server.log";
    for uri in ["plex", "playarr", &format!("plex/entries?{file}"), &format!("plex/download?{file}")] {
        assert_eq!(test::call_service(&app, get(uri, shared_user_cookie())).await.status(), 403, "{uri}");
    }
    let v: Value = test::call_and_read_body_json(&app, get("plex", admin_cookie())).await;
    assert_eq!((v.as_array().unwrap().len(), &v[0]["name"]), (2, &json!("Plex Media Server.log")));
    let v: Value = test::call_and_read_body_json(&app, get(&format!("plex/entries?{file}&level=warn"), admin_cookie())).await;
    assert_eq!((&v["total"], &v["lines"][0]["text"]), (&json!(1), &json!("GET /?X-Plex-Token=REDACTED&a=1")));
    let body = test::call_and_read_body(&app, get(&format!("plex/download?{file}"), admin_cookie())).await;
    assert!(!String::from_utf8_lossy(&body).contains("SECRET"));
    for uri in ["plex/entries?file=../x", "playarr/entries?file=../config.toml", "playarr/download?file=playarr.log"] {
        assert_eq!(test::call_service(&app, get(uri, admin_cookie())).await.status(), 404, "{uri}");
    }
}

#[actix_rt::test]
async fn radarr_collections_join_the_library_monitor_and_search_missing_files() {
    let radarr = MockServer::start().await;
    let collection = json!({
        "id": 4, "title": "Alien Collection", "tmdbId": 8091, "monitored": false,
        "rootFolderPath": "/movies", "qualityProfileId": 1, "minimumAvailability": "released", "searchOnAdd": true,
        "images": [{ "coverType": "poster", "remoteUrl": "https://image.tmdb.org/t/p/original/a.jpg" }],
        "movies": [
            { "tmdbId": 348, "title": "Alien", "year": 1979, "images": [] },
            { "tmdbId": 679, "title": "Aliens", "year": 1986, "images": [] },
            { "tmdbId": 8077, "title": "Alien 3", "year": 1992, "images": [] }
        ]
    });
    Mock::given(method("GET")).and(path("/api/v3/collection"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([collection.clone()])))
        .mount(&radarr).await;
    Mock::given(method("GET")).and(path("/api/v3/collection/4"))
        .respond_with(ResponseTemplate::new(200).set_body_json(collection))
        .mount(&radarr).await;
    Mock::given(method("GET")).and(path("/api/v3/movie"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            { "id": 10, "tmdbId": 348, "hasFile": true, "monitored": true },
            { "id": 11, "tmdbId": 679, "hasFile": false, "monitored": true }
        ])))
        .mount(&radarr).await;
    Mock::given(method("PUT")).and(path("/api/v3/collection/4"))
        .and(wiremock::matchers::body_partial_json(json!({ "monitored": true, "qualityProfileId": 2, "title": "Alien Collection" })))
        .respond_with(ResponseTemplate::new(202).set_body_json(json!({ "id": 4, "monitored": true })))
        .expect(1).mount(&radarr).await;
    Mock::given(method("POST")).and(path("/api/v3/command"))
        .and(wiremock::matchers::body_json(json!({ "name": "RefreshCollections", "collectionIds": [4] })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 1 })))
        .expect(1).mount(&radarr).await;
    // Only the one in the library without a file is searched
    Mock::given(method("POST")).and(path("/api/v3/command"))
        .and(wiremock::matchers::body_json(json!({ "name": "MoviesSearch", "movieIds": [11] })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "id": 2 })))
        .expect(1).mount(&radarr).await;

    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", &radarr.uri()));
    let list = test::TestRequest::get().cookie(admin_cookie()).uri("/api/radarr/collections").to_request();
    let body: Value = test::call_and_read_body_json(&app, list).await;
    assert_eq!(body[0]["poster"], "https://image.tmdb.org/t/p/w342/a.jpg");
    assert_eq!(body[0]["movies"][0]["movieId"], 10);
    assert_eq!(body[0]["movies"][0]["hasFile"], true);
    assert_eq!(body[0]["movies"][1]["hasFile"], false);
    assert_eq!(body[0]["movies"][2]["movieId"], Value::Null);
    let shared = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/radarr/collections").to_request();
    assert_eq!(test::call_service(&app, shared).await.status(), 403);

    let monitor = test::TestRequest::put().cookie(admin_cookie()).uri("/api/radarr/collections/4")
        .set_json(json!({ "monitored": true, "qualityProfileId": 2 })).to_request();
    assert_eq!(test::call_service(&app, monitor).await.status(), 200);
    let bad = test::TestRequest::put().cookie(admin_cookie()).uri("/api/radarr/collections/4")
        .set_json(json!({ "minimumAvailability": "whenever" })).to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
    let unknown = test::TestRequest::put().cookie(admin_cookie()).uri("/api/radarr/collections/4")
        .set_json(json!({ "title": "Renamed" })).to_request();
    assert_eq!(test::call_service(&app, unknown).await.status(), 400);

    let search = test::TestRequest::post().cookie(admin_cookie()).uri("/api/radarr/collections/4/search").to_request();
    assert_eq!(test::call_service(&app, search).await.status(), 200);
}

#[actix_rt::test]
async fn indexer_stats_and_search_history_need_permissions() {
    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid"));
    let stats = test::TestRequest::get().cookie(admin_cookie()).uri("/api/indexers/stats?days=7").to_request();
    let body: Value = test::call_and_read_body_json(&app, stats).await;
    assert_eq!(body["indexers"], json!([]));
    assert!(body["from"].as_str().unwrap() < body["to"].as_str().unwrap());
    let searches = test::TestRequest::get().cookie(admin_cookie()).uri("/api/indexers/searches?purpose=rss").to_request();
    let body: Value = test::call_and_read_body_json(&app, searches).await;
    assert_eq!(body["total"], 0);
    let bad = test::TestRequest::get().cookie(admin_cookie()).uri("/api/indexers/searches?purpose=everything").to_request();
    assert_eq!(test::call_service(&app, bad).await.status(), 400);
    let shared = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/indexers/stats").to_request();
    assert_eq!(test::call_service(&app, shared).await.status(), 403);
    let clear = test::TestRequest::delete().cookie(shared_user_cookie()).uri("/api/indexers/searches").to_request();
    assert_eq!(test::call_service(&app, clear).await.status(), 403);
    let clear = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/indexers/searches").to_request();
    assert_eq!(test::call_service(&app, clear).await.status(), 200);
}

#[actix_rt::test]
async fn calendar_feed_links_serve_ics_until_replaced_or_turned_off() {
    let sonarr = MockServer::start().await;
    Mock::given(method("GET")).and(path("/api/v3/calendar")).and(query_param("includeSeries", "true"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([{ "id": 5, "seasonNumber": 1, "episodeNumber": 2,
            "title": "Pilot, Part 2", "airDateUtc": "2026-12-20T02:00:00Z", "series": { "title": "Severance" } }])))
        .mount(&sonarr).await;
    // Radarr is down; the feed still has the episodes.
    let config = full_mock_config("http://plex.invalid:32400", &sonarr.uri(), "http://127.0.0.1:9");
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    let app = test_app!(config, users);

    let none = test::TestRequest::get().cookie(user_cookie(42)).uri("/api/calendar/feed").to_request();
    let body: Value = test::call_and_read_body_json(&app, none).await;
    assert_eq!(body, Value::Null);
    let make = test::TestRequest::post().cookie(user_cookie(42)).uri("/api/calendar/feed").to_request();
    let feed: Value = test::call_and_read_body_json(&app, make).await;
    let first = feed["path"].as_str().unwrap().to_string();
    assert!(first.starts_with("/ical/") && first.ends_with(".ics"));

    // No session needed, only the link
    let resp = test::call_service(&app, test::TestRequest::get().uri(&first).to_request()).await;
    assert_eq!(resp.status(), 200);
    assert!(resp.headers().get("content-type").unwrap().to_str().unwrap().starts_with("text/calendar"));
    let ics = String::from_utf8(test::read_body(resp).await.to_vec()).unwrap();
    assert!(ics.contains("SUMMARY:Severance - S01E02 - Pilot\\, Part 2"), "{ics}");

    // A new link revokes the old one
    let again = test::TestRequest::post().cookie(user_cookie(42)).uri("/api/calendar/feed").to_request();
    let feed: Value = test::call_and_read_body_json(&app, again).await;
    let second = feed["path"].as_str().unwrap().to_string();
    assert_ne!(first, second);
    assert_eq!(test::call_service(&app, test::TestRequest::get().uri(&first).to_request()).await.status(), 404);
    assert_eq!(test::call_service(&app, test::TestRequest::get().uri("/ical/nonsense.ics").to_request()).await.status(), 404);

    // Turning a user's access off stops their link
    users.db.write(|c| c.execute("INSERT OR REPLACE INTO users (id, title, disabled) VALUES (42, 'Sam', 1)", [])).await.unwrap();
    users.invalidate(42);
    assert_eq!(test::call_service(&app, test::TestRequest::get().uri(&second).to_request()).await.status(), 403);
    users.db.write(|c| c.execute("UPDATE users SET disabled = 0 WHERE id = 42", [])).await.unwrap();
    users.invalidate(42);

    let off = test::TestRequest::delete().cookie(user_cookie(42)).uri("/api/calendar/feed").to_request();
    assert_eq!(test::call_service(&app, off).await.status(), 200);
    assert_eq!(test::call_service(&app, test::TestRequest::get().uri(&second).to_request()).await.status(), 404);
}

#[actix_rt::test]
async fn background_tasks_are_listed_and_run_now_only_when_runnable() {
    let ran = crate::tasks::register("test-runnable", "Runnable", "For the tests", true);
    crate::tasks::register("test-fixed", "Fixed", "For the tests", false);
    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid"));
    let list = test::TestRequest::get().cookie(admin_cookie()).uri("/api/tasks").to_request();
    let body: Value = test::call_and_read_body_json(&app, list).await;
    assert!(body.as_array().unwrap().iter().any(|t| t["key"] == "test-runnable" && t["runnable"] == true));
    let shared = test::TestRequest::get().cookie(shared_user_cookie()).uri("/api/tasks").to_request();
    assert_eq!(test::call_service(&app, shared).await.status(), 403);

    let waiter = {
        let ran = ran.clone();
        actix_rt::spawn(async move { ran.wait(std::time::Duration::from_secs(3600)).await })
    };
    actix_rt::time::sleep(std::time::Duration::from_millis(20)).await;
    let run = test::TestRequest::post().cookie(admin_cookie()).uri("/api/tasks/test-runnable/run").to_request();
    assert_eq!(test::call_service(&app, run).await.status(), 200);
    assert!(waiter.await.unwrap(), "the task woke up");
    let fixed = test::TestRequest::post().cookie(admin_cookie()).uri("/api/tasks/test-fixed/run").to_request();
    assert_eq!(test::call_service(&app, fixed).await.status(), 400);
    let unknown = test::TestRequest::post().cookie(admin_cookie()).uri("/api/tasks/nope/run").to_request();
    assert_eq!(test::call_service(&app, unknown).await.status(), 404);
}

#[actix_rt::test]
async fn backups_are_made_listed_downloaded_by_the_owner_and_staged_for_restore() {
    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid"));
    let made = test::TestRequest::post().cookie(admin_cookie()).uri("/api/backups").to_request();
    let made: Value = test::call_and_read_body_json(&app, made).await;
    let name = made["name"].as_str().unwrap().to_string();
    assert!(name.ends_with("-manual.zip"), "{name}");

    let list = test::TestRequest::get().cookie(admin_cookie()).uri("/api/backups").to_request();
    let list: Value = test::call_and_read_body_json(&app, list).await;
    assert_eq!(list["backups"][0]["name"], name.as_str());
    assert_eq!(list["can_restore"], true);
    assert_eq!(list["settings"]["keep"], 5);
    let folder = std::path::PathBuf::from(list["folder"].as_str().unwrap());

    // Others see none of it, and a backup holds secrets.
    for (method, uri) in [
        ("GET", "/api/backups".to_string()),
        ("GET", format!("/api/backups/{name}")),
        ("POST", format!("/api/backups/{name}/restore")),
    ] {
        let req = test::TestRequest::default()
            .method(method.parse().unwrap())
            .cookie(shared_user_cookie())
            .uri(&uri)
            .to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 403, "{uri}");
    }

    let get = test::TestRequest::get().cookie(admin_cookie()).uri(&format!("/api/backups/{name}")).to_request();
    let resp = test::call_service(&app, get).await;
    assert_eq!(resp.status(), 200);
    let zip = test::read_body(resp).await;
    assert!(zip.starts_with(b"PK"));

    // Names never reach outside the folder.
    let sneaky = test::TestRequest::get().cookie(admin_cookie()).uri("/api/backups/..%2Fconfig.toml").to_request();
    assert_eq!(test::call_service(&app, sneaky).await.status(), 404);

    let junk = test::TestRequest::post().cookie(admin_cookie()).uri("/api/backups/upload").set_payload("not a zip").to_request();
    assert_eq!(test::call_service(&app, junk).await.status(), 400);
    let upload = test::TestRequest::post().cookie(admin_cookie()).uri("/api/backups/upload").set_payload(zip).to_request();
    let uploaded: Value = test::call_and_read_body_json(&app, upload).await;
    assert!(uploaded["name"].as_str().unwrap().ends_with("-uploaded.zip"), "{uploaded}");

    let restore = test::TestRequest::post().cookie(admin_cookie()).uri(&format!("/api/backups/{name}/restore")).to_request();
    let restoring: Value = test::call_and_read_body_json(&app, restore).await;
    assert!(restoring["before"]["name"].as_str().unwrap().ends_with("-pre-restore.zip"), "{restoring}");
    let pending = folder.parent().unwrap().join("restore-pending");
    assert!(pending.join("config.toml").is_file() && pending.join("playarr.db").is_file());

    let delete = test::TestRequest::delete().cookie(admin_cookie()).uri(&format!("/api/backups/{name}")).to_request();
    assert_eq!(test::call_service(&app, delete).await.status(), 200);
    let list = test::TestRequest::get().cookie(admin_cookie()).uri("/api/backups").to_request();
    let list: Value = test::call_and_read_body_json(&app, list).await;
    assert!(list["backups"].as_array().unwrap().iter().all(|b| b["name"] != name.as_str()));
    let _ = std::fs::remove_dir_all(folder.parent().unwrap());
}

#[actix_rt::test]
async fn header_index_reads_a_group_and_its_releases_show_up_in_indexer_search() {
    use crate::indexers::{Indexers, Purpose};
    use crate::indexers::newznab::Query;
    // A group of 60 articles: one post of 2 files of 3 parts, plus chatter.
    let mut lines = Vec::new();
    let mut n = 0u64;
    for file in 1..=2 {
        for part in 1..=3 {
            n += 1;
            lines.push(format!(
                "{n}\t[{file:02}/02] - \"Show.Name.S03E04.1080p.WEB.part0{file}.rar\" yEnc ({part}/3)\tposter <p@x>\tMon, 14 Dec 2026 10:00:00 +0000\t<m{n}@x>\t\t1048576\t8000"
            ));
        }
    }
    for i in 7..=60 {
        lines.push(format!("{i}\tRe: chat {i}\tsomeone <s@x>\tMon, 14 Dec 2026 10:00:00 +0000\t<c{i}@x>\t\t300\t10"));
    }
    let groups = std::collections::HashMap::from([("alt.binaries.test".to_string(), lines)]);
    let srv = crate::usenet::nntp::test_server::start_with_groups(Default::default(), None, groups).await;

    let config: SharedConfig = Arc::new(RwLock::new(AppConfig {
        usenet: UsenetConfig { servers: vec![crate::usenet::nntp::test_server::config(srv.port)], ..Default::default() },
        header_index: HeaderIndexConfig { enabled: true, min_size_mb: 1, initial_articles: 40, ..Default::default() },
        ..Default::default()
    }));
    let db = crate::db::Db::open_temporary().unwrap();
    db.write(|c| c.execute("INSERT INTO header_groups (name, added_at) VALUES ('alt.binaries.test', 0)", [])).await.unwrap();
    let index = crate::headers::HeaderIndex::new(config.clone(), db.clone());

    // A new group starts with its newest 40 articles: 21..=60, so no post yet.
    let first = index.update().await.unwrap();
    assert!(first.contains("Read 40 headers"), "{first}");
    // Reading back to the start finds the post.
    config.write().unwrap().header_index.backfill_days = 3650;
    let second = index.update().await.unwrap();
    assert!(second.contains("1 new releases"), "{second}");
    let row = db
        .read(|c| c.query_row("SELECT first_article, last_article, backfill_done FROM header_groups", [], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, bool>(2)?))))
        .await
        .unwrap();
    assert_eq!(row, (1, 60, true));

    let indexers = Indexers::new(config.clone(), db.clone());
    let query = Query { q: Some("show name".into()), season: Some(3), ..Default::default() };
    let (results, outcomes) = indexers.search(query, None, Purpose::Interactive).await;
    assert_eq!(outcomes.len(), 1);
    assert_eq!(outcomes[0].id, crate::headers::LOCAL_ID);
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].release.title, "Show.Name.S03E04.1080p.WEB");
    let (_, nzb) = indexers.fetch_nzb(&results[0].id).await.unwrap();
    let nzb = crate::usenet::nzb::parse(&nzb).unwrap();
    assert_eq!(nzb.files.len(), 2);

    // Off, it takes no part.
    config.write().unwrap().header_index.enabled = false;
    let (_, outcomes) = indexers.search(Query { q: Some("show".into()), ..Default::default() }, None, Purpose::Interactive).await;
    assert!(outcomes.is_empty());
}

#[actix_rt::test]
async fn header_index_routes_need_permissions_and_check_group_names() {
    let app = test_app!(full_mock_config("http://plex.invalid:32400", "http://sonarr.invalid", "http://radarr.invalid"));
    let add = |name: &str| test::TestRequest::post().cookie(admin_cookie()).uri("/api/header-index/groups").set_json(json!({ "name": name })).to_request();
    assert_eq!(test::call_service(&app, add("Alt.Binaries.Test")).await.status(), 200);
    assert_eq!(test::call_service(&app, add("alt.binaries.test")).await.status(), 409);
    assert_eq!(test::call_service(&app, add("../etc")).await.status(), 400);

    let get = test::TestRequest::get().cookie(admin_cookie()).uri("/api/header-index").to_request();
    let body: Value = test::call_and_read_body_json(&app, get).await;
    assert_eq!(body["groups"][0]["name"], "alt.binaries.test");
    assert_eq!(body["problem"], "Add a news server to the downloader first");
    assert_eq!(body["settings"]["enabled"], false);

    let off = test::TestRequest::put().cookie(admin_cookie()).uri("/api/header-index/groups/alt.binaries.test").set_json(json!({ "enabled": false })).to_request();
    assert_eq!(test::call_service(&app, off).await.status(), 200);
    let releases = test::TestRequest::get().cookie(admin_cookie()).uri("/api/header-index/releases?q=x").to_request();
    let body: Value = test::call_and_read_body_json(&app, releases).await;
    assert_eq!(body["total"], 0);
    let missing = test::TestRequest::get().cookie(admin_cookie()).uri("/api/header-index/releases/9/nzb").to_request();
    assert_eq!(test::call_service(&app, missing).await.status(), 404);

    for (method, uri) in [("GET", "/api/header-index"), ("DELETE", "/api/header-index/groups/alt.binaries.test"), ("POST", "/api/header-index/releases/1/grab")] {
        let req = test::TestRequest::default().method(method.parse().unwrap()).cookie(shared_user_cookie()).uri(uri).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 403, "{uri}");
    }
    let delete = test::TestRequest::delete().cookie(admin_cookie()).uri("/api/header-index/groups/alt.binaries.test").to_request();
    assert_eq!(test::call_service(&app, delete).await.status(), 200);
}

/* Devices ────────────────────────────────────────────────────────────────── */

fn bearer(token: &str) -> (&'static str, String) {
    ("Authorization", format!("Bearer {token}"))
}

#[actix_rt::test]
async fn apps_sign_in_with_a_device_token() {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    Mock::given(method("GET"))
        .and(path("/api/v2/pins/5"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "id": 5, "authToken": "" })))
        .up_to_n_times(1)
        .mount(&plex_tv)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v2/pins/5"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "id": 5, "authToken": "app-tv-token" })))
        .mount(&plex_tv)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v2/user"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "id": 0, "title": "Owner", "uuid": "u0" })))
        .mount(&plex_tv)
        .await;

    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let device = json!({ "name": "Pixel", "platform": "Android" });

    // Not claimed yet: no token.
    let req = test::TestRequest::post().uri("/api/auth/pin/5/device").set_json(&device).to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(body["claimed"], false);
    assert!(body.get("token").is_none());

    let req = test::TestRequest::post().uri("/api/auth/pin/5/device").set_json(&device).to_request();
    let resp = test::call_service(&app, req).await;
    assert!(resp.headers().get("set-cookie").is_none(), "apps get a token, not a cookie");
    let body: Value = test::read_body_json(resp).await;
    assert_eq!(body["claimed"], true);
    assert_eq!(body["device"]["platform"], "android");
    let token = body["token"].as_str().unwrap().to_string();
    assert!(token.starts_with("pd_"));

    // The token works like the cookie, permissions included.
    let req = test::TestRequest::get().uri("/api/devices?all=true").insert_header(bearer(&token)).to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let list: Value = test::read_body_json(resp).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["name"], "Pixel");
    assert_eq!(list[0]["current"], true);

    // A wrong token is refused.
    let req = test::TestRequest::get().uri("/api/devices").insert_header(bearer("pd_nope")).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);

    // Players that can't send headers use a media token in the query.
    let req = test::TestRequest::post().uri("/api/devices/media-token").insert_header(bearer(&token)).to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(body["query"], "playarr_token");
    let media = body["token"].as_str().unwrap().replace('+', "%2B").replace('/', "%2F").replace('=', "%3D");
    let req = test::TestRequest::get().uri(&format!("/api/devices?playarr_token={media}")).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::get().uri("/api/devices?playarr_token=forged").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    // A media token only reads: it can't mint more of them, nor a sign-in that outlives it.
    for uri in ["devices/media-token", "devices/connect", "devices/pair/ABCD2345/approve", "auth/profiles/0/switch"] {
        let req = test::TestRequest::post().uri(&format!("/api/{uri}?playarr_token={media}")).set_json(json!({})).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 401, "{uri}");
    }
    // The cookie session can't either.
    let req = test::TestRequest::post().uri("/api/devices/media-token").cookie(admin_cookie()).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 400);

    // Signing out ends the token and its media tokens.
    let req = test::TestRequest::post().uri("/api/auth/logout").insert_header(bearer(&token)).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::get().uri("/api/devices").insert_header(bearer(&token)).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    let req = test::TestRequest::get().uri(&format!("/api/devices?playarr_token={media}")).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn a_tv_is_paired_by_code() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));

    let req = test::TestRequest::post()
        .uri("/api/devices/pair")
        .set_json(json!({ "name": "Living room", "platform": "android-tv" }))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let pair: Value = test::read_body_json(resp).await;
    let code = pair["code"].as_str().unwrap().to_string();
    let secret = pair["secret"].as_str().unwrap().to_string();
    assert_eq!(code.len(), 8);
    assert!(pair["url"].as_str().unwrap().ends_with(&format!("/pair?code={code}")));

    let status = |secret: &str| {
        test::TestRequest::post()
            .uri("/api/devices/pair/status")
            .set_json(json!({ "code": code.to_lowercase(), "secret": secret }))
            .to_request()
    };
    let body: Value = test::read_body_json(test::call_service(&app, status(&secret)).await).await;
    assert_eq!(body["status"], "pending");

    // Looking up and approving need a session.
    let req = test::TestRequest::get().uri(&format!("/api/devices/pair/{code}")).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    let req = test::TestRequest::get().uri(&format!("/api/devices/pair/{code}")).cookie(admin_cookie()).to_request();
    let body: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(body["name"], "Living room");
    let req = test::TestRequest::get().uri("/api/devices/pair/ZZZZZZZZ").cookie(admin_cookie()).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 404);

    let req = test::TestRequest::post()
        .uri(&format!("/api/devices/pair/{}-{}/approve", &code[..4], &code[4..]))
        .cookie(admin_cookie())
        .set_json(json!({}))
        .to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    assert!(
        crate::notifications::SENT
            .lock()
            .unwrap()
            .iter()
            .any(|e| e.kind == crate::notifications::Kind::DevicePaired)
    );

    // Someone who only saw the code can't take the token.
    let resp = test::call_service(&app, status("wrong")).await;
    assert_eq!(resp.status(), 404);

    let body: Value = test::read_body_json(test::call_service(&app, status(&secret)).await).await;
    assert_eq!(body["status"], "approved");
    let token = body["token"].as_str().unwrap().to_string();
    assert_eq!(body["device"]["userId"], 0);

    // The code works once.
    assert_eq!(test::call_service(&app, status(&secret)).await.status(), 404);

    let req = test::TestRequest::get().uri("/api/devices").insert_header(bearer(&token)).to_request();
    let list: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(list[0]["name"], "Living room");
    let id = list[0]["id"].as_str().unwrap().to_string();

    // The owner signs it out from the browser.
    let req = test::TestRequest::delete().uri(&format!("/api/devices/{id}")).cookie(admin_cookie()).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let req = test::TestRequest::get().uri("/api/devices").insert_header(bearer(&token)).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
}

#[actix_rt::test]
async fn an_app_is_connected_from_the_web_ui() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));

    // Only someone signed in can hand out a code.
    let req = test::TestRequest::post().uri("/api/devices/connect").to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 401);
    let req = test::TestRequest::post().uri("/api/devices/connect").cookie(admin_cookie()).to_request();
    let resp = test::call_service(&app, req).await;
    assert_eq!(resp.status(), 200);
    let offer: Value = test::read_body_json(resp).await;
    let code = offer["code"].as_str().unwrap().to_string();
    assert_eq!(code.len(), 8);
    assert!(offer["addresses"].is_array());

    let redeem = |code: &str| {
        test::TestRequest::post()
            .uri("/api/devices/connect/redeem")
            .set_json(json!({ "code": code, "name": "Pixel", "platform": "android" }))
            .to_request()
    };
    assert_eq!(test::call_service(&app, redeem("ZZZZZZZZ")).await.status(), 404);

    // Redeeming needs no sign-in, takes the code typed loosely, and signs the
    // app in as the person who asked for it.
    let loose = format!("{}-{}", &code[..4], &code[4..]).to_lowercase();
    let resp = test::call_service(&app, redeem(&loose)).await;
    assert_eq!(resp.status(), 200);
    let body: Value = test::read_body_json(resp).await;
    let token = body["token"].as_str().unwrap().to_string();
    assert_eq!(body["device"]["userId"], 0);
    assert_eq!(body["device"]["platform"], "android");

    // The code works once.
    assert_eq!(test::call_service(&app, redeem(&code)).await.status(), 404);

    let req = test::TestRequest::get().uri("/api/devices").insert_header(bearer(&token)).to_request();
    let list: Value = test::read_body_json(test::call_service(&app, req).await).await;
    assert_eq!(list[0]["name"], "Pixel");
}

#[actix_rt::test]
async fn connect_codes_are_rate_limited() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let mut statuses = Vec::new();
    for _ in 0..12 {
        let req = test::TestRequest::post()
            .uri("/api/devices/connect/redeem")
            .set_json(json!({ "code": "ZZZZZZZZ" }))
            .to_request();
        statuses.push(test::call_service(&app, req).await.status().as_u16());
    }
    assert_eq!(statuses[..10], [404; 10]);
    assert_eq!(statuses[10..], [429; 2]);

    // Five codes waiting per person.
    for i in 0..6 {
        let req = test::TestRequest::post().uri("/api/devices/connect").cookie(admin_cookie()).to_request();
        let status = test::call_service(&app, req).await.status().as_u16();
        assert_eq!(status, if i < 5 { 200 } else { 429 });
    }
}

#[actix_rt::test]
async fn pairing_codes_are_rate_limited() {
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let mut statuses = Vec::new();
    for _ in 0..12 {
        let req = test::TestRequest::post()
            .uri("/api/devices/pair")
            .peer_addr("10.9.8.7:1234".parse().unwrap())
            .set_json(json!({}))
            .to_request();
        statuses.push(test::call_service(&app, req).await.status().as_u16());
    }
    assert_eq!(statuses.iter().filter(|s| **s == 200).count(), 10);
    assert_eq!(statuses.last(), Some(&429));
}

/* Security ───────────────────────────────────────────────────────────────── */

#[actix_rt::test]
async fn setup_is_only_done_again_by_the_owner() {
    let config = mock_config("http://plex.invalid:32400", "admin-token");
    config.write().unwrap().plex.admin_user_id = 1;
    let app = test_app!(config.clone());

    // The address can't be blanked, which would count as not set up.
    for url in ["", "  "] {
        let req = test::TestRequest::put().cookie(user_cookie(1)).uri("/api/settings/plex").set_json(json!({ "url": url })).to_request();
        assert_eq!(test::call_service(&app, req).await.status(), 400);
    }
    assert_eq!(config.read().unwrap().plex.url, "http://plex.invalid:32400");

    // Even without one, only the owner sets the server up again.
    config.write().unwrap().plex.url.clear();
    let setup = |id| {
        test::TestRequest::post().cookie(user_cookie(id)).uri("/api/setup").set_json(json!({ "plex_url": "http://new:32400" })).to_request()
    };
    assert_eq!(test::call_service(&app, setup(42)).await.status(), 403);
    assert_eq!(config.read().unwrap().plex.admin_user_id, 1);
    assert_eq!(config.read().unwrap().plex.token, "admin-token");
    assert_eq!(test::call_service(&app, setup(1)).await.status(), 200);
    assert_eq!(config.read().unwrap().plex.url, "http://new:32400");
}

#[actix_rt::test]
async fn user_managers_cannot_give_more_than_they_have() {
    let config = mock_config("http://unused", "tok");
    let users = crate::users::Users::new(crate::db::Db::open_temporary().unwrap(), config.clone());
    let people = [7, 8].map(|id| crate::users::PlexUser { id, title: format!("User {id}"), ..Default::default() });
    users.record(people.to_vec(), true).await.unwrap();
    users
        .db
        .write(|c| {
            c.execute_batch(
                "INSERT INTO roles (id, name, description, created_at) VALUES ('helper', 'Helper', '', 0), ('other', 'Other', '', 0);
                 INSERT INTO role_permissions VALUES ('helper', 'users.manage'), ('helper', 'metadata.edit'), ('other', 'settings.manage');
                 UPDATE users SET role_id = 'helper' WHERE id = 7;",
            )
        })
        .await
        .unwrap();
    users.invalidate_all();
    let app = test_app!(config, users);
    let send = |method: &str, uri: &str, cookie: Cookie<'static>, body: Value| {
        test::TestRequest::default()
            .method(method.parse().unwrap())
            .uri(&format!("/api/users/{uri}"))
            .cookie(cookie)
            .set_json(body)
            .to_request()
    };
    let role = |name: &str, perms: &[&str]| json!({ "name": name, "permissions": perms });

    for (method, uri, body, status) in [
        // Their own role, directly or as the default
        ("PUT", "roles/helper", role("Helper", &["users.manage", "metadata.edit", "settings.manage"]), 400),
        ("DELETE", "roles/helper", json!({}), 400),
        ("PUT", "default-role", json!({ "roleId": "admin" }), 403),
        // Someone else, such as a second account of theirs
        ("PUT", "8", json!({ "roleId": "admin" }), 403),
        ("PUT", "8", json!({ "overrides": { "settings.manage": true } }), 403),
        ("POST", "roles", role("Mine", &["settings.manage"]), 403),
        ("PUT", "roles/other", role("Other", &["settings.manage", "media.delete"]), 403),
        // What they have, or what was already given, is fine
        ("PUT", "roles/other", role("Renamed", &["settings.manage", "metadata.edit"]), 200),
        ("PUT", "8", json!({ "overrides": { "metadata.edit": true } }), 200),
        ("PUT", "8", json!({ "roleId": "guest" }), 200),
        // Back to the default role gives more than the manager has
        ("PUT", "8", json!({ "roleId": null }), 403),
    ] {
        let resp = test::call_service(&app, send(method, uri, user_cookie(7), body.clone())).await;
        assert_eq!(resp.status(), status, "{method} {uri} {body}");
    }
    assert!(!users.access(7).await.unwrap().can(crate::users::Permission::SettingsManage));
    // The owner may.
    let resp = test::call_service(&app, send("PUT", "8", admin_cookie(), json!({ "roleId": "admin" }))).await;
    assert_eq!(resp.status(), 200);
}

#[actix_rt::test]
async fn pins_guessed_at_once_are_limited_too() {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    Mock::given(method("GET"))
        .and(path("/api/v2/home/users"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            { "id": 42, "title": "Sam" }, { "id": 5252, "title": "Locked", "protected": true },
        ])))
        .mount(&plex_tv)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/home/users/5252/switch"))
        .respond_with(ResponseTemplate::new(401).set_delay(std::time::Duration::from_millis(200)))
        .expect(5)
        .mount(&plex_tv)
        .await;
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    let tries = (0..12).map(|_| test::call_service(&app, switch_to(5252, shared_user_cookie(), json!({ "pin": "1111" })).to_request()));
    for resp in futures_util::future::join_all(tries).await {
        assert_eq!(resp.status(), 400);
    }
    plex_tv.verify().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn a_sign_in_without_a_user_is_refused() {
    let plex_tv = MockServer::start().await;
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = Some(plex_tv.uri()));
    Mock::given(method("GET"))
        .and(path("/api/v2/pins/6"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "id": 6, "authToken": "t" })))
        .mount(&plex_tv)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v2/user"))
        .respond_with(ResponseTemplate::new(429).set_body_json(json!({ "id": 0 })))
        .up_to_n_times(1)
        .mount(&plex_tv)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v2/user"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "errors": [] })))
        .mount(&plex_tv)
        .await;
    // The owner's id is 0 here, as it is before setup.
    let app = test_app!(mock_config("http://plex.invalid:32400", "admin-token"));
    for _ in 0..2 {
        let resp = test::call_service(&app, test::TestRequest::get().uri("/api/auth/pin/6").to_request()).await;
        assert_eq!(resp.status(), 502);
        assert!(resp.headers().get("set-cookie").is_none());
    }
    crate::plex::client::PLEX_TV_URL.with(|u| *u.borrow_mut() = None);
}

#[actix_rt::test]
async fn connection_tests_send_saved_secrets_only_to_the_saved_address() {
    let saved = MockServer::start().await;
    let elsewhere = MockServer::start().await;
    Mock::given(path("/api/v3/system/status")).and(header("X-Api-Key", "sonarr-key"))
        .respond_with(ResponseTemplate::new(200)).mount(&saved).await;
    Mock::given(path("/api")).and(query_param("apikey", "sab-key"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "queue": {} }))).mount(&saved).await;
    let config = full_mock_config(&saved.uri(), &saved.uri(), &saved.uri());
    config.write().unwrap().download_clients = vec![DownloadClientConfig {
        name: "SAB".into(),
        client_type: DownloadClientType::Sabnzbd,
        url: saved.uri(),
        api_key: "sab-key".into(),
        username: "user".into(),
        password: "pass".into(),
        enabled: true,
    }];
    let app = test_app!(config);
    let send = |service: &str, body: Value| {
        test::TestRequest::post().cookie(admin_cookie()).uri(&format!("/api/settings/test/{service}")).set_json(body).to_request()
    };

    for (service, body) in [
        ("sonarr", json!({})),
        ("sonarr", json!({ "url": format!("{}/", saved.uri()), "api_key": "" })),
        ("download-client", json!({ "type": "sabnzbd", "url": saved.uri(), "api_key": "", "username": "", "password": "" })),
    ] {
        let v: Value = test::call_and_read_body_json(&app, send(service, body)).await;
        assert_eq!(v["success"], true, "{service}: {v}");
    }
    for (service, body) in [
        ("plex", json!({ "url": elsewhere.uri() })),
        ("sonarr", json!({ "url": elsewhere.uri() })),
        ("radarr", json!({ "url": elsewhere.uri() })),
        ("download-client", json!({ "type": "sabnzbd", "url": elsewhere.uri() })),
    ] {
        assert_eq!(test::call_service(&app, send(service, body)).await.status(), 200, "{service}");
    }
    let seen = format!("{:?}", elsewhere.received_requests().await.unwrap());
    for secret in ["test-token-abc123", "sonarr-key", "radarr-key", "sab-key"] {
        assert!(!seen.contains(secret), "{secret} was sent to another address");
    }
}

#[actix_rt::test]
async fn download_client_tests_check_the_key_and_sign_in() {
    let server = MockServer::start().await;
    // SABnzbd answers a wrong key with 200 and an error; a right one with its queue
    Mock::given(path("/api")).and(query_param("mode", "queue")).and(query_param("apikey", "right"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "queue": { "slots": [] } }))).mount(&server).await;
    Mock::given(path("/api")).and(query_param("mode", "queue")).and(query_param("apikey", "wrong"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "status": false, "error": "API Key Incorrect" }))).mount(&server).await;
    // qBittorrent wants a sign-in before it says anything
    Mock::given(method("GET")).and(path("/api/v2/app/version")).and(header("cookie", "SID=abc"))
        .respond_with(ResponseTemplate::new(200).set_body_string("v5.0.0")).mount(&server).await;
    Mock::given(method("GET")).and(path("/api/v2/app/version"))
        .respond_with(ResponseTemplate::new(403)).mount(&server).await;
    Mock::given(method("POST")).and(path("/api/v2/auth/login")).and(body_string_contains("password=open"))
        .respond_with(ResponseTemplate::new(200).insert_header("set-cookie", "SID=abc; HttpOnly; path=/")).mount(&server).await;
    Mock::given(method("POST")).and(path("/api/v2/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_string("Fails.")).mount(&server).await;
    let app = test_app!(full_mock_config(&server.uri(), &server.uri(), &server.uri()));

    for (body, success) in [
        (json!({ "type": "sabnzbd", "url": server.uri(), "api_key": "right" }), true),
        (json!({ "type": "sabnzbd", "url": server.uri(), "api_key": "wrong" }), false),
        (json!({ "type": "qbittorrent", "url": server.uri(), "username": "admin", "password": "open" }), true),
        (json!({ "type": "qbittorrent", "url": server.uri(), "username": "admin", "password": "shut" }), false),
    ] {
        let req = test::TestRequest::post().cookie(admin_cookie()).uri("/api/settings/test/download-client").set_json(&body).to_request();
        let v: Value = test::call_and_read_body_json(&app, req).await;
        assert_eq!(v["success"], success, "{body}: {v}");
    }
}

#[actix_rt::test]
async fn a_new_plex_address_is_looked_up_again() {
    let (old, new) = (MockServer::start().await, MockServer::start().await);
    for (server, id) in [(&old, "old-id"), (&new, "new-id")] {
        Mock::given(method("GET")).and(path("/"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "machineIdentifier": id } })))
            .mount(server).await;
    }
    let app = test_app!(mock_config(&old.uri(), "admin-token"));
    let urls = || test::TestRequest::get().cookie(admin_cookie()).uri("/api/service-urls").to_request();
    let v: Value = test::call_and_read_body_json(&app, urls()).await;
    assert_eq!(v["plex_machine_id"], "old-id");
    let req = test::TestRequest::put().cookie(admin_cookie()).uri("/api/settings/plex").set_json(json!({ "url": new.uri() })).to_request();
    assert_eq!(test::call_service(&app, req).await.status(), 200);
    let v: Value = test::call_and_read_body_json(&app, urls()).await;
    assert_eq!(v["plex_machine_id"], "new-id");
}

/* Plex proxy ─────────────────────────────────────────────────────────────── */

#[actix_rt::test]
async fn home_videos_stay_out_of_recent_rows_and_the_tmdb_list() {
    let server = MockServer::start().await;
    Mock::given(method("GET")).and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Directory": [
            { "key": "1", "type": "movie", "agent": "tv.plex.agents.movie" },
            { "key": "2", "type": "movie", "agent": "com.plexapp.agents.none" },
            { "key": "3", "type": "show", "agent": "tv.plex.agents.series" },
            { "key": "4", "type": "show", "agent": "tv.plex.agents.none" },
        ] } })))
        .mount(&server).await;
    for key in 1..=4 {
        Mock::given(method("GET")).and(path(format!("/library/sections/{key}/all")))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
                { "ratingKey": key.to_string(), "Guid": [{ "id": format!("tmdb://{key}") }] },
            ] } })))
            .mount(&server).await;
    }
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(admin_cookie()).uri(uri).to_request();
    for (uri, key) in [("/api/hubs/recently-released-movies", "1"), ("/api/hubs/recently-aired", "3")] {
        let v: Value = test::call_and_read_body_json(&app, get(uri)).await;
        assert_eq!((v.as_array().unwrap().len(), &v[0]["ratingKey"]), (1, &json!(key)), "{uri}");
    }
    let v: Value = test::call_and_read_body_json(&app, get("/api/search/library-tmdb")).await;
    assert_eq!(v, json!({ "movie": { "1": "1" }, "tv": { "3": "3" } }));
}

#[actix_rt::test]
async fn proxied_streams_pass_segments_and_plexs_refusals_on() {
    let server = MockServer::start().await;
    Mock::given(method("GET")).and(path("/video/:/transcode/universal/session/a/base/00001.ts"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(vec![7u8; 300_000], "video/mp2t"))
        .mount(&server).await;
    Mock::given(method("GET")).and(path("/library/parts/1/2/file.mkv"))
        .respond_with(ResponseTemplate::new(416).insert_header("content-range", "bytes */9"))
        .mount(&server).await;
    // An error longer than what is quoted, cut inside a character
    Mock::given(method("GET")).and(path("/library/metadata/5"))
        .respond_with(ResponseTemplate::new(500).set_body_string(format!("a{}", "é".repeat(200))))
        .mount(&server).await;
    let app = test_app!(mock_config(&server.uri(), "admin-token"));
    let get = |uri: &str| test::TestRequest::get().cookie(admin_cookie()).uri(uri).to_request();

    let resp = test::call_service(&app, get("/api/media/transcode/session/a/base/00001.ts")).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.headers().get("content-type").unwrap(), "video/mp2t");
    assert_eq!(resp.headers().get("content-length").unwrap(), "300000");
    assert_eq!(test::read_body(resp).await, vec![7u8; 300_000]);
    // A segment Plex dropped after a seek is gone, not a server fault
    assert_eq!(test::call_service(&app, get("/api/media/transcode/session/a/base/00999.ts")).await.status(), 404);

    let resp = test::call_service(&app, get("/api/media/stream-proxy/library/parts/1/2/file.mkv")).await;
    assert_eq!(resp.status(), 416);
    assert_eq!(resp.headers().get("content-range").unwrap(), "bytes */9");
    assert_eq!(test::call_service(&app, get("/api/media/stream-proxy/library/parts/1/2/gone.mkv")).await.status(), 404);
    assert_eq!(test::call_service(&app, get("/api/media/5")).await.status(), 500);
}
