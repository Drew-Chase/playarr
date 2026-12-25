// A smart playlist or smart collection being made or changed, without its
// controls, as the web's SmartListModal holds it: the name, the library and
// what it holds, its rules (match all or any), sort and limit, a live count
// with the first matches, and saving. Pass `existing` to change a saved
// list's rules (its name and library stay). Each app draws the editor.
import {useEffect, useMemo, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    type FilterCatalog, itemTypesFor, parseSmartContent, type PlexLibrary, smartApi, type SmartFilter, type SmartItemType, type SmartRule, useLibraries,
} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useDebounced} from "./hooks";
import {useFilterCatalog} from "./libraryFilters";

export type SmartKind = "playlist" | "collection";

/** The most titles a smart list may be limited to, as on the web. */
export const SMART_LIMIT_MAX = 10000;
/** The most rules a smart list may have, as on the web. */
export const SMART_RULES_MAX = 30;

/** A saved smart list to change: its id and name, and its filter read from its `content`. */
export interface SmartExisting {
    id: string;
    title: string;
    filter: SmartFilter | null;
}

/** A smart playlist's or collection's `content` as something to change, or null for a list Playarr can't read. */
export const smartExisting = (list: { ratingKey: string; title: string; content?: string }): SmartExisting =>
    ({id: list.ratingKey, title: list.title, filter: parseSmartContent(list.content)});

/** The sorts a smart list offers: the library's, then Randomly. */
export const smartSorts = (catalog: FilterCatalog | undefined) => [...(catalog?.sorts ?? []), {key: "random", title: "Randomly", defaultDirection: undefined}];

export function useSmartListDraft({kind, sectionId: fixedSection, existing, initial, onSaved}: {
    kind: SmartKind;
    /** Collections live in one library; a playlist made from a library starts in it. */
    sectionId?: string;
    existing?: SmartExisting;
    /** Start from these (the library's current filters). */
    initial?: { itemType?: SmartItemType; rules?: SmartRule[]; matchAny?: boolean; sort?: string };
    /** Saved: the list's id, and whether it was made just now. */
    onSaved?: (id: string, title: string, created: boolean) => void;
}) {
    const qc = useQueryClient();
    const {data: libraries} = useLibraries();
    const usable: PlexLibrary[] = useMemo(() => (libraries ?? []).filter(l => l.type === "movie" || l.type === "show"), [libraries]);
    const start = existing?.filter ?? initial;
    const [title, setTitle] = useState(existing?.title ?? "");
    const [sectionId, setSectionIdState] = useState(existing?.filter?.sectionId ?? fixedSection ?? "");
    const library = usable.find(l => l.key === sectionId);
    const types = itemTypesFor(library?.type);
    const [itemType, setItemTypeState] = useState<SmartItemType>(start?.itemType ?? types[0].key);
    const [rules, setRules] = useState<SmartRule[]>(start?.rules ?? []);
    const [matchAny, setMatchAny] = useState(start?.matchAny ?? false);
    const [sort, setSort] = useState(start?.sort ?? "");
    const [limit, setLimit] = useState<number | null>(existing?.filter?.limit ?? null);
    /** What it started as, to tell whether anything was changed (closing then asks first). */
    const [started] = useState(() => JSON.stringify({rules: start?.rules ?? [], matchAny: start?.matchAny ?? false, sort: start?.sort ?? ""}));

    // A playlist made from nowhere in particular starts in the first library
    useEffect(() => {
        if (!sectionId && usable.length) setSectionIdState(usable[0].key);
    }, [sectionId, usable]);
    // What it holds must be something the library has
    useEffect(() => {
        if (library && !types.some(t => t.key === itemType)) setItemTypeState(types[0].key);
    }, [library, types, itemType]);

    /** Another library: its fields differ, so the rules and sort start over. */
    const setSectionId = (next: string) => {
        if (next === sectionId) return;
        setSectionIdState(next);
        setRules([]);
        setSort("");
    };
    /** Another kind of item: its fields differ too. */
    const setItemType = (next: SmartItemType) => {
        if (next === itemType) return;
        setItemTypeState(next);
        setRules([]);
        setSort("");
    };

    const {data: catalog, isLoading: catalogLoading} = useFilterCatalog(sectionId, itemType, !!sectionId);
    const complete = rules.filter(r => r.field && r.op && r.value !== "");
    const filter: SmartFilter = useMemo(() => ({
        sectionId,
        itemType,
        rules: complete,
        matchAny: matchAny && complete.length > 1,
        sort: sort || undefined,
        limit: limit ? Math.max(1, Math.min(SMART_LIMIT_MAX, limit)) : undefined,
    }), [sectionId, itemType, JSON.stringify(complete), matchAny, sort, limit]); // eslint-disable-line react-hooks/exhaustive-deps
    const debounced = useDebounced(filter, 400);
    const preview = useQuery({
        queryKey: ["plex", "filter-preview", debounced],
        queryFn: () => smartApi.preview(debounced),
        enabled: !!debounced.sectionId,
        staleTime: 30_000,
    });

    /** A saved list whose rules Playarr can't read: saving would replace them, so it can't be saved. */
    const unreadable = !!existing && !existing.filter;
    const name = title.trim();
    const save = useMutation({
        mutationFn: async () => {
            if (existing) {
                if (kind === "playlist") await smartApi.editPlaylist(existing.id, filter);
                else await smartApi.editCollection(existing.id, filter);
                return existing.id;
            }
            const made = kind === "playlist" ? await smartApi.createPlaylist(name, filter) : await smartApi.createCollection(name, filter);
            return made.ratingKey;
        },
        onSuccess: id => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(existing ? "Rules saved" : `Created ${kind === "playlist" ? "smart playlist" : "smart collection"} "${name}"`);
            onSaved?.(id, existing?.title ?? name, !existing);
        },
        onError: e => toast.error(`Could not save: ${e instanceof Error ? e.message : String(e)}`),
    });

    const [sortKey, sortDir = "asc"] = sort.split(":");
    return {
        kind, existing, usable, library, types, catalog, catalogLoading,
        title, setTitle, sectionId, setSectionId, itemType, setItemType,
        rules, setRules, matchAny, setMatchAny, sort, setSort, limit, setLimit,
        sortKey, sortDir: sortDir as "asc" | "desc",
        /** Sort by a field, in its usual direction. */
        sortBy: (key: string) => {
            if (!key) return setSort("");
            if (key === "random") return setSort("random");
            setSort(`${key}:${catalog?.sorts.find(s => s.key === key)?.defaultDirection ?? "asc"}`);
        },
        flipSort: () => sortKey && sortKey !== "random" && setSort(`${sortKey}:${sortDir === "asc" ? "desc" : "asc"}`),
        filter, preview,
        /** Something was changed and isn't saved: a name, the rules, sort or limit. */
        dirty: (!existing && !!name) || limit !== (existing?.filter?.limit ?? null) || JSON.stringify({rules, matchAny, sort}) !== started,
        /** The library can't change: one was given (made from a library), or the list is saved. */
        libraryFixed: !!fixedSection || !!existing,
        unreadable,
        canSave: !unreadable && !!sectionId && (!!existing || !!name) && !preview.isError && !save.isPending,
        save,
    };
}

export type SmartListDraft = ReturnType<typeof useSmartListDraft>;
