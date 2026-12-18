// Select mode without its controls, as the web's SelectionBar does it: which
// titles are picked over a list only partly loaded (a range or Select all
// reads the rest), what may be done with them, and the actions themselves:
// mark watched or unwatched, refresh, analyze, add to a playlist or a
// collection, and merge into one item. Each app draws the bar and its
// dialogs (the phone's in apps/mobile/src/library/selection.tsx).
import {useCallback, useRef, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {plexApi, type PlexMediaItem} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import type {ListSource} from "./libraryView";
import {useCan, useUser} from "./session";

const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/** "1 title", "1,204 titles". */
export const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : one + "s"}`;

/** Which items are selected, over `source` (the list as shown). */
export function useSelection(source: ListSource) {
    const [active, setActive] = useState(false);
    const [selected, setSelected] = useState<Map<string, PlexMediaItem>>(new Map());
    const [loading, setLoading] = useState(false);
    // The last item toggled, where a range starts
    const anchor = useRef<number | null>(null);
    // Leaving selection while items load drops what comes in late
    const session = useRef(0);

    const exit = useCallback(() => {
        session.current++;
        setActive(false);
        setSelected(new Map());
        setLoading(false);
        anchor.current = null;
    }, []);

    const addRange = async (from: number, to: number) => {
        const mine = session.current;
        setLoading(true);
        try {
            const items = await source.load(from, to);
            if (mine === session.current) setSelected(prev => new Map([...prev, ...items.map(i => [i.ratingKey, i] as const)]));
        } catch (e) {
            if (mine === session.current) toast.error(`Couldn't select everything: ${message(e)}`);
        } finally {
            if (mine === session.current) setLoading(false);
        }
    };

    /** Toggle the item at `index`; with `range`, select everything from the last one toggled instead. */
    const toggle = (index: number, range: boolean) => {
        const item = source.itemAt(index);
        if (!item) return;
        const from = anchor.current;
        anchor.current = index;
        if (range && from != null && from !== index) {
            void addRange(Math.min(from, index), Math.max(from, index));
            return;
        }
        setSelected(prev => {
            const next = new Map(prev);
            if (!next.delete(item.ratingKey)) next.set(item.ratingKey, item);
            return next;
        });
    };

    return {
        active,
        loading,
        start: () => setActive(true),
        exit,
        toggle,
        isSelected: (key: string) => selected.has(key),
        selectAll: () => void addRange(0, source.total - 1),
        clear: () => setSelected(new Map()),
        chosen: [...selected.values()],
    };
}

export type Selection = ReturnType<typeof useSelection>;

/** Run `fn` over every item, a few at a time, and report how many failed. */
async function forEachItem(items: PlexMediaItem[], fn: (i: PlexMediaItem) => Promise<unknown>): Promise<number> {
    let failed = 0;
    for (let i = 0; i < items.length; i += 6) {
        const results = await Promise.allSettled(items.slice(i, i + 6).map(fn));
        failed += results.filter(r => r.status === "rejected").length;
    }
    return failed;
}

/** What may be done with the selected items, and the actions that act at once. */
export function useSelectionActions(items: PlexMediaItem[]) {
    const qc = useQueryClient();
    const can = useCan();
    const isGuest = !!useUser().isGuest;
    const [busy, setBusy] = useState(false);
    const count = items.length;
    const run = async (label: string, fn: (i: PlexMediaItem) => Promise<unknown>, refresh = true) => {
        setBusy(true);
        const failed = await forEachItem(items, fn);
        setBusy(false);
        if (failed) toast.error(`${label} ${plural(count - failed, "item")}; ${failed} failed`);
        else toast.success(`${label} ${plural(count, "item")}`);
        if (refresh) void qc.invalidateQueries({queryKey: ["plex"]});
    };
    return {
        busy,
        isGuest,
        /** Playlists are per person; guests share one account. */
        canPlaylist: !isGuest,
        canCollection: can("collections.manage"),
        canEdit: can("metadata.edit"),
        /** Movies or shows of one library, as collections hold. */
        collectable: count > 0 && items.every(i => i.type === "movie" || i.type === "show")
            && new Set(items.map(i => i.librarySectionID)).size <= 1,
        /** Two to 51 of one kind in one library. */
        mergeable: can("metadata.edit") && count > 1 && count <= 51 && ["movie", "show"].includes(items[0].type)
            && items.every(i => i.type === items[0].type && i.librarySectionID === items[0].librarySectionID),
        markWatched: () => run("Marked watched:", i => plexApi.scrobble(i.ratingKey)),
        markUnwatched: () => run("Marked unwatched:", i => plexApi.unscrobble(i.ratingKey)),
        refresh: () => run("Refreshing", i => plexApi.refreshItem(i.ratingKey), false),
        analyze: () => run("Analyzing", i => plexApi.analyzeItem(i.ratingKey), false),
    };
}

/** A playlist or collection to add to: an existing one (`id`), or a new one by `title`. */
export interface ListTarget {
    id?: string;
    title: string;
}

/** The video playlists the selected items can go into (smart ones fill themselves), and adding to one. */
export function useAddToPlaylist(items: PlexMediaItem[], onDone: () => void) {
    const qc = useQueryClient();
    const {data, isLoading} = useQuery({queryKey: ["plex", "playlists"], queryFn: plexApi.getPlaylists});
    const keys = items.map(i => i.ratingKey);
    const add = useMutation({
        mutationFn: async (target: ListTarget) => {
            if (target.id) await plexApi.addToPlaylist(target.id, keys);
            else await plexApi.createPlaylist(target.title, keys);
            return target.title;
        },
        onSuccess: title => {
            toast.success(`Added ${plural(items.length, "title")} to ${title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
            onDone();
        },
        onError: e => toast.error(message(e)),
    });
    const lists = (data ?? []).filter(p => !p.smart && (!p.playlistType || p.playlistType === "video"));
    return {lists, isLoading, add};
}

/** The collections of the items' library (not smart ones), and adding to one. */
export function useAddToCollection(items: PlexMediaItem[], sectionId: string | undefined, onDone: () => void) {
    const qc = useQueryClient();
    // Items of a library page may not carry their section; the grid knows it
    const section = String(items[0]?.librarySectionID ?? sectionId ?? "");
    const {data, isLoading} = useQuery({
        queryKey: ["plex", "collections", section], queryFn: () => plexApi.getLibraryCollections(section), enabled: !!section,
    });
    const keys = items.map(i => i.ratingKey);
    const add = useMutation({
        mutationFn: async (target: ListTarget) => {
            if (target.id) await plexApi.addToCollection(target.id, keys);
            else await plexApi.createCollection({sectionId: section, title: target.title, itemType: items[0].type === "show" ? "show" : "movie", ratingKeys: keys});
            return target.title;
        },
        onSuccess: title => {
            toast.success(`Added ${plural(items.length, "title")} to ${title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
            onDone();
        },
        onError: e => toast.error(message(e)),
    });
    const smart = (c: { smart?: boolean | string }) => c.smart === true || c.smart === "1";
    const lists = (data ?? []).filter(c => !smart(c as { smart?: boolean | string }));
    return {lists, isLoading, add};
}

/** Make `items` versions of `keep`, whose title and artwork stay. */
export function useMergeItems(items: PlexMediaItem[], onDone: () => void) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (keep: PlexMediaItem) => plexApi.mergeItems(keep.ratingKey, items.filter(i => i !== keep).map(i => i.ratingKey)),
        onSuccess: (_r, keep) => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(`Merged ${plural(items.length - 1, "item")} into ${keep.title}`);
            onDone();
        },
        onError: e => toast.error(message(e)),
    });
}
