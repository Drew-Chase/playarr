// The signed-in person's watchlist (/api/watchlist), kept on the Playarr server.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type PlexMediaItem, type WatchlistEntry} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {art, plexHref, tmdbArt, tmdbHref} from "./media";
import {useUser} from "./session";

const KEY = ["watchlist"];

/** A title as the watchlist knows it: a Plex item, or a TMDB title. */
export type WatchlistTitle =
    | { ratingKey: string; title: string }
    | { mediaType: "movie" | "tv"; tmdbId: number; title: string; year?: number; poster?: string };

export const plexTitle = (item: PlexMediaItem): WatchlistTitle => ({ratingKey: item.ratingKey, title: item.title});

const same = (e: WatchlistEntry, t: WatchlistTitle) =>
    "ratingKey" in t ? e.ratingKey === t.ratingKey : e.tmdbId === t.tmdbId && e.mediaType === t.mediaType;

/** Guests share one account, so they have no watchlist. */
function useHasWatchlist() {
    const user = useUser();
    return !user.isGuest;
}

export function useWatchlist() {
    return useQuery({
        queryKey: KEY,
        queryFn: () => api.get<WatchlistEntry[]>("/watchlist"),
        enabled: useHasWatchlist(),
        staleTime: 5 * 60_000,
    });
}

/** Whether a title is on the list, and a toggle. */
export function useOnWatchlist(title: WatchlistTitle | undefined) {
    const qc = useQueryClient();
    const available = useHasWatchlist();
    const {data: list} = useWatchlist();
    const entry = title ? list?.find(e => same(e, title)) : undefined;
    const refresh = () => qc.invalidateQueries({queryKey: KEY});
    const add = useMutation({
        mutationFn: () => api.post<WatchlistEntry>("/watchlist", title),
        onSuccess: () => {
            toast.success("Added to your watchlist");
            return refresh();
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const remove = useMutation({
        mutationFn: (id: number) => api.delete(`/watchlist/${id}`),
        onSuccess: () => {
            toast.success("Removed from your watchlist");
            return refresh();
        },
        onError: (e: Error) => toast.error(e.message),
    });
    return {
        available,
        onList: !!entry,
        busy: add.isPending || remove.isPending,
        toggle: () => entry ? remove.mutate(entry.id) : add.mutate(),
    };
}

/** The poster of a watchlist entry: Plex's when Plex has it, TMDB's when not. */
export const entryImage = (e: WatchlistEntry) => e.plex?.thumb ? art(e.plex.thumb) : tmdbArt(e.poster);

/** The line under a watchlist entry: its year, or that Plex doesn't have it yet. */
export const entrySubtitle = (e: WatchlistEntry) =>
    e.plex || e.ratingKey ? (e.year ? String(e.year) : undefined) : "Not in Plex yet";

/** Where a watchlist entry opens: its Plex page, or its TMDB page when Plex lacks it. */
export function entryHref(e: WatchlistEntry) {
    const key = e.plex?.ratingKey ?? e.ratingKey;
    if (key) return plexHref(key);
    return e.tmdbId ? tmdbHref(e.mediaType, e.tmdbId) : undefined;
}
