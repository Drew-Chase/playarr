import {useQuery} from "@tanstack/react-query";
import {api} from "../lib/api.ts";

interface PlexMatch {
    ratingKey: string | null;
}

/**
 * Plex rating key for a TMDB title, or null when Plex doesn't have it.
 * Waits until the title is known, since Plex is searched by name.
 */
export function usePlexByTmdb(tmdbId: number | undefined, mediaType: "movie" | "tv", title: string | undefined) {
    return useQuery({
        queryKey: ["plex", "by-tmdb", mediaType, tmdbId],
        queryFn: () => api.get<PlexMatch>("/search/by-tmdb", {
            tmdb_id: String(tmdbId),
            type: mediaType,
            title: title!,
        }),
        enabled: !!tmdbId && !!title,
        staleTime: 5 * 60_000,
    });
}
