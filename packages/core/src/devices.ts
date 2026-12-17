import {api} from "@playarr/core";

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

export const connectApi = {
    create: () => api.post<ConnectOffer>("/devices/connect", {}),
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
