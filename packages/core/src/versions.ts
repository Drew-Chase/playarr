// The versions (files) of a Plex title, as the web UI and the apps name them.
import type {PlexMedia, PlexMediaItem} from "./types.ts";

/** The version with this id, or the first one when there is none. */
export function findVersion(item: PlexMediaItem, id: number | null | undefined): PlexMedia | undefined {
    return item.Media?.find(m => Number(m.id) === id) ?? item.Media?.[0];
}

/**
 * A version id the way the server and watch parties know it: null for the
 * first version, so a link without one and a link naming it mean the same.
 */
export function versionId(item: PlexMediaItem, param: string | null | undefined): number | null {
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

function fileSize(bytes: number): string {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

/** "MKV · 5.0 Mbps · 4.7 GB", which tells versions of the same quality apart. */
export function versionDetail(media: PlexMedia): string {
    const size = media.Part?.reduce((sum, p) => sum + (p.size || 0), 0);
    return [
        media.container?.toUpperCase(),
        media.bitrate ? (media.bitrate >= 1000 ? `${(media.bitrate / 1000).toFixed(1)} Mbps` : `${media.bitrate} Kbps`) : "",
        size ? fileSize(size) : "",
    ].filter(Boolean).join(" · ");
}
