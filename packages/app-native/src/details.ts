// A Plex title's page without its layout: the item, what Play plays (the item
// itself, or a show's or season's next episode), where it resumes, whether
// it's watched and the toggle, the watchlist toggle, a season's episodes and
// the show's other seasons, and the line of facts under the title. Each app
// draws the page (the phone's apps/mobile/app/item/[id].tsx).
import {useMemo} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {plexApi, type PlexMediaItem, useAllEpisodes, useChildren, useMetadata, useShowOnDeck} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {formatDuration} from "./media";
import {useSession} from "./session";
import {plexTitle, useOnWatchlist} from "./watchlist";

/** "1:02:03" or "12:34". */
export function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** The facts under a title: "S1 · E4", year, rating, length, seasons or episodes. */
export function metaParts(item: PlexMediaItem): string[] {
    const parts: string[] = [];
    if (item.type === "episode") parts.push(`S${item.parentIndex} · E${item.index}`);
    if (item.year) parts.push(String(item.year));
    if (item.contentRating) parts.push(item.contentRating);
    if (item.type === "movie" || item.type === "episode") {
        const d = formatDuration(item.duration);
        if (d) parts.push(d);
    }
    if (item.type === "show" && item.childCount) parts.push(`${item.childCount} season${item.childCount === 1 ? "" : "s"}`);
    if (item.type === "season" && item.leafCount) parts.push(`${item.leafCount} episodes`);
    return parts;
}

/** metaParts as one line. */
export const metaLine = (item: PlexMediaItem): string => metaParts(item).join("  ·  ");

/** Whether an item counts as watched: every episode of a show or season, or a film or episode seen to the end. */
export function isWatched(item: PlexMediaItem): boolean {
    return item.type === "show" || item.type === "season"
        ? !!item.leafCount && (item as PlexMediaItem & { viewedLeafCount?: number }).viewedLeafCount === item.leafCount
        : !!item.viewCount && !item.viewOffset;
}

/** The one before and after `current` in `list`, by ratingKey (a season's neighbours). */
export function neighbours<T extends { ratingKey: string }>(list: T[] | undefined, current: string | undefined): { prev?: T; next?: T } {
    const i = list?.findIndex(x => x.ratingKey === current) ?? -1;
    if (!list || i < 0) return {};
    return {prev: list[i - 1], next: list[i + 1]};
}

/** Everything a Plex title's page shows and does, for `id` (a movie, show, season or episode). */
export function usePlexDetails(id: string) {
    const qc = useQueryClient();
    const {state} = useSession();
    const {data: item, isLoading, error} = useMetadata(id);
    const isShow = item?.type === "show";
    const {data: onDeck} = useShowOnDeck(isShow ? id : "");
    const {data: seasonEpisodes} = useChildren(item?.type === "season" ? id : "");
    // The show's seasons, for a season's page to move between them
    const {data: siblings} = useChildren(item?.type === "season" ? item.parentRatingKey ?? "" : "");
    // A show nobody has started has no On deck episode: its first unwatched one
    const {data: showEpisodes} = useAllEpisodes(isShow && onDeck === null ? id : "");
    const watchlist = useOnWatchlist(item && (item.type === "movie" || item.type === "show") ? plexTitle(item) : undefined);

    // What Play plays: the item itself, or a show's or season's next episode
    const target = useMemo<PlexMediaItem | undefined>(() => {
        if (!item) return undefined;
        if (item.type === "movie" || item.type === "episode") return item;
        if (item.type === "show") return onDeck ?? showEpisodes?.find(e => !e.viewCount) ?? showEpisodes?.[0];
        return seasonEpisodes?.find(e => !e.viewCount || e.viewOffset) ?? seasonEpisodes?.[0];
    }, [item, onDeck, seasonEpisodes, showEpisodes]);

    const watched = !!item && isWatched(item);
    const markWatched = useMutation({
        mutationFn: () => watched ? plexApi.unscrobble(id) : plexApi.scrobble(id),
        onSuccess: () => {
            toast.success(watched ? "Marked unwatched" : "Marked watched");
            return qc.invalidateQueries({queryKey: ["plex"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });

    return {
        item, isLoading, error,
        /** What Play plays. */
        target,
        /** Where Play resumes, in ms; 0 to start from the beginning. */
        resumeAt: target?.viewOffset && target.type !== "show" ? target.viewOffset : 0,
        watched, markWatched, watchlist,
        /**
         * Whether Mark watched is offered: not to the shared guest account,
         * whose watch state everyone using it shares (as in useItemActions).
         */
        canMarkWatched: state.status === "signed-in" && !state.user.isGuest,
        /** A show's next episode, where its seasons open; null when nobody has started it. */
        onDeck,
        /** A season's episodes (on a season's page). */
        seasonEpisodes,
        /** The show's seasons (on a season's page). */
        siblings,
    };
}
