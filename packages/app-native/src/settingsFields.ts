// The values behind the settings screens of both apps, with no UI: a field's
// description (label, kind, choices) worked out from a key and its value or
// from a Plex setting, readable labels for API keys, and an edit buffer over
// a server object. The phone's services kit (apps/mobile/src/settings/services/kit.tsx)
// and the TV's settings kit (apps/android-tv/src/server/kit) draw them.
import {type ReactNode, useEffect, useMemo, useState} from "react";
import type {PlexServerSetting} from "@playarr/core";

export type Kind = "bool" | "number" | "text" | "longtext" | "select" | "password";
/** A choice of a select field (Option in the phone's kit; downloads.ts has its own Option). */
export type FieldOption = { value: string; label: string };

export type Field = {
    key: string;
    label: string;
    kind: Kind;
    help?: string;
    options?: FieldOption[];
    unit?: string;
    readOnly?: boolean;
    /** Something to press beside a text value. */
    action?: ReactNode;
};

const ACRONYMS: Record<string, string> = {
    url: "URL", api: "API", rss: "RSS", ui: "UI", id: "ID", ids: "IDs", tv: "TV", ssl: "SSL", nzb: "NZB", imdb: "IMDb", tmdb: "TMDb",
    tvdb: "TVDB", utc: "UTC", mb: "MB", gb: "GB", kb: "KB", dht: "DHT", ip: "IP", http: "HTTP", https: "HTTPS",
};

/** `downloadPropersAndRepacks` or `max_active_downloads` as a sentence. */
export function humanize(key: string): string {
    const words = key
        .replace(/[_\-.]+/g, " ")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .trim()
        .split(/\s+/)
        .map(w => w.toLowerCase());
    return words.map((w, i) => ACRONYMS[w] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

/** The text with its first letter capitalized, for choices the services send in lower case. */
export const sentence = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** A field description for a plain value, from its key and type. */
export function inferField(key: string, value: unknown, overrides: Partial<Field> = {}): Field {
    const kind: Kind = typeof value === "boolean" ? "bool" : typeof value === "number" ? "number"
        : typeof value === "string" && value.length > 80 ? "longtext" : "text";
    return {key, label: humanize(key), kind, ...overrides};
}

/** A Plex setting (server or library) as a form field. */
export function plexSettingField(s: PlexServerSetting): Field {
    return {
        key: s.id,
        label: s.label || humanize(s.id),
        help: s.summary || undefined,
        kind: s.options.length ? "select" : s.type === "bool" ? "bool" : s.type === "text" ? "text" : "number",
        options: s.options,
    };
}

/** A Plex setting's value for a draft: choices as strings, flags as booleans. */
export function plexSettingValue(s: PlexServerSetting): unknown {
    if (s.options.length) return s.value == null ? "" : String(s.value);
    if (s.type === "bool") return s.value === true || s.value === "1" || s.value === "true";
    return s.value;
}

/**
 * An edit buffer over a server object: the draft, what changed, and a way to
 * reset. The draft follows `source` whenever a new one arrives (after a save
 * or a refetch).
 */
export function useDraft<T extends Record<string, unknown>>(source: T | undefined) {
    const [draft, setDraft] = useState<T | undefined>(source);
    useEffect(() => setDraft(source), [source]);
    const changes = useMemo(() => {
        if (!source || !draft) return {} as Partial<T>;
        const out: Partial<T> = {};
        for (const k of Object.keys(draft) as (keyof T)[]) {
            if (JSON.stringify(draft[k]) !== JSON.stringify(source[k])) out[k] = draft[k];
        }
        return out;
    }, [source, draft]);
    const set = (key: keyof T, value: unknown) => setDraft(d => (d ? {...d, [key]: value} : d));
    return {draft, set, changes, dirty: Object.keys(changes).length > 0, reset: () => setDraft(source)};
}
