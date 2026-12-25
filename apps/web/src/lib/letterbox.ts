import {useCallback, useEffect, useState, useSyncExternalStore} from "react";
import Hls from "hls.js";
import type {BifData} from "@playarr/core";
import {createSegmentSampler} from "./segmentFrames.ts";

/**
 * How the picture fills the screen. Films are often stored with black bars
 * burned into a 16:9 frame, which on a 21:9 or 32:9 screen leaves bars on all
 * four sides.
 *
 * - fit: the whole frame, as stored
 * - crop: zoom until the detected black bars are gone, nothing else is cut;
 *   follows titles that change shape from scene to scene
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
    | { state: "none"; mixed?: boolean }
    /** `mixed`: the shape changes during this title, and this is the shape right now. */
    | { state: "bars"; ratio: number; mixed?: boolean }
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

/* Measuring ──────────────────────────────────────────────────────────────── */

/** Film shapes bars are burned in for; a measurement must land near one. */
const FILM_RATIOS = [1.85, 2.0, 2.2, 2.35, 2.39, 2.55, 2.76];
const SAMPLE_WIDTH = 160;
const DARK = 24;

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

/* Looking at one picture ─────────────────────────────────────────────────── */

/** What one picture shows: a film ratio, or null for no bars. */
export type Verdict = number | null;

let sampleCanvas: HTMLCanvasElement | null = null;
let sampleContext: CanvasRenderingContext2D | null = null;

/**
 * Measures the bars in a frame of the playing video, a thumbnail or a decoded
 * frame; undefined when the picture can't say (dark scenes, titles). Throws
 * when the browser won't let the page read the picture.
 */
export function judgeFrame(source: CanvasImageSource, width: number, height: number): Verdict | undefined {
    if (!width || !height) return undefined;
    sampleCanvas ??= document.createElement("canvas");
    sampleContext ??= sampleCanvas.getContext("2d", {willReadFrequently: true});
    if (!sampleContext) throw new Error("no canvas");
    const aspect = width / height;
    sampleCanvas.width = SAMPLE_WIDTH;
    sampleCanvas.height = Math.max(1, Math.round(SAMPLE_WIDTH / aspect));
    sampleContext.drawImage(source, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const {data} = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
    const share = measureBars(data, sampleCanvas.width, sampleCanvas.height);
    if (share === null) return undefined;
    if (share > 0.97) return null;
    // Bars of no film's shape are a dark scene, not a shape: they say nothing
    return nearestFilmRatio(aspect / share) ?? undefined;
}

/** The shape that cuts less: no bars beats bars, and a squarer film a wider one. */
const taller = (a: Verdict, b: Verdict): Verdict => a === null || b === null ? null : Math.min(a, b);
const isTaller = (a: Verdict, b: Verdict) => a !== b && taller(a, b) === a;
/**
 * Two readings of one shape. A picture this small is a row out now and then,
 * which is the whole difference between 2.35:1 and 2.39:1.
 */
const same = (a: Verdict | undefined, b: Verdict | undefined) =>
    a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) / Math.min(a, b) < 0.04);

/* Remembering what was found ─────────────────────────────────────────────── */

const MEMORY_KEY = "playarr-letterbox";
const MEMORY_SIZE = 300;

function readMemory(): Record<string, number> {
    try {
        const stored = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "{}");
        return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    } catch {
        return {};
    }
}

/** What an earlier play of this title found; 0 is stored for "no bars". */
function recall(key: string): Verdict | undefined {
    const value = readMemory()[key];
    return typeof value !== "number" ? undefined : value > 0 ? value : null;
}

/** Keeps a title's one shape for next time; `undefined` forgets it (its shape changes). */
function remember(key: string, verdict: Verdict | undefined) {
    try {
        const memory = readMemory();
        delete memory[key];
        if (verdict !== undefined) memory[key] = verdict ?? 0;
        const keys = Object.keys(memory);
        for (const old of keys.slice(0, Math.max(0, keys.length - MEMORY_SIZE))) delete memory[old];
        localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
    } catch {
        // storage unavailable: found again next time
    }
}

