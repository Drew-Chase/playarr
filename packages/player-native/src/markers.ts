// Intros, recaps and credits: what can be skipped and where the credits
// start, as the web player works them out (apps/web/src/lib/skipSegments.ts).
// Plex's markers and chapters come from the file and win; TheIntroDB fills in
// what they leave out.
import type {IntroDbData, IntroDbSegment, PlexMediaItem} from "@playarr/core";

export type SkipKind = "intro" | "recap";

/** A stretch that can be skipped, in seconds. */
export interface SkipSegment {
    kind: SkipKind;
    start: number;
    end: number;
}

/** Chapter titles that mark a "Previously on…" recap. */
const RECAP_PATTERN = /previously|recap|last (time|week|season|episode) on|story so far|in the last episode/i;

/** Longest stretch still taken for a recap; guards against a whole episode named "Recap". */
const MAX_RECAP_SECONDS = 10 * 60;

function fromIntroDb(kind: SkipKind, segments: IntroDbSegment[] | undefined): SkipSegment[] {
    return (segments ?? []).map(s => ({kind, start: s.start_ms / 1000, end: s.end_ms / 1000}));
}

const plausibleRecap = (s: SkipSegment) => s.end > s.start && s.end - s.start <= MAX_RECAP_SECONDS;

/** Plex markers of a type with a usable range, so broken ones don't hide TheIntroDB's. */
function validMarkers(item: PlexMediaItem, type: string) {
    return (item.Marker ?? []).filter(m =>
        m.type === type
        && Number.isFinite(m.startTimeOffset)
        && Number.isFinite(m.endTimeOffset)
        && m.endTimeOffset > m.startTimeOffset);
}

/** The stretches of a title that can be skipped. */
export function skipSegments(item: PlexMediaItem | undefined, introDb?: IntroDbData): SkipSegment[] {
    if (!item) return [];
    let intros: SkipSegment[] = validMarkers(item, "intro")
        .map(m => ({kind: "intro", start: m.startTimeOffset / 1000, end: m.endTimeOffset / 1000}));
    if (intros.length === 0) intros = fromIntroDb("intro", introDb?.intro);

    let recaps: SkipSegment[] = (item.Chapter ?? [])
        .filter(c => !!c.tag && RECAP_PATTERN.test(c.tag))
        .map(c => ({kind: "recap" as const, start: c.startTimeOffset / 1000, end: c.endTimeOffset / 1000}))
        .filter(plausibleRecap);
    if (recaps.length === 0) recaps = fromIntroDb("recap", introDb?.recap).filter(plausibleRecap);

    return [...recaps, ...intros].filter(s => s.end > s.start);
}

/** Where the end credits start (seconds): the last Plex credits marker, else TheIntroDB's. */
export function creditsStart(item: PlexMediaItem | undefined, introDb?: IntroDbData): number | null {
    if (!item) return null;
    const markers = validMarkers(item, "credits");
    if (markers.length > 0) return Math.max(...markers.map(m => m.startTimeOffset)) / 1000;
    const credits = introDb?.credits ?? [];
    return credits.length > 0 ? Math.max(...credits.map(c => c.start_ms)) / 1000 : null;
}

/** The segment playing at a time, if any. */
export function segmentAt(segments: SkipSegment[], seconds: number): SkipSegment | undefined {
    return segments.find(s => seconds >= s.start && seconds < s.end);
}
