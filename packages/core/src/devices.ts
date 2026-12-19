import {api} from "./api.ts";

/** An app or TV signed in with a device token. */
export interface Device {
    id: string;
    userId: number;
    userTitle: string | null;
    name: string;
    /** Such as android, ios or android-tv. */
    platform: string;
    /** Unix ms. */
    createdAt: number;
    /** Unix ms, written at most once a minute. */
    lastSeen: number;
    current: boolean;
}

/** A TV waiting for someone to approve its pairing code. */
export interface Pairing {
    code: string;
    name: string;
    platform: string;
    /** Unix ms. */
    expiresAt: number;
}

export const devicesApi = {
    list: (all: boolean) => api.get<Device[]>(`/devices${all ? "?all=true" : ""}`),
    remove: (id: string) => api.delete<{ success: boolean }>(`/devices/${encodeURIComponent(id)}`),
    pairing: (code: string) => api.get<Pairing>(`/devices/pair/${encodeURIComponent(code)}`),
    approve: (code: string, profile?: number, pin?: string) =>
        api.post<{ success: boolean; name: string }>(`/devices/pair/${encodeURIComponent(code)}/approve`, {profile, pin}),
    /** A token for addresses a player loads without headers (`?playarr_token=`); apps signed in with a device token only. */
    mediaToken: () => api.post<{ token: string; query: string; expiresAt: number }>("/devices/media-token"),
};

/** A pairing code a TV asked for (POST /devices/pair), to show with a QR code. */
export interface PairingStart {
    /** Eight letters and digits; show it with formatCode. */
    code: string;
    /** Kept by the TV and sent with every status check; never shown. */
    secret: string;
    /** The page to approve it on: `<server>/pair?code=…`, for the QR code. */
    url: string;
    /** Unix ms. */
    expiresAt: number;
    /** Seconds between status checks. */
    interval: number;
}

/** Whether a pairing was approved (POST /devices/pair/status). A 404 means the code expired or is gone. */
export type PairingStatus =
    | { status: "pending"; expiresAt: number }
    | { status: "approved"; token: string; device: Device };

/** What an app gets while waiting for a Plex PIN (POST /auth/pin/{id}/device). */
export interface PlexPinClaim {
    claimed: boolean;
    /** Once claimed: this device's own token. */
    token?: string;
    device?: Device;
}

/** Signing a TV in: pairing by QR code, or a Plex PIN. None of these need a session. */
export const pairApi = {
    /** Ask for a pairing code, naming this device. */
    start: (name: string, platform: string) => api.post<PairingStart>("/devices/pair", {name, platform}),
    /** Ask whether someone approved the code; the token comes once, then the code is gone. */
    status: (code: string, secret: string) => api.post<PairingStatus>("/devices/pair/status", {code, secret}),
    /** Ask whether a Plex PIN was entered at plex.tv/link; once it was, this device gets its token. */
    claimPlexPin: (id: number, name: string, platform: string) =>
        api.post<PlexPinClaim>(`/auth/pin/${id}/device`, {name, platform}),
};

/** An icon for a device's platform. */
export function platformIcon(platform: string): string {
    if (platform.includes("tv") || platform === "roku") return "mdi:television";
    if (platform === "ios" || platform === "ipados") return "mdi:apple-ios";
    if (platform === "android") return "mdi:cellphone";
    return "mdi:devices";
}

/** A platform as people say it. */
export function platformName(platform: string): string {
    const known: Record<string, string> = {
        android: "Android", ios: "iOS", ipados: "iPadOS", "android-tv": "Android TV", roku: "Roku",
        tvos: "Apple TV", unknown: "Unknown",
    };
    return known[platform] ?? platform;
}

