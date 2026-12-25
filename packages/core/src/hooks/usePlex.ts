import {useQuery} from "@tanstack/react-query";
import {plexApi} from "../plex.ts";
import type {PlexMediaItem} from "../types.ts";

export function useLibraries() {
    return useQuery({
        queryKey: ["plex", "libraries"],
        queryFn: plexApi.getLibraries,
    });
}

export function useLibraryItems(key: string, start = 0, size = 50, sort?: string) {
    return useQuery({
        queryKey: ["plex", "library", key, start, size, sort],
        queryFn: () => plexApi.getLibraryItems(key, start, size, sort),
        enabled: !!key,
    });
}

export function useLibraryRecent(key: string) {
    return useQuery({
        queryKey: ["plex", "library", key, "recent"],
        queryFn: () => plexApi.getLibraryRecent(key),
        enabled: !!key,
    });
}

export function useMetadata(id: string) {
    return useQuery({
        queryKey: ["plex", "metadata", id],
        queryFn: () => plexApi.getMetadata(id),
        enabled: !!id,
        refetchInterval: 120_000,
    });
}

/** TheIntroDB skip timestamps for an episode (fallback for missing Plex markers). */
export function useIntroDb(id: string, enabled: boolean) {
    return useQuery({
        queryKey: ["introdb", id],
        queryFn: () => plexApi.getIntroDb(id),
        enabled: !!id && enabled,
        staleTime: 60 * 60 * 1000,
        retry: false,
    });
}

/** A collection's items. Shares the children cache key, so collection edits refresh it. */
export function useCollectionItems(id: string) {
    return useQuery({
        queryKey: ["plex", "children", id],
        queryFn: () => plexApi.getCollectionItems(id),
        enabled: !!id,
        refetchInterval: 120_000,
    });
}

export function useChildren(id: string) {
    return useQuery({
        queryKey: ["plex", "children", id],
        queryFn: () => plexApi.getChildren(id),
        enabled: !!id,
        refetchInterval: 120_000,
    });
}

export function useAllEpisodes(showId: string) {
    return useQuery({
        queryKey: ["plex", "allLeaves", showId],
        queryFn: () => plexApi.getAllEpisodes(showId),
        enabled: !!showId,
        refetchInterval: 120_000,
    });
}

export function useShowOnDeck(id: string) {
    return useQuery({
        queryKey: ["plex", "onDeck", id],
        queryFn: () => plexApi.getShowOnDeck(id),
        enabled: !!id,
    });
}

export function useContinueWatching() {
    return useQuery({
        queryKey: ["plex", "continueWatching"],
        queryFn: plexApi.getContinueWatching,
        refetchInterval: 120_000,
    });
}

export function useOnDeck() {
    return useQuery({
        queryKey: ["plex", "onDeck"],
        queryFn: plexApi.getOnDeck,
        refetchInterval: 120_000,
    });
}

export function useRecentlyAdded() {
    return useQuery({
        queryKey: ["plex", "recentlyAdded"],
        queryFn: plexApi.getRecentlyAdded,
        refetchInterval: 120_000,
    });
}

export function useRecentlyAired() {
    return useQuery({
        queryKey: ["plex", "recentlyAired"],
        queryFn: plexApi.getRecentlyAired,
        refetchInterval: 120_000,
    });
}

export function useRecentlyReleasedMovies() {
    return useQuery({
        queryKey: ["plex", "recentlyReleasedMovies"],
        queryFn: plexApi.getRecentlyReleasedMovies,
        refetchInterval: 120_000,
    });
}

export function useRecommendations(count = 5, limit = 20) {
    return useQuery({
        queryKey: ["plex", "recommendations", count, limit],
        queryFn: () => plexApi.getRecommendations(count, limit),
        staleTime: 60_000,
    });
}

export function useLibraryGenres(key: string) {
    return useQuery({
        queryKey: ["plex", "library", key, "genres"],
        queryFn: () => plexApi.getLibraryGenres(key),
        enabled: !!key,
        staleTime: 300_000,
    });
}

export function useLibraryByGenre(key: string, genres: string[]) {
    return useQuery({
        queryKey: ["plex", "library", key, "byGenre", genres],
        queryFn: () => plexApi.getLibraryByGenre(key, genres),
        enabled: !!key && genres.length > 0,
        staleTime: 60_000,
    });
}

export function useLibraryCollections(key: string) {
    return useQuery({
        queryKey: ["plex", "library", key, "collections"],
        queryFn: () => plexApi.getLibraryCollections(key),
        enabled: !!key,
        staleTime: 300_000,
        refetchInterval: 120_000,
    });
}

/** The signed-in user's playlists holding items from one library. */
export function useLibraryPlaylists(sectionId: string) {
    return useQuery({
        queryKey: ["plex", "playlists", "section", sectionId],
        queryFn: () => plexApi.getLibraryPlaylists(sectionId),
        enabled: !!sectionId,
    });
}

export function usePlaylists() {
    return useQuery({
        queryKey: ["plex", "playlists"],
        queryFn: plexApi.getPlaylists,
        staleTime: 60_000,
        refetchInterval: 120_000,
    });
}

export function usePlaylistMetadata(id: string) {
    return useQuery({
        queryKey: ["plex", "playlist", id],
        queryFn: () => plexApi.getPlaylistMetadata(id),
        enabled: !!id,
    });
}

export function usePlaylistItems(id: string) {
    return useQuery({
        queryKey: ["plex", "playlist", id, "items"],
        queryFn: () => plexApi.getPlaylistItems(id),
        enabled: !!id,
    });
}

export function useSearch(query: string, section?: string) {
    return useQuery({
        queryKey: ["plex", "search", query, section ?? ""],
        queryFn: () => plexApi.search(query, section),
        enabled: query.length >= 2,
    });
}

/** Plex's online trailers and clips for a title by its TMDB id; none without an id. */
export function useOnlineExtras(tmdbId: number | null | undefined, mediaType: "movie" | "tv") {
    return useQuery({
        queryKey: ["plex", "online-extras", mediaType, tmdbId],
        queryFn: () => plexApi.getOnlineExtras(tmdbId!, mediaType),
        enabled: !!tmdbId && tmdbId > 0,
        staleTime: 60 * 60 * 1000,
    });
}

export function useTmdbTrailer(item: PlexMediaItem | undefined) {
    const tmdbGuid = item?.Guid?.find(g => g.id.startsWith("tmdb://"));
    const tmdbId = tmdbGuid ? parseInt(tmdbGuid.id.replace("tmdb://", ""), 10) : null;
    const mediaType = item?.type === "movie" ? "movie" : "tv";
    // Only a Plex trailer counts; other extras (featurettes, clips) don't replace the TMDB trailer
    const hasPlexTrailer = (item?.Extras?.Metadata ?? []).some(v => v.subtype === "trailer");

    // A season's or episode's TMDB id is its own, not the show's, and would fetch some other title's videos
    const isTitle = item?.type === "movie" || item?.type === "show";

    return useQuery({
        queryKey: ["tmdb", "videos", mediaType, tmdbId],
        queryFn: () => plexApi.getTmdbVideos(tmdbId!, mediaType),
        enabled: isTitle && !!tmdbId && !hasPlexTrailer,
        select: (data) => data.results[0] ?? null,
    });
}

/** Titles like this one (Plex's related hubs), as the details pages and the credits screen show them. */
export function useRelated(id: string) {
    return useQuery({
        queryKey: ["plex", "related", id],
        queryFn: () => plexApi.getRelated(id),
        enabled: !!id,
        staleTime: 5 * 60 * 1000,
    });
}
