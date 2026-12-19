// Opening the trailer player (app/player/trailer.tsx) from anywhere: the
// details pages' Trailer button and their Extras and Videos rows. Pushed
// over the screen it opens from, so Back (or the clip ending) returns there.
import type {Href, useRouter} from "expo-router";

type TvRouter = Pick<ReturnType<typeof useRouter>, "push">;

export interface TrailerTarget {
    title: string;
    /** A Plex trailer or extra, by its rating key; it wins over the others. */
    plexKey?: string;
    /** A YouTube video's key (TMDB's videos), played through the server's stream. */
    youtubeKey?: string;
    /** With neither key: the title on TMDB, whose trailer (or teaser) is looked up as the player opens. */
    tmdbType?: "movie" | "tv";
    tmdbId?: number;
    /** Over the title in the player; "Trailer" by default. */
    label?: string;
}

/** The trailer player's address and params. */
function trailerHref(t: TrailerTarget): Href {
    return {
        pathname: "/player/trailer",
        params: {
            title: t.title,
            ...t.plexKey ? {plex: t.plexKey} : t.youtubeKey ? {yt: t.youtubeKey}
                : t.tmdbType && t.tmdbId ? {tmdbType: t.tmdbType, tmdbId: String(t.tmdbId)} : {},
            ...t.label ? {label: t.label} : {},
        },
    };
}

/** Play a trailer full screen: a Plex trailer (an extra's rating key) or a YouTube one through the server. */
export function openTrailer(router: TvRouter, t: TrailerTarget): void {
    router.push(trailerHref(t));
}

/** Play a Plex extra (a featurette, a scene…) full screen. No progress is saved. */
export function playExtra(router: TvRouter, ratingKey: string, title?: string, label = "Extra"): void {
    router.push(trailerHref({title: title ?? "", plexKey: ratingKey, label}));
}

/** Plex's kinds of extra, in the order the web's Extras row shows them, with their names. */
export const EXTRA_KINDS: readonly (readonly [subtype: string, label: string])[] = [
    ["trailer", "Trailer"],
    ["behindTheScenes", "Behind the scenes"],
    ["featurette", "Featurette"],
    ["interview", "Interview"],
    ["deletedScene", "Deleted scene"],
    ["sceneOrSample", "Scene"],
    ["short", "Short"],
    ["musicVideo", "Music video"],
];

/** An extra's kind as the player shows it over the title. */
export function extraLabel(subtype: string | undefined): string {
    return EXTRA_KINDS.find(([k]) => k === subtype)?.[1] ?? "Extra";
}
