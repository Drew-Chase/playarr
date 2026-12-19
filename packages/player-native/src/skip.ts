// The parts of playback that follow the clock: the skip button with its
// auto-skip countdown, and the next title's countdown once the credits
// start. Each listens to the player itself, so only the component using it
// draws again as time goes by.
import {useEffect, useRef, useState} from "react";
import type {VideoPlayer} from "expo-video";
import type {PlexMediaItem} from "@playarr/core";
import {useClock} from "./clock";
import {segmentAt, type SkipKind, type SkipSegment} from "./markers";

/** Seconds an auto-skip waits, as on the web. */
export const AUTO_SKIP_S = 5;
/** Seconds the next title's countdown runs, as on the web. */
export const UP_NEXT_S = 10;

export interface Skip {
    /** The intro or recap playing, if any. */
    segment: SkipSegment | undefined;
    /** Seconds left before it is skipped by itself; null when it won't be. */
    countdown: number | null;
    skip: () => void;
}

/**
 * The skippable stretch playing now, and the auto-skip countdown when that
 * kind is set to skip itself. A new stretch (a recap running into the
 * intro) starts the count again.
 */
export function useSkip(player: VideoPlayer, segments: SkipSegment[], autoSkip: Partial<Record<SkipKind, boolean>>, onSeek: (seconds: number) => void): Skip {
    const {position} = useClock(player);
    const segment = segmentAt(segments, position);
    const onSeekRef = useRef(onSeek);
    onSeekRef.current = onSeek;
    const [countdown, setCountdown] = useState<number | null>(null);
    const key = segment ? `${segment.kind}-${segment.start}-${segment.end}` : null;
    const end = segment?.end;
    const auto = !!segment && !!autoSkip[segment.kind];
    useEffect(() => {
        if (!key || end == null || !auto) {
            setCountdown(null);
            return;
        }
        let n = AUTO_SKIP_S;
        setCountdown(n);
        const timer = setInterval(() => {
            n -= 1;
            if (n > 0) {
                setCountdown(n);
                return;
            }
            clearInterval(timer);
            setCountdown(null);
            onSeekRef.current(end);
        }, 1000);
        return () => clearInterval(timer);
    }, [key, end, auto]);
    return {segment, countdown, skip: () => segment && onSeek(segment.end)};
}

export interface UpNext {
    /** Shown: the credits are rolling and there is something next. */
    active: boolean;
    /** Seconds before it plays by itself; null when it won't (or the count is held). */
    countdown: number | null;
    /**
     * Seconds left on the count, kept while it is held (a panel, a pause), so a
     * bar can stay where it stopped and the count carries on from there, as on
     * the web; null when it won't play by itself.
     */
    left: number | null;
    /** Hide the card and stay with the credits. */
    dismiss: () => void;
}

/**
 * The next title's card once the end credits start, counting down to play it
 * when `autoplay` allows (a watch party leaves that to its host). Seeking back
 * before the credits hides it; dismissing it keeps it hidden for this title.
 */
export function useUpNext(player: VideoPlayer, {credits, next, autoplay, paused, onPlay}: {
    /** Where the credits start (seconds), if known. */
    credits: number | null;
    next: PlexMediaItem | undefined;
    autoplay: boolean;
    /** Hold the count, as while a menu is open. */
    paused?: boolean;
    onPlay: () => void;
}): UpNext {
    const {position} = useClock(player);
    const [dismissed, setDismissed] = useState(false);
    const nextKey = next?.ratingKey;
    useEffect(() => setDismissed(false), [nextKey, credits]);
    const active = !!next && credits != null && credits > 0 && position >= credits && !dismissed;
    const onPlayRef = useRef(onPlay);
    onPlayRef.current = onPlay;
    const [countdown, setCountdown] = useState<number | null>(null);
    // The seconds left, kept across holds and started afresh each time the card shows
    const [left, setLeft] = useState(UP_NEXT_S);
    const leftRef = useRef(UP_NEXT_S);
    useEffect(() => {
        if (active) return;
        leftRef.current = UP_NEXT_S;
        setLeft(UP_NEXT_S);
    }, [active, nextKey]);
    const counting = active && autoplay && !paused;
    useEffect(() => {
        if (!counting) {
            setCountdown(null);
            return;
        }
        let n = leftRef.current;
        setCountdown(n);
        const timer = setInterval(() => {
            n -= 1;
            leftRef.current = Math.max(n, 0);
            setLeft(leftRef.current);
            if (n > 0) {
                setCountdown(n);
                return;
            }
            clearInterval(timer);
            setCountdown(null);
            onPlayRef.current();
        }, 1000);
        return () => clearInterval(timer);
    }, [counting]);
    return {active, countdown, left: active && autoplay ? left : null, dismiss: () => setDismissed(true)};
}
