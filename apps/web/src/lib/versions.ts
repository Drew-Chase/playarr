import type {PlexMedia, PlexMediaItem} from "@playarr/core";
import {formatFileSize} from "./utils.ts";

/** The version with this id, or the first one when there is none. */
export function findVersion(item: PlexMediaItem, id: number | null | undefined): PlexMedia | undefined {
    return item.Media?.find(m => Number(m.id) === id) ?? item.Media?.[0];
}

/**
 * A version id the way the server and watch parties know it: null for the
 * first version, so a link without one and a link naming it mean the same.
 */
export function versionId(item: PlexMediaItem, param: string | null): number | null {
    const index = item.Media?.findIndex(m => String(m.id) === param) ?? -1;
    return index > 0 ? Number(param) : null;
}

/** Made by Plex's optimizer, not a file of yours. */
export const isOptimized = (media: PlexMedia) => Number(media.proxyType) === 42;

const RESOLUTIONS: Record<string, string> = {"4k": "4K", "8k": "8K", sd: "SD"};

/** "Director's cut · 1080p HEVC" */
export function versionName(media: PlexMedia): string {
    const resolution = media.videoResolution?.toLowerCase() ?? "";
    const label = RESOLUTIONS[resolution] ?? (/^\d+$/.test(resolution) ? `${resolution}p` : media.height ? `${media.height}p` : "");
    const quality = [label, media.videoCodec?.toUpperCase()].filter(Boolean).join(" ");
    return [media.title, quality].filter(Boolean).join(" · ") || "Version";
}

/** "MKV · 5.0 Mbps · 4.7 GB", which tells versions of the same quality apart. */
export function versionDetail(media: PlexMedia): string {
    const size = media.Part?.reduce((sum, p) => sum + (p.size || 0), 0);
    return [
        media.container?.toUpperCase(),
        media.bitrate ? (media.bitrate >= 1000 ? `${(media.bitrate / 1000).toFixed(1)} Mbps` : `${media.bitrate} Kbps`) : "",
        size ? formatFileSize(size) : "",
    ].filter(Boolean).join(" · ");
}

/** Player link for an item, optionally a version of it and a start position. */
export function playerPath(ratingKey: string, {version, from, start}: { version?: string | null; from?: string | null; start?: number }): string {
    const params = new URLSearchParams();
    if (version) params.set("v", version);
    if (start !== undefined) params.set("t", String(start));
    if (from) params.set("from", from);
    const query = params.toString();
    return `/player/${ratingKey}${query ? `?${query}` : ""}`;
}
