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
/// How long a room nobody is connected to is kept, so a dropped connection or
/// a page reload can come back to it.
pub const EMPTY_ROOM_TTL_MS: u64 = 5 * 60_000;
/// The most titles a room's queue holds.
pub const MAX_QUEUE_LEN: usize = 200;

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
    /// Users the host kicked; they can't come back to this room.
    #[serde(skip)]
    pub kicked_users: HashSet<i64>,
    /// When someone was last seen connected, or when the room was created
    /// (see `EMPTY_ROOM_TTL_MS`).
    #[serde(skip)]
    pub last_connected_ms: u64,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

impl RoomState {
    /// Whether a user may see and join this room.
    fn admits(&self, user_id: i64) -> bool {
        if self.host_user_id == user_id {
            return true;
        }
        if self.kicked_users.contains(&user_id) {
            return false;
        }

        match self.access_mode {
            RoomAccessMode::Everyone => true,
            RoomAccessMode::InviteOnly => {
                self.participants.iter().any(|p| p.user_id == user_id)
                    || self.allowed_user_ids.contains(&user_id)
            }
            RoomAccessMode::ByUser => self.allowed_user_ids.contains(&user_id),
        }
    }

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
            kicked_users: HashSet::new(),
            last_connected_ms: now_ms(),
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
        self.rooms.get(room_id).is_some_and(|room| room.admits(user_id))
    }

    /// Grant a user access (used when they join via invite code), unless the
    /// host kicked them.
    pub fn grant_access(&self, room_id: &Uuid, user_id: i64) {
        if let Some(mut room) = self.rooms.get_mut(room_id)
            && !room.kicked_users.contains(&user_id)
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

    /// Register a connection to a room the user may join (see
    /// `register_presence`). Returns None if the room is gone or closed to them.
    pub fn connect(&self, room_id: &Uuid, user_id: i64) -> Option<(Uuid, Option<Uuid>)> {
        // Held while registering, so the room can't be deleted in between
        let room = self.rooms.get(room_id)?;
        if !room.admits(user_id) {
            return None;
        }
        Some(self.register_presence(room_id, user_id))
    }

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

    /// Whether a connection is still the user's current one: not replaced,
    /// kicked or left over from a closed room.
    pub fn is_current(&self, room_id: &Uuid, user_id: i64, conn_id: Uuid) -> bool {
        self.presence
            .get(room_id)
            .is_some_and(|users| users.get(&user_id) == Some(&conn_id))
    }

    fn has_connections(&self, room_id: &Uuid) -> bool {
        self.presence.get(room_id).is_some_and(|users| !users.is_empty())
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

    /// Remove a participant. A room left empty stays for `EMPTY_ROOM_TTL_MS`.
    /// Returns the removed participant's username.
    pub fn remove_participant(&self, room_id: &Uuid, user_id: i64) -> Option<String> {
        let mut room = self.rooms.get_mut(room_id)?;
        let username = room.participants.iter()
            .find(|p| p.user_id == user_id)
            .map(|p| p.username.clone());
        room.participants.retain(|p| p.user_id != user_id);
        room.buffering_users.remove(&user_id);
        room.ready_users.remove(&user_id);
        username
    }

    /// Delete rooms nobody has been connected to for `EMPTY_ROOM_TTL_MS`,
    /// including those whose host never connected.
    fn remove_abandoned_rooms(&self, now: u64) {
        let mut abandoned = Vec::new();
        for mut room in self.rooms.iter_mut() {
            if self.has_connections(room.key()) {
                room.last_connected_ms = now;
            } else if now.saturating_sub(room.last_connected_ms) >= EMPTY_ROOM_TTL_MS {
                abandoned.push(*room.key());
            }
        }
        for room_id in abandoned {
            // Unless someone connected just now
            if let Some((_, room)) = self.rooms.remove_if(&room_id, |id, _| !self.has_connections(id)) {
                self.delete_room(&room_id, room.invite_code);
            }
        }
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

    /// Returns false when the queue is full or the room is gone.
    pub fn add_to_queue(&self, room_id: &Uuid, media_id: String) -> bool {
        if let Some(mut room) = self.rooms.get_mut(room_id)
            && room.episode_queue.len() < MAX_QUEUE_LEN {
                room.episode_queue.push(media_id);
                return true;
            }
        false
    }

    /// Returns true if there was an item at `index`.
    pub fn remove_from_queue(&self, room_id: &Uuid, index: usize) -> bool {
        if let Some(mut room) = self.rooms.get_mut(room_id)
            && index < room.episode_queue.len() {
                room.episode_queue.remove(index);
                return true;
            }
        false
    }

    /// List rooms visible to a given user, each at its position now (a playing
    /// room's `position_ms` is otherwise where it last played or seeked from).
    /// Rooms everyone has left, kept only for reconnects, aren't listed.
    pub fn list_rooms_for_user(&self, user_id: i64) -> Vec<RoomState> {
        let now = now_ms();
        self.rooms.iter().filter_map(|entry| {
            let room = entry.value();
            let visible = !room.participants.is_empty() && room.admits(user_id);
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
    /// otherwise. Also folds elapsed time into position_ms to prevent drift,
    /// and removes abandoned rooms.
    pub fn heartbeat_tick(&self, now: u64) -> Vec<(Uuid, PlaybackSnapshot)> {
        self.remove_abandoned_rooms(now);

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

    /// Host kicks a user: keep them out, send kicked message, close their session, remove participant.
    pub async fn kick_user(&self, room_id: &Uuid, user_id: i64, reason: Option<String>) {
        if let Some(mut room) = self.rooms.get_mut(room_id) {
            room.kicked_users.insert(user_id);
            room.allowed_user_ids.retain(|id| *id != user_id);
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    const HOST: i64 = 1;
    const GUEST: i64 = 2;

    fn room(mode: RoomAccessMode, allowed: Vec<i64>) -> (RoomManager, RoomState) {
        let rooms = RoomManager::new();
        let room = rooms.create_room(None, HOST, "host".into(), String::new(), mode, allowed);
        (rooms, room)
    }

    fn join(rooms: &RoomManager, id: &Uuid, user_id: i64) -> Uuid {
        let (conn, _) = rooms.connect(id, user_id).unwrap();
        rooms.add_participant(id, Participant {
            user_id,
            username: format!("user {user_id}"),
            thumb: String::new(),
            joined_at: chrono::Utc::now(),
        });
        conn
    }

    #[test]
    fn a_dropped_lone_participant_can_come_back() {
        let (rooms, room) = room(RoomAccessMode::InviteOnly, vec![]);
        let code = room.invite_code.unwrap();
        let conn = join(&rooms, &room.id, HOST);
        rooms.change_media(&room.id, "42".into(), None, None, 0, 60_000);
        let t0 = now_ms();
        rooms.heartbeat_tick(t0);

        assert!(rooms.unregister_presence(&room.id, HOST, conn));
        rooms.remove_participant(&room.id, HOST);
        rooms.heartbeat_tick(t0 + EMPTY_ROOM_TTL_MS - 1);
        assert_eq!(rooms.room_id_by_invite_code(&code), Some(room.id));
        // Kept for them, but not offered to anyone as a party
        assert!(rooms.list_rooms_for_user(HOST).is_empty());

        join(&rooms, &room.id, HOST);
        assert_eq!(rooms.get_room(&room.id).unwrap().media_id, "42");
        assert_eq!(rooms.list_rooms_for_user(HOST).len(), 1);
        // Connected again: the room stays however long that lasts
        rooms.heartbeat_tick(t0 + 10 * EMPTY_ROOM_TTL_MS);
        assert!(rooms.get_room(&room.id).is_some());
    }

    #[test]
    fn abandoned_rooms_are_removed() {
        // The host never connected
        let (rooms, room) = room(RoomAccessMode::InviteOnly, vec![]);
        let code = room.invite_code.unwrap();
        let t0 = now_ms();
        rooms.heartbeat_tick(t0);
        assert!(rooms.get_room(&room.id).is_some());
        rooms.heartbeat_tick(t0 + EMPTY_ROOM_TTL_MS);
        assert!(rooms.get_room(&room.id).is_none());
        assert_eq!(rooms.room_id_by_invite_code(&code), None);
        assert!(rooms.presence.is_empty());
    }

    #[test]
    fn a_deleted_room_takes_no_connections() {
        let (rooms, room) = room(RoomAccessMode::Everyone, vec![]);
        rooms.delete_room(&room.id, None);
        assert!(rooms.connect(&room.id, HOST).is_none());
        assert!(rooms.presence.is_empty());
    }

    #[test]
    fn a_replaced_connection_is_no_longer_current() {
        let (rooms, room) = room(RoomAccessMode::Everyone, vec![]);
        let old = join(&rooms, &room.id, GUEST);
        assert!(rooms.is_current(&room.id, GUEST, old));
        let (new, replaced) = rooms.connect(&room.id, GUEST).unwrap();
        assert_eq!(replaced, Some(old));
        assert!(!rooms.is_current(&room.id, GUEST, old));
        assert!(rooms.is_current(&room.id, GUEST, new));
    }

    #[actix_web::test]
    async fn a_kicked_user_stays_out() {
        for mode in [RoomAccessMode::Everyone, RoomAccessMode::InviteOnly, RoomAccessMode::ByUser] {
            let (rooms, room) = room(mode, vec![GUEST]);
            join(&rooms, &room.id, HOST);
            let conn = join(&rooms, &room.id, GUEST);
            rooms.kick_user(&room.id, GUEST, None).await;

            assert!(!rooms.is_current(&room.id, GUEST, conn));
            assert!(rooms.find_participant(&room.id, GUEST).is_none());
            // The invite code doesn't let them back in either
            rooms.grant_access(&room.id, GUEST);
            assert!(!rooms.can_user_join(&room.id, GUEST));
            assert!(rooms.connect(&room.id, GUEST).is_none());
            assert!(rooms.list_rooms_for_user(GUEST).is_empty());
            assert!(rooms.can_user_join(&room.id, HOST));
        }
    }

    #[test]
    fn invite_only_rooms_admit_only_those_invited() {
        let (rooms, room) = room(RoomAccessMode::InviteOnly, vec![]);
        assert!(rooms.can_user_join(&room.id, HOST));
        assert!(!rooms.can_user_join(&room.id, GUEST));
        assert!(rooms.connect(&room.id, GUEST).is_none());
        rooms.grant_access(&room.id, GUEST);
        assert!(rooms.can_user_join(&room.id, GUEST));
    }

    #[test]
    fn the_queue_is_capped() {
        let (rooms, room) = room(RoomAccessMode::Everyone, vec![]);
        for i in 0..MAX_QUEUE_LEN {
            assert!(rooms.add_to_queue(&room.id, i.to_string()));
        }
        assert!(!rooms.add_to_queue(&room.id, "one more".into()));
        assert!(!rooms.remove_from_queue(&room.id, MAX_QUEUE_LEN));
        assert!(rooms.remove_from_queue(&room.id, 0));
        assert!(rooms.add_to_queue(&room.id, "one more".into()));
    }
}
