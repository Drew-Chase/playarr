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
}

/**
 * What the player on this device decodes. Android plays most containers and
 * the common codecs; AV1 needs Android 10's decoder. Dolby audio goes to a TV's
 * receiver, but few phones decode it. iOS plays MP4 and MOV only, with Dolby
 * audio built in.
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

/** The qualities this version can play in: Original only when the device can take the file or its video. */
export function qualitiesFor(decision: PlayDecision): readonly (typeof QUALITIES)[number][] {
    return decision === "transcode" ? QUALITIES.filter(q => q.key !== "original") : QUALITIES;
}

/** The quality a video starts in: the saved choice, unless the device can't play the original. */
export function startQuality(saved: Quality, decision: PlayDecision): Quality {
    return saved === "original" && decision === "transcode" ? FALLBACK_QUALITY : saved;
}

/** "1920×1080 HEVC · 12.4 Mbps", the note under Original. */
export function originalNote(media: PlexMedia | undefined): string | undefined {
    if (!media) return undefined;
    const rate = media.bitrate >= 1000 ? `${(media.bitrate / 1000).toFixed(1)} Mbps` : media.bitrate ? `${media.bitrate} Kbps` : "";
    const size = media.width && media.height ? `${media.width}×${media.height}` : "";
    return [[size, media.videoCodec?.toUpperCase()].filter(Boolean).join(" "), rate].filter(Boolean).join(" · ") || undefined;
}
