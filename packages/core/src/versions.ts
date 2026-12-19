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

/**
 * "4K", "1080p", "SD": Plex's own name for the picture's size, which goes by
 * its width too (a 1920 x 800 film is 1080p), then by the height alone.
 */
export function resolutionLabel(media: PlexMedia): string {
    const resolution = media.videoResolution?.toLowerCase() ?? "";
    return RESOLUTIONS[resolution] ?? (/^\d+$/.test(resolution) ? `${resolution}p` : media.height ? `${media.height}p` : "");
}

/** "Director's cut · 1080p HEVC" */
export function versionName(media: PlexMedia): string {
    const label = resolutionLabel(media);
    const quality = [label, media.videoCodec?.toUpperCase()].filter(Boolean).join(" ");
    return [media.title, quality].filter(Boolean).join(" · ") || "Version";
}

function fileSize(bytes: number): string {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

/** "5.0 Mbps", or "" with no bit rate. */
function bitrateText(media: PlexMedia): string {
    return media.bitrate ? (media.bitrate >= 1000 ? `${(media.bitrate / 1000).toFixed(1)} Mbps` : `${media.bitrate} Kbps`) : "";
}

/**
 * Each version's name, told apart where two would read the same (two
 * "1080p H264" files): those get their bit rate, then their size, then
 * their place in the list.
 */
export function versionNames(media: PlexMedia[]): string[] {
    const names = media.map(versionName);
    const clash = (list: string[], i: number) => list.some((n, j) => j !== i && n === list[i]);
    const sizes = media.map(m => {
        const size = m.Part?.reduce((sum, p) => sum + (p.size || 0), 0);
        return size ? fileSize(size) : "";
    });
    const withRate = names.map((n, i) => clash(names, i) && bitrateText(media[i]) ? `${n} · ${bitrateText(media[i])}` : n);
    const withSize = withRate.map((n, i) => clash(withRate, i) && sizes[i] ? `${n} · ${sizes[i]}` : n);
    return withSize.map((n, i) => clash(withSize, i) ? `${n} · #${i + 1}` : n);
}

/** "MKV · 5.0 Mbps · 4.7 GB", which tells versions of the same quality apart. */
export function versionDetail(media: PlexMedia): string {
    const size = media.Part?.reduce((sum, p) => sum + (p.size || 0), 0);
    return [
        media.container?.toUpperCase(),
        bitrateText(media),
        size ? fileSize(size) : "",
    ].filter(Boolean).join(" · ");
}
