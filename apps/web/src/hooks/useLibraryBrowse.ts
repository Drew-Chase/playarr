import {useCallback, useMemo, useState} from "react";
import {useQueries, useQuery, useQueryClient} from "@tanstack/react-query";
import {browseApi, DEFAULT_SORT, type BrowsePage, type LibraryView} from "@playarr/core";
import {plexApi} from "@playarr/core";
import type {PlexMediaItem} from "@playarr/core";

const PAGE = 100;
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
 * The items a library view shows, loaded a page at a time as `setRange`
 * reports what is on screen. Libraries Plex can't filter (`filterable` false,
 * such as photos) are paged without filters.
 */
export function useLibraryBrowse(sectionId: string, view: LibraryView, filterable: boolean, enabled: boolean) {
    const qc = useQueryClient();
    const random = view.sort === "random";
    const size = random ? ALL : PAGE;
    const spec = JSON.stringify([view, filterable]);

    const [range, setRangeState] = useState({spec, first: 0, last: 0});
    // The first page always loads: it says how many items there are. A range
    // from another view means nothing here.
    const pages = useMemo(() => {
        const out = new Set([0]);
        if (range.spec === spec) for (let p = Math.floor(range.first / size); p <= Math.floor(range.last / size); p++) out.add(p);
        return [...out];
    }, [range, spec, size]);

    const pageQuery = useCallback((page: number) => ({
        queryKey: ["plex", "library", sectionId, "browse", spec, page],
        queryFn: async ({queryKey}: { queryKey: readonly unknown[] }): Promise<BrowsePage> => {
            const read = async (): Promise<BrowsePage> => {
                if (filterable) return browseApi.page(sectionId, view, page * size, size);
                const r = await plexApi.getLibraryItems(sectionId, page * size, size, random ? undefined : view.sort);
                return {items: r.items ?? [], total: r.totalSize ?? r.size ?? 0};
            };
            const fresh = await read();
            const shown = random ? qc.getQueryData<BrowsePage>(queryKey) : undefined;
            if (!shown) return fresh;
            // Plex shuffled again; keep the order on screen and put new items last
            const at = new Map(shown.items.map((x, i) => [x.ratingKey, i]));
            const order = (x: PlexMediaItem) => at.get(x.ratingKey) ?? at.size;
            return {...fresh, items: [...fresh.items].sort((a, b) => order(a) - order(b))};
        },
        // A shuffled list stays as it is until it is shuffled again
        ...(random ? {staleTime: Infinity} : {}),
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [sectionId, spec, size]);

    const results = useQueries({queries: pages.map(p => ({...pageQuery(p), enabled: enabled && !!sectionId}))});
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
            const got = await Promise.all(wanted.slice(i, i + 4).map(p => qc.fetchQuery({...pageQuery(p), staleTime: random ? Infinity : 60_000})));
            out.push(...got.flatMap(g => g.items));
        }
        const offset = wanted[0] * size;
        return out.slice(from - offset, to - offset + 1);
    }, [pageQuery, qc, size, random]);

    const itemAt = (index: number) => loaded.get(Math.floor(index / size))?.items[index % size]
        ?? qc.getQueryData<BrowsePage>(pageQuery(Math.floor(index / size)).queryKey)?.items[index % size];

    // Letters only mean something in title order
    const byTitle = view.sort.startsWith("titleSort");
    const {data: counts} = useQuery({
        queryKey: ["plex", "library", sectionId, "letters", spec],
        queryFn: () => browseApi.letters(sectionId, view),
        enabled: enabled && !!sectionId && filterable && byTitle,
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
        setRange,
        isLoading: first.isLoading,
        error: first.error,
        refetch: first.refetch,
    };
}
