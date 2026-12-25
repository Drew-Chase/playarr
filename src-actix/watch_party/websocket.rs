use std::sync::Arc;
use std::time::{Duration, Instant};

use actix_web::{web, HttpRequest, HttpResponse};
use actix_ws::{CloseCode, CloseReason, Message};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::plex::client::{PlexClient, PlexUserInfo};
use crate::users::Users;
use super::room::{
    BufferingChange, Participant, PlaybackSnapshot, RoomManager, RoomStatus, Transition, now_ms,
};

/// Close a connection when the client has sent nothing (not even a status
/// ping, which it sends every 5s) for this long.
const CLIENT_TIMEOUT: Duration = Duration::from_secs(20);
/// How often the liveness check runs.
const LIVENESS_CHECK_INTERVAL: Duration = Duration::from_secs(5);
/// How long a disconnected user stays in the room before others are told
/// they left. A reconnect inside this window is silent.
const LEAVE_GRACE: Duration = Duration::from_secs(5);
/// Close code for a connection replaced by a newer one of the same user.
/// Clients must not reconnect on it, or two tabs evict each other forever
/// (mirrored in packages/core/src/watchParty.ts).
const CLOSE_REPLACED: u16 = 4001;

/// Why a playback transition happened. Clients use it for notifications.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackCause {
    /// A user pressed play/pause/seek.
    #[default]
    User,
    /// A user's connection dropped, so the room paused.
    Disconnect,
    /// Everyone finished loading new media.
    Start,
    /// The last buffering user recovered.
    BufferingResolved,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum WsMessage {
    // ─── Playback (client → server request, server → all clients result) ───
    #[serde(rename = "play")]
    Play {
        position_ms: u64,
        #[serde(default)] user_id: i64,
        #[serde(default)] username: String,
        #[serde(default)] seq: u64,
        #[serde(default)] cause: PlaybackCause,
    },
    #[serde(rename = "pause")]
    Pause {
        position_ms: u64,
        #[serde(default)] user_id: i64,
        #[serde(default)] username: String,
        #[serde(default)] seq: u64,
        #[serde(default)] cause: PlaybackCause,
    },
    #[serde(rename = "seek")]
    Seek {
        position_ms: u64,
        #[serde(default)] user_id: i64,
        #[serde(default)] username: String,
        #[serde(default)] seq: u64,
        #[serde(default)] cause: PlaybackCause,
    },
    #[serde(rename = "media_change")]
    MediaChange {
        media_id: String,
        /// Id of the version (Plex `Media`) to play; absent means the first one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        media_version: Option<u64>,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        duration_ms: u64,
        /// Start offset (resume point) for the new media.
        #[serde(default)]
        position_ms: u64,
        #[serde(default)] user_id: i64,
        #[serde(default)] username: String,
        #[serde(default)] seq: u64,
    },

    // ─── State sync (server → client) ──────────────────────────────────────
    /// Full authoritative playback state. Sent every 500ms while playing and
    /// every 2s otherwise, so a client that missed a message self-corrects.
    #[serde(rename = "heartbeat")]
    Heartbeat {
        position_ms: u64,
        is_paused: bool,
        status: RoomStatus,
        media_id: String,
        /// Id of the version (Plex `Media`) to play; absent means the first one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        media_version: Option<u64>,
        seq: u64,
        buffering_user_ids: Vec<i64>,
        timestamp: u64,
    },
    #[serde(rename = "room_state")]
    RoomStateSnapshot {
        media_id: String,
        /// Id of the version (Plex `Media`) to play; absent means the first one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        media_version: Option<u64>,
        media_title: Option<String>,
        position_ms: u64,
        is_paused: bool,
        status: RoomStatus,
        seq: u64,
        buffering_user_ids: Vec<i64>,
        participants: Vec<ParticipantInfo>,
        episode_queue: Vec<String>,
    },
    #[serde(rename = "buffering_state")]
    BufferingState { user_ids: Vec<i64>, seq: u64 },

    // ─── Client → server ───────────────────────────────────────────────────
    /// Ask for an immediate heartbeat.
    #[serde(rename = "sync_request")]
    SyncRequest,
    #[serde(rename = "sync_ack")]
    SyncAck,
    #[serde(rename = "buffering")]
    Buffering { #[serde(default)] user_id: i64 },
    #[serde(rename = "buffering_end")]
    BufferingEnd { #[serde(default)] user_id: i64 },
    /// The client loaded `media_id` at the room's start position.
    #[serde(rename = "ready")]
    Ready {
        #[serde(default)] user_id: i64,
        #[serde(default)] media_id: String,
    },
    /// Keepalive that also reports the client's state, so a lost
    /// buffering/buffering_end/ready message is reconciled.
    #[serde(rename = "ping")]
    Ping {
        #[serde(default)] media_id: Option<String>,
        #[serde(default)] buffering: Option<bool>,
        #[serde(default)] loaded: Option<bool>,
    },
    #[serde(rename = "pong")]
    Pong,
    #[serde(rename = "next_episode")]
    NextEpisode,
    #[serde(rename = "queue_add")]
    QueueAdd { media_id: String },
    #[serde(rename = "queue_remove")]
    QueueRemove { index: usize },

    // ─── Room membership and misc ──────────────────────────────────────────
    #[serde(rename = "chat")]
    ChatMessage {
        from: String,
        #[serde(default)]
        user_id: i64,
        message: String,
    },
    #[serde(rename = "join")]
    Join {
        #[serde(default)]
        user_id: i64,
        #[serde(alias = "name", default)]
        username: String,
        #[serde(default)]
        thumb: String,
    },
    #[serde(rename = "leave")]
    Leave {
        #[serde(default)]
        user_id: i64,
        #[serde(alias = "name", default)]
        username: String,
    },
    #[serde(rename = "navigate")]
    Navigate { media_id: String, route: String },
    #[serde(rename = "kicked")]
    Kicked { reason: Option<String> },
    #[serde(rename = "room_closed")]
    RoomClosed,
    #[serde(rename = "error")]
    Error { message: String },
}

impl WsMessage {
    pub fn heartbeat(s: PlaybackSnapshot) -> Self {
        WsMessage::Heartbeat {
            position_ms: s.position_ms,
            is_paused: s.is_paused,
            status: s.status,
            media_id: s.media_id,
            media_version: s.media_version,
            seq: s.seq,
            buffering_user_ids: s.buffering_user_ids,
            timestamp: now_ms(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParticipantInfo {
    pub user_id: i64,
    pub username: String,
    pub thumb: String,
    pub is_host: bool,
}

#[derive(Clone, Copy)]
enum TransitionKind {
    Play,
    Pause,
    Seek,
}

async fn broadcast_transition(
    rooms: &RoomManager,
    room_id: &Uuid,
    kind: TransitionKind,
    t: Transition,
    user_id: i64,
    username: &str,
    cause: PlaybackCause,
) {
    let (position_ms, seq, username) = (t.position_ms, t.seq, username.to_string());
    let msg = match kind {
        TransitionKind::Play => WsMessage::Play { position_ms, user_id, username, seq, cause },
        TransitionKind::Pause => WsMessage::Pause { position_ms, user_id, username, seq, cause },
        TransitionKind::Seek => WsMessage::Seek { position_ms, user_id, username, seq, cause },
    };
    rooms.broadcast(room_id, &msg).await;
}

/// Everyone has loaded the new media: play, or pause where the room holds its
/// first start for the host to press play.
async fn broadcast_start(rooms: &RoomManager, room_id: &Uuid, t: Transition) {
    let kind = if rooms.is_paused(room_id) { TransitionKind::Pause } else { TransitionKind::Play };
    broadcast_transition(rooms, room_id, kind, t, 0, "", PlaybackCause::Start).await;
}

/// Broadcast a new buffering set, plus the resume if the last buffering user recovered.
pub async fn broadcast_buffering_change(rooms: &RoomManager, room_id: &Uuid, change: BufferingChange) {
    rooms.broadcast(room_id, &WsMessage::BufferingState {
        user_ids: change.user_ids,
        seq: change.seq,
    }).await;
    if let Some(t) = change.resumed {
        broadcast_transition(rooms, room_id, TransitionKind::Play, t, 0, "", PlaybackCause::BufferingResolved).await;
    }
}

/// The media a room switched to.
struct NewMedia {
    media_id: String,
    version: Option<u64>,
    title: Option<String>,
    duration_ms: u64,
}

async fn broadcast_media_change(
    rooms: &RoomManager,
    room_id: &Uuid,
    media: NewMedia,
    t: Transition,
    user_id: i64,
    username: &str,
) {
    rooms.broadcast(room_id, &WsMessage::MediaChange {
        media_id: media.media_id.clone(),
        media_version: media.version,
        title: media.title,
        duration_ms: media.duration_ms,
        position_ms: t.position_ms,
        user_id,
        username: username.to_string(),
        seq: t.seq,
    }).await;
    rooms.broadcast(room_id, &WsMessage::Navigate {
        route: match media.version {
            Some(v) => format!("/player/{}?v={v}", media.media_id),
            None => format!("/player/{}", media.media_id),
        },
        media_id: media.media_id,
    }).await;
}

/// The room's full state as a message, or None if the room is gone.
fn room_state_message(rooms: &RoomManager, room_id: &Uuid) -> Option<WsMessage> {
    let room = rooms.get_room(room_id)?;
    let s = room.snapshot(now_ms());
    Some(WsMessage::RoomStateSnapshot {
        media_id: s.media_id,
        media_version: s.media_version,
        media_title: room.media_title.clone(),
        position_ms: s.position_ms,
        is_paused: s.is_paused,
        status: s.status,
        seq: s.seq,
        buffering_user_ids: s.buffering_user_ids,
        participants: room.participants.iter().map(|p| ParticipantInfo {
            user_id: p.user_id,
            username: p.username.clone(),
            thumb: p.thumb.clone(),
            is_host: p.user_id == room.host_user_id,
        }).collect(),
        episode_queue: room.episode_queue,
    })
}

/// Tell everyone the queue changed. There is no message for the queue alone,
/// so this sends the room state.
async fn broadcast_queue(rooms: &RoomManager, room_id: &Uuid) {
    if let Some(msg) = room_state_message(rooms, room_id) {
        rooms.broadcast(room_id, &msg).await;
    }
}

pub async fn ws_handler(
    req: HttpRequest,
    stream: web::Payload,
    rooms: web::Data<RoomManager>,
    plex: web::Data<PlexClient>,
    room_id: Uuid,
) -> std::result::Result<HttpResponse, actix_web::Error> {
    // Authenticate from cookie
    let (user_id, token) = PlexClient::user_from_request(&req)
        .ok_or_else(|| actix_web::error::ErrorUnauthorized("Not signed in"))?;

    // Verify room exists
    if rooms.get_room(&room_id).is_none() {
        return Err(actix_web::error::ErrorNotFound("Room not found"));
    }

    // Check access permission
    if !rooms.can_user_join(&room_id, user_id) {
        return Err(actix_web::error::ErrorForbidden("You are not allowed to join this room"));
    }

    // Reuse the stored profile on reconnect; only new members hit plex.tv.
    let user_info = match rooms.find_participant(&room_id, user_id) {
        Some(p) => PlexUserInfo { user_id, username: p.username, thumb: p.thumb },
        None => plex.fetch_user_info(&token).await
            .unwrap_or_else(|_| PlexUserInfo {
                user_id,
                username: format!("User {}", user_id),
                thumb: String::new(),
            }),
    };

    // Perform WS upgrade
    let (resp, session, msg_stream) = actix_ws::handle(&req, stream)?;

    // Register this connection. If the user already had one (a reconnect
    // that beat the old socket's close), close the old socket. Its cleanup
    // will see it is no longer current and do nothing. The room may have closed
    // (or the user been kicked) while their profile was fetched.
    let (conn_id, replaced) = rooms.connect(&room_id, user_id)
        .ok_or_else(|| actix_web::error::ErrorNotFound("Room not found"))?;
    rooms.attach_session(conn_id, session.clone());
    if let Some(old) = replaced.and_then(|cid| rooms.detach_session(&cid)) {
        let _ = old.close(Some(CloseReason {
            code: CloseCode::Other(CLOSE_REPLACED),
            description: Some("Connected from somewhere else".to_string()),
        })).await;
    }

    // A reconnect inside the grace period cancels the pending leave.
    rooms.cancel_pending_leave(&room_id, user_id);

    // The host is auto-synced (they are the authority); non-hosts must send
    // a SyncAck after receiving and applying the room state snapshot.
    if rooms.is_host(&room_id, user_id) {
        rooms.mark_synced(&room_id, user_id);
    }

    let newly_joined = rooms.add_participant(&room_id, Participant {
        user_id,
        username: user_info.username.clone(),
        thumb: user_info.thumb.clone(),
        joined_at: chrono::Utc::now(),
    });

    if newly_joined {
        rooms.broadcast_except(&room_id, &WsMessage::Join {
            user_id,
            username: user_info.username.clone(),
            thumb: user_info.thumb.clone(),
        }, user_id).await;
    }

    // Send the room state snapshot to the joining client.
    if let Some(snapshot) = room_state_message(&rooms, &room_id) {
        rooms.send_to_user(&room_id, user_id, &snapshot).await;
    }

    let rooms = rooms.into_inner();
    let users = req.app_data::<web::Data<Users>>().cloned();
    actix_web::rt::spawn(async move {
        handle_ws_messages(rooms, users, room_id, conn_id, user_info, session, msg_stream).await;
    });

    Ok(resp)
}

async fn handle_ws_messages(
    rooms: Arc<RoomManager>,
    users: Option<web::Data<Users>>,
    room_id: Uuid,
    conn_id: Uuid,
    user_info: PlexUserInfo,
    mut session: actix_ws::Session,
    mut msg_stream: actix_ws::MessageStream,
) {
    let user_id = user_info.user_id;
    let mut last_seen = Instant::now();
    let mut liveness = tokio::time::interval(LIVENESS_CHECK_INTERVAL);

    loop {
        tokio::select! {
            msg = msg_stream.next() => {
                let Some(Ok(msg)) = msg else { break };
                // Replaced, kicked or the room closed: this connection has no
                // say any more. Whoever ended it closes it; if the client
                // doesn't go along, the timeout below does.
                if !matches!(msg, Message::Close(_)) && !rooms.is_current(&room_id, user_id, conn_id) {
                    continue;
                }
                last_seen = Instant::now();
                match msg {
                    Message::Text(text) => {
                        if let Ok(ws_msg) = serde_json::from_str::<WsMessage>(&text) {
                            handle_client_message(&rooms, room_id, user_id, &user_info.username, ws_msg).await;
                        }
                    }
                    Message::Ping(bytes) => {
                        if session.pong(&bytes).await.is_err() {
                            break;
                        }
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
            _ = liveness.tick() => {
                if last_seen.elapsed() > CLIENT_TIMEOUT {
                    log::debug!("watch party: closing silent connection for user {user_id} in room {room_id}");
                    break;
                }
                // The session guard only sees new requests, so check here
                // whether the account was disabled since (cached by Users).
                if let Some(users) = &users
                    && users.access(user_id).await.is_ok_and(|a| a.disabled) {
                        break;
                    }
            }
        }
    }

    let _ = session.close(None).await;
    rooms.detach_session(&conn_id);

    // A newer connection replaced this one, or the user was kicked or the
    // room closed: nothing else to clean up.
    if !rooms.unregister_presence(&room_id, user_id, conn_id) {
        return;
    }

    // Pause the room so remaining members don't continue without this user.
    let outcome = rooms.handle_disconnect(&room_id, user_id);
    if let Some(t) = outcome.paused {
        broadcast_transition(&rooms, &room_id, TransitionKind::Pause, t, user_id, &user_info.username, PlaybackCause::Disconnect).await;
    }
    if let Some(change) = outcome.buffering {
        broadcast_buffering_change(&rooms, &room_id, change).await;
    }
    if let Some(t) = outcome.started {
        broadcast_start(&rooms, &room_id, t).await;
    }

    // Only announce the leave if they don't come back within the grace period.
    let token = rooms.schedule_leave(&room_id, user_id);
    tokio::time::sleep(LEAVE_GRACE).await;
    if rooms.take_pending_leave(&room_id, user_id, token) {
        let username = rooms.remove_participant(&room_id, user_id)
            .unwrap_or(user_info.username);
        rooms.broadcast(&room_id, &WsMessage::Leave { user_id, username }).await;
    }
}

async fn handle_client_message(
    rooms: &RoomManager,
    room_id: Uuid,
    user_id: i64,
    username: &str,
    msg: WsMessage,
) {
    let room_id = &room_id;
    let synced = || rooms.is_synced(room_id, user_id);

    match msg {
        WsMessage::Play { position_ms, .. } if synced() => {
            if let Some(t) = rooms.user_play(room_id, position_ms) {
                broadcast_transition(rooms, room_id, TransitionKind::Play, t, user_id, username, PlaybackCause::User).await;
            }
        }
        WsMessage::Pause { position_ms, .. } if synced() => {
            if let Some(t) = rooms.user_pause(room_id, position_ms) {
                broadcast_transition(rooms, room_id, TransitionKind::Pause, t, user_id, username, PlaybackCause::User).await;
            }
        }
        WsMessage::Seek { position_ms, .. } if synced() => {
            if let Some(t) = rooms.user_seek(room_id, position_ms) {
                broadcast_transition(rooms, room_id, TransitionKind::Seek, t, user_id, username, PlaybackCause::User).await;
            }
        }
        WsMessage::MediaChange { media_id, media_version: version, title, duration_ms, position_ms, .. } if synced() => {
            if let Some(t) = rooms.change_media(room_id, media_id.clone(), version, title.clone(), duration_ms, position_ms) {
                let media = NewMedia { media_id, version, title, duration_ms };
                broadcast_media_change(rooms, room_id, media, t, user_id, username).await;
            }
        }
        WsMessage::NextEpisode if rooms.is_host(room_id, user_id) => {
            if let Some((media_id, t)) = rooms.next_in_queue(room_id) {
                let media = NewMedia { media_id, version: None, title: None, duration_ms: 0 };
                broadcast_media_change(rooms, room_id, media, t, user_id, username).await;
                broadcast_queue(rooms, room_id).await;
            }
        }
        WsMessage::Navigate { media_id, .. } if rooms.is_host(room_id, user_id) => {
            rooms.broadcast(room_id, &WsMessage::Navigate {
                route: format!("/player/{}", media_id),
                media_id,
            }).await;
        }
        WsMessage::SyncRequest => {
            if let Some(s) = rooms.snapshot(room_id) {
                rooms.send_to_user(room_id, user_id, &WsMessage::heartbeat(s)).await;
            }
        }
        WsMessage::SyncAck => rooms.mark_synced(room_id, user_id),
        WsMessage::Buffering { .. } if synced() => {
            if let Some(change) = rooms.set_buffering(room_id, user_id, true) {
                broadcast_buffering_change(rooms, room_id, change).await;
            }
        }
        // Always allow clearing buffering, even before sync completes.
        WsMessage::BufferingEnd { .. } => {
            if let Some(change) = rooms.set_buffering(room_id, user_id, false) {
                broadcast_buffering_change(rooms, room_id, change).await;
            }
        }
        WsMessage::Ready { media_id, .. } => {
            if let Some(t) = rooms.mark_ready(room_id, user_id, &media_id) {
                broadcast_start(rooms, room_id, t).await;
            }
        }
        WsMessage::Ping { media_id, buffering, loaded } => {
            rooms.send_to_user(room_id, user_id, &WsMessage::Pong).await;
            reconcile_client_status(rooms, room_id, user_id, media_id, buffering, loaded).await;
        }
        WsMessage::QueueAdd { media_id } => {
            if rooms.add_to_queue(room_id, media_id) {
                broadcast_queue(rooms, room_id).await;
            }
        }
        WsMessage::QueueRemove { index } => {
            if rooms.remove_from_queue(room_id, index) {
                broadcast_queue(rooms, room_id).await;
            }
        }
        WsMessage::ChatMessage { message, .. } => {
            rooms.broadcast(room_id, &WsMessage::ChatMessage {
                from: username.to_string(),
                user_id,
                message,
            }).await;
        }
        // Server-only messages, or messages from unsynced users / non-hosts.
        _ => {}
    }
}

/// Apply the state a client reports in its keepalive ping, in case its
/// buffering/buffering_end/ready message was lost.
async fn reconcile_client_status(
    rooms: &RoomManager,
    room_id: &Uuid,
    user_id: i64,
    media_id: Option<String>,
    buffering: Option<bool>,
    loaded: Option<bool>,
) {
    let Some(media_id) = media_id else { return };
    let Some(room) = rooms.get_room(room_id) else { return };
    if room.media_id != media_id {
        return;
    }

    if let Some(buffering) = buffering
        && room.buffering_users.contains(&user_id) != buffering
        && (!buffering || rooms.is_synced(room_id, user_id))
        && let Some(change) = rooms.set_buffering(room_id, user_id, buffering)
    {
        broadcast_buffering_change(rooms, room_id, change).await;
    }

    if loaded == Some(true)
        && room.status == RoomStatus::Loading
        && let Some(t) = rooms.mark_ready(room_id, user_id, &media_id)
    {
        broadcast_start(rooms, room_id, t).await;
    }
}
