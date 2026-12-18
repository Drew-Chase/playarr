use std::sync::{Arc, RwLock};
use std::time::Duration;

use actix_web::{App, test as http, web};
use serde_json::{Value, json};
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::media::{self, NewEpisode};
use super::*;
use crate::config::models::{AppConfig, PlexConfig};
use crate::devices::Devices;
use crate::plex::client::PlexClient;
use crate::users::PlexUser;

const OWNER: i64 = 1;

fn config(plex_url: &str) -> crate::config::SharedConfig {
    Arc::new(RwLock::new(AppConfig {
        plex: PlexConfig {
            url: plex_url.to_string(),
            token: "admin-token".into(),
            client_id: "test".into(),
            admin_user_id: OWNER,
        },
        ..Default::default()
    }))
}

struct Setup {
    db: Db,
    devices: Devices,
    users: Users,
    push: Push,
}

fn setup(expo: &str, plex: &str) -> Setup {
    let db = Db::open_temporary().unwrap();
    let users = Users::new(db.clone(), config(plex));
    Setup {
        devices: Devices::new(db.clone()),
        push: Push::with_expo(
            db.clone(),
            users.clone(),
            &format!("{expo}/--/api/v2/push/send"),
        ),
        users,
        db,
    }
}

/// A signed-in app of `user` with a push token. Returns the device id and
/// its device token.
async fn app(s: &Setup, user: i64, push_token: &str) -> (String, String) {
    let issued = s
        .devices
        .issue("Phone", "android", format!("{user}:tv:srv"))
        .await
        .unwrap();
    s.push
        .register(&issued.device.id, push_token, "android")
        .await
        .unwrap();
    (issued.device.id, issued.token)
}

async fn expo_ok(server: &MockServer) {
    Mock::given(method("POST"))
        .and(path("/--/api/v2/push/send"))
        .respond_with(move |req: &wiremock::Request| {
            let sent: Vec<Value> = serde_json::from_slice(&req.body).unwrap_or_default();
            let tickets: Vec<Value> = sent
                .iter()
                .enumerate()
                .map(|(i, m)| {
                    if m["to"].as_str().is_some_and(|t| t.contains("dead")) {
                        json!({ "status": "error", "message": "gone", "details": { "error": "DeviceNotRegistered" } })
                    } else {
                        json!({ "status": "ok", "id": format!("ticket-{i}") })
                    }
                })
                .collect();
            ResponseTemplate::new(200).set_body_json(json!({ "data": tickets }))
        })
        .mount(server)
        .await;
}

