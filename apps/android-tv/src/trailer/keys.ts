// The remote's Play/Pause key on a clip. As in the main player
// (app/player/[id].tsx), the key also reaches expo-video's media session,
// which toggles the player by itself about 300 ms after the key went down;
// toggling here too would undo it. So the screen waits a moment and toggles
// only when the session didn't.
import {useCallback, useEffect, useRef, useState} from "react";
import type {VideoPlayer} from "expo-video";
import {togglePlayer} from "./clip";

/** A change of playing from this long before the key came up counts as the session's (ms). */
const SESSION_BEFORE_MS = 1_000;
/** How long to wait for the session before toggling (ms). */
const SESSION_CHECK_MS = 700;

/** The Play/Pause key's handler for `player`. */
export function usePlayPauseKey(player: VideoPlayer): () => void {
    const changed = useRef(0);
    // The wait for the session, cleared as the screen goes: the player is
    // released then, and touching a released player throws
    const pending = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => {
        const sub = player.addListener("playingChange", () => {
            changed.current = Date.now();
        });
        return () => {
            sub.remove();
            pending.current.forEach(clearTimeout);
            pending.current.clear();
        };
    }, [player]);
    return useCallback(() => {
        const pressed = Date.now();
        const timer = setTimeout(() => {
            pending.current.delete(timer);
            if (changed.current < pressed - SESSION_BEFORE_MS) togglePlayer(player);
        }, SESSION_CHECK_MS);
        pending.current.add(timer);
    }, [player]);
}

/** Whether `player` plays now, kept up to date. */
export function useIsPlaying(player: VideoPlayer): boolean {
    const [playing, setPlaying] = useState(player.playing);
    useEffect(() => {
        const sub = player.addListener("playingChange", e => setPlaying(e.isPlaying));
        return () => sub.remove();
    }, [player]);
    return playing;
}
