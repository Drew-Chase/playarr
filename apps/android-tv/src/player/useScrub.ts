// Seeking with the remote, as TV players do: each Left or Right moves a
// target 10 s, holding one moves it faster the longer it is held, and the
// video jumps there only once the keys rest for a moment (or OK is pressed),
// so a transcode isn't asked for every stop on the way.
//
// The target is kept in a small store, not in the screen's state: a held key
// moves it five times a second, and only the scrubber (useScrubTarget) draws
// again for that. The screen hears only whether a seek is going on.
import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from "react";

/** How far one press moves the target (seconds). */
export const STEP_S = 10;
/** How long the keys rest before the target is played (ms). */
const COMMIT_MS = 900;
/** How often a held key moves the target (ms). */
const HOLD_TICK_MS = 200;
/** How far each tick of a hold moves, growing every HOLD_GEAR_MS held (seconds). */
const HOLD_STEPS = [10, 20, 30, 60, 120];
const HOLD_GEAR_MS = 1500;

/** Where the viewer is seeking to, for the scrubber. */
export interface ScrubTarget {
    subscribe: (listener: () => void) => () => void;
    /** Seconds; null when not seeking. */
    get: () => number | null;
}

export interface Scrub {
    /** A seek is going on (the target is set). Changes only as one starts or ends. */
    seeking: boolean;
    target: ScrubTarget;
    /** One press: -1 back, 1 ahead. */
    nudge: (dir: -1 | 1, step?: number) => void;
    /** A held key: moves until release(). */
    hold: (dir: -1 | 1) => void;
    release: () => void;
    /** Play the target now (OK). */
    commit: () => void;
    /** Drop the target and stay where the video is. */
    cancel: () => void;
}

/**
 * @param now where the video is (seconds), for the first move: the start
 *   point still on its way counts, so a seek while loading starts from there
 * @param length the length (seconds), the end of the range
 * @param onSeek play from a point (seconds)
 */
export function useScrub(now: () => number, length: () => number, onSeek: (seconds: number) => void): Scrub {
    const [seeking, setSeeking] = useState(false);
    const targetRef = useRef<number | null>(null);
    const listeners = useRef(new Set<() => void>()).current;
    const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const holdTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const latest = useRef({now, length, onSeek});
    latest.current = {now, length, onSeek};

    const set = (t: number | null) => {
        targetRef.current = t;
        setSeeking(t != null);
        listeners.forEach(l => l());
    };
    const clearCommit = () => {
        if (commitTimer.current) clearTimeout(commitTimer.current);
        commitTimer.current = null;
    };
    const stopHold = () => {
        if (holdTimer.current) clearInterval(holdTimer.current);
        holdTimer.current = null;
    };

    const target = useRef<ScrubTarget>({
        subscribe: listener => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
        get: () => targetRef.current,
    }).current;

    const commit = useCallback(() => {
        clearCommit();
        stopHold();
        const t = targetRef.current;
        if (t == null) return;
        set(null);
        latest.current.onSeek(t);
    }, []);

    const move = useCallback((by: number) => {
        const len = latest.current.length();
        const from = targetRef.current ?? latest.current.now();
        const to = Math.max(0, len > 0 ? Math.min(len - 1, from + by) : from + by);
        set(to);
    }, []);

    const later = useCallback(() => {
        clearCommit();
        commitTimer.current = setTimeout(commit, COMMIT_MS);
    }, [commit]);

    const nudge = useCallback((dir: -1 | 1, step = STEP_S) => {
        stopHold();
        move(dir * step);
        later();
    }, [move, later]);

    const hold = useCallback((dir: -1 | 1) => {
        clearCommit();
        stopHold();
        const started = Date.now();
        move(dir * HOLD_STEPS[0]);
        holdTimer.current = setInterval(() => {
            const gear = Math.min(HOLD_STEPS.length - 1, Math.floor((Date.now() - started) / HOLD_GEAR_MS));
            move(dir * HOLD_STEPS[gear]);
        }, HOLD_TICK_MS);
    }, [move]);

    const release = useCallback(() => {
        if (!holdTimer.current) return;
        stopHold();
        later();
    }, [later]);

    const cancel = useCallback(() => {
        clearCommit();
        stopHold();
        set(null);
    }, []);

    // Leaving the player mid-seek: no timer fires into a closed screen
    useEffect(() => () => {
        clearCommit();
        stopHold();
    }, []);

    return {seeking, target, nudge, hold, release, commit, cancel};
}

/** The seek target (seconds; null when not seeking), drawing again only where it is used. */
export function useScrubTarget(target: ScrubTarget): number | null {
    return useSyncExternalStore(target.subscribe, target.get);
}
