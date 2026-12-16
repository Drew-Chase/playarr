import type {IntroDbData, IntroDbSegment, PlexMediaItem} from "@playarr/core";

export type SkipKind = "intro" | "recap";

export interface SkipSegment {
    kind: SkipKind;
    start: number; // seconds
    end: number;   // seconds
}

/** Chapter titles that mark a "Previously on…" recap. */
export const RECAP_PATTERN = /previously|recap|last (time|week|season|episode) on|story so far|in the last episode/i;

/** Longest region still treated as a recap; guards against mislabeled whole-episode chapters. */
const MAX_RECAP_SECONDS = 10 * 60;

export function isRecapChapterTitle(title: string | undefined): boolean {
    return !!title && RECAP_PATTERN.test(title);
}

function fromIntroDb(kind: SkipKind, segments: IntroDbSegment[] | undefined): SkipSegment[] {
    return (segments ?? []).map(s => ({kind, start: s.start_ms / 1000, end: s.end_ms / 1000}));
}

const isPlausibleRecap = (s: SkipSegment) => s.end > s.start && s.end - s.start <= MAX_RECAP_SECONDS;

/**
 * Plex markers of a type that are actually usable. Markers with missing,
 * non-finite or empty ranges are dropped so that they don't block the
 * TheIntroDB fallback.
 */
function validPlexMarkers(item: PlexMediaItem, type: string) {
    return (item.Marker ?? []).filter(m =>
        m.type === type
        && Number.isFinite(m.startTimeOffset)
        && Number.isFinite(m.endTimeOffset)
        && m.endTimeOffset > m.startTimeOffset);
}

/**
 * Skippable regions of an item. Plex intro markers and recap chapters come
 * from the file itself, so they win; TheIntroDB fills whichever is missing.
 */
export function getSkipSegments(item: PlexMediaItem, introDb?: IntroDbData): SkipSegment[] {
    let intros: SkipSegment[] = validPlexMarkers(item, "intro")
        .map(m => ({kind: "intro", start: m.startTimeOffset / 1000, end: m.endTimeOffset / 1000}));
    if (intros.length === 0) intros = fromIntroDb("intro", introDb?.intro);

    let recaps: SkipSegment[] = (item.Chapter ?? [])
        .filter(c => isRecapChapterTitle(c.tag))
        .map(c => ({kind: "recap" as const, start: c.startTimeOffset / 1000, end: c.endTimeOffset / 1000}))
        .filter(isPlausibleRecap);
    if (recaps.length === 0) recaps = fromIntroDb("recap", introDb?.recap).filter(isPlausibleRecap);

    return [...recaps, ...intros].filter(s => s.end > s.start);
}

/** Where the end credits start (seconds): the Plex credits marker, else TheIntroDB. */
export function getCreditsStart(item: PlexMediaItem, introDb?: IntroDbData): number | null {
    // The last credits region is the end credits (earlier ones can be mid-episode)
    const markers = validPlexMarkers(item, "credits");
    if (markers.length > 0) return Math.max(...markers.map(m => m.startTimeOffset)) / 1000;
    const credits = introDb?.credits ?? [];
    return credits.length > 0 ? Math.max(...credits.map(c => c.start_ms)) / 1000 : null;
}
