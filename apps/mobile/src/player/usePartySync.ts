// Keeps the player on the watch party's position, like the web player:
// a jump when it is more than half a second off, a playback rate within ±5%
// for less, everyone waits while someone is loading, and play, pause and
// seek go to the room. Outside a party it does nothing.
import {useCallback, useEffect, useRef, useState} from "react";
import {useRouter} from "expo-router";
import type {VideoPlayer} from "expo-video";
import {expectedPartyPosition, now, type PlexMediaItem, syncCorrection, type WsMessage} from "@playarr/core";
import {useParty} from "../party";

export type SyncState = "in_sync" | "syncing" | "waiting" | "disconnected";

/** How long the player may wait for data before the room is told (ms). */
const BUFFERING_AFTER_MS = 1000;

export function usePartySync({player, id, version, startMs, item, selfId, length}: {
    player: VideoPlayer;
    id: string;
    /** The version playing: null for the first, as the room counts them. */
    version: number | null;
    /** Where this player was opened to start, if it was told (ms). */
    startMs?: number;
    item: PlexMediaItem | undefined;
    selfId: number;
    /** The media's length in seconds, when known. */
    length: () => number;
}) {
    const party = useParty();
    const router = useRouter();
    const inParty = !!party.room;
    const partyRef = useRef(party);
    partyRef.current = party;
    const idRef = useRef(id);
    idRef.current = id;
    const versionRef = useRef(version);
    versionRef.current = version;
    /** Whether the room's media is the item and version playing here. */
    const isThis = (m: { media_id?: string | null; media_version?: number | null } | null | undefined) =>
        !!m && m.media_id === idRef.current && (m.media_version ?? null) === versionRef.current;
    /** Open what the room plays: another item, or another version of this one. */
    const follow = (mediaId: string, mediaVersion: number | null | undefined) =>
        router.replace({pathname: "/player/[id]", params: {id: mediaId, ...(mediaVersion ? {v: String(mediaVersion)} : {})}});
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
        if (othersBuffering) {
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
        if (player.status === "loading" && loaded.current) {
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
        if (!inParty) return;
        const wp = partyRef.current;
        const seed = wp.playbackRef.current;
        if (seed && isThis(seed)) setRemote(seed.position_ms, seed.status === "watching", seed.receivedAt);

        // Asked the room to switch to this item and it hasn't confirmed: older
        // state must not drag the player back to the previous one
        const awaitingOwnChange = () => {
            const pending = partyRef.current.pendingMediaRef.current;
            return !!pending && pending.mediaId === idRef.current && pending.version === versionRef.current && Date.now() - pending.at < 5000;
        };
        const roomOnThis = () => isThis(partyRef.current.playbackRef.current);

        const handle = (msg: WsMessage) => {
            switch (msg.type) {
                case "heartbeat":
                case "room_state":
                    bufferingIds.current = msg.buffering_user_ids;
                    if (msg.media_id && !isThis(msg)) {
                        if (!awaitingOwnChange()) follow(msg.media_id, msg.media_version);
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
                        if (loaded.current) partyRef.current.sendReady(msg.media_id);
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
        wp.playerStatusRef.current = () => ({media_id: idRef.current, buffering: buffering.current, loaded: loaded.current});
        return () => {
            if (wp.onPlayerEvent.current === handle) wp.onPlayerEvent.current = null;
        };
    }, [inParty, applySync, router]);

    // Starting other media in a party switches the room to it, from this
    // viewer's resume point. Arriving because the room switched sends nothing.
    useEffect(() => {
        const wp = partyRef.current;
        if (!wp.room || !item || item.ratingKey !== id) return;
        if (isThis(wp.playbackRef.current ?? wp.room)) return;
        wp.sendMediaChange(id, version, item.title, item.duration, startMs ?? item.viewOffset ?? 0);
    }, [item?.ratingKey, id, version, inParty]); // eslint-disable-line react-hooks/exhaustive-deps

    // Loading, ready and waiting for data, as the room needs to know them
    useEffect(() => {
        if (!inParty) return;
        const sub = player.addListener("statusChange", ({status}) => {
            const wp = partyRef.current;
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
                        if (buffering.current || player.status !== "loading") return;
                        buffering.current = true;
                        partyRef.current.sendBuffering();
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
            if (!partyRef.current.connected) showState("disconnected");
        }, 1000);
        return () => clearInterval(timer);
    }, [inParty]);

    // Leaving the player pauses the room when it's on this item and playing
    const lastTime = useRef(0);
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => {
            lastTime.current = e.currentTime;
        });
        return () => sub.remove();
    }, [player]);
    useEffect(() => () => {
        const wp = partyRef.current;
        const p = wp.playbackRef.current;
        if (wp.room && p?.media_id === idRef.current && p.status === "watching" && lastTime.current > 0) {
            wp.sendPause(Math.floor(lastTime.current * 1000));
        }
        wp.playerStatusRef.current = null;
    }, []);

    return {
        inParty,
        syncState,
        people: party.room?.participants.length ?? 0,
        /** Call when a stream starts loading: the room hears "ready" again once it can play. */
        onLoad: () => {
            loaded.current = false;
        },
        /** Where a new stream should start: the room's position when it's on this item. */
        startMs: (local: number) => {
            const p = partyRef.current.playbackRef.current;
            return partyRef.current.room && p?.media_id === idRef.current ? Math.floor(expectedPartyPosition(p) * 1000) : local;
        },
        /** Whether the player may start by itself (outside a party it always may). */
        mayAutoPlay: () => !partyRef.current.room,
        play: () => {
            player.play();
            partyRef.current.sendPlay(Math.floor(player.currentTime * 1000));
        },
        pause: () => {
            player.pause();
            partyRef.current.sendPause(Math.floor(player.currentTime * 1000));
        },
        seeked: (seconds: number) => partyRef.current.sendSeek(Math.floor(seconds * 1000)),
    };
}