/// Every message Expo was sent, waiting until there are `count`.
async fn sent(server: &MockServer, count: usize) -> Vec<Value> {
    for _ in 0..60 {
        let all: Vec<Value> = server
            .received_requests()
            .await
            .unwrap_or_default()
            .iter()
            .filter(|r| r.url.path().ends_with("/send"))
            .flat_map(|r| serde_json::from_slice::<Vec<Value>>(&r.body).unwrap_or_default())
            .collect();
        if all.len() >= count {
            return all;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("Expo wasn't sent {count} messages");
}

async fn token_count(db: &Db) -> i64 {
    db.read(|c| c.query_row("SELECT COUNT(*) FROM push_tokens", [], |r| r.get(0)))
        .await
        .unwrap()
}

#[actix_web::test]
async fn tokens_follow_their_device() {
    let s = setup("http://127.0.0.1:9", "http://127.0.0.1:9");
    let (phone, _) = app(&s, 7, "ExponentPushToken[aaa]").await;
    assert_eq!(token_count(&s.db).await, 1);
    // The same install signed in again: the token moves to the new device
    let (again, _) = app(&s, 7, "ExponentPushToken[aaa]").await;
    assert_eq!(token_count(&s.db).await, 1);
    assert!(!s.push.unregister(&phone).await.unwrap());
    // Signing the device out removes its token
    assert!(s.devices.revoke(&again).await.unwrap());
    assert_eq!(token_count(&s.db).await, 0);
}

#[actix_web::test]
async fn preferences_have_defaults_and_drive_what_is_wanted() {
    let s = setup("http://127.0.0.1:9", "http://127.0.0.1:9");
    let prefs = s.push.preferences(7).await.unwrap();
    assert!(prefs[&Category::NewEpisodes]);
    assert!(!prefs[&Category::NewMovies]);

    refresh_wanted(&s.db, &s.users).await.unwrap();
    assert!(
        !wants_category(Category::NewEpisodes),
        "no app is registered"
    );
    app(&s, 7, "ExponentPushToken[aaa]").await;
    assert!(wants_category(Category::NewEpisodes));
    assert!(!wants_category(Category::NewMovies));
    // 7 may not manage downloads, so their app doesn't make anyone watch them
    assert!(!wants(Kind::DownloadCompleted));
    assert!(!wants(Kind::PlaybackStarted));

    s.push
        .save_preferences(
            7,
            vec![(Category::NewEpisodes, false), (Category::NewMovies, true)],
        )
        .await
        .unwrap();
    let prefs = s.push.preferences(7).await.unwrap();
    assert!(!prefs[&Category::NewEpisodes]);
    assert!(prefs[&Category::NewMovies]);
    assert!(!wants_category(Category::NewEpisodes));
    assert!(wants_category(Category::NewMovies));
    app(&s, OWNER, "ExponentPushToken[owner]").await;
    assert!(wants(Kind::DownloadCompleted), "the owner may");
}

#[actix_web::test]
async fn admin_categories_need_their_permission() {
    let s = setup("http://127.0.0.1:9", "http://127.0.0.1:9");
    app(&s, OWNER, "ExponentPushToken[owner]").await;
    app(&s, 7, "ExponentPushToken[user]").await;
    let admins = s
        .push
        .recipients(Category::Downloads, &To::Everyone)
        .await
        .unwrap();
    assert_eq!(admins, [OWNER]);
    let everyone = s
        .push
        .recipients(Category::NewEpisodes, &To::Everyone)
        .await
        .unwrap();
    assert_eq!(everyone, [OWNER, 7]);
}

#[actix_web::test]
async fn guests_get_nothing() {
    let s = setup("http://127.0.0.1:9", "http://127.0.0.1:9");
    s.users
        .record(
            vec![PlexUser {
                id: 9,
                title: "Guest".into(),
                kind: Some("guest"),
                ..Default::default()
            }],
            true,
        )
        .await
        .unwrap();
    app(&s, 9, "ExponentPushToken[guest]").await;
    assert!(s.push.is_guest(9).await.unwrap());
    let to = s
        .push
        .recipients(Category::NewEpisodes, &To::Everyone)
        .await
        .unwrap();
    assert!(to.is_empty());
}

fn request_event(kind: Kind, data: Value) -> Event {
    Event::new(kind, "t", "m").data(data)
}

#[test]
fn request_events_reach_the_right_people() {
    let base = json!({ "id": 4, "media_type": "movie", "tmdb_id": 438631, "title": "Dune", "year": 2021,
        "user_id": 7, "requested_by": "sam", "status": "pending", "decided_by_id": null, "reason": null, "rating_key": null });

    let (to, m, once) = plan(
        &request_event(Kind::RequestCreated, base.clone()),
        Category::RequestsPending,
    )
    .unwrap();
    assert!(matches!(to, To::AllBut(7)));
    assert_eq!(m.body, "sam asked for Dune (2021)");
    assert_eq!(m.url.as_deref(), Some("playarr://requests"));
    assert_eq!(once.as_deref(), Some("request:4:pending"));

    let mut auto = base.clone();
    auto["status"] = json!("approved");
    assert!(
        plan(
            &request_event(Kind::RequestCreated, auto),
            Category::RequestsPending
        )
        .is_none(),
        "added at once"
    );

    let mut approved = base.clone();
    approved["decided_by_id"] = json!(1);
    let (to, m, _) = plan(
        &request_event(Kind::RequestApproved, approved.clone()),
        Category::Requests,
    )
    .unwrap();
    assert!(matches!(to, To::User(7)));
    assert_eq!(m.title, "Request approved");
    approved["decided_by_id"] = json!(7);
    assert!(
        plan(
            &request_event(Kind::RequestApproved, approved),
            Category::Requests
        )
        .is_none(),
        "approved their own"
    );

    let mut denied = base.clone();
    denied["decided_by_id"] = json!(1);
    denied["reason"] = json!("Not on Plex");
    let (_, m, _) = plan(
        &request_event(Kind::RequestDenied, denied),
        Category::Requests,
    )
    .unwrap();
    assert_eq!(m.body, "Dune (2021): Not on Plex");

    let mut available = base;
    available["rating_key"] = json!("55");
    let (_, m, once) = plan(
        &request_event(Kind::RequestAvailable, available),
        Category::Requests,
    )
    .unwrap();
    assert_eq!(m.url.as_deref(), Some("playarr://item/55"));
    assert_eq!(once.as_deref(), Some("available:movie:438631"));
}

#[test]
fn payloads_are_short_and_carry_the_channel() {
    let m = Message::new(Category::NewEpisodes, "x".repeat(300), "body").url("playarr://item/1");
    let p = m.expo("ExponentPushToken[a]");
    assert_eq!(p["to"], "ExponentPushToken[a]");
    assert_eq!(p["channelId"], "new_episodes");
    assert_eq!(p["sound"], "default");
    assert_eq!(p["data"]["url"], "playarr://item/1");
    assert_eq!(p["data"]["category"], "new_episodes");
    assert_eq!(p["title"].as_str().unwrap().chars().count(), TITLE_MAX);
}

#[actix_web::test]
async fn events_are_pushed_once_and_dead_tokens_dropped() {
    let expo = MockServer::start().await;
    expo_ok(&expo).await;
    let s = setup(&expo.uri(), "http://127.0.0.1:9");
    s.push.start_sender();
    app(&s, OWNER, "ExponentPushToken[owner]").await;
    app(&s, OWNER, "ExponentPushToken[dead]").await;
    app(&s, 7, "ExponentPushToken[user]").await;

    let event = Event::new(
        Kind::PlexUpdateAvailable,
        "Plex Media Server 2.0 is out",
        "The server runs 1.0",
    )
    .data(json!({ "version": "2.0", "current": "1.0" }));
    assert_eq!(
        s.push.handle(&event).await.unwrap(),
        2,
        "both of the owner's devices"
    );
    assert_eq!(s.push.handle(&event).await.unwrap(), 0, "told once");
    let messages = sent(&expo, 2).await;
    assert!(messages.iter().all(|m| m["channelId"] == "updates"));
    assert!(
        messages
            .iter()
            .all(|m| m["data"]["url"] == "playarr://status/updates")
    );

    // Expo said the second app is gone
    for _ in 0..40 {
        if token_count(&s.db).await == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(token_count(&s.db).await, 2);
}

#[actix_web::test]
async fn receipts_drop_apps_that_are_gone() {
    let expo = MockServer::start().await;
    expo_ok(&expo).await;
    Mock::given(method("POST"))
        .and(path("/--/api/v2/push/getReceipts"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": {
            "ticket-0": { "status": "error", "details": { "error": "DeviceNotRegistered" } }
        } })))
        .mount(&expo)
        .await;
    let s = setup(&expo.uri(), "http://127.0.0.1:9");
    app(&s, 7, "ExponentPushToken[user]").await;
    let (_queue, inbox) = mpsc::unbounded_channel();
    let mut sender = expo::Sender::new(
        s.db.clone(),
        s.users.clone(),
        &format!("{}/--/api/v2/push/send", expo.uri()),
        inbox,
    );
    sender
        .send(vec![expo::Outgoing {
            token: "ExponentPushToken[user]".into(),
            message: json!({ "to": "ExponentPushToken[user]", "title": "t", "body": "b" }),
        }])
        .await;
    assert_eq!(token_count(&s.db).await, 1, "the ticket was fine");
    sender.check_receipts_older_than(Duration::ZERO).await;
    assert_eq!(token_count(&s.db).await, 0, "the receipt wasn't");
}

