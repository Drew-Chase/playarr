// The signed-in person's watchlist (/api/watchlist), kept on the Playarr server.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type PlexMediaItem, type WatchlistEntry} from "@playarr/core";
import {toast} from "@playarr/ui-native";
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
