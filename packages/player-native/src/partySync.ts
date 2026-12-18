// Keeps the player on the watch party's position, like the web player: a
// jump when it is more than half a second off, a playback rate within ±5% for
// less, everyone waits while someone is loading, and play, pause and seek go
// to the room. Outside a party it does nothing.
import {type MutableRefObject, useCallback, useEffect, useRef, useState} from "react";
import type {VideoPlayer} from "expo-video";
import {
    type ClientStatus, expectedPartyPosition, now, type PartyPlayback, type PlexMediaItem, syncCorrection, type WatchRoom,
    type WsMessage,
} from "@playarr/core";

export type SyncState = "in_sync" | "syncing" | "waiting" | "disconnected";

/** What the player needs of the app's watch party provider. */
export interface PartyLink {
    room: WatchRoom | null;
    isHost: boolean;
    connected: boolean;
    sendPlay: (positionMs: number) => void;
    sendPause: (positionMs: number) => void;
    sendSeek: (positionMs: number) => void;
    sendMediaChange: (mediaId: string, version: number | null, title: string | undefined, durationMs: number | undefined, startMs: number) => void;
    sendBuffering: () => void;
    sendBufferingEnd: () => void;
    sendReady: (mediaId: string) => void;
    onPlayerEvent: MutableRefObject<((msg: WsMessage) => void) | null>;
    playbackRef: MutableRefObject<PartyPlayback | null>;
    pendingMediaRef: MutableRefObject<{ mediaId: string; version: number | null; at: number } | null>;
    playerStatusRef: MutableRefObject<(() => ClientStatus) | null>;
}

/** How long the player may wait for data before the room is told (ms). */
const BUFFERING_AFTER_MS = 1000;

/**
 * Data held past the playhead that means the player isn't starved (seconds).
 * ExoPlayer starts again after rebuffering with 5 s in hand, so more than
 * that is enough.
 */
const AHEAD_S = 6;

/**
 * Whether the player is really waiting for data. expo-video can leave its
 * status at "loading" while it is paused with plenty buffered (after a jump
 * made while paused, say): trusting that alone, two people in a party each
 * waited for the other for good.
 */
export function starved(player: VideoPlayer): boolean {
    return player.status === "loading" && !(player.bufferedPosition - player.currentTime >= AHEAD_S);
}

export interface PartySync {
    inParty: boolean;
    isHost: boolean;
    syncState: SyncState;
    people: number;
    /** Call when a stream starts loading: the room hears "ready" again once it can play. */
    onLoad: () => void;
    /** Where a new stream should start: the room's position when it's on this item. */
    startMs: (local: number) => number;
    /** Whether the player may start by itself (outside a party it always may). */
    mayAutoPlay: () => boolean;
    play: () => void;
    pause: () => void;
    seeked: (seconds: number) => void;
}

