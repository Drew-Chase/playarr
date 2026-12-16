import type {ServiceUrls} from "@playarr/core";

/** Links that open an item in an external service, when that service is configured. */
export function plexWebUrl(urls: ServiceUrls | undefined, ratingKey: string): string | undefined {
    if (!urls?.plex_url || !urls.plex_machine_id) return undefined;
    return `${urls.plex_url}/web/index.html#!/server/${urls.plex_machine_id}/details?key=${encodeURIComponent(`/library/metadata/${ratingKey}`)}`;
}

export function sonarrSeriesUrl(urls: ServiceUrls | undefined, titleSlug: string | undefined): string | undefined {
    if (!urls?.sonarr_url || !titleSlug) return undefined;
    return `${urls.sonarr_url}/series/${titleSlug}`;
}

export function radarrMovieUrl(urls: ServiceUrls | undefined, titleSlug: string | undefined): string | undefined {
    if (!urls?.radarr_url || !titleSlug) return undefined;
    return `${urls.radarr_url}/movie/${titleSlug}`;
}
