// Telling Plex how far along a viewer is, as the web player does: "playing"
// every 10 s and on play, "paused" on pause and every 30 s while paused (so
// Plex keeps the session), a report after each seek and when the app goes to
// the background, watched at 90 % and at the end, and "stopped" when the
// player closes. Guests report nothing.
import {useCallback, useEffect, useMemo, useRef} from "react";
import {AppState} from "react-native";
import {useQueryClient} from "@tanstack/react-query";
import type {VideoPlayer} from "expo-video";
import {plexApi, type PlexMediaItem} from "@playarr/core";

/** How often a playing title is reported (ms). */
export const REPORT_MS = 10_000;
/** How often a paused title is reported (ms). */
export const PAUSED_REPORT_MS = 30_000;
/** Past this share of the length a title counts as watched. */
export const WATCHED_AT = 0.9;
/** How long after a stop Plex is asked for the new resume point (ms). */
const STOP_SETTLE_MS = 1500;

export type TimelineState = "playing" | "paused" | "stopped";

export interface Progress {
    /** Report where playback is now, as after a seek. */
    report: (state?: TimelineState) => void;
    /** The title played to its end: watched, and stopped at its length. */
    ended: () => void;
}

export function useProgress({player, item, isGuest, length, hold}: {
    player: VideoPlayer;
    item: PlexMediaItem | undefined;
    isGuest: boolean;
    /** The length in seconds, 0 while unknown. */
    length: () => number;
    /**
     * True while the position isn't the viewer's yet (a stream still on its
     * way to the resume point), when a report would move Plex's back to 0.
     */
    hold: () => boolean;
}): Progress {
    const queryClient = useQueryClient();
    const itemRef = useRef(item);
    itemRef.current = item;
    const lengthRef = useRef(length);
    lengthRef.current = length;
    const holdRef = useRef(hold);
    holdRef.current = hold;
    const lastReport = useRef(0);
    const scrobbled = useRef(false);
    /** The last position and length the player gave: it is released before this screen's cleanup runs. */
    const last = useRef({time: 0, length: 0});

    useEffect(() => {
        scrobbled.current = false;
        last.current = {time: 0, length: 0};
    }, [item?.ratingKey]);

    const send = useCallback((state: TimelineState, timeS: number, lengthS: number) => {
        const it = itemRef.current;
        if (!it || isGuest || !lengthS) return;
        lastReport.current = Date.now();
        plexApi.updateTimeline({
            ratingKey: it.ratingKey, key: it.key, state,
            time: Math.floor(timeS * 1000), duration: Math.floor(lengthS * 1000),
        }).catch(() => undefined);
    }, [isGuest]);

    const report = useCallback((state?: TimelineState) => {
        if (holdRef.current()) return;
        let time = last.current.time;
        try {
            time = player.currentTime;
        } catch {
            // released
        }
        send(state ?? (player.playing ? "playing" : "paused"), time, lengthRef.current() || last.current.length);
    }, [player, send]);

    const scrobble = useCallback(() => {
        const it = itemRef.current;
        if (!it || isGuest || scrobbled.current) return;
        scrobbled.current = true;
        plexApi.scrobble(it.ratingKey).catch(() => {
            scrobbled.current = false;
        });
    }, [isGuest]);

    // On play and pause, and on a timer
    useEffect(() => {
        const sub = player.addListener("playingChange", e => report(e.isPlaying ? "playing" : "paused"));
        const timer = setInterval(() => {
            const since = Date.now() - lastReport.current;
            if (player.playing ? since >= REPORT_MS - 5000 : since >= PAUSED_REPORT_MS) report();
        }, REPORT_MS);
        return () => {
            sub.remove();
            clearInterval(timer);
        };
    }, [player, report]);

    // The position as it goes, and watched once past 90 %
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => {
            if (holdRef.current()) return;
            const len = lengthRef.current() || last.current.length;
            last.current = {time: e.currentTime, length: len};
            if (len && e.currentTime / len > WATCHED_AT) scrobble();
        });
        return () => sub.remove();
    }, [player, scrobble]);

    // Going to the background: Plex hears where we are, in case the app isn't coming back
    useEffect(() => {
        const sub = AppState.addEventListener("change", state => {
            if (state === "background") report();
        });
        return () => sub.remove();
    }, [report]);

    // Closing the player (or moving on to another title): stopped, where it was.
    // Nothing when it never got going, which would reset the resume point to 0.
    useEffect(() => {
        const it = item;
        if (!it || isGuest) return;
        return () => {
            const {time, length: len} = last.current;
            if (time > 0 && len) {
                plexApi.sendStopBeacon(it.ratingKey, it.key, Math.floor(time * 1000), Math.floor(len * 1000));
                // The page behind (Continue Watching, the title's resume point) shows what Plex has now,
                // not what it had before: asked once the stop has had a moment to land
                setTimeout(() => void queryClient.invalidateQueries({queryKey: ["plex"]}), STOP_SETTLE_MS);
            }
        };
    }, [item?.ratingKey, isGuest, queryClient]);

    const ended = useCallback(() => {
        const len = lengthRef.current() || last.current.length;
        scrobble();
        if (len) {
            last.current = {time: len, length: len};
            send("stopped", len, len);
        }
    }, [scrobble, send]);

    return useMemo(() => ({report, ended}), [report, ended]);
}
