// The signed-in user's preferences, kept on the server (`/preferences`):
// navigation, Home rows, saved views, watchlist and language choices. Shared
// by the web and the apps so a Home arranged on one looks the same on the others.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api} from "./api.ts";
import type {PlexLibrary} from "./types.ts";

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

export interface Preferences {
    navigation?: Partial<NavigationPrefs>;
    home?: Partial<HomePrefs>;
    views?: { items?: SavedView[] };
    /** `autoRequest`: ask Radarr or Sonarr for titles saved to the watchlist that Plex doesn't have. */
    watchlist?: { autoRequest?: boolean };
    languages?: { audio: string | null; subtitles: string | null; mode: string | null; sdh: boolean };
}

export const PREFERENCES_KEY = ["preferences"];

const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** The signed-in user's preferences, with defaults filled in. */
export function usePreferences(enabled = true) {
    const {data, isLoading} = useQuery({
        queryKey: PREFERENCES_KEY,
        queryFn: () => api.get<Preferences>("/preferences"),
        enabled,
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

/** Save (or with `null`, reset) one preference; the UI updates at once and rolls back on failure. */
export function useSavePreference<K extends keyof Preferences>(key: K, onError?: (err: Error) => void) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (value: Preferences[K] | null) => value == null
            ? api.delete<{ success: boolean }>(`/preferences/${key}`)
            : api.put<{ success: boolean }>(`/preferences/${key}`, value),
        onMutate: async (value) => {
            await qc.cancelQueries({queryKey: PREFERENCES_KEY});
            const previous = qc.getQueryData<Preferences>(PREFERENCES_KEY);
            qc.setQueryData<Preferences>(PREFERENCES_KEY, old => {
                const next = {...(old ?? {})};
                if (value == null) delete next[key];
                else next[key] = value;
                return next;
            });
            return {previous};
        },
        onError: (err, _, context) => {
            if (context?.previous !== undefined) qc.setQueryData(PREFERENCES_KEY, context.previous);
            onError?.(err instanceof Error ? err : new Error(String(err)));
        },
        onSettled: () => void qc.invalidateQueries({queryKey: PREFERENCES_KEY}),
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
