import {useCallback, useEffect, useState, useSyncExternalStore} from "react";

/**
 * How the picture fills the screen. Films are often stored with black bars
 * burned into a 16:9 frame, which on a 21:9 or 32:9 screen leaves bars on all
 * four sides.
 *
 * - fit: the whole frame, as stored
 * - crop: zoom until the detected black bars are gone, nothing else is cut
 * - fill: cover the screen, cutting the picture's edges if needed
 * - scope: as crop, but assume a 2.39:1 film without looking at the picture
 *   (for browsers that won't let the page read video frames)
 *
 * Personal and per browser: nothing here reaches a watch party.
 */
export type FrameMode = "fit" | "crop" | "fill" | "scope";

export const FRAME_MODES: { key: FrameMode; label: string; hint: string }[] = [
    {key: "fit", label: "Fit", hint: "The whole frame, as stored"},
    {key: "crop", label: "Crop black bars", hint: "Zoom past bars in the picture"},
    {key: "fill", label: "Fill screen", hint: "Cover the screen, cutting the edges"},
    {key: "scope", label: "Crop to 2.39:1", hint: "For widescreen films, without detection"},
];

const KEY = "playarr-frame-mode";
const EVENT = "playarr-frame-mode-change";

function readMode(): FrameMode {
    try {
        const v = localStorage.getItem(KEY);
        return FRAME_MODES.some(m => m.key === v) ? v as FrameMode : "fit";
    } catch {
        return "fit";
    }
}

export function useFrameMode(): [FrameMode, (mode: FrameMode) => void] {
    const [mode, setMode] = useState(readMode);
    useEffect(() => {
        const sync = (e: Event) => {
            if (e instanceof StorageEvent && e.key !== null && e.key !== KEY) return;
            setMode(readMode());
        };
        window.addEventListener(EVENT, sync);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(EVENT, sync);
            window.removeEventListener("storage", sync);
        };
    }, []);
    const set = useCallback((next: FrameMode) => {
        try {
            localStorage.setItem(KEY, next);
        } catch {
            // storage unavailable; keep it for this page only
        }
        setMode(next);
        window.dispatchEvent(new Event(EVENT));
    }, []);
    return [mode, set];
}

/* What the detector found, shared with the settings menu ─────────────────── */

export type Detection =
    | { state: "looking" }
    | { state: "none" }
    | { state: "bars"; ratio: number }
    /** The browser won't let the page read frames. */
    | { state: "unavailable" };

let detection: Detection = {state: "looking"};
const listeners = new Set<() => void>();

function setDetection(next: Detection) {
    if (JSON.stringify(next) === JSON.stringify(detection)) return;
    detection = next;
    listeners.forEach(l => l());
}

export function useDetection(): Detection {
    return useSyncExternalStore(
        l => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        () => detection,
    );
}

/* Detection ──────────────────────────────────────────────────────────────── */

/** Film shapes bars are burned in for; a measurement must land near one. */
const FILM_RATIOS = [1.85, 2.0, 2.2, 2.35, 2.39, 2.55, 2.76];
const SAMPLE_WIDTH = 160;
const DARK = 24;
const AGREE = 4;

/** Bars measured in one frame, as the picture's share of the frame height, or null. */
export function measureBars(data: Uint8ClampedArray, width: number, height: number): number | null {
    const rowLuma = (y: number) => {
        let max = 0;
        let sum = 0;
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            sum += l;
            if (l > max) max = l;
        }
        return {max, avg: sum / width};
    };
    // A row is bar when nothing in it is brighter than near-black.
    const isBar = (y: number) => rowLuma(y).max <= DARK;
    let top = 0;
    while (top < height / 2 && isBar(top)) top++;
    let bottom = 0;
    while (bottom < height / 2 && isBar(height - 1 - bottom)) bottom++;
    const picture = height - top - bottom;
    if (picture <= height * 0.3) return null; // a dark frame, not bars
    // The picture itself must have something in it, or we can't tell bars from a dark scene.
    let lit = 0;
    for (let y = top; y < height - bottom; y += 2) if (rowLuma(y).avg > DARK * 1.5) lit++;
    if (lit < picture / 2 / 3) return null;
    // Burned-in bars are the same above and below.
    if (Math.abs(top - bottom) > Math.max(2, height * 0.02)) return null;
    return picture / height;
}

/** The nearest film ratio to a measured one, if it is close. */
export function nearestFilmRatio(ratio: number): number | null {
    const best = FILM_RATIOS.reduce((a, b) => Math.abs(b - ratio) < Math.abs(a - ratio) ? b : a);
    return Math.abs(best - ratio) / best <= 0.03 ? best : null;
}

/**
 * Watches the picture every two seconds while it plays and reports the film
 * ratio once several frames in a row agree. Stays quiet during dark scenes,
 * and anything that isn't bars top and bottom of a known film shape.
 */
export function useLetterboxDetection(
    videoRef: { current: HTMLVideoElement | null },
    active: boolean,
    resetKey: string,
    /** Times to leave alone, like intros and recaps. */
    skipRef?: { current: (time: number) => boolean },
) {
    useEffect(() => {
        setDetection({state: "looking"});
    }, [resetKey]);

    useEffect(() => {
        if (!active) return;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", {willReadFrequently: true});
        if (!ctx) {
            setDetection({state: "unavailable"});
            return;
        }
        const recent: (number | null)[] = [];
        let found = false;
        const sample = () => {
            const video = videoRef.current;
            if (!video || video.paused || video.readyState < 2 || !video.videoWidth) return;
            if (skipRef?.current(video.currentTime)) return;
            const aspect = video.videoWidth / video.videoHeight;
            canvas.width = SAMPLE_WIDTH;
            canvas.height = Math.round(SAMPLE_WIDTH / aspect);
            let data: Uint8ClampedArray;
            try {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            } catch {
                setDetection({state: "unavailable"});
                return;
            }
            const share = measureBars(data, canvas.width, canvas.height);
            // Frames with nothing to say (dark scenes, titles) don't count either way.
            if (share === null) return;
            const ratio = share > 0.97 ? null : nearestFilmRatio(aspect / share);
            recent.push(ratio);
            if (recent.length > AGREE) recent.shift();
            if (recent.length < AGREE) return;
            const first = recent[0];
            if (recent.every(r => r === first)) {
                found = true;
                setDetection(first ? {state: "bars", ratio: first} : {state: "none"});
            } else if (!found) {
                setDetection({state: "looking"});
            }
        };
        const timer = window.setInterval(sample, 2000);
        return () => window.clearInterval(timer);
    }, [videoRef, skipRef, active, resetKey]);
}

/**
 * The CSS scale that zooms a frame of `videoAspect`, shown "contain" in a box
 * of `boxAspect`, until a picture of `pictureAspect` inside it fills the box
 * in one direction. 1 when there is nothing to gain.
 */
export function cropScale(videoAspect: number, pictureAspect: number, boxAspect: number): number {
    if (pictureAspect <= videoAspect || boxAspect <= videoAspect) return 1;
    // Shown at full height: the frame is boxH tall and boxH * videoAspect wide.
    // The picture's height share is videoAspect / pictureAspect. Grow until the
    // picture is as tall as the box or the frame as wide as it, whichever comes first.
    return Math.max(1, Math.min(pictureAspect / videoAspect, boxAspect / videoAspect));
}
