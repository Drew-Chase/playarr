// A library page's choices without their controls, as the web's library page
// has them: the sorts, the watch states, the letters of the A–Z jump, the
// Categories tab's fields, the Clean up lists, the saved view a query is, and
// what Plex is doing to the library. Each app draws them (the phone's in
// apps/mobile/src/library/).
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {type CleanupKind, type PlexActivity, plexApi, usePreferences, type Watch} from "@playarr/core";

export interface LibrarySort {
    key: string;
    title: string;
    /** The direction it starts in; ascending when unset. */
    defaultDirection?: string;
}

/** The web's sorts for movies and shows (LibraryGrid). Other item types use the filter catalog's. */
export const LIBRARY_SORTS: LibrarySort[] = [
    {key: "titleSort", title: "Title"},
    {key: "year", title: "Year", defaultDirection: "desc"},
    {key: "originallyAvailableAt", title: "Release date", defaultDirection: "desc"},
    {key: "rating", title: "Critic rating", defaultDirection: "desc"},
    {key: "audienceRating", title: "Audience rating", defaultDirection: "desc"},
    {key: "userRating", title: "Your rating", defaultDirection: "desc"},
    {key: "contentRating", title: "Content rating"},
    {key: "duration", title: "Duration", defaultDirection: "desc"},
    {key: "addedAt", title: "Date added", defaultDirection: "desc"},
    {key: "lastViewedAt", title: "Date viewed", defaultDirection: "desc"},
    {key: "mediaHeight", title: "Resolution", defaultDirection: "desc"},
    {key: "mediaBitrate", title: "Bitrate", defaultDirection: "desc"},
    {key: "random", title: "Randomly"},
];

/** The view's sort after choosing `key`: random has no direction, the rest start in their own. */
export const sortValue = (s: LibrarySort) => s.key === "random" ? "random" : `${s.key}:${s.defaultDirection ?? "asc"}`;

/** The watch states a view can show. */
export const WATCH_FILTERS: { key: "all" | Watch; title: string }[] = [
    {key: "all", title: "All"}, {key: "unwatched", title: "Unwatched"}, {key: "inProgress", title: "In progress"},
];

/** The A–Z jump's letters; "#" is titles that start with anything else. */
export const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/** The Categories tab's fields per library type, as on the web. */
export const LIBRARY_CATEGORIES: Record<string, { field: string; title: string }[]> = {
    movie: [
        {field: "genre", title: "Genre"}, {field: "decade", title: "Decade"}, {field: "year", title: "Year"},
        {field: "contentRating", title: "Content rating"}, {field: "collection", title: "Collection"}, {field: "director", title: "Director"},
        {field: "actor", title: "Actor"}, {field: "studio", title: "Studio"}, {field: "country", title: "Country"}, {field: "resolution", title: "Resolution"},
    ],
    show: [
        {field: "show.genre", title: "Genre"}, {field: "show.network", title: "Network"}, {field: "show.decade", title: "Decade"}, {field: "show.year", title: "Year"},
        {field: "show.contentRating", title: "Content rating"}, {field: "show.actor", title: "Actor"}, {field: "show.studio", title: "Studio"},
        {field: "show.country", title: "Country"},
    ],
};

/** Lists of people run to thousands; past this many, searching is quicker than scrolling. */
export const CATEGORY_MOST = 300;

/** A category value chosen in the Categories tab: the library shows what has it. */
export interface Category {
    field: string;
    value: string;
    title: string;
}

const CLEANUP_PAGE = 50;

/** What an empty Clean up list says: title and text. */
export const CLEANUP_EMPTY: Record<CleanupKind, [string, string]> = {
    unmatched: ["Everything is matched", "Plex knows every title in this library."],
    duplicates: ["No duplicates", "No title in this library has more than one version."],
};

/** A library's unmatched titles or duplicates, a page at a time. */
export function useCleanup(section: string, kind: CleanupKind) {
    return useInfiniteQuery({
        queryKey: ["plex", "library", section, "cleanup", kind],
        queryFn: ({pageParam}) => plexApi.cleanup(section, kind, pageParam, CLEANUP_PAGE),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length && loaded < last.total ? loaded : undefined;
        },
    });
}

/** The saved view this query is, if any. */
export function useCurrentView(sectionId: string, query: string) {
    const {views} = usePreferences();
    return views.filter(v => v.sectionId === sectionId).find(v => v.query === query);
}

/** What Plex is doing in the background; quick while it works, slow while idle. Same key as the web. */
export function usePlexActivities(enabled = true) {
    return useQuery<PlexActivity[]>({
        queryKey: ["plex", "activities"],
        queryFn: plexApi.activities,
        refetchInterval: q => (q.state.data?.length ? 2000 : 10_000),
        enabled,
        retry: false,
    });
}

/** Plex's work on this library, if any. */
export function useLibraryActivity(sectionKey: string, enabled: boolean) {
    const {data} = usePlexActivities(enabled);
    return data?.find(a => a.library_key === sectionKey);
}
