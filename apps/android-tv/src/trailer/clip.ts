// Loading a short video into a player that reports nothing to Plex: a
// trailer or another extra (a Plex item, played without timeline reports or
// scrobbles, so it never counts as watched or shows in Continue Watching), or
// a YouTube trailer through the server's stream (`/discover/youtube-stream/{key}`,
// which the web's TrailerModal plays too). The trailer player and the cinema
// trailers before a movie both use it.
import {useEffect, useRef, useState} from "react";
import type {VideoPlayer} from "expo-video";
import {apiUrl, authHeaders, plexApi} from "@playarr/core";
import {streamSource, TIME_UPDATE_S} from "@playarr/player-native";

/** What to play: a Plex extra (or cinema trailer) by its rating key, or a YouTube video by its key. */
export type Clip = { kind: "plex"; ratingKey: string } | { kind: "youtube"; key: string };

export type ClipStatus = "loading" | "ready" | "failed";

/** The quality a Plex clip is converted to when the TV can't play its file. */
const CONVERT_TO = "1080p";

const clipKey = (clip: Clip | null) => (clip ? (clip.kind === "plex" ? `plex:${clip.ratingKey}` : `yt:${clip.key}`) : "");

/**
 * Play `clip` in `player`: a Plex clip as its file first and, when that
 * fails, converted by Plex; a YouTube one through the server. The status
 * says when it failed for good (the YouTube stream has no second way on a
 * TV: the web falls back to YouTube's own player, which a TV app can't
 * embed), and `offline` whether that was because Playarr didn't answer.
 * `retry` starts over from the file.
 */
export function useClip(player: VideoPlayer, clip: Clip | null, server: string): { status: ClipStatus; offline: boolean; retry: () => void } {
    const key = clipKey(clip);
    const [status, setStatus] = useState<ClipStatus>("loading");
    // Set with a failure: Playarr itself didn't answer, so the clip is not to blame
    const [offline, setOffline] = useState(false);
    // 0: the file as it is (or the YouTube stream), 1: Plex converts it; a new clip starts from 0
    const [tried, setTried] = useState({key, n: 0});
    const attempt = tried.key === key ? tried.n : 0;
    const [tries, setTries] = useState(0);
    const clipRef = useRef(clip);
    clipRef.current = clip;

    useEffect(() => {
        player.timeUpdateEventInterval = TIME_UPDATE_S;
    }, [player]);

    useEffect(() => {
        const c = clipRef.current;
        if (!c) return;
        let cancelled = false;
        setStatus("loading");
        setOffline(false);
        const fail = () => {
            if (cancelled) return;
            if (c.kind === "plex" && attempt === 0) {
                setTried({key, n: 1});
                return;
            }
            void serverAnswers().then(answers => {
                if (cancelled) return;
                setOffline(!answers);
                setStatus("failed");
            });
        };
        const errors = player.addListener("statusChange", e => {
            if (e.status === "error") fail();
            else if (e.status === "readyToPlay" && !cancelled) setStatus("ready");
        });
        (async () => {
            const source = c.kind === "plex"
                ? await streamSource(server, await (attempt === 0
                    ? plexApi.getStreamUrl(c.ratingKey, undefined, true)
                    : plexApi.getStreamUrl(c.ratingKey, CONVERT_TO, false)), undefined)
                : {uri: apiUrl(`/discover/youtube-stream/${encodeURIComponent(c.key)}`), headers: authHeaders(), contentType: "progressive" as const};
            if (cancelled) return;
            await player.replaceAsync(source);
            if (cancelled) return;
            player.play();
        })().catch(fail);
        return () => {
            cancelled = true;
            errors.remove();
        };
    }, [player, key, attempt, tries, server]);

    return {
        status,
        offline,
        retry: () => {
            setTried({key, n: 0});
            setTries(n => n + 1);
        },
    };
}

/** How long the check that Playarr answers may take (ms). */
const PROBE_MS = 5_000;

/** Whether Playarr answers at all: its health check, which needs no sign-in. */
async function serverAnswers(): Promise<boolean> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PROBE_MS);
    try {
        await fetch(apiUrl("/health"), {signal: abort.signal});
        return true;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

/** Play or pause. */
export function togglePlayer(player: VideoPlayer) {
    if (player.playing) player.pause();
    else player.play();
}

/** Move by `seconds`, inside the clip. */
export function seekPlayer(player: VideoPlayer, seconds: number) {
    const length = player.duration || 0;
    const to = Math.max(0, player.currentTime + seconds);
    player.currentTime = length > 0 ? Math.min(to, Math.max(0, length - 1)) : to;
}

/** Seconds from the end that still count as having played to it. */
const END_SLACK_S = 2;

/**
 * Whether a playToEnd event is a real ending. ExoPlayer also reports one
 * before anything has loaded (play() on a player with no source yet) and
 * for a stream that fails at once; the main player (usePlayback) checks the
 * same way.
 */
export function playedToEnd(player: VideoPlayer): boolean {
    const length = player.duration || 0;
    return length > 0 && player.currentTime >= length - END_SLACK_S;
}