/* The shape of the picture, moment by moment ─────────────────────────────── */

/** One picture's shape at one time in the title (seconds). */
interface Sample {
    t: number;
    v: Verdict;
}

/** Pictures in a row that must agree before a shape counts. */
const AGREE = 2;
/** How far a picture speaks for the time around it, in seconds. */
const NEAR = 20;

function freshSession(key: string) {
    return {
        /** The title and version being played. */
        key,
        /** Every picture measured so far, in time order. */
        samples: [] as Sample[],
        /** The one shape of a title that keeps its shape. */
        uniform: undefined as Verdict | undefined,
        /** The shape changes during this title (IMAX scenes, a show that mixes 16:9 and 21:9). */
        mixed: false,
        /** The thumbnails have been read from end to end. */
        dense: false,
        /** What the player was last told to show. */
        applied: undefined as Verdict | undefined,
        remembered: undefined as Verdict | undefined,
    };
}

let session = freshSession("");
/** While the player is cropping: works the shape out again for this moment. */
let recompute: (() => void) | null = null;

function publish(verdict: Verdict) {
    session.applied = verdict;
    const mixed = session.mixed || undefined;
    setDetection(verdict ? {state: "bars", ratio: verdict, mixed} : {state: "none", mixed});
}

/** Starts over for another title or version, from what was found last time if anything. */
export function resetDetection(key: string) {
    if (session.key === key) return;
    session = freshSession(key);
    const known = recall(key);
    if (known === undefined) {
        setDetection({state: "looking"});
    } else {
        session.uniform = session.remembered = known;
        publish(known);
    }
}

function insert({t, v}: Sample) {
    const {samples} = session;
    let lo = 0;
    let hi = samples.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (samples[mid].t < t) lo = mid + 1;
        else hi = mid;
    }
    const near = [samples[lo - 1], samples[lo]].find(s => s && Math.abs(s.t - t) < 0.2);
    if (near) near.v = v;
    else samples.splice(lo, 0, {t, v});
}

/** Looks at all the pictures so far: is this one shape throughout, or several? */
function assess() {
    /** Each shape seen: its longest run of pictures, and how often each reading of it came up. */
    const seen: { v: Verdict; longest: number; readings: Map<Verdict, number> }[] = [];
    let run = 0;
    let last: typeof seen[number] | undefined;
    for (const {v} of session.samples) {
        let shape = seen.find(s => same(s.v, v));
        if (!shape) seen.push(shape = {v, longest: 0, readings: new Map()});
        run = shape === last ? run + 1 : 1;
        last = shape;
        if (run > shape.longest) shape.longest = run;
        shape.readings.set(v, (shape.readings.get(v) ?? 0) + 1);
    }
    // A shape seen once may be a dark scene misread; seen twice in a row it is real.
    // Each goes by its most common reading.
    const shapes = seen.filter(s => s.longest >= AGREE)
        .map(s => [...s.readings].reduce((a, b) => b[1] > a[1] ? b : a)[0]);
    if (shapes.length > 1) {
        if (!session.mixed) {
            session.mixed = true;
            session.remembered = undefined;
            remember(session.key, undefined);
        }
    } else if (shapes.length === 1 && !session.mixed) {
        session.uniform = shapes[0];
        if (session.remembered !== shapes[0]) {
            session.remembered = shapes[0];
            remember(session.key, shapes[0]);
        }
    }
}

function settle() {
    assess();
    if (recompute) recompute();
    else if (!session.mixed && session.uniform !== undefined) publish(session.uniform);
}

/** Pictures with their times, from the thumbnails or the buffered segments. */
export function reportFrames(key: string, frames: Sample[]) {
    resetDetection(key);
    if (!frames.length) return;
    frames.forEach(insert);
    settle();
}

/**
 * The shape the pictures around `time` show. Between two that differ, the
 * taller one: the change falls somewhere between them, and showing bars for a
 * moment is better than cutting the picture.
 */
