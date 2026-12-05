import type {PlexMediaItem} from "./types.ts";

export type SkipKind = "intro" | "recap";

export interface SkipSegment {
    kind: SkipKind;
    start: number; // seconds
    end: number;   // seconds
}

/** Chapter titles that mark a "Previously on…" recap. */
export const RECAP_PATTERN = /previously|recap|last (time|week|season|episode) on|story so far|in the last episode/i;

/** Longest chapter still treated as a recap; guards against mislabeled whole-episode chapters. */
const MAX_RECAP_SECONDS = 10 * 60;

export function isRecapChapterTitle(title: string | undefined): boolean {
    return !!title && RECAP_PATTERN.test(title);
}

/** Skippable regions of an item: Plex intro markers plus recap chapters. */
export function getSkipSegments(item: PlexMediaItem): SkipSegment[] {
    const segments: SkipSegment[] = [];

    for (const m of item.Marker ?? []) {
        if (m.type === "intro") {
            segments.push({kind: "intro", start: m.startTimeOffset / 1000, end: m.endTimeOffset / 1000});
        }
    }

    for (const c of item.Chapter ?? []) {
        const length = (c.endTimeOffset - c.startTimeOffset) / 1000;
        if (isRecapChapterTitle(c.tag) && length > 0 && length <= MAX_RECAP_SECONDS) {
            segments.push({kind: "recap", start: c.startTimeOffset / 1000, end: c.endTimeOffset / 1000});
        }
    }

    return segments;
}
