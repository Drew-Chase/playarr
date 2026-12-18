// What the phone's and the TV's Users screens work out the same way, with
// nothing drawn: what kind of account someone is, when they were last here,
// the permission catalog in its groups, and Plex sharing's rating limits and
// labels (the web's Settings sharing dialogs).
import type {PermissionInfo, PlayarrUser, ShareRestriction} from "@playarr/core";

/** Each kind of account, with its mdi: icon. */
export const USER_KIND: Record<PlayarrUser["kind"], { label: string; icon: string }> = {
    owner: {label: "Owner", icon: "mdi:crown-outline"},
    home: {label: "Plex Home", icon: "mdi:home-account"},
    shared: {label: "Shared with", icon: "mdi:account-arrow-right-outline"},
    guest: {label: "Guest account", icon: "mdi:account-question-outline"},
};

export const userKind = (u: PlayarrUser) => USER_KIND[u.kind] ?? USER_KIND.shared;

/** When someone was last here; the server's times for users are milliseconds. */
export function userSeen(ms?: number | null): string {
    if (!ms) return "Never signed in";
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 90) return "Active now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
    return new Date(ms).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

/** Users matching a search, by name, username or email. */
export function searchUsers(list: PlayarrUser[], search: string): PlayarrUser[] {
    const q = search.trim().toLowerCase();
    return q ? list.filter(u => [u.title, u.username, u.email].some(v => v?.toLowerCase().includes(q))) : list;
}

/** The permission catalog grouped by its `group`, in the order the server lists them. */
export function permissionGroups(catalog: PermissionInfo[]): [string, PermissionInfo[]][] {
    const out = new Map<string, PermissionInfo[]>();
    for (const p of catalog) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
}

/** A per-user exception: follow the role, or always allow or deny. */
export type OverrideChoice = "inherit" | "allow" | "deny";

export const overrideOf = (overrides: Partial<Record<string, boolean>>, key: string): OverrideChoice =>
    overrides[key] === undefined ? "inherit" : overrides[key] ? "allow" : "deny";

/** The overrides with one permission set to follow the role, allow or deny. */
export function withOverride<K extends string>(overrides: Partial<Record<K, boolean>>, key: K, value: OverrideChoice): Partial<Record<K, boolean>> {
    const next = {...overrides};
    if (value === "inherit") delete next[key]; else next[key] = value === "allow";
    return next;
}

/** US content ratings from youngest to oldest; a limit allows everything up to it. */
export const RATING_SCALES = {
    movies: ["G", "PG", "PG-13", "R", "NC-17"],
    television: ["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"],
} as const;

export const EMPTY_RESTRICTION: ShareRestriction = {allowedLabels: [], excludedLabels: [], allowedRatings: [], excludedRatings: []};

/** The highest rating an allowed list stops at, "" for none, or null when it isn't one of the scale's prefixes. */
export function ratingLimit(allowed: string[], scale: readonly string[]): string | null {
    if (allowed.length === 0) return "";
    const top = scale[allowed.length - 1];
    return allowed.every((r, i) => r === scale[i]) ? top : null;
}

/** The choices of "Highest rating allowed": none, each rating, and the list Plex has when it isn't one of them. */
export function ratingOptions(value: ShareRestriction, scale: readonly string[]): { key: string; label: string }[] {
    const limit = ratingLimit(value.allowedRatings, scale);
    return [
        {key: "", label: "No limit"},
        ...scale.map((r, i) => ({key: r, label: i === 0 ? `${r} only` : `${r} and below`})),
        ...(limit === null ? [{key: "custom", label: `Only ${value.allowedRatings.join(", ")}`}] : []),
    ];
}

/** The restriction with its limit set to a rating of the scale ("" for none). */
export const withRatingLimit = (value: ShareRestriction, key: string, scale: readonly string[]): ShareRestriction =>
    ({...value, allowedRatings: key ? scale.slice(0, scale.indexOf(key) + 1) : []});

/** The line under the rating limit. */
export function ratingNote(value: ShareRestriction, scale: readonly string[]): string {
    const limit = ratingLimit(value.allowedRatings, scale);
    return value.excludedRatings.length ? `Never ${value.excludedRatings.join(", ")}, as set in Plex`
        : limit ? "Titles without a rating are hidden." : "Titles without a rating are hidden once there is a limit";
}

/** Comma-separated labels as a list, each once. */
export const splitLabels = (text: string) => [...new Set(text.split(",").map(t => t.trim()).filter(Boolean))];
