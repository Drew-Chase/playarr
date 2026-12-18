// What this device can play as it is, and the qualities a viewer can pick.
// The web asks the browser (apps/web/src/lib/codec-support.ts); here the
// answer comes from what Android's ExoPlayer and iOS's AVPlayer decode.
import {Platform} from "react-native";
import type {PlexMedia} from "@playarr/core";

/**
 * How a title reaches the player: the file as it is, its video in a new
 * container with the audio converted, or a full transcode.
 */
export type PlayDecision = "direct" | "directstream" | "transcode";

export interface DeviceProfile {
    /** Containers the player opens (Plex's names, lower case). */
    containers: ReadonlySet<string>;
    video: ReadonlySet<string>;
    audio: ReadonlySet<string>;
    /**
     * The tallest picture this device should get (pixels), from its own
     * playback settings: a taller file is transcoded down. Unset, any height
     * the decoder takes plays as it is (the phone sets none).
     */
    maxHeight?: number | null;
}

/**
 * What the player on this device decodes. Android plays most containers and
 * the common codecs; AV1 needs Android 10's decoder. Dolby audio goes to a TV's
 * receiver, but few phones decode it. DTS and TrueHD are in neither list: the
 * server converts the audio and leaves the video as it is (directstream), on
 * the TV too, as ExoPlayer can't be relied on to pass them through. iOS plays
 * MP4 and MOV only, with Dolby audio built in.
 */
export function deviceProfile(os: string = Platform.OS, version: string | number = Platform.Version, tv: boolean = Platform.isTV): DeviceProfile {
    if (os === "ios") {
        return {
            containers: new Set(["mp4", "m4v", "mov"]),
            video: new Set(["h264", "hevc"]),
            audio: new Set(["aac", "mp3", "ac3", "eac3", "alac", "flac"]),
        };
    }
    const api = typeof version === "number" ? version : Number(version) || 0;
    return {
        containers: new Set(["mp4", "m4v", "mov", "mkv", "webm", "mpegts", "ts", "avi"]),
        video: new Set(["h264", "hevc", "vp8", "vp9", ...(api >= 29 ? ["av1"] : [])]),
        audio: new Set(["aac", "mp3", "opus", "vorbis", "flac", ...(tv ? ["ac3", "eac3"] : [])]),
    };
}

/** Dolby Vision profile 5 has no picture without Dolby Vision: plain players show it green and purple. */
function needsDolbyVision(media: PlexMedia): boolean {
    const video = media.Part?.[0]?.Stream?.find(s => s.streamType === 1);
    return !!video?.DOVIPresent && Number(video.DOVIProfile) === 5;
}

/** How this device should play a version: as it is when it can, the video untouched when only the audio or container is the problem. */
export function playDecision(media: PlexMedia | undefined, profile: DeviceProfile): PlayDecision {
    if (!media) return "transcode";
    const video = media.videoCodec?.toLowerCase() ?? "";
    const audio = media.audioCodec?.toLowerCase() ?? "";
    const container = (media.container || media.Part?.[0]?.container || "").toLowerCase();
    if (!profile.video.has(video) || needsDolbyVision(media)) return "transcode";
    // Taller than this device's limit: Plex scales it down
    if (profile.maxHeight && media.height > profile.maxHeight) return "transcode";
    // No audio at all plays fine
    const audioOk = !audio || profile.audio.has(audio);
    return audioOk && profile.containers.has(container) ? "direct" : "directstream";
}

/** The qualities the player offers, as the server's presets name them. */
export const QUALITIES = [
    {key: "original", title: "Original", note: "The file as it is"},
    {key: "1080p", title: "1080p", note: "10 Mbps"},
    {key: "720p", title: "720p", note: "2 Mbps"},
    {key: "480p", title: "480p", note: "1.5 Mbps"},
] as const;
export type Quality = (typeof QUALITIES)[number]["key"];

/** Where a stream falls back to when the original can't play. */
export const FALLBACK_QUALITY: Quality = "1080p";

/** The height of a transcode quality (pixels); null for Original. */
export function qualityHeight(q: Quality): number | null {
    return q === "original" ? null : Number(q.replace("p", ""));
}

/**
 * The best quality not above a device's height limit, starting from `q`:
 * 1080p becomes 720p on a TV limited to 720p. Original stays (playDecision
 * already sends a file taller than the limit to a transcode), and without a
 * limit `q` stays too.
 */
export function capQuality(q: Quality, maxHeight?: number | null): Quality {
    if (!maxHeight || q === "original") return q;
    const from = QUALITIES.findIndex(x => x.key === q);
    const fits = QUALITIES.slice(from).find(x => x.key !== "original" && (qualityHeight(x.key) ?? 0) <= maxHeight);
    return fits?.key ?? "480p";
}

/**
 * The qualities this version can play in: Original only when the device can
 * take the file or its video, and none taller than the device's limit.
 */
export function qualitiesFor(decision: PlayDecision, maxHeight?: number | null): readonly (typeof QUALITIES)[number][] {
    return QUALITIES.filter(q => q.key === "original"
        ? decision !== "transcode"
        : !maxHeight || (qualityHeight(q.key) ?? 0) <= maxHeight || q.key === "480p");
}

/** The quality a video starts in: the saved choice, unless the device can't play the original or is limited to less. */
export function startQuality(saved: Quality, decision: PlayDecision, maxHeight?: number | null): Quality {
    return capQuality(saved === "original" && decision === "transcode" ? FALLBACK_QUALITY : saved, maxHeight);
}

/** The heights a device can be limited to, for its playback settings; null plays any. */
export const MAX_HEIGHTS = [
    {key: null, title: "No limit", note: "Whatever the file is"},
    {key: 2160, title: "4K", note: "2160p"},
    {key: 1080, title: "1080p", note: "Full HD"},
    {key: 720, title: "720p", note: "HD"},
] as const;
export type MaxHeight = (typeof MAX_HEIGHTS)[number]["key"];

/** "1920×1080 HEVC · 12.4 Mbps", the note under Original. */
export function originalNote(media: PlexMedia | undefined): string | undefined {
    if (!media) return undefined;
    const rate = media.bitrate >= 1000 ? `${(media.bitrate / 1000).toFixed(1)} Mbps` : media.bitrate ? `${media.bitrate} Kbps` : "";
    const size = media.width && media.height ? `${media.width}×${media.height}` : "";
    return [[size, media.videoCodec?.toUpperCase()].filter(Boolean).join(" "), rate].filter(Boolean).join(" · ") || undefined;
}