export function usePartySync({party, player, id, version, versionNamed, startMs, item, selfId, length, follow}: {
    /** The app's watch party; null where there is none. */
    party: PartyLink | null;
    player: VideoPlayer;
    id: string;
    /** The version playing: null for the first, as the room counts them. */
    version: number | null;
    /** Whether the link named a version. One that didn't plays whichever the room plays. */
    versionNamed: boolean;
    /** Where this player was opened to start, if it was told (ms). */
    startMs?: number;
    item: PlexMediaItem | undefined;
    selfId: number;
    /** The media's length in seconds, when known. */
    length: () => number;
    /** Open what the room plays: another item, or another version of this one. */
    follow: (mediaId: string, version: number | null) => void;
}): PartySync {
    const inParty = !!party?.room;
    const partyRef = useRef(party);
    partyRef.current = party;
    const idRef = useRef(id);
    idRef.current = id;
    const versionRef = useRef(version);
    versionRef.current = version;
    /** Whether the item has loaded: before that the version is only a guess from the link. */
    const knownRef = useRef(!!item);
    knownRef.current = !!item;
    const followRef = useRef(follow);
    followRef.current = follow;
    /** Whether the room's media is the item and version playing here. */
    const isThis = (m: { media_id?: string | null; media_version?: number | null } | null | undefined) =>
        !!m && m.media_id === idRef.current && (m.media_version ?? null) === versionRef.current;
    const lengthRef = useRef(length);
    lengthRef.current = length;

    /** Where the room is: seconds, whether it plays, and when that was true. */
    const remote = useRef({t: 0, playing: false, m: now()});
    /** This stream has loaded once and the room was told. */
    const loaded = useRef(false);
    const buffering = useRef(false);
    const bufferingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** A jump made to follow the room, which isn't buffering to report. */
    const syncSeekUntil = useRef(0);
    const bufferingIds = useRef<number[]>([]);
    /** What this player installed in playerStatusRef, so unmounting removes only its own. */
    const statusRef = useRef<(() => ClientStatus) | null>(null);
    const [syncState, setSyncState] = useState<SyncState>("syncing");
    const syncStateRef = useRef(syncState);
    const showState = (s: SyncState) => {
        if (syncStateRef.current !== s) {
            syncStateRef.current = s;
            setSyncState(s);
        }
    };

    const setRemote = (positionMs: number, playing: boolean, at = now()) => {
        remote.current = {t: positionMs / 1000, playing, m: at};
    };

    const applySync = useCallback(() => {
        const othersBuffering = bufferingIds.current.some(u => u !== selfId);
        // Loaded here, but the room still waits for someone else to load
        // (often a person who hasn't opened the player yet): say so, as the
        // web's "Waiting for everyone to load" does, rather than "In sync"
        const othersLoading = loaded.current && partyRef.current?.playbackRef.current?.status === "loading";
        if (othersBuffering || othersLoading) {
            if (player.playing) player.pause();
            showState("waiting");
            return;
        }
        const r = remote.current;
        const target = r.playing ? r.t + (now() - r.m) / 1000 : r.t;
        const total = lengthRef.current();
        // At the end, wait for the room to move on
        if (total && target >= total - 0.25) return;

        // Still fetching data (often after a jump): another jump would only
        // start the wait over. If it lasts, the room hears we're buffering.
        if (starved(player) && loaded.current) {
            if (!r.playing && player.playing) player.pause();
            showState("syncing");
            return;
        }
        const fix = syncCorrection(target, player.currentTime, r.playing);
        if (fix.seekTo != null && loaded.current) {
            syncSeekUntil.current = Date.now() + 3000;
            player.currentTime = fix.seekTo;
        }
        if (player.playbackRate !== fix.rate) {
            player.preservesPitch = true;
            player.playbackRate = fix.rate;
        }
        // Never start before the stream has loaded: the server plays once everyone is ready
        if (r.playing && !player.playing && loaded.current) player.play();
        if (!r.playing && player.playing) player.pause();
        showState(Math.abs(target - player.currentTime) <= 0.2 ? "in_sync" : "syncing");
    }, [player, selfId]);

    // Follow the room's messages while this player is open
    useEffect(() => {
        const wp = partyRef.current;
        if (!inParty || !wp) return;
        const seed = wp.playbackRef.current;
        if (seed && isThis(seed)) setRemote(seed.position_ms, seed.status === "watching", seed.receivedAt);

        // Asked the room to switch to this item and it hasn't confirmed: older
        // state must not drag the player back to the previous one
        const awaitingOwnChange = () => {
            const pending = partyRef.current?.pendingMediaRef.current;
            return !!pending && pending.mediaId === idRef.current && pending.version === versionRef.current && Date.now() - pending.at < 5000;
        };
        const roomOnThis = () => isThis(partyRef.current?.playbackRef.current);

        const handle = (msg: WsMessage) => {
            switch (msg.type) {
                case "heartbeat":
                case "room_state":
                    bufferingIds.current = msg.buffering_user_ids;
                    if (msg.media_id && !isThis(msg)) {
                        // The same title before it has loaded: its version isn't known
                        // yet, so following now could undo a version just picked
                        const unsure = !knownRef.current && msg.media_id === idRef.current;
                        if (!unsure && !awaitingOwnChange()) followRef.current(msg.media_id, msg.media_version ?? null);
                        break;
                    }
                    setRemote(msg.position_ms, !msg.is_paused);
                    applySync();
                    break;
                case "play":
                case "pause":
                case "seek":
                    if (awaitingOwnChange() || !roomOnThis()) break;
                    setRemote(msg.position_ms, msg.type === "play" ? true : msg.type === "pause" ? false : remote.current.playing);
                    applySync();
                    break;
                case "media_change":
                    bufferingIds.current = [];
                    if (isThis(msg)) {
                        // Our own change echoed back: hold at its start until the room starts
                        setRemote(msg.position_ms ?? 0, false);
                        applySync();
                        if (loaded.current) partyRef.current?.sendReady(msg.media_id);
                    }
                    break;
                case "buffering_state":
                    bufferingIds.current = msg.user_ids;
                    applySync();
                    break;
            }
        };
        wp.onPlayerEvent.current = handle;
        // Report this player's state in keepalive pings so the server can
        // recover a lost ready, buffering or buffering_end
        const status = () => ({media_id: idRef.current, buffering: buffering.current, loaded: loaded.current});
        wp.playerStatusRef.current = status;
        statusRef.current = status;
        return () => {
            if (wp.onPlayerEvent.current === handle) wp.onPlayerEvent.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [inParty, applySync]);

    // Starting other media in a party switches the room to it, from this
    // viewer's resume point. Arriving because the room switched sends nothing,
    // and a link without a version plays whichever the room plays.
    useEffect(() => {
        const wp = partyRef.current;
        if (!wp?.room || !item || item.ratingKey !== id) return;
        const room = wp.playbackRef.current ?? wp.room;
        if (isThis(room) || (room.media_id === id && !versionNamed)) return;
        wp.sendMediaChange(id, version, item.title, item.duration, startMs ?? item.viewOffset ?? 0);
    }, [item?.ratingKey, id, version, inParty]); // eslint-disable-line react-hooks/exhaustive-deps

    // Nothing reaches a room before its connection is up, so the switch above
    // is lost when the player opens first (a party started from a title's
    // page). Once connected, a room with no title yet gets this one; the
    // server ignores a switch to what the room already plays.
    const connected = !!party?.connected;
    useEffect(() => {
        const wp = partyRef.current;
        if (!connected || !wp?.room || !item || item.ratingKey !== id) return;
        if (wp.playbackRef.current?.media_id || wp.room.media_id) return;
        wp.sendMediaChange(id, version, item.title, item.duration, startMs ?? item.viewOffset ?? 0);
    }, [connected, item?.ratingKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Loading, ready and waiting for data, as the room needs to know them
    useEffect(() => {
        if (!inParty) return;
        const sub = player.addListener("statusChange", ({status}) => {
            const wp = partyRef.current;
            if (!wp) return;
            if (status === "readyToPlay") {
                if (bufferingTimer.current) {
                    clearTimeout(bufferingTimer.current);
                    bufferingTimer.current = null;
                }
                if (!loaded.current) {
                    loaded.current = true;
                    wp.sendReady(idRef.current);
                    applySync();
                }
                // Back from waiting: the server resumes the room if it was playing
                if (buffering.current) {
                    buffering.current = false;
                    wp.sendBufferingEnd();
                }
            } else if (status === "loading") {
                if (loaded.current && !buffering.current && !bufferingTimer.current) {
                    // A jump to follow the room gets a few seconds before it counts
                    const wait = Math.max(BUFFERING_AFTER_MS, syncSeekUntil.current - Date.now());
                    bufferingTimer.current = setTimeout(() => {
                        bufferingTimer.current = null;
                        if (buffering.current || !starved(player)) return;
                        buffering.current = true;
                        partyRef.current?.sendBuffering();
                    }, wait);
                }
            }
        });
        return () => {
            sub.remove();
            if (bufferingTimer.current) clearTimeout(bufferingTimer.current);
            bufferingTimer.current = null;
        };
    }, [inParty, player, applySync]);

    // Heartbeats come every 500 ms; none for a while means the connection is gone
    useEffect(() => {
        if (!inParty) return;
        const timer = setInterval(() => {
            if (!partyRef.current?.connected) showState("disconnected");
        }, 1000);
        return () => clearInterval(timer);
    }, [inParty]);

    // Leaving the player pauses the room when it's on this item and playing
    const lastTime = useRef(0);
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => {
            lastTime.current = e.currentTime;
            // Data came back without a "readyToPlay": the room stops waiting on this player
            if (buffering.current && !starved(player)) {
                buffering.current = false;
                partyRef.current?.sendBufferingEnd();
            }
        });
        return () => sub.remove();
    }, [player]);
    useEffect(() => () => {
        const wp = partyRef.current;
        if (!wp) return;
        const p = wp.playbackRef.current;
        // Gone while waiting for data: nobody should wait for this player now.
        // Pings stop carrying its state, so the server would never hear it.
        const wasBuffering = buffering.current;
        if (wp.room && wasBuffering) {
            buffering.current = false;
            wp.sendBufferingEnd();
        }
        // The room waiting on this player resumes at that buffering_end: the pause comes after it
        const playing = p?.status === "watching" || (wasBuffering && p?.status === "buffering");
        if (wp.room && p?.media_id === idRef.current && playing && lastTime.current > 0) {
            wp.sendPause(Math.floor(lastTime.current * 1000));
        }
        // Not the reporter of a player that replaced this one and mounted first
        if (wp.playerStatusRef.current === statusRef.current) wp.playerStatusRef.current = null;
    }, []);

    return {
        inParty,
        isHost: !!party?.isHost,
        syncState,
        people: party?.room?.participants.length ?? 0,
        onLoad: () => {
            loaded.current = false;
        },
        startMs: (local: number) => {
            const wp = partyRef.current;
            const p = wp?.playbackRef.current;
            return wp?.room && p?.media_id === idRef.current ? Math.floor(expectedPartyPosition(p) * 1000) : local;
        },
        mayAutoPlay: () => !partyRef.current?.room,
        play: () => {
            player.play();
            partyRef.current?.sendPlay(Math.floor(player.currentTime * 1000));
        },
        pause: () => {
            player.pause();
            partyRef.current?.sendPause(Math.floor(player.currentTime * 1000));
        },
        seeked: (seconds: number) => partyRef.current?.sendSeek(Math.floor(seconds * 1000)),
    };
}
