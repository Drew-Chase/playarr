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
