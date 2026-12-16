//! What music needs on top of the generic item routes: an artist's popular
//! tracks, and audio for browsers that can't play a file as it is.

use actix_web::{HttpRequest, HttpResponse, get, web};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::client::PlexClient;
use super::stream::{self, Kind, number};
use crate::http_error::{Error, Result};

#[derive(Deserialize)]
struct PopularQuery {
    limit: Option<u32>,
}

/// An artist's tracks people play the most, best known first. Plex learns the
/// order online, so an artist it couldn't match has none.
#[get("/{id}/popular")]
async fn get_popular(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
    query: web::Query<PopularQuery>,
) -> Result<HttpResponse> {
    let id = super::plex_id(&path)?;
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &token, &[])
        .await?;
    let item = &body["MediaContainer"]["Metadata"][0];
    if item["type"] != "artist" {
        return Err(Error::BadRequest("Only artists have popular tracks".into()));
    }
    let section = number(&item["librarySectionID"])
        .or_else(|| number(&body["MediaContainer"]["librarySectionID"]))
        .ok_or_else(|| {
            Error::NotFound("Plex doesn't say which library this artist is in".into())
        })?;
    let limit = query.limit.unwrap_or(10).clamp(1, 100).to_string();
    let found = plex
        .get_json_as_user(
            &format!("/library/sections/{section}/all"),
            &token,
            &[
                ("type", "10"),
                ("artist.id", id),
                // Plex writes "at least 1" as `ratingCount>>=0`
                ("ratingCount>>", "0"),
                ("sort", "ratingCount:desc"),
                // The same song on an album and a compilation is one
                ("group", "title"),
                ("limit", limit.as_str()),
            ],
        )
        .await?;
    let tracks = found["MediaContainer"]["Metadata"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    Ok(HttpResponse::Ok().json(tracks))
}

/// A track as an HLS stream of AAC, for files the browser can't play. Plays
/// nothing by itself: files it can play come from `/media/stream-proxy`.
#[get("/{id}/audio")]
async fn get_audio(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    let id = super::plex_id(&path)?;
    // As the listener, so nobody plays from a library that isn't shared with them
    let token = PlexClient::user_token_from_request(&req).unwrap_or_default();
    let body = plex
        .get_json_as_user(&format!("/library/metadata/{id}"), &token, &[])
        .await?;
    if body["MediaContainer"]["Metadata"][0]["type"] != "track" {
        return Err(Error::BadRequest("Only tracks play as audio".into()));
    }
    let session = Uuid::new_v4().to_string();
    let params: Vec<(&str, String)> = vec![
        ("path", format!("/library/metadata/{id}")),
        ("mediaIndex", "0".into()),
        ("partIndex", "0".into()),
        ("protocol", "hls".into()),
        ("directPlay", "0".into()),
        ("directStream", "1".into()),
        ("musicBitrate", "320".into()),
        ("hasMDE", "1".into()),
        ("location", "lan".into()),
        ("session", session.clone()),
        (
            "X-Plex-Client-Profile-Extra",
            "add-transcode-target(type=musicProfile&context=streaming&protocol=hls\
             &container=mpegts&audioCodec=aac)"
                .into(),
        ),
        ("X-Plex-Token", token),
        ("X-Plex-Client-Identifier", plex.playback_client_id(&req)),
        ("X-Plex-Product", "Playarr".into()),
        ("X-Plex-Platform", "Chrome".into()),
    ];
    stream::decide(&plex, Kind::Music, &params).await?;
    let playlist = stream::start_session(&plex, Kind::Music, &params).await?;
    let url: &str = stream::stream_url(&playlist)
        .ok_or_else(|| color_eyre::eyre::eyre!("No session URL in m3u8 response"))?;
    let answer: Value = json!({ "url": url, "session": session });
    Ok(HttpResponse::Ok().json(answer))
}
