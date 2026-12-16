import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api, ApiError} from "../lib/api.ts";
import {requestTitle} from "../lib/requests.ts";
import {usePreferences} from "../lib/preferences.ts";
import type {PlexMediaItem, TmdbItem, WatchlistEntry} from "../lib/types.ts";
import {useAuth} from "../providers/AuthProvider.tsx";

const KEY = ["watchlist"];

/** A title as the watchlist knows it: an item in Plex, or a TMDB title. */
export type WatchlistTitle =
    | { ratingKey: string; title: string }
    | { mediaType: "movie" | "tv"; tmdbId: number; title: string; year?: number; poster?: string };

export const plexTitle = (item: PlexMediaItem): WatchlistTitle => ({ratingKey: item.ratingKey, title: item.title});

export function tmdbTitle(item: Pick<TmdbItem, "id" | "title" | "name" | "release_date" | "first_air_date" | "poster_path">, mediaType: "movie" | "tv"): WatchlistTitle {
    const year = Number((item.release_date || item.first_air_date || "").slice(0, 4));
    return {mediaType, tmdbId: item.id, title: item.title || item.name || "Unknown", year: year || undefined, poster: item.poster_path ?? undefined};
}

const same = (e: WatchlistEntry, t: WatchlistTitle) =>
    "ratingKey" in t ? e.ratingKey === t.ratingKey : e.tmdbId === t.tmdbId && e.mediaType === t.mediaType;

/** The signed-in user's watchlist, newest first. Guests share an account, so they have none. */
export function useWatchlist() {
    const {isAuthenticated, isGuest} = useAuth();
    return useQuery({
        queryKey: KEY,
        queryFn: () => api.get<WatchlistEntry[]>("/watchlist"),
        enabled: isAuthenticated && !isGuest,
        staleTime: 5 * 60_000,
    });
}

/** Whether one title is on the list, and a way to put it there or take it off. */
export function useOnWatchlist(title: WatchlistTitle) {
    const {isAuthenticated, isGuest, can} = useAuth();
    const qc = useQueryClient();
    const available = isAuthenticated && !isGuest;
    const {watchlist} = usePreferences();
    const autoRequest = watchlist.autoRequest && can("arr.request");
    // Every card asks this, so each only re-renders when its own answer changes
    const {data: entryId} = useQuery({
        queryKey: KEY,
        queryFn: () => api.get<WatchlistEntry[]>("/watchlist"),
        enabled: available,
        staleTime: 5 * 60_000,
        select: list => list.find(e => same(e, title))?.id ?? null,
    });
    const refresh = () => qc.invalidateQueries({queryKey: KEY});
    const failed = (what: string) => (err: unknown) =>
        toast.error(`Could not ${what}: ${err instanceof Error ? err.message : String(err)}`);

    const add = useMutation({
        mutationFn: () => api.post<WatchlistEntry>("/watchlist", title),
        onSuccess: async (entry) => {
            void refresh();
            // Only when Plex was asked and doesn't have it
            if (!autoRequest || entry.ratingKey || !entry.checkedAt || !entry.tmdbId) {
                toast.success(`Added "${title.title}" to your watchlist`);
                return;
            }
            try {
                await requestTitle(entry.mediaType, entry.tmdbId, entry.poster);
                void qc.invalidateQueries({queryKey: ["requests"]});
                void qc.invalidateQueries({queryKey: [entry.mediaType === "movie" ? "radarr" : "sonarr"]});
                toast.success(`Added "${title.title}" to your watchlist and requested it`);
            } catch (err) {
                // Already in Radarr or Sonarr, or requested before: nothing is missing
                if (err instanceof ApiError && err.status === 409 && !err.message.startsWith("You can")) {
                    toast.success(`Added "${title.title}" to your watchlist`, {description: err.message});
                    return;
                }
                toast.warning(`Added "${title.title}" to your watchlist, but couldn't request it: ${err instanceof Error ? err.message : String(err)}`);
            }
        },
        onError: failed("add it to your watchlist"),
    });

    const remove = useMutation({
        mutationFn: (id: number) => api.delete<{ success: boolean }>(`/watchlist/${id}`),
        onSuccess: (_, id) => {
            qc.setQueryData<WatchlistEntry[]>(KEY, old => old?.filter(e => e.id !== id));
            toast.success(`Removed "${title.title}" from your watchlist`);
            void refresh();
        },
        onError: failed("remove it from your watchlist"),
    });

    return {
        /** False for guests, who have no watchlist. */
        available,
        listed: entryId != null,
        busy: add.isPending || remove.isPending,
        toggle: () => {
            if (add.isPending || remove.isPending || entryId === undefined) return;
            if (entryId != null) remove.mutate(entryId);
            else add.mutate();
        },
    };
}