function shapeAt(time: number): Verdict | undefined {
    const {samples} = session;
    let lo = 0;
    let hi = samples.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (samples[mid].t <= time) lo = mid + 1;
        else hi = mid;
    }
    const before = samples[lo - 1] && time - samples[lo - 1].t <= NEAR ? samples[lo - 1] : undefined;
    const after = samples[lo] && samples[lo].t - time <= NEAR ? samples[lo] : undefined;
    if (before && after) return taller(before.v, after.v);
    return (before ?? after)?.v;
}

/* Where the pictures come from ───────────────────────────────────────────── */

/** Thumbnails looked at first, spread over the film, for an answer at once. */
const SURVEY_FRAMES = 12;
/** The most thumbnails read in all; longer titles are read at wider steps. */
const SCAN_FRAMES = 2400;
const SCAN_BATCH = 24;

/**
 * First choice: the seek bar's thumbnails. They are already downloaded and
 * cover the whole title, so a film with one shape is known before its first
 * frame plays, and one that changes shape gets a map of where it changes.
 * `near` is where playback starts (seconds): that part is read first.
 */
export async function surveyThumbnails(key: string, bif: BifData, skip: (time: number) => boolean, near = 0) {
    resetDetection(key);
    if (session.dense) return;
    const usable = bif.images.filter(e => e.size > 0 && e.offset + e.size <= bif.buffer.byteLength);
    if (usable.length < 3) return;
    const stale = () => session.key !== key;

    const judge = async (entry: typeof usable[number]): Promise<Sample | null> => {
        const t = entry.timestampMs / 1000;
        if (skip(t)) return null;
        try {
            const bitmap = await createImageBitmap(new Blob([bif.buffer.slice(entry.offset, entry.offset + entry.size)], {type: "image/jpeg"}));
            const v = judgeFrame(bitmap, bitmap.width, bitmap.height);
            bitmap.close();
            return v === undefined ? null : {t, v};
        } catch {
            return null; // a thumbnail that won't decode says nothing
        }
    };
    const read = async (entries: typeof usable) => {
        const frames = (await Promise.all(entries.map(judge))).filter((f): f is Sample => f !== null);
        if (!stale()) reportFrames(key, frames);
    };

    // The middle of the film first: the ends are logos and credits
    const first = new Set<typeof usable[number]>();
    for (let i = 0; i < SURVEY_FRAMES; i++) first.add(usable[Math.floor(usable.length * (0.1 + (0.8 * (i + 0.5)) / SURVEY_FRAMES))]);
    await read([...first]);

    const step = Math.ceil(usable.length / SCAN_FRAMES);
    const rest = usable
        .filter((entry, i) => i % step === 0 && !first.has(entry))
        .sort((a, b) => Math.abs(a.timestampMs / 1000 - near) - Math.abs(b.timestampMs / 1000 - near));
    for (let i = 0; i < rest.length; i += SCAN_BATCH) {
        if (stale()) return;
        await read(rest.slice(i, i + SCAN_BATCH));
        // Let the player breathe between batches
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (!stale()) session.dense = true;
}

/**
 * Second choice, for titles without thumbnails: the first frame of each
 * segment hls.js buffers, which arrive ahead of playback. Does nothing where
 * the browser can't decode them; the frame on screen is the last resort.
 */
export function watchSegments(hls: Hls, key: string, skipRef: { current: (time: number) => boolean }) {
    // Thumbnails already cover the title
    const covered = () => session.key !== key || session.dense;
    if (session.key === key && session.dense) return;
    const sampler = createSegmentSampler((frame, start) => {
        try {
            if (!covered() && !skipRef.current(start)) {
                const v = judgeFrame(frame, frame.displayWidth, frame.displayHeight);
                if (v !== undefined) reportFrames(key, [{t: start, v}]);
            }
        } catch {
            sampler?.stop();
        } finally {
            frame.close();
        }
    });
    if (!sampler) return;
    hls.on(Hls.Events.BUFFER_CODECS, (_event, data) => {
        const track = data.video ?? data.audiovideo;
        if (track) sampler.codecs(track.codec ?? track.levelCodec, track.initSegment);
    });
    hls.on(Hls.Events.BUFFER_APPENDING, (_event, data) => {
        if (data.type === "audio") return;
        if (covered()) return sampler.stop();
        sampler.append(data.data, data.frag.start);
    });
    hls.on(Hls.Events.DESTROYING, () => sampler.stop());
}

/** Frames in a row before the picture on screen may ask for more crop than the pictures around it show. */
const INSIST = 8;
/** And where there are no pictures around it to compare with. */
const INSIST_ALONE = 3;

/**
 * While Crop is on: keeps the shape right for the moment being played. It
 * follows the map made from thumbnails and buffered segments, and checks it
 * against the frame on screen, which is also all there is for a title that
 * has neither. Less crop is applied at once; more crop waits until it is sure.
 */
export function useLetterboxDetection(
    videoRef: { current: HTMLVideoElement | null },
    active: boolean,
    resetKey: string,
    /** Times to leave alone, like intros and recaps. */
    skipRef?: { current: (time: number) => boolean },
) {
    useEffect(() => resetDetection(resetKey), [resetKey]);

    useEffect(() => {
        if (!active) return;
        let timer = 0;
        let readable = true;
        let lastTime = -1;
        let lastLooked = -1;
        let lastKept = -Infinity;
        /** The shape the frames on screen have shown, and how many in a row. */
        let streak: { v: Verdict | undefined; n: number } = {v: undefined, n: 0};
        let unsure = true;
        /** Looks in a row that settled nothing; a title that never says is looked at less often. */
        let fruitless = 0;

        const step = () => {
            if (session.key !== resetKey) return;
            const video = videoRef.current;
            const time = video?.currentTime ?? 0;
            if (Math.abs(time - lastTime) > 2) streak = {v: undefined, n: 0}; // a seek
            lastTime = time;

            let live: Verdict | undefined;
            // A paused picture is one picture, however often it is looked at
            if (readable && video && video.readyState >= 2 && video.videoWidth && time !== lastLooked && !skipRef?.current(time)) {
                lastLooked = time;
                try {
                    live = judgeFrame(video, video.videoWidth, video.videoHeight);
                } catch {
                    readable = false;
                }
            }
            if (live !== undefined) {
                streak = same(live, streak.v) ? {v: streak.v, n: streak.n + 1} : {v: live, n: 1};
                // Keep it for the map: often while there is no answer, then now and then, and on any change
                if (!same(live, shapeAt(time)) || Math.abs(time - lastKept) > (session.uniform === undefined ? 0.4 : 2)) {
                    lastKept = time;
                    insert({t: time, v: live});
                    assess();
                }
            }

            const around = shapeAt(time);
            let target = session.mixed ? around ?? session.applied : session.uniform;
            unsure = target === undefined;
            if (live !== undefined && !same(live, target)) {
                unsure = true;
                if (target === undefined) {
                    if (streak.n >= AGREE) target = live;
                } else if (isTaller(live, target)) {
                    target = live; // never cut the picture
                } else if (streak.n >= (around === undefined ? INSIST_ALONE : INSIST)) {
                    target = live;
                }
            }
            // Where the shape changes, two readings of one shape must not nudge the zoom back and forth
            if (session.mixed && target !== undefined && session.applied !== undefined && same(target, session.applied)) target = session.applied;
            fruitless = unsure ? fruitless + 1 : 0;
            if (target !== undefined) publish(target);
            else if (!readable && !session.samples.length) setDetection({state: "unavailable"});
        };
        const tick = () => {
            step();
            const wait = unsure ? (fruitless > 40 ? 2000 : 300) : session.mixed ? 400 : session.dense ? 2000 : 1000;
            timer = window.setTimeout(tick, wait);
        };
        recompute = step;
        tick();
        // After a jump the picture may be another shape: don't wait for the next look
        const video = videoRef.current;
        video?.addEventListener("seeked", step);
        return () => {
            video?.removeEventListener("seeked", step);
            window.clearTimeout(timer);
            if (recompute === step) recompute = null;
        };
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