#[test]
fn arrivals_watchers_and_messages() {
    let newest = json!({ "MediaContainer": { "Metadata": [
        { "type": "episode", "ratingKey": "101", "grandparentRatingKey": "100", "grandparentTitle": "The Show",
          "parentIndex": 2, "index": 5, "title": "Five", "addedAt": 1_000 },
        { "type": "episode", "ratingKey": "102", "grandparentKey": "/library/metadata/100", "grandparentTitle": "The Show",
          "parentIndex": 2, "index": 6, "title": "Six", "addedAt": 1_001 },
        { "type": "episode", "ratingKey": "99", "grandparentRatingKey": "100", "addedAt": 10 },
        { "type": "movie", "ratingKey": "200", "title": "Dune", "year": 2021, "addedAt": 1_002,
          "Guid": [{ "id": "imdb://tt1" }, { "id": "tmdb://438631" }] },
        { "type": "movie", "ratingKey": "201", "title": "Settling", "addedAt": 5_000 }
    ] } });
    let (mut movies, mut episodes) = (Vec::new(), Vec::new());
    media::arrivals(&newest, "3", 500, 2_000, &mut movies, &mut episodes);
    assert_eq!(episodes.len(), 2, "old and unsettled items are left out");
    assert_eq!(episodes[1].show_key, "100");
    assert_eq!(movies.len(), 1);
    assert_eq!(movies[0].tmdb, Some(438631));

    let history = json!({ "MediaContainer": { "Metadata": [
        { "type": "episode", "accountID": 1, "grandparentKey": "/library/metadata/100" },
        { "type": "episode", "accountID": 7, "grandparentRatingKey": "100" },
        { "type": "movie", "accountID": 8, "ratingKey": "100" }
    ] } });
    let w = media::watchers(&history, 42);
    assert_eq!(w["100"], [42, 7].into_iter().collect());

    let refs: Vec<&NewEpisode> = episodes.iter().collect();
    let one = media::episodes_message("The Show", "100", &refs[..1]);
    assert_eq!(one.title, "New episode of The Show");
    assert_eq!(one.body, "S2·E5 Five");
    assert_eq!(one.url.as_deref(), Some("playarr://item/101"));
    let both = media::episodes_message("The Show", "100", &refs);
    assert_eq!(both.title, "2 new episodes of The Show");
    assert_eq!(both.body, "S2·E5 to E6");
    assert_eq!(both.url.as_deref(), Some("playarr://item/100"));
}

