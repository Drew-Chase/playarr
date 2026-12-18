// Home's data without its rows: what the carousel features, Continue
// Watching and On deck merged, the queries behind each Home row, and the rows
// in the order each person chose (Customize Home, or Home & navigation on the
// web: the same preference on the server) with where the Discover heading
// goes. Each app draws the rows; the ids are those of HOME_ROWS in @playarr/core.
import {useMemo} from "react";
import {useQuery} from "@tanstack/react-query";
import {
    api, arrange, type DiscoverResults, HOME_ROWS, homeRows, type HomePrefs, type TmdbGenreGroup, useContinueWatching, useLibraries, useOnDeck,
    usePreferences, useRadarrMovies, useRecentlyAdded, useRecentlyAired, useRecentlyReleasedMovies, useRecommendations, useSavePreference,
} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useUser} from "./session";

/** One Home row in the order shown, and whether the Discover heading goes above it. */
export interface HomeRowSlot {
    id: string;
    discoverHeading: boolean;
}

/** The Home rows this person shows, in their order; the heading goes above the first Discover row. */
export function homeLayout(prefs: HomePrefs): HomeRowSlot[] {
    let heading = false;
    return homeRows(prefs).map(id => {
        const discoverHeading = !!HOME_ROWS.find(r => r.id === id)?.discover && !heading;
        if (discoverHeading) heading = true;
        return {id, discoverHeading};
    });
}

/** The queries behind Home, and what the carousel and Continue Watching show. */
export function useHomeData() {
    const user = useUser();
    const libraries = useLibraries();
    const continueWatching = useContinueWatching();
    const onDeck = useOnDeck();
    const recent = useRecentlyAdded();
    const aired = useRecentlyAired();
    const released = useRecentlyReleasedMovies();
    const recommendations = useRecommendations();
    const radarr = useRadarrMovies();
    const discoverRecent = useQuery({queryKey: ["discover", "recent"], queryFn: () => api.get<DiscoverResults>("/discover/recent")});
    const trending = useQuery({queryKey: ["discover", "trending"], queryFn: () => api.get<DiscoverResults>("/discover/trending")});
    const upcoming = useQuery({queryKey: ["discover", "upcoming"], queryFn: () => api.get<DiscoverResults>("/discover/upcoming")});
    const discoverGenres = useQuery({queryKey: ["discover", "byGenre"], queryFn: () => api.get<TmdbGenreGroup[]>("/discover/by-genre"), staleTime: 60_000});

    // Continue watching and On deck together, without repeats (guests have neither)
    const watching = useMemo(() => {
        if (user.isGuest || (!continueWatching.data && !onDeck.data)) return undefined;
        const seen = new Set<string>();
        return [...continueWatching.data ?? [], ...onDeck.data ?? []].filter(i => !seen.has(i.ratingKey) && !!seen.add(i.ratingKey));
    }, [user.isGuest, continueWatching.data, onDeck.data]);
    /** Up to five titles for the carousel: what you're in the middle of, then what's new. */
    const featured = useMemo(() => {
        const seen = new Set<string>();
        return [...(user.isGuest ? [] : watching ?? []), ...recent.data ?? []]
            .filter(i => !seen.has(i.ratingKey) && !!seen.add(i.ratingKey)).slice(0, 5);
    }, [user.isGuest, watching, recent.data]);
    /** TMDB ids Radarr already has files for, left out of Discover's recent row. */
    const owned = useMemo(() => new Set(radarr.data?.filter(m => m.hasFile).map(m => m.tmdbId)), [radarr.data]);
    const videoLibraries = libraries.data?.filter(l => l.type === "movie" || l.type === "show") ?? [];

    return {
        libraries, continueWatching, onDeck, recent, aired, released, recommendations, radarr,
        discoverRecent, trending, upcoming, discoverGenres, watching, featured, owned, videoLibraries,
    };
}

/**
 * The Home rows in the person's order, each with whether it shows, and what
 * changes them: move one up or down, show or hide it, or go back to the
 * default. Saved to the server, so every app's Home changes. The phone's
 * Customize sheet and Home & navigation and the TV's Customize Home use it.
 */
export function useHomeRows() {
    const {home, hasHome} = usePreferences();
    const save = useSavePreference("home", e => toast.error(`Could not save: ${e.message}`));
    const order = arrange(HOME_ROWS, r => r.id, home.order).map(r => r.id);
    const put = (nextOrder: string[], hidden: string[]) => save.mutate({order: nextOrder, hidden});
    return {
        rows: order.map(id => ({...HOME_ROWS.find(r => r.id === id)!, shown: !home.hidden.includes(id)})),
        hasHome,
        move: (index: number, by: number) => {
            const next = [...order];
            const [row] = next.splice(index, 1);
            next.splice(index + by, 0, row);
            put(next, home.hidden);
        },
        setShown: (id: string, on: boolean) => put(order, on ? home.hidden.filter(h => h !== id) : [...home.hidden, id]),
        reset: () => save.mutate(null),
    };
}