/** A code as the TV shows it: ABCD-2345. */
export function formatCode(code: string): string {
    const c = code.replace(/[^a-z0-9]/gi, "").toUpperCase();
    return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4, 8)}` : c;
}

/** Where an app could reach this server: a LAN address, or the public one set in settings. */
export interface ConnectAddress {
    url: string;
    kind: "lan" | "public";
}

/** A one-time code for signing an app in as you, from a QR code. */
export interface ConnectOffer {
    code: string;
    /** Unix ms. */
    expiresAt: number;
    addresses: ConnectAddress[];
}

/** How apps find this server. */
export interface AppsSettings {
    /** Announce the server on the local network (mDNS, `_playarr._tcp`). */
    announce: boolean;
    /** The address for apps away from home, or empty. */
    publicUrl: string;
}

/** What an app gets for a connect code: its own device token. */
export interface Redeemed {
    token: string;
    device: Device;
}

export const connectApi = {
    create: () => api.post<ConnectOffer>("/devices/connect", {}),
    /** An app trades a code from the web UI's QR code for its device token (no sign-in needed). */
    redeem: (code: string, name: string, platform: string) =>
        api.post<Redeemed>("/devices/connect/redeem", {code, name, platform}),
    settings: () => api.get<AppsSettings>("/devices/apps-settings"),
    saveSettings: (s: AppsSettings) => api.put<AppsSettings>("/devices/apps-settings", s),
};

/** What the app's scanner reads: the server address and the code. */
export function connectLink(server: string, code: string): string {
    return `playarr://connect?server=${encodeURIComponent(server)}&code=${encodeURIComponent(code)}`;
}

/** Plain HTTP outside the home network, where a sign-in could be read on the way. */
export function isInsecureRemote(url: string): boolean {
    try {
        const u = new URL(url);
        if (u.protocol === "https:") return false;
        const h = u.hostname;
        return !(
            h === "localhost" || h.endsWith(".local") || h.endsWith(".lan") ||
            /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
            /^127\./.test(h) || /^169\.254\./.test(h)
        );
    } catch {
        return false;
    }
}

/** The length of connect and pairing codes, without the dash. */
export const DEVICE_CODE_LENGTH = 8;

/** A code as typed or read: letters and digits only, upper case. */
export function cleanCode(code: string): string {
    return code.replace(/[^a-z0-9]/gi, "").toUpperCase();
}

/** What a scanned QR code asks an app to do. */
export type ScannedLink =
    /** The web UI's "Connect an app": sign in to `server` with `code`. */
    | { kind: "connect"; server: string; code: string }
    /** A TV waiting to be paired (`…/pair?code=…`), shown on `origin`. */
    | { kind: "pair"; origin: string; code: string }
    /**
     * A TV with no server yet (`playarr://pair?tv=<address:port>&key=…`): send it this
     * app's server at `tv` (its own small setup server), then approve the code it answers with.
     */
    | { kind: "tv"; tv: string; key: string };

/** The parameters of a query string. React Native's URL and URLSearchParams can't be relied on. */
function queryParams(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const part of text.split("&")) {
        if (!part) continue;
        const at = part.indexOf("=");
        const [k, v] = at < 0 ? [part, ""] : [part.slice(0, at), part.slice(at + 1)];
        try {
            out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " "));
        } catch {
            // A malformed escape: leave that parameter out.
        }
    }
    return out;
}

/** Read a QR code's text as a Playarr link, or null when it is something else. */
export function parseScannedLink(text: string): ScannedLink | null {
    // scheme, host (web links only), path, query
    const m = /^(playarr:\/\/|(https?):\/\/([^/?#]+))([^?#]*)\??([^#]*)/i.exec(text.trim());
    if (!m) return null;
    const custom = !m[2];
    const path = m[4].replace(/\/+$/, "").toLowerCase();
    const params = queryParams(m[5]);
    if (custom && path === "pair" && params.tv !== undefined) {
        const tv = params.tv.trim(), key = (params.key ?? "").trim();
        // An address and port on the local network (IPv4, a name, or bracketed IPv6), and the TV's key
        return /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+):\d{1,5}$/i.test(tv) && /^[A-Z0-9]{16}$/.test(key) ? {kind: "tv", tv, key} : null;
    }
    const code = cleanCode(params.code ?? "");
    if (code.length !== DEVICE_CODE_LENGTH) return null;
    if (custom && path === "connect") {
        const server = params.server?.trim();
        return server ? {kind: "connect", server, code} : null;
    }
    if (custom && path === "pair") return {kind: "pair", origin: "", code};
    if (!custom && path.endsWith("/pair")) return {kind: "pair", origin: `${m[2].toLowerCase()}://${m[3]}`, code};
    return null;
}