#[actix_web::test]
async fn new_episodes_reach_whoever_watches_the_show_once() {
    let expo = MockServer::start().await;
    expo_ok(&expo).await;
    let plex = MockServer::start().await;
    let now = chrono::Utc::now().timestamp();
    Mock::given(method("GET"))
        .and(path("/library/sections"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            json!({ "MediaContainer": { "Directory": [
            { "key": "2", "type": "show", "title": "TV" },
            { "key": "3", "type": "artist", "title": "Music" }
        ] } }),
        ))
        .mount(&plex)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/sections/2/all"))
        .and(query_param("type", "4"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "type": "episode", "ratingKey": "101", "grandparentRatingKey": "100", "grandparentTitle": "The Show",
              "parentIndex": 2, "index": 5, "title": "Five", "addedAt": now - 300 },
            { "type": "episode", "ratingKey": "102", "grandparentRatingKey": "100", "grandparentTitle": "The Show",
              "parentIndex": 2, "index": 6, "title": "Six", "addedAt": now - 290 },
            { "type": "episode", "ratingKey": "201", "grandparentRatingKey": "200", "grandparentTitle": "Nobody's",
              "parentIndex": 1, "index": 1, "title": "Pilot", "addedAt": now - 280 }
        ] } })))
        .mount(&plex)
        .await;
    Mock::given(method("GET"))
        .and(path("/status/sessions/history/all"))
        .respond_with(ResponseTemplate::new(200).set_body_json(
            json!({ "MediaContainer": { "Metadata": [
            { "type": "episode", "accountID": 7, "grandparentRatingKey": "100" }
        ] } }),
        ))
        .mount(&plex)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/100"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "ratingKey": "100", "type": "show", "addedAt": now - 400 * 86400, "Guid": [{ "id": "tmdb://1399" }] }
        ] } })))
        .mount(&plex)
        .await;
    Mock::given(method("GET"))
        .and(path("/library/metadata/200"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "MediaContainer": { "Metadata": [
            { "ratingKey": "200", "type": "show", "addedAt": now - 280, "Guid": [{ "id": "tmdb://5" }] }
        ] } })))
        .mount(&plex)
        .await;

    let s = setup(&expo.uri(), &plex.uri());
    s.push.start_sender();
    let client = PlexClient::new(config(&plex.uri()));
    app(&s, 7, "ExponentPushToken[watcher]").await;
    app(&s, 8, "ExponentPushToken[wisher]").await;
    app(&s, 9, "ExponentPushToken[stranger]").await;
    // 8 has the new show on their watchlist
    s.db.write(move |c| {
        c.execute(
            "INSERT INTO watchlist (user_id, media_type, tmdb_id, title, added_at) VALUES (8, 'tv', 5, 'Nobody''s', 0)",
            [],
        )
    })
    .await
    .unwrap();

    // The first look only marks where to start
    assert_eq!(media::look(&s.push, &client, now - 3600).await.unwrap(), 0);
    assert_eq!(media::look(&s.push, &client, now).await.unwrap(), 2);
    let messages = sent(&expo, 2).await;
    let to = |token: &str| messages.iter().find(|m| m["to"] == token).cloned().unwrap();
    let watcher = to("ExponentPushToken[watcher]");
    assert_eq!(watcher["title"], "2 new episodes of The Show");
    assert_eq!(watcher["channelId"], "new_episodes");
    let wisher = to("ExponentPushToken[wisher]");
    assert_eq!(wisher["title"], "Nobody's is ready to watch");
    assert_eq!(wisher["channelId"], "new_releases");
    assert!(
        messages
            .iter()
            .all(|m| m["to"] != "ExponentPushToken[stranger]")
    );

    // Looking again over the same time tells nothing twice
    s.db.write(move |c| {
        c.execute(
            "UPDATE settings SET value = ?1 WHERE key = 'push_media_since'",
            [(now - 3600).to_string()],
        )
    })
    .await
    .unwrap();
    assert_eq!(media::look(&s.push, &client, now).await.unwrap(), 0);
}

