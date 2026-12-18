// Asking the server for a stream and turning its answer into what the
// native player loads.
import {authHeaders, coreConfig, devicesApi, plexApi, plexImage, type PlexMediaItem, type StreamInfo} from "@playarr/core";
import type {VideoSource} from "expo-video";
import type {PlayDecision, Quality} from "./profile";

/**
 * Ask for a stream: Original plays the file (or, when only its audio or
 * container won't play, its video in HLS); a quality is a transcode. The
 * player draws text subtitles itself, so they come as WebVTT next to the video.
 */
export function requestStream(id: string, quality: Quality, decision: PlayDecision, version: number | null): Promise<StreamInfo> {
    const options = {version, textSubtitles: true};
    if (quality !== "original") return plexApi.getStreamUrl(id, quality, false, false, options);
    return decision === "directstream"
        ? plexApi.getStreamUrl(id, "original", false, true, options)
        : plexApi.getStreamUrl(id, "original", true, false, options);
}

/** A media token and when to ask for a new one (Unix ms). */
interface Token {
    value: string;
    query: string;
    renewAt: number;
    /** The server and device token it is for: another sign-in needs its own. */
    owner: string;
}

let token: Token | null = null;
let asking: Promise<Token | null> | null = null;
/** The server refused one (a guest, an old server): don't ask on every load until then (Unix ms). */
let refusedUntil = 0;
let refusedOwner = "";
/** How long a refusal stands before asking again (ms). */
const REFUSED_MS = 5 * 60_000;

/**
 * The device's media token, for addresses the native side loads without our
 * headers (the lock screen's artwork, the file itself). Kept until shortly
 * before it expires; null when the server won't give one (a guest, an old server).
 */
export function mediaToken(): Promise<{ value: string; query: string } | null> {
    const config = coreConfig();
    const owner = `${config.baseUrl} ${config.token?.() ?? ""}`;
    if (token && token.owner === owner && token.renewAt > Date.now()) return Promise.resolve(token);
    if (refusedOwner === owner && refusedUntil > Date.now()) return Promise.resolve(null);
    if (asking) return asking;
    // A slow answer mustn't hold up the video: it plays on the headers alone
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), 3000);
    });
    asking = Promise.race([
        devicesApi.mediaToken().then((t): Token => token = {value: t.token, query: t.query, renewAt: t.expiresAt - 30 * 60_000, owner}),
        slow,
    ])
        .catch(() => {
            refusedOwner = owner;
            refusedUntil = Date.now() + REFUSED_MS;
            return null;
        })
        .finally(() => {
            clearTimeout(timer);
            asking = null;
        });
    return asking;
}

/** Forget the media token, as when the device signs out. */
export function forgetMediaToken() {
    token = null;
    refusedUntil = 0;
}

/** An address with the media token added. */
export function withMediaToken(url: string, t: { value: string; query: string } | null): string {
    if (!t) return url;
    return `${url}${url.includes("?") ? "&" : "?"}${t.query}=${encodeURIComponent(t.value)}`;
}

/**
 * What the native player loads for a stream. The device token goes in the
 * headers, which ExoPlayer and AVPlayer send with every playlist, segment and
 * subtitle request; the media token rides on the file's own address and the
 * artwork, which the system loads by itself.
 */
export async function streamSource(server: string, info: StreamInfo, item: PlexMediaItem | undefined): Promise<VideoSource> {
    const t = await mediaToken();
    const episode = item?.type === "episode";
    const artwork = item ? (episode ? item.grandparentThumb || item.thumb : item.thumb) : undefined;
    return {
        // The master playlist, when there is one, names the text subtitles
        uri: withMediaToken(`${server}${info.master ?? info.url}`, info.type === "direct" ? t : null),
        headers: authHeaders(),
        contentType: info.type === "direct" ? "progressive" : "hls",
        metadata: {
            title: episode ? `S${item?.parentIndex} E${item?.index} · ${item?.title}` : item?.title,
            artist: episode ? item?.grandparentTitle : item?.year ? String(item.year) : undefined,
            artwork: artwork && t ? withMediaToken(plexImage(artwork, 600, 600), t) : undefined,
        },
    };
}
