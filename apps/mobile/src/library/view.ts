// A library view (watch state, filters, sort, what it shows) as the web keeps
// it in the library page's query string, so a view saved on the phone opens
// the same on the web and the other way round. The query string is written
// byte for byte as the web's URLSearchParams writes it (viewQuery in
// @playarr/core): saved views are matched by that string.
//
// Also the phone's version of the web's useLibraryBrowse: the items of a view,
// loaded a page at a time as they scroll into sight, read from anywhere in the
// list (the A–Z jump, Select all), with the letters for the jump.
import {useCallback, useMemo, useState} from "react";
import {useQueries, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    browseApi, type BrowsePage, DEFAULT_SORT, type LibraryView, parseRule, type PlexMediaItem, type SmartItemType, type SmartRule,
} from "@playarr/core";

/** As application/x-www-form-urlencoded: what URLSearchParams.toString() writes. */
function formEncode(text: string): string {
    return encodeURIComponent(text)
        .replace(/[!'()~]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
        .replace(/%20/g, "+");
}

function formDecode(text: string): string {
    const plain = text.replace(/\+/g, " ");
    try {
        return decodeURIComponent(plain);
    } catch {
        return plain;
    }
}

/** The pairs of a query string, in order, repeats kept. */
export function queryPairs(query: string): [string, string][] {
    return query.replace(/^\?/, "").split("&").filter(Boolean).map(part => {
        const at = part.indexOf("=");
        return at < 0 ? [formDecode(part), ""] : [formDecode(part.slice(0, at)), formDecode(part.slice(at + 1))];
    });
}

/** The query string for a view; empty for the plain library. Same as viewQuery in @playarr/core. */
export function toQuery(view: LibraryView, defaultType: SmartItemType): string {
    const p: [string, string][] = [];
    if (view.itemType !== defaultType) p.push(["type", view.itemType]);
    if (view.watch) p.push(["watch", view.watch]);
    for (const r of view.rules) p.push(["f", `${r.field}${r.op}${r.value}`]);
    if (view.matchAny && view.rules.length > 1) p.push(["any", "1"]);
    if (view.sort !== DEFAULT_SORT) p.push(["sort", view.sort]);
    return p.map(([k, v]) => `${formEncode(k)}=${formEncode(v)}`).join("&");
}

/** A view from a query string. Same as readView in @playarr/core. */
export function fromQuery(query: string, defaultType: SmartItemType, types: SmartItemType[]): LibraryView {
    const pairs = queryPairs(query);
    const get = (k: string) => pairs.find(([key]) => key === k)?.[1] ?? null;
    const type = get("type") as SmartItemType | null;
    const watch = get("watch");
    return {
        itemType: type && types.includes(type) ? type : defaultType,
        rules: pairs.filter(([k]) => k === "f").map(([, v]) => parseRule(v)).filter((r): r is SmartRule => !!r),
        matchAny: get("any") === "1",
        watch: watch === "unwatched" || watch === "inProgress" ? watch : undefined,
        sort: get("sort") || DEFAULT_SORT,
    };
}

/** The plain view of a library: everything, by title. */
export const plainView = (itemType: SmartItemType): LibraryView => ({itemType, rules: [], matchAny: false, sort: DEFAULT_SORT});

const PAGE = 60;
/** Plex shuffles every request anew, so a random list is read in one go. */
const ALL = 100_000;

/** A long list of which only some pages are loaded. */
export interface ListSource {
    total: number;
    itemAt: (index: number) => PlexMediaItem | undefined;
    /** Items `from` to `to`, both included, loading the pages that are missing. */
    load: (from: number, to: number) => Promise<PlexMediaItem[]>;
}

/**
 * The items a library view shows, a page at a time as `setRange` reports what
 * is on screen, and where each first letter starts when it is in title order.
 */
export function useLibraryBrowse(sectionId: string, view: LibraryView) {
    const qc = useQueryClient();
    const random = view.sort === "random";
    const size = random ? ALL : PAGE;
    // The web's key shape (its pages hold 100 items, the phone's 60; each device has its own cache)
    const spec = JSON.stringify([view, true]);

    const [range, setRangeState] = useState({spec, first: 0, last: 0});
    const pages = useMemo(() => {
        const out = new Set([0]);
        if (range.spec === spec) for (let p = Math.floor(range.first / size); p <= Math.floor(range.last / size); p++) out.add(p);
        return [...out];
    }, [range, spec, size]);

    const pageQuery = useCallback((page: number) => ({
        queryKey: ["plex", "library", sectionId, "browse", spec, page],
        queryFn: (): Promise<BrowsePage> => browseApi.page(sectionId, view, page * size, size),
        ...(random ? {staleTime: Infinity} : {}),
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [sectionId, spec, size]);

    const results = useQueries({queries: pages.map(p => ({...pageQuery(p), enabled: !!sectionId}))});
    const loaded = new Map(pages.map((p, i) => [p, results[i].data]));
    const first = results[0];
    const total = first.data?.total ?? 0;

    const setRange = useCallback((from: number, to: number) => {
        setRangeState(old => old.spec === spec
            && Math.floor(old.first / size) === Math.floor(from / size)
            && Math.floor(old.last / size) === Math.floor(to / size) ? old : {spec, first: from, last: to});
    }, [spec, size]);

    const load = useCallback(async (from: number, to: number) => {
        const wanted: number[] = [];
        for (let p = Math.floor(from / size); p <= Math.floor(to / size); p++) wanted.push(p);
        const out: PlexMediaItem[] = [];
        for (let i = 0; i < wanted.length; i += 4) {
            const got = await Promise.all(wanted.slice(i, i + 4).map(p => qc.fetchQuery({...pageQuery(p), staleTime: 60_000})));
            out.push(...got.flatMap(g => g.items));
        }
        const offset = wanted[0] * size;
        return out.slice(from - offset, to - offset + 1);
    }, [pageQuery, qc, size]);

    const itemAt = (index: number) => loaded.get(Math.floor(index / size))?.items[index % size]
        ?? qc.getQueryData<BrowsePage>(pageQuery(Math.floor(index / size)).queryKey)?.items[index % size];

    // Letters only mean something in title order
    const byTitle = view.sort.startsWith("titleSort");
    const {data: counts} = useQuery({
        queryKey: ["plex", "library", sectionId, "letters", spec],
        queryFn: () => browseApi.letters(sectionId, view),
        enabled: !!sectionId && byTitle,
    });
    const letters = useMemo(() => {
        if (!counts || !byTitle) return null;
        const ordered = view.sort === DEFAULT_SORT ? counts : [...counts].reverse();
        let at = 0;
        return ordered.map(c => {
            const entry = {letter: c.letter, index: at};
            at += Number(c.size) || 0;
            return entry;
        });
    }, [counts, byTitle, view.sort]);

    return {
        source: {total, itemAt, load} as ListSource,
        letters,
        /** Changes whenever a page arrives, for lists that must draw it. */
        version: results.map(r => r.dataUpdatedAt).join(","),
        setRange,
        isLoading: first.isLoading,
        error: first.error,
        refetch: first.refetch,
        /** Load every page of this view again, and its letters (pull to refresh). */
        refresh: () => qc.invalidateQueries({
            predicate: q => q.queryKey[0] === "plex" && q.queryKey[1] === "library" && q.queryKey[2] === sectionId && q.queryKey[4] === spec,
        }),
    };
}
