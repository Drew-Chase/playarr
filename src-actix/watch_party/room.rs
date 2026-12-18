use std::collections::{HashMap, HashSet};
use actix_ws::Session;
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::websocket::WsMessage;

/// Heartbeat cadence while the room is playing.
pub const HEARTBEAT_WATCHING_MS: u64 = 500;
/// Heartbeat cadence while the room is paused, loading, or buffering. Heartbeats
/// carry the full playback state, so this bounds how long a client can stay out
/// of sync after a lost message.
pub const HEARTBEAT_IDLE_MS: u64 = 2_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum RoomAccessMode {
    Everyone,
    InviteOnly,
    ByUser,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum RoomStatus {
    /// No media has been started yet.
    Idle,
    /// New media was selected; waiting for every connected client to report
    /// that it has loaded the start position before playback begins.
    Loading,
    Watching,
    Paused,
    /// The room wants to play but at least one user is buffering.
    Buffering,
}

#[derive(Debug, Clone, Serialize)]
pub struct Participant {
    pub user_id: i64,
    pub username: String,
    pub thumb: String,
    pub joined_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RoomState {
    pub id: Uuid,
    pub name: Option<String>,
    pub host_user_id: i64,
    pub host_username: String,
    pub media_id: String,
    /// Id of the version (Plex `Media`) everyone plays; None is the first one.
    pub media_version: Option<u64>,
    pub media_title: Option<String>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub status: RoomStatus,
    pub access_mode: RoomAccessMode,
    pub invite_code: Option<String>,
    pub allowed_user_ids: Vec<i64>,
    pub participants: Vec<Participant>,
    pub episode_queue: Vec<String>,
    pub ready_users: HashSet<i64>,
    pub buffering_users: HashSet<i64>,
    pub last_update_ms: u64,
    /// Version of the playback state. Bumped on every authoritative change so
    /// clients can discard messages that arrive out of order.
    pub seq: u64,
    #[serde(skip)]
    pub last_heartbeat_ms: u64,
    /// The first media starts paused once everyone has loaded it, for the host
    /// to press play (a party started from a title's page). Cleared then.
    #[serde(skip)]
    pub hold_first_start: bool,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

impl RoomState {
    /// Current playback position, accounting for time elapsed while playing.
    pub fn current_position_ms(&self, now_ms: u64) -> u64 {
        if self.status == RoomStatus::Watching {
            self.position_ms + now_ms.saturating_sub(self.last_update_ms)
        } else {
            self.position_ms
        }
    }

    fn snapshot_position(&mut self, now_ms: u64) {
        self.position_ms = self.current_position_ms(now_ms);
        self.last_update_ms = now_ms;
    }

    fn sorted_buffering(&self) -> Vec<i64> {
        let mut ids: Vec<i64> = self.buffering_users.iter().copied().collect();
        ids.sort_unstable();
        ids
    }

    pub fn snapshot(&self, now_ms: u64) -> PlaybackSnapshot {
        PlaybackSnapshot {
            media_id: self.media_id.clone(),
            media_version: self.media_version,
            position_ms: self.current_position_ms(now_ms),
            is_paused: self.status != RoomStatus::Watching,
            status: self.status.clone(),
            seq: self.seq,
            buffering_user_ids: self.sorted_buffering(),
        }
    }
}

/// Full authoritative playback state, sent in heartbeats and snapshots.
#[derive(Debug, Clone, PartialEq)]
pub struct PlaybackSnapshot {
    pub media_id: String,
    pub media_version: Option<u64>,
    pub position_ms: u64,
    pub is_paused: bool,
    pub status: RoomStatus,
    pub seq: u64,
    pub buffering_user_ids: Vec<i64>,
}

/// Result of a playback transition that must be broadcast to the room.
#[derive(Debug, Clone, PartialEq)]
pub struct Transition {
    pub position_ms: u64,
    pub seq: u64,
}

/// Result of a buffering-state change.
#[derive(Debug, Clone, PartialEq)]
pub struct BufferingChange {
    pub user_ids: Vec<i64>,
    pub seq: u64,
    /// Set when the last buffering user recovered and the room resumed playing.
    pub resumed: Option<Transition>,
}

/// Result of a user's connection dropping.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct DisconnectOutcome {
    /// The room was playing (or waiting to play) and has been paused.
    pub paused: Option<Transition>,
    /// The user was buffering; this is the new buffering set.
    pub buffering: Option<BufferingChange>,
    /// The user was the last one the load barrier was waiting for.
    pub started: Option<Transition>,
}

pub struct RoomManager {
    pub rooms: DashMap<Uuid, RoomState>,
    /// room → user → id of that user's current connection.
    presence: DashMap<Uuid, HashMap<i64, Uuid>>,
    /// connection id → WebSocket session.
    sessions: DashMap<Uuid, Session>,
    /// Tracks which users have completed their initial sync after joining.
    /// Users not in this set are blocked from sending state-changing messages.
    synced_users: DashMap<Uuid, HashSet<i64>>,
    /// (room, user) → token of the pending leave. A reconnect within the grace
    /// period removes the entry, cancelling the leave.
    pending_leaves: DashMap<(Uuid, i64), Uuid>,
    invite_codes: DashMap<String, Uuid>,
}

fn generate_invite_code() -> String {
    Uuid::new_v4().simple().to_string()[..8].to_uppercase()
}

pub fn now_ms() -> u64 {
    chrono::Utc::now().timestamp_millis() as u64
}

impl Default for RoomManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RoomManager {
    pub fn new() -> Self {
        Self {
            rooms: DashMap::new(),
            presence: DashMap::new(),
            sessions: DashMap::new(),
            synced_users: DashMap::new(),
            pending_leaves: DashMap::new(),
            invite_codes: DashMap::new(),
        }
    }

    pub fn create_room(
        &self,
        name: Option<String>,
        host_user_id: i64,
        host_username: String,
        host_thumb: String,
        access_mode: RoomAccessMode,
        allowed_user_ids: Vec<i64>,
    ) -> RoomState {
        let id = Uuid::new_v4();
        let invite_code = if access_mode == RoomAccessMode::InviteOnly {
            let code = generate_invite_code();
            self.invite_codes.insert(code.clone(), id);
            Some(code)
        } else {
            None
        };

        let host = Participant {
            user_id: host_user_id,
            username: host_username.clone(),
            thumb: host_thumb,
            joined_at: chrono::Utc::now(),
        };

        let room = RoomState {
            id,
            name,
            host_user_id,
            host_username,
            media_id: String::new(),
            media_version: None,
            media_title: None,
            position_ms: 0,
            duration_ms: 0,
            status: RoomStatus::Idle,
            access_mode,
            invite_code,
            allowed_user_ids,
            participants: vec![host],
            episode_queue: Vec::new(),
            ready_users: HashSet::new(),
            buffering_users: HashSet::new(),
            last_update_ms: now_ms(),
            seq: 0,
            last_heartbeat_ms: 0,
            hold_first_start: false,
            created_at: chrono::Utc::now(),
        };

        self.rooms.insert(id, room.clone());
        self.presence.insert(id, HashMap::new());
        room
    }

    /// Hold the room's first start paused (see `RoomState::hold_first_start`).
    pub fn hold_first_start(&self, id: &Uuid) {
        if let Some(mut room) = self.rooms.get_mut(id) {
            room.hold_first_start = true;
        }
    }

    /// Whether the room is paused, as it is after a held first start.
    pub fn is_paused(&self, id: &Uuid) -> bool {
        self.rooms.get(id).is_some_and(|room| room.status == RoomStatus::Paused)
    }

    pub fn get_room(&self, id: &Uuid) -> Option<RoomState> {
        self.rooms.get(id).map(|r| r.clone())
    }

    pub fn snapshot(&self, id: &Uuid) -> Option<PlaybackSnapshot> {
        self.rooms.get(id).map(|r| r.snapshot(now_ms()))
    }

    pub fn room_id_by_invite_code(&self, code: &str) -> Option<Uuid> {
        self.invite_codes.get(code).map(|r| *r)
    }

    pub fn can_user_join(&self, room_id: &Uuid, user_id: i64) -> bool {
        let Some(room) = self.rooms.get(room_id) else {
            return false;
        };

        if room.host_user_id == user_id {
            return true;
        }

        match &room.access_mode {
            RoomAccessMode::Everyone => true,
            RoomAccessMode::InviteOnly => {
                room.participants.iter().any(|p| p.user_id == user_id)
                    || room.allowed_user_ids.contains(&user_id)
            }
            RoomAccessMode::ByUser => {
                room.allowed_user_ids.contains(&user_id)
            }
        }
    }

    /// Grant a user access (used when they join via invite code).
    pub fn grant_access(&self, room_id: &Uuid, user_id: i64) {
        if let Some(mut room) = self.rooms.get_mut(room_id)
            && !room.allowed_user_ids.contains(&user_id) {
                room.allowed_user_ids.push(user_id);
            }
    }

    pub fn is_host(&self, room_id: &Uuid, user_id: i64) -> bool {
        self.rooms.get(room_id)
            .map(|r| r.host_user_id == user_id)
            .unwrap_or(false)
    }

    /// Returns true if the user has completed initial sync (sent a SyncAck).
    /// Unsynced users are blocked from sending state-changing messages.
    pub fn is_synced(&self, room_id: &Uuid, user_id: i64) -> bool {
        self.synced_users
            .get(room_id)
            .map(|users| users.contains(&user_id))
            .unwrap_or(false)
    }

    /// Mark a user as synced after they acknowledge receiving the room state.
    pub fn mark_synced(&self, room_id: &Uuid, user_id: i64) {
        self.synced_users
            .entry(*room_id)
            .or_default()
            .insert(user_id);
    }

    // ─── Connections ────────────────────────────────────────────────────────

    /// Record a new connection for a user. Returns the new connection id and
    /// the id of the connection it replaced (if the user was already
    /// connected, e.g. a reconnect before the old socket was detected dead).
    /// The user starts unsynced and must send a SyncAck.
    pub fn register_presence(&self, room_id: &Uuid, user_id: i64) -> (Uuid, Option<Uuid>) {
        let conn_id = Uuid::new_v4();
        let replaced = self.presence
            .entry(*room_id)
            .or_default()
            .insert(user_id, conn_id);
        if let Some(mut users) = self.synced_users.get_mut(room_id) {
            users.remove(&user_id);
        }
        (conn_id, replaced)
    }

    /// Remove a connection, but only if it is still the user's current one.
    /// Returns false for stale connections that were already replaced or
    /// removed (kick, room close), so their cleanup must be skipped.
    pub fn unregister_presence(&self, room_id: &Uuid, user_id: i64, conn_id: Uuid) -> bool {
        let removed = match self.presence.get_mut(room_id) {
            Some(mut users) if users.get(&user_id) == Some(&conn_id) => {
                users.remove(&user_id);
                true
            }
            _ => false,
        };
        if removed && let Some(mut users) = self.synced_users.get_mut(room_id) {
            users.remove(&user_id);
        }
        removed
    }

    pub fn is_connected(&self, room_id: &Uuid, user_id: i64) -> bool {
        self.presence
            .get(room_id)
            .is_some_and(|users| users.contains_key(&user_id))
    }

    fn connected_users(&self, room_id: &Uuid) -> HashSet<i64> {
        self.presence
            .get(room_id)
            .map(|users| users.keys().copied().collect())
            .unwrap_or_default()
    }

    pub fn attach_session(&self, conn_id: Uuid, session: Session) {
        self.sessions.insert(conn_id, session);
    }

    pub fn detach_session(&self, conn_id: &Uuid) -> Option<Session> {
        self.sessions.remove(conn_id).map(|(_, s)| s)
    }

    fn sessions_for(&self, room_id: &Uuid, exclude_user_id: Option<i64>) -> Vec<Session> {
        let conn_ids: Vec<Uuid> = self.presence
            .get(room_id)
            .map(|users| users.iter()
                .filter(|(uid, _)| Some(**uid) != exclude_user_id)
                .map(|(_, cid)| *cid)
                .collect())
            .unwrap_or_default();
        conn_ids.iter()
            .filter_map(|cid| self.sessions.get(cid).map(|s| s.clone()))
            .collect()
    }

    // ─── Participants ───────────────────────────────────────────────────────

    pub fn find_participant(&self, room_id: &Uuid, user_id: i64) -> Option<Participant> {
        self.rooms.get(room_id)
            .and_then(|r| r.participants.iter().find(|p| p.user_id == user_id).cloned())
    }

    /// Returns true if the participant was newly added (not already present).
    pub fn add_participant(&self, room_id: &Uuid, participant: Participant) -> bool {
        if let Some(mut room) = self.rooms.get_mut(room_id)
            && !room.participants.iter().any(|p| p.user_id == participant.user_id) {
                room.participants.push(participant);
                return true;
            }
        false
    }

    /// Remove a participant. Deletes the room when nobody is left.
    /// Returns the removed participant's username.
    pub fn remove_participant(&self, room_id: &Uuid, user_id: i64) -> Option<String> {
        let mut room = self.rooms.get_mut(room_id)?;
        let username = room.participants.iter()
            .find(|p| p.user_id == user_id)
            .map(|p| p.username.clone());
        room.participants.retain(|p| p.user_id != user_id);
        room.buffering_users.remove(&user_id);
        room.ready_users.remove(&user_id);
        if room.participants.is_empty() {
            let invite_code = room.invite_code.clone();
            drop(room);
            self.delete_room(room_id, invite_code);
        }
        username
    }

    fn delete_room(&self, room_id: &Uuid, invite_code: Option<String>) {
        self.rooms.remove(room_id);
        if let Some((_, users)) = self.presence.remove(room_id) {
            for conn_id in users.values() {
                self.sessions.remove(conn_id);
            }
        }
        self.synced_users.remove(room_id);
        self.pending_leaves.retain(|(rid, _), _| rid != room_id);
        if let Some(code) = invite_code {
            self.invite_codes.remove(&code);
        }
    }

    /// Schedule a leave for a disconnected user. Returns a token the grace
    /// task must pass to `take_pending_leave`.
    pub fn schedule_leave(&self, room_id: &Uuid, user_id: i64) -> Uuid {
        let token = Uuid::new_v4();
        self.pending_leaves.insert((*room_id, user_id), token);
        token
    }

    /// Cancel a pending leave (the user reconnected). Returns true if one existed.
    pub fn cancel_pending_leave(&self, room_id: &Uuid, user_id: i64) -> bool {
        self.pending_leaves.remove(&(*room_id, user_id)).is_some()
    }

    /// Claim a pending leave when its grace period expires. Returns false if
    /// the user reconnected or a newer disconnect replaced the token.
    pub fn take_pending_leave(&self, room_id: &Uuid, user_id: i64, token: Uuid) -> bool {
        self.pending_leaves
            .remove_if(&(*room_id, user_id), |_, t| *t == token)
            .is_some()
            && !self.is_connected(room_id, user_id)
    }

    // ─── Playback transitions ───────────────────────────────────────────────

    /// A user pressed play. Starts playback immediately unless someone is
    /// buffering, in which case the room waits (status Buffering) and resumes
    /// once everyone has recovered. Play during Loading force-starts.
    pub fn user_play(&self, room_id: &Uuid, position_ms: u64) -> Option<Transition> {
        let mut room = self.rooms.get_mut(room_id)?;
        let now = now_ms();
        room.position_ms = position_ms;
        room.last_update_ms = now;
        room.ready_users.clear();
        // Someone pressed play: the first start isn't waiting for the host any more
        room.hold_first_start = false;
        room.status = if room.buffering_users.is_empty() {
            RoomStatus::Watching
        } else {
            RoomStatus::Buffering
        };
        room.seq += 1;
        Some(Transition { position_ms, seq: room.seq })
    }

    pub fn user_pause(&self, room_id: &Uuid, position_ms: u64) -> Option<Transition> {
        let mut room = self.rooms.get_mut(room_id)?;
        room.position_ms = position_ms;
        room.last_update_ms = now_ms();
        room.status = RoomStatus::Paused;
        room.hold_first_start = false;
        room.seq += 1;
        Some(Transition { position_ms, seq: room.seq })
    }

    pub fn user_seek(&self, room_id: &Uuid, position_ms: u64) -> Option<Transition> {
        let mut room = self.rooms.get_mut(room_id)?;
        room.position_ms = position_ms;
        room.last_update_ms = now_ms();
        room.seq += 1;
        Some(Transition { position_ms, seq: room.seq })
    }

    /// Switch the room to new media. The room enters Loading at `start_ms`
    /// and starts once every connected client reports ready.
    /// Returns None if the media and its version are unchanged (prevents
    /// duplicate resets).
    pub fn change_media(
        &self,
        room_id: &Uuid,
        media_id: String,
        version: Option<u64>,
        title: Option<String>,
        duration_ms: u64,
        start_ms: u64,
    ) -> Option<Transition> {
        let mut room = self.rooms.get_mut(room_id)?;
        if room.media_id == media_id && room.media_version == version {
            return None;
        }
        room.media_id = media_id;
        room.media_version = version;
        room.media_title = title;
        room.duration_ms = duration_ms;
        Some(Self::enter_loading(&mut room, start_ms))
    }

    fn enter_loading(room: &mut RoomState, start_ms: u64) -> Transition {
        room.position_ms = start_ms;
        room.status = RoomStatus::Loading;
        room.ready_users.clear();
        room.buffering_users.clear();
        room.last_update_ms = now_ms();
        room.seq += 1;
        Transition { position_ms: start_ms, seq: room.seq }
    }

    pub fn next_in_queue(&self, room_id: &Uuid) -> Option<(String, Transition)> {
        let mut room = self.rooms.get_mut(room_id)?;
        if room.episode_queue.is_empty() {
            return None;
        }
        let next = room.episode_queue.remove(0);
        room.media_id = next.clone();
        room.media_version = None;
        room.media_title = None;
        room.duration_ms = 0;
        let transition = Self::enter_loading(&mut room, 0);
        Some((next, transition))
    }

    /// A client finished loading `media_id`. When every connected user is
    /// ready, the room starts playing and the start transition is returned.
    pub fn mark_ready(&self, room_id: &Uuid, user_id: i64, media_id: &str) -> Option<Transition> {
        let connected = self.connected_users(room_id);
        let mut room = self.rooms.get_mut(room_id)?;
        if room.status != RoomStatus::Loading || room.media_id != media_id {
            return None;
        }
        room.ready_users.insert(user_id);
        Self::try_start(&mut room, &connected)
    }

    fn try_start(room: &mut RoomState, connected: &HashSet<i64>) -> Option<Transition> {
        if room.status != RoomStatus::Loading
            || connected.is_empty()
            || !connected.iter().all(|uid| room.ready_users.contains(uid))
        {
            return None;
        }
        room.ready_users.clear();
        room.last_update_ms = now_ms();
        room.status = if std::mem::take(&mut room.hold_first_start) {
            RoomStatus::Paused
        } else if room.buffering_users.is_empty() {
            RoomStatus::Watching
        } else {
            RoomStatus::Buffering
        };
        room.seq += 1;
        Some(Transition { position_ms: room.position_ms, seq: room.seq })
    }

    /// Set a user's buffering state. Returns None when nothing changed.
    pub fn set_buffering(&self, room_id: &Uuid, user_id: i64, buffering: bool) -> Option<BufferingChange> {
        let mut room = self.rooms.get_mut(room_id)?;
        let now = now_ms();
        let changed = if buffering {
            room.buffering_users.insert(user_id)
        } else {
            room.buffering_users.remove(&user_id)
        };
        if !changed {
            return None;
        }

        let mut resumed = None;
        if buffering && room.status == RoomStatus::Watching {
            room.snapshot_position(now);
            room.status = RoomStatus::Buffering;
        } else if !buffering && room.buffering_users.is_empty() && room.status == RoomStatus::Buffering {
            room.last_update_ms = now;
            room.status = RoomStatus::Watching;
            resumed = Some(Transition { position_ms: room.position_ms, seq: room.seq + 1 });
        }
        room.seq += 1;
        Some(BufferingChange {
            user_ids: room.sorted_buffering(),
            seq: room.seq,
            resumed,
        })
    }

    /// Handle a user's (current) connection dropping: pause the room if it
    /// was playing, drop them from the buffering set, and re-check the load
    /// barrier. Must be called after `unregister_presence` returned true.
    pub fn handle_disconnect(&self, room_id: &Uuid, user_id: i64) -> DisconnectOutcome {
        let connected = self.connected_users(room_id);
        let Some(mut room) = self.rooms.get_mut(room_id) else {
            return DisconnectOutcome::default();
        };
        let now = now_ms();
        let mut outcome = DisconnectOutcome::default();

        if matches!(room.status, RoomStatus::Watching | RoomStatus::Buffering) {
            room.snapshot_position(now);
            room.status = RoomStatus::Paused;
            room.seq += 1;
            outcome.paused = Some(Transition { position_ms: room.position_ms, seq: room.seq });
        }

        if room.buffering_users.remove(&user_id) {
            room.seq += 1;
            outcome.buffering = Some(BufferingChange {
                user_ids: room.sorted_buffering(),
                seq: room.seq,
                resumed: None,
            });
        }

        room.ready_users.remove(&user_id);
        outcome.started = Self::try_start(&mut room, &connected);
        outcome
    }

    pub fn add_to_queue(&self, room_id: &Uuid, media_id: String) {
        if let Some(mut room) = self.rooms.get_mut(room_id) {
            room.episode_queue.push(media_id);
        }
    }

    pub fn remove_from_queue(&self, room_id: &Uuid, index: usize) {
        if let Some(mut room) = self.rooms.get_mut(room_id)
            && index < room.episode_queue.len() {
                room.episode_queue.remove(index);
            }
    }

    /// List rooms visible to a given user, each at its position now (a playing
    /// room's `position_ms` is otherwise where it last played or seeked from).
    pub fn list_rooms_for_user(&self, user_id: i64) -> Vec<RoomState> {
        let now = now_ms();
        self.rooms.iter().filter_map(|entry| {
            let room = entry.value();
            let visible = room.host_user_id == user_id
                || room.access_mode == RoomAccessMode::Everyone
                || (room.access_mode == RoomAccessMode::InviteOnly
                    && (room.participants.iter().any(|p| p.user_id == user_id)
                        || room.allowed_user_ids.contains(&user_id)))
                || (room.access_mode == RoomAccessMode::ByUser
                    && room.allowed_user_ids.contains(&user_id));
            visible.then(|| {
                let mut room = room.clone();
                room.snapshot_position(now);
                room
            })
        }).collect()
    }

    /// Called frequently by the heartbeat task. Returns snapshots for rooms
    /// with connected users whose heartbeat is due: every
    /// `HEARTBEAT_WATCHING_MS` while playing, every `HEARTBEAT_IDLE_MS`
    /// otherwise. Also folds elapsed time into position_ms to prevent drift.
    pub fn heartbeat_tick(&self, now: u64) -> Vec<(Uuid, PlaybackSnapshot)> {
        let active: HashSet<Uuid> = self.presence
            .iter()
            .filter(|e| !e.value().is_empty())
            .map(|e| *e.key())
            .collect();

        let mut results = Vec::new();
        for room_id in active {
            let Some(mut room) = self.rooms.get_mut(&room_id) else { continue };
            let interval = if room.status == RoomStatus::Watching {
                HEARTBEAT_WATCHING_MS
            } else {
                HEARTBEAT_IDLE_MS
            };
            // Small tolerance so a 500ms ticker doesn't skip every other beat.
            if now.saturating_sub(room.last_heartbeat_ms) + 50 < interval {
                continue;
            }
            room.last_heartbeat_ms = now;
            if room.status == RoomStatus::Watching {
                room.snapshot_position(now);
            }
            results.push((room_id, room.snapshot(now)));
        }
        results
    }

    // ─── Sending ────────────────────────────────────────────────────────────

    /// Broadcast a message to ALL connected sessions in a room.
    pub async fn broadcast(&self, room_id: &Uuid, msg: &WsMessage) {
        self.send_to(room_id, msg, None).await;
    }

    /// Broadcast to all EXCEPT the specified user.
    pub async fn broadcast_except(&self, room_id: &Uuid, msg: &WsMessage, exclude_user_id: i64) {
        self.send_to(room_id, msg, Some(exclude_user_id)).await;
    }

    async fn send_to(&self, room_id: &Uuid, msg: &WsMessage, exclude_user_id: Option<i64>) {
        let Ok(json) = serde_json::to_string(msg) else { return };
        // Send failures mean the socket is closing; its own message loop
        // notices and runs the disconnect cleanup.
        for mut session in self.sessions_for(room_id, exclude_user_id) {
            let _ = session.text(json.clone()).await;
        }
    }

    /// Send a message to a single user in a room.
    pub async fn send_to_user(&self, room_id: &Uuid, user_id: i64, msg: &WsMessage) {
        let Ok(json) = serde_json::to_string(msg) else { return };
        let session = self.presence
            .get(room_id)
            .and_then(|users| users.get(&user_id).copied())
            .and_then(|cid| self.sessions.get(&cid).map(|s| s.clone()));
        if let Some(mut session) = session {
            let _ = session.text(json).await;
        }
    }

    /// Host closes room: broadcast close message, close all sessions, delete room.
    pub async fn close_room(&self, room_id: &Uuid) {
        self.broadcast(room_id, &WsMessage::RoomClosed).await;

        let sessions = self.sessions_for(room_id, None);
        let invite_code = self.rooms.get(room_id).and_then(|r| r.invite_code.clone());
        self.delete_room(room_id, invite_code);

        for session in sessions {
            let _ = session.close(None).await;
        }
    }

    /// Host kicks a user: send kicked message, close their session, remove participant.
    pub async fn kick_user(&self, room_id: &Uuid, user_id: i64, reason: Option<String>) {
        self.send_to_user(room_id, user_id, &WsMessage::Kicked { reason }).await;

        let conn_id = self.presence
            .get_mut(room_id)
            .and_then(|mut users| users.remove(&user_id));
        if let Some(mut users) = self.synced_users.get_mut(room_id) {
            users.remove(&user_id);
        }
        self.cancel_pending_leave(room_id, user_id);
        if let Some(session) = conn_id.and_then(|cid| self.detach_session(&cid)) {
            let _ = session.close(None).await;
        }

        let buffering = self.set_buffering(room_id, user_id, false);
        let username = self.remove_participant(room_id, user_id).unwrap_or_default();

        if let Some(change) = buffering {
            super::websocket::broadcast_buffering_change(self, room_id, change).await;
        }
        self.broadcast(room_id, &WsMessage::Leave { user_id, username }).await;
    }
}
