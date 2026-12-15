import {api} from "./api.ts";
import type {PlexCollection, PlexMediaItem, PlexPlaylist} from "./types.ts";
import type {PlexServerSetting} from "./serverSettings.ts";

/** Item types a smart list can hold. */
export type SmartItemType = "movie" | "show" | "season" | "episode" | "artist" | "album" | "track";

export interface SmartRule {
    field: string;
    op: string;
    value: string;
}

export interface SmartFilter {
    sectionId: string;
    itemType: SmartItemType;
    rules: SmartRule[];
    matchAny: boolean;
    sort?: string;
    limit?: number;
}

export interface FilterField {
    key: string;
    title: string;
    /** tag, string, integer, date, boolean, … — picks the operators. */
    type: string;
    subType?: string;
}

export interface FilterCatalog {
    fields: FilterField[];
    sorts: { key: string; title: string; defaultDirection?: string }[];
    operators: Record<string, { key: string; title: string }[]>;
}

export interface FilterPreview {
    total: number;
    items: PlexMediaItem[];
}

export interface CollectionSettings {
    /** -1 library default, 0 hide the collection, 1 hide its items, 2 show both. */
    collectionMode?: number;
    /** 0 release date, 1 alphabetical, 2 custom. */
    collectionSort?: number;
    promotedToRecommended?: boolean;
    promotedToOwnHome?: boolean;
    promotedToSharedHome?: boolean;
}

export const smartApi = {
    catalog: (sectionId: string, itemType: SmartItemType) =>
        api.get<FilterCatalog>(`/libraries/${sectionId}/filter-catalog`, {itemType}),
    values: (sectionId: string, itemType: SmartItemType, field: string) =>
        api.get<{ value: string; title: string }[]>(`/libraries/${sectionId}/filter-values`, {itemType, field}),
    preview: (filter: SmartFilter) => api.post<FilterPreview>(`/libraries/${filter.sectionId}/filter-preview`, filter),

    createPlaylist: (title: string, filter: SmartFilter) => api.post<PlexPlaylist>("/playlists/smart", {title, filter}),
    editPlaylist: (id: string, filter: SmartFilter) => api.put<{ success: boolean }>(`/playlists/${id}/filter`, filter),
    createCollection: (title: string, filter: SmartFilter) => api.post<PlexCollection>("/collections/smart", {title, filter}),
    editCollection: (id: string, filter: SmartFilter) => api.put<{ success: boolean }>(`/collections/${id}/filter`, filter),

    collectionSettings: (id: string) => api.get<CollectionSettings>(`/collections/${id}/settings`),
    saveCollectionSettings: (id: string, settings: CollectionSettings) =>
        api.put<{ success: boolean }>(`/collections/${id}/settings`, settings),
};

/* Libraries ──────────────────────────────────────────────────────────────── */

export type LibraryType = "movie" | "show" | "artist" | "photo";

export interface Choice {
    value: string;
    label: string;
}

export interface LibraryOptions {
    type: LibraryType;
    defaultAgent: string;
    defaultScanner: string;
    agents: Choice[];
    scanners: Choice[];
    languages: Choice[];
    settings: PlexServerSetting[];
}

export interface LibraryDetails {
    id: string;
    name: string;
    type: LibraryType;
    agent: string;
    scanner: string;
    language: string;
    locations: string[];
    settings: PlexServerSetting[];
}

export interface LibraryBody {
    name: string;
    type?: LibraryType;
    agent?: string;
    scanner?: string;
    language?: string;
    locations: string[];
    settings: Record<string, unknown>;
}

export interface ServerFolder {
    key: string;
    path: string;
    title: string;
}

export const libraryAdminApi = {
    options: (type: LibraryType, agent?: string) =>
        api.get<LibraryOptions>("/plex/libraries/options", agent ? {type, agent} : {type}),
    browse: (key?: string) => api.get<ServerFolder[]>("/plex/libraries/browse", key ? {key} : undefined),
    details: (id: string) => api.get<LibraryDetails>(`/plex/libraries/${id}/details`),
    create: (body: LibraryBody) => api.post<unknown>("/plex/libraries", body),
    edit: (id: string, body: LibraryBody) => api.put<{ success: boolean }>(`/plex/libraries/${id}`, body),
    remove: (id: string) => api.delete<{ success: boolean }>(`/plex/libraries/${id}`),
    hubs: (id: string) => api.get<ManagedHub[]>(`/plex/libraries/${id}/hubs`),
    updateHub: (id: string, hub: string, where: Pick<ManagedHub, "recommended" | "own_home" | "shared_home">) =>
        api.put<{ success: boolean }>(`/plex/libraries/${id}/hubs/${encodeURIComponent(hub)}`, where),
    moveHub: (id: string, hub: string, after: string | null) =>
        api.put<{ success: boolean }>(`/plex/libraries/${id}/hubs/${encodeURIComponent(hub)}/move`, {after}),
};

/** One of a library's recommendation rows in Plex, and where it shows. */
export interface ManagedHub {
    identifier: string;
    title: string;
    /** On the library's Recommended tab. */
    recommended: boolean;
    /** On the owner's Home. */
    own_home: boolean;
    /** On Home for people the server is shared with. */
    shared_home: boolean;
    deletable: boolean;
}

/* Reading a saved filter ─────────────────────────────────────────────────── */

const TYPES: Record<string, SmartItemType> = {"1": "movie", "2": "show", "3": "season", "4": "episode", "8": "artist", "9": "album", "10": "track"};
const OPS = ["!==", "==", "!=", "<<=", ">>=", "<=", ">=", "="];

/** A smart list's `content` URI back into a filter, or null if it isn't one Playarr can edit. */
export function parseSmartContent(content?: string): SmartFilter | null {
    if (!content) return null;
    let uri = content;
    try {
        uri = decodeURIComponent(content);
    } catch { /* already decoded */ }
    const match = uri.match(/\/library\/sections\/(\d+)\/all\?(.*)$/);
    if (!match) return null;
    const [, sectionId, query] = match;
    const filter: SmartFilter = {sectionId, itemType: "movie", rules: [], matchAny: false};
    for (const part of query.split("&")) {
        if (!part) continue;
        if (part === "push=1" || part === "pop=1") continue;
        if (part === "or=1") {
            filter.matchAny = true;
            continue;
        }
        const at = part.search(/[=!<>]/);
        if (at <= 0) continue;
        const field = part.slice(0, at);
        const rest = part.slice(at);
        const op = OPS.find(o => rest.startsWith(o));
        if (!op) continue;
        let value = rest.slice(op.length);
        try {
            value = decodeURIComponent(value);
        } catch { /* keep as is */ }
        if (op === "=" && field === "type") filter.itemType = TYPES[value] ?? "movie";
        else if (op === "=" && field === "sort") filter.sort = value;
        else if (op === "=" && field === "limit") filter.limit = Number(value) || undefined;
        else if (!field.startsWith("X-Plex") && field !== "includeGuids") filter.rules.push({field, op, value});
    }
    return filter;
}

/** What a library of this type can put in a smart list. */
export function itemTypesFor(libraryType?: string): { key: SmartItemType; label: string }[] {
    switch (libraryType) {
        case "show":
            return [{key: "show", label: "Shows"}, {key: "season", label: "Seasons"}, {key: "episode", label: "Episodes"}];
        case "artist":
            return [{key: "artist", label: "Artists"}, {key: "album", label: "Albums"}, {key: "track", label: "Tracks"}];
        default:
            return [{key: "movie", label: "Movies"}];
    }
}
