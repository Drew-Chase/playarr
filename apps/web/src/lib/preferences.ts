import {useCallback, useEffect, useRef, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "@playarr/core";
import type {PlexLibrary} from "@playarr/core";
import {useAuth} from "../providers/AuthProvider.tsx";

/** Libraries in the navigation: their order, which are pills, which are hidden. */
export interface NavigationPrefs {
    order: string[];
    pinned: string[];
    hidden: string[];
}

/** Home rows: their order and which are hidden. */
export interface HomePrefs {
    order: string[];
    hidden: string[];
}

/** A saved library view: a named set of filters and a sort. */
export interface SavedView {
    id: string;
    name: string;
    sectionId: string;
    /** The library page's query string. */
    query: string;
    /** Shown in the navigation. */
    pinned: boolean;
}

/** The languages videos start in; "" leaves the choice to Plex. */
export interface LanguagePrefs {
    audio: string;
    subtitles: string;
    /** When to show subtitles. */
    mode: "plex" | "manual" | "forced" | "foreign" | "always";
    sdh: boolean;
}

interface Preferences {
    navigation?: Partial<NavigationPrefs>;
    home?: Partial<HomePrefs>;
    views?: { items?: SavedView[] };
    /** `autoRequest`: ask Radarr or Sonarr for titles saved to the watchlist that Plex doesn't have. */
    watchlist?: { autoRequest?: boolean };
    languages?: { audio: string | null; subtitles: string | null; mode: string | null; sdh: boolean };
}

const KEY = ["preferences"];

const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** The signed-in user's preferences, stored on the server. */
export function usePreferences() {
    const {isAuthenticated} = useAuth();
    const {data, isLoading} = useQuery({
        queryKey: KEY,
        queryFn: () => api.get<Preferences>("/preferences"),
        enabled: isAuthenticated,
        staleTime: 5 * 60_000,
        retry: false,
    });
    return {
        isLoading,
        navigation: {order: list(data?.navigation?.order), pinned: list(data?.navigation?.pinned), hidden: list(data?.navigation?.hidden)} as NavigationPrefs,
        home: {order: list(data?.home?.order), hidden: list(data?.home?.hidden)} as HomePrefs,
        views: (Array.isArray(data?.views?.items) ? data.views.items : [])
            .filter(v => v && typeof v.id === "string" && typeof v.name === "string" && typeof v.sectionId === "string" && typeof v.query === "string"),
        watchlist: {autoRequest: data?.watchlist?.autoRequest === true},
        languages: {
            audio: data?.languages?.audio ?? "",
            subtitles: data?.languages?.subtitles ?? "",
            mode: data?.languages?.mode ?? "plex",
            sdh: data?.languages?.sdh === true,
        } as LanguagePrefs,
        hasLanguages: !!data?.languages,
        hasNavigation: !!data?.navigation,
        hasHome: !!data?.home,
    };
}

/** Save (or with `null`, reset) one preference; the UI updates at once. */
export function useSavePreference<K extends keyof Preferences>(key: K) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (value: Preferences[K] | null) => value == null
            ? api.delete<{ success: boolean }>(`/preferences/${key}`)
            : api.put<{ success: boolean }>(`/preferences/${key}`, value),
        onMutate: async (value) => {
            await qc.cancelQueries({queryKey: KEY});
            const previous = qc.getQueryData<Preferences>(KEY);
            qc.setQueryData<Preferences>(KEY, old => {
                const next = {...(old ?? {})};
                if (value == null) delete next[key];
                else next[key] = value;
                return next;
            });
            return {previous};
        },
        onError: (err, _, context) => {
            if (context?.previous !== undefined) qc.setQueryData(KEY, context.previous);
            toast.error(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
        },
        onSettled: () => void qc.invalidateQueries({queryKey: KEY}),
    });
}

/** `ids` sorted by `order`; ids missing from it keep their place at the end. */
export function arrange<T>(items: T[], id: (item: T) => string, order: string[]): T[] {
    const rank = new Map(order.map((k, i) => [k, i]));
    return items
        .map((item, i) => ({item, i, r: rank.get(id(item))}))
        .sort((a, b) => (a.r ?? order.length + a.i) - (b.r ?? order.length + b.i))
        .map(x => x.item);
}

/** Libraries for the navigation, in the user's order, without hidden ones. */
export function navigationLibraries(libraries: PlexLibrary[] | undefined, prefs: NavigationPrefs) {
    const visible = arrange(libraries ?? [], l => l.key, prefs.order).filter(l => !prefs.hidden.includes(l.key));
    return {
        visible,
        pinned: visible.filter(l => prefs.pinned.includes(l.key)),
        unpinned: visible.filter(l => !prefs.pinned.includes(l.key)),
    };
}

/** Playarr's own Home rows, in their default order. */
export const HOME_ROWS: { id: string; title: string; discover?: boolean }[] = [
    {id: "continue-watching", title: "Continue Watching"},
    {id: "watchlist", title: "Your Watchlist"},
    {id: "recently-aired", title: "Recently Aired Episodes"},
    {id: "recently-added-tv", title: "Recently Added TV Shows"},
    {id: "recently-released-movies", title: "Recently Released Movies"},
    {id: "recently-added-movies", title: "Recently Added Movies"},
    {id: "collections", title: "Collections"},
    {id: "playlists", title: "Your Playlists"},
    {id: "recommendations", title: "Because You Watched…"},
    {id: "genres", title: "Top genres in each library"},
    {id: "discover-recent", title: "Recently Released in Discover", discover: true},
    {id: "trending-movies", title: "Trending Movies", discover: true},
    {id: "trending-tv", title: "Trending TV Shows", discover: true},
    {id: "discover-genres", title: "Movies by genre", discover: true},
    {id: "upcoming", title: "Upcoming Movies", discover: true},
];

/** Home row ids to show, in the user's order. */
export function homeRows(prefs: HomePrefs): string[] {
    return arrange(HOME_ROWS, r => r.id, prefs.order).map(r => r.id).filter(id => !prefs.hidden.includes(id));
}

/**
 * A local copy of a saved order to drag around; it follows the saved order
 * whenever that changes. `ref` always holds the latest order, for drop
 * handlers that run before React re-renders.
 */
export function useDraftOrder(saved: string[]) {
    const [order, setOrderState] = useState(saved);
    const ref = useRef(saved);
    const key = saved.join("\n");
    useEffect(() => {
        ref.current = saved;
        setOrderState(saved);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    const setOrder = useCallback((next: string[]) => {
        ref.current = next;
        setOrderState(next);
    }, []);
    return {order, setOrder, ref};
}