#[actix_web::test]
async fn routes_register_tokens_and_preferences() {
    let expo = MockServer::start().await;
    expo_ok(&expo).await;
    let s = setup(&expo.uri(), "http://127.0.0.1:9");
    s.push.start_sender();
    let key = crate::auth::session::SessionKey::from_hex(&"5a".repeat(64)).unwrap();
    let issued = s
        .devices
        .issue("Phone", "ios", "7:tv:srv".into())
        .await
        .unwrap();
    let app = http::init_service(
        App::new()
            .app_data(web::Data::new(key.clone()))
            .app_data(web::Data::new(s.devices.clone()))
            .app_data(web::Data::new(s.users.clone()))
            .app_data(web::Data::new(s.push.clone()))
            .service(web::scope("/api").configure(endpoints::configure)),
    )
    .await;
    let bearer = ("Authorization", format!("Bearer {}", issued.token));

    let req = http::TestRequest::put()
        .uri("/api/push/token")
        .insert_header(bearer.clone())
        .set_json(json!({ "token": "nonsense" }))
        .to_request();
    assert_eq!(http::call_service(&app, req).await.status(), 400);

    let req = http::TestRequest::put()
        .uri("/api/push/token")
        .insert_header(bearer.clone())
        .set_json(json!({ "token": "ExponentPushToken[abc]", "platform": "ios" }))
        .to_request();
    assert_eq!(http::call_service(&app, req).await.status(), 200);
    assert_eq!(token_count(&s.db).await, 1);

    // A browser session has no device to register
    let cookie = crate::auth::session::session_cookie(&key, 7, "tv", "srv");
    let req = http::TestRequest::put()
        .uri("/api/push/token")
        .cookie(cookie)
        .set_json(json!({ "token": "ExponentPushToken[abc]" }))
        .to_request();
    assert_eq!(http::call_service(&app, req).await.status(), 400);

    let req = http::TestRequest::get()
        .uri("/api/push/preferences")
        .insert_header(bearer.clone())
        .to_request();
    let body: Value = http::call_and_read_body_json(&app, req).await;
    let keys: Vec<&str> = body["categories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["key"].as_str().unwrap())
        .collect();
    assert_eq!(
        keys,
        ["new_episodes", "new_releases", "new_movies", "requests"],
        "no admin categories"
    );

    let req = http::TestRequest::put()
        .uri("/api/push/preferences")
        .insert_header(bearer.clone())
        .set_json(json!({ "new_movies": true }))
        .to_request();
    let body: Value = http::call_and_read_body_json(&app, req).await;
    assert_eq!(body["categories"][2]["enabled"], true);

    let req = http::TestRequest::put()
        .uri("/api/push/preferences")
        .insert_header(bearer.clone())
        .set_json(json!({ "nope": true }))
        .to_request();
    assert_eq!(http::call_service(&app, req).await.status(), 400);

    let req = http::TestRequest::post()
        .uri("/api/push/test")
        .insert_header(bearer.clone())
        .to_request();
    let body: Value = http::call_and_read_body_json(&app, req).await;
    assert_eq!(body["devices"], 1);
    let messages = sent(&expo, 1).await;
    assert_eq!(messages[0]["to"], "ExponentPushToken[abc]");
    assert!(messages[0].get("channelId").is_none());

    let req = http::TestRequest::delete()
        .uri("/api/push/token")
        .insert_header(bearer)
        .to_request();
    assert_eq!(http::call_service(&app, req).await.status(), 200);
    assert_eq!(token_count(&s.db).await, 0);
}

#[test]
fn bursts_wait_until_they_are_over() {
    let now = 10_000;
    let episode = |key: &str, show: &str, index: i64, added_at: i64| NewEpisode {
        key: key.into(),
        show_key: show.into(),
        show: show.into(),
        season: 1,
        index,
        title: String::new(),
        added_at,
    };
    let movie = |key: &str, added_at: i64| media::NewMovie {
        key: key.into(),
        title: key.into(),
        year: None,
        tmdb: None,
        section: "1".into(),
        added_at,
    };
    // A season pack still coming in, a show that is done, and a run of movies
    let mut episodes = vec![
        episode("1", "busy", 1, now - 200),
        episode("2", "busy", 2, now - 90),
        episode("3", "done", 1, now - 600),
        episode("4", "done", 2, now - 500),
    ];
    let mut movies = vec![movie("m1", now - 400), movie("m2", now - 100)];
    let held = media::hold_bursts(&mut movies, &mut episodes, now);
    assert_eq!(
        held,
        Some(now - 400),
        "the next look starts before the oldest held back"
    );
    assert!(movies.is_empty());
    assert_eq!(
        episodes.iter().map(|e| e.key.as_str()).collect::<Vec<_>>(),
        ["3", "4"]
    );

    // Something that keeps coming for half an hour is told anyway
    let mut episodes = vec![
        episode("5", "busy", 3, now - 31 * 60),
        episode("6", "busy", 4, now - 70),
    ];
    let mut movies = Vec::new();
    assert_eq!(media::hold_bursts(&mut movies, &mut episodes, now), None);
    assert_eq!(episodes.len(), 2);
}
