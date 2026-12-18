// Watch parties this user may join right now: open to everyone, or limited to
// people who include them (the server decides), for Home's "Watch together" row.
import {useEffect, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiUrl} from "../api.ts";
import {watchPartyApi} from "../watchParty.ts";
import type {WatchRoom} from "../types.ts";

/** Rooms this user may join, newest first, leaving out `currentRoomId` (the one they're in). */
export function useJoinableParties(currentRoomId?: string | null, enabled = true) {
    return useQuery({
        queryKey: ["watch-party", "rooms"],
        queryFn: watchPartyApi.list,
        enabled,
        refetchInterval: 15_000,
        refetchIntervalInBackground: false,
        select: (rooms: WatchRoom[]) => rooms
            .filter(r => r.id !== currentRoomId)
            .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    });
}

/** "Watching", "Paused" and so on, for a room's badge. */
export function partyStatusLabel(room: WatchRoom): string {
    switch (room.status) {
        case "watching": return "Live";
        case "paused": return "Paused";
        case "buffering":
        case "loading": return "Starting";
        default: return "Waiting";
    }
}

/** How often a party card moves to the frame at the room's position (ms). */
export const PARTY_FRAME_INTERVAL = 5_000;

/**
 * Where a room is at `now`: the list gives its position when it was fetched
 * (`fetchedAt`, the query's dataUpdatedAt), and a playing room has moved on since.
 */
export function partyPositionAt(room: WatchRoom, fetchedAt: number, now: number): number {
    const position = room.position_ms + (room.status === "watching" ? Math.max(0, now - fetchedAt) : 0);
    return room.duration_ms > 0 ? Math.min(position, room.duration_ms) : position;
}

/**
 * The preview frame (from the seek bar's thumbnails) at a room's position,
 * moving on every few seconds while it plays; undefined before it has a title.
 * The server answers 404 for titles without preview thumbnails: show their art then.
 */
export function usePartyFrame(room: WatchRoom, fetchedAt: number): string | undefined {
    const [now, setNow] = useState(() => Date.now());
    const playing = room.status === "watching";
    useEffect(() => {
        if (!playing) return;
        const timer = setInterval(() => setNow(Date.now()), PARTY_FRAME_INTERVAL);
        return () => clearInterval(timer);
    }, [playing]);
    if (!room.media_id || room.status === "idle") return undefined;
    // Frames come 5 s apart; the same 5 s gives the same URL, which caches.
    // The first frame is nearly always black: keep the art until 5 s in
    const at = Math.floor(partyPositionAt(room, fetchedAt, Math.max(now, fetchedAt)) / PARTY_FRAME_INTERVAL) * PARTY_FRAME_INTERVAL;
    if (at < PARTY_FRAME_INTERVAL) return undefined;
    const version = room.media_version ? `?version=${room.media_version}` : "";
    return apiUrl(`/media/${encodeURIComponent(room.media_id)}/preview/${at}${version}`);
}

/** Who hosts a room, for "…'s party" (the shared guest account has no name). */
export function partyHostName(room: WatchRoom): string {
    return room.host_username.trim() || "Guest";
}
