import {api} from "@playarr/core";
import type {SmartItemType, SmartRule} from "./smart.ts";
import type {PlexMediaItem} from "@playarr/core";

export type Watch = "unwatched" | "inProgress";

/** What a library page shows: kept in the URL, so it can be shared, saved and gone back to. */
export interface LibraryView {
    itemType: SmartItemType;
    rules: SmartRule[];
    matchAny: boolean;
    watch?: Watch;
    /** A Plex sort key with direction, or `random`. */
    sort: string;
}

export const DEFAULT_SORT = "titleSort:asc";

const OPS = ["!==", "==", "!=", "<<=", ">>=", "<=", ">=", "="];

/** `genre=12` or `year>>=1990` into its parts, or null when it isn't a rule. */
export function parseRule(text: string): SmartRule | null {
    const at = text.search(/[=!<>]/);
    if (at <= 0) return null;
    const rest = text.slice(at);
    const op = OPS.find(o => rest.startsWith(o));
    return op ? {field: text.slice(0, at), op, value: rest.slice(op.length)} : null;
}

export function readView(params: URLSearchParams, defaultType: SmartItemType, types: SmartItemType[]): LibraryView {
    const type = params.get("type") as SmartItemType | null;
    const watch = params.get("watch");
    return {
        itemType: type && types.includes(type) ? type : defaultType,
        rules: params.getAll("f").map(parseRule).filter((r): r is SmartRule => !!r),
        matchAny: params.get("any") === "1",
        watch: watch === "unwatched" || watch === "inProgress" ? watch : undefined,
        sort: params.get("sort") || DEFAULT_SORT,
    };
}

/** The query string for a view; empty for the plain library. */
export function viewQuery(view: LibraryView, defaultType: SmartItemType): string {
    const p = new URLSearchParams();
    if (view.itemType !== defaultType) p.set("type", view.itemType);
    if (view.watch) p.set("watch", view.watch);
    for (const r of view.rules) p.append("f", `${r.field}${r.op}${r.value}`);
    if (view.matchAny && view.rules.length > 1) p.set("any", "1");
    if (view.sort !== DEFAULT_SORT) p.set("sort", view.sort);
    return p.toString();
}

const body = (sectionId: string, view: LibraryView) => ({
    filter: {sectionId, itemType: view.itemType, rules: view.rules, matchAny: view.matchAny, sort: view.sort},
    watch: view.watch,
});

export interface BrowsePage {
    items: PlexMediaItem[];
    total: number;
}

/** A recommendation row of a library. */
export interface LibraryHub {
    id: string;
    title: string;
    items: PlexMediaItem[];
}

/** A folder on disk; `folder` is its id. */
export interface Folder {
    folder: string;
    title: string;
}

export const browseApi = {
    hubs: (sectionId: string) => api.get<LibraryHub[]>(`/libraries/${sectionId}/hubs`),
    folders: (sectionId: string, parent?: string) =>
        api.get<(Folder | PlexMediaItem)[]>(`/libraries/${sectionId}/folders`, parent ? {parent} : undefined),
    page: (sectionId: string, view: LibraryView, start: number, size: number) =>
        api.post<BrowsePage>(`/libraries/${sectionId}/browse`, {...body(sectionId, view), start, size}),
    /** Matching items per first letter, in title order. */
    letters: (sectionId: string, view: LibraryView) =>
        api.post<{ letter: string; size: number }[]>(`/libraries/${sectionId}/letters`, body(sectionId, view)),
};
