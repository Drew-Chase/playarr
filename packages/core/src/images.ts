// Addresses of artwork served through Playarr. On the web these are paths on
// the same origin ("/api/..."); in the apps they include the server's
// address. Apps send their device token with the request (see `authHeaders`).
import {apiUrl} from "./api.ts";

/** A Plex image (thumb, art) at the given size, through the backend's image proxy. */
export function plexImage(path: string | undefined, width = 300, height = 450): string {
    if (!path) return "";
    return apiUrl(`/media/image?path=${encodeURIComponent(path)}&width=${width}&height=${height}`);
}

/**
 * URL of an item's poster through the backend. `thumb` is the item's Plex
 * thumb path, which ends in a timestamp that changes when the artwork is
 * replaced; it is added as a version so the day-long image cache is skipped.
 */
export function plexThumb(ratingKey: string, thumb: string | undefined): string {
    if (!thumb) return "";
    return apiUrl(`/media/${ratingKey}/thumb?v=${encodeURIComponent(thumb)}`);
}
