// Sonarr and Radarr queries and changes for the phone's Downloads sections,
// the phone's versions of the web's hooks in apps/web/src/hooks/useArr.ts and
// useRadarrCollections.ts. They use the same query keys, so a change made in
// one place refreshes every list that shows it. Toasts come from ui-native.
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    ARR_NAME, arrApi, type ArrPage, type ArrService, type BulkEdit, type HistoryFilter, type ImportMode, type QueueRemoval,
    type RadarrCollection, type RadarrCollectionChange, type RadarrWantedMovie, SEARCH_COMMANDS, type SeasonPassChange,
    type SonarrWantedEpisode, type WantedList,
} from "@playarr/core";
import {toast} from "@playarr/ui-native";

export const errText = (e: unknown) => e instanceof Error ? e.message : String(e);
const fail = (what: string) => (e: unknown) => toast.error(`${what}: ${errText(e)}`);

export const PAGE_SIZE = 25;

/**
 * Every record loaded so far, once each. The lists are newest first and
 * offset-paged, so a record that arrives between two page loads pushes the
 * last one of a page onto the next.
 */
export function loaded<T extends { id: number }>(pages?: ArrPage<T>[]): T[] {
    const seen = new Set<number>();
    return (pages ?? []).flatMap(p => p.records).filter(r => !seen.has(r.id) && !!seen.add(r.id));
}

/** The next page to load of an arr's paged list, or none when all are loaded. */
function nextPage<T>(last: ArrPage<T>, pages: ArrPage<T>[]): number | undefined {
    const loaded = pages.reduce((n, p) => n + p.records.length, 0);
    return last.records.length > 0 && loaded < last.totalRecords ? pages.length + 1 : undefined;
}

/* Queue ─────────────────────────────────────────────────────────────────── */

export function useArrQueue(svc: ArrService, enabled = true) {
    return useQuery({
        queryKey: [svc, "queue", "activity"],
        queryFn: () => arrApi.queue(svc, 1, 200),
        enabled,
        refetchInterval: 5000,
        retry: false,
    });
}

export function useQueueActions(svc: ArrService) {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: [svc, "queue"]});
    const remove = useMutation({
        mutationFn: ({id, opts}: { id: number; title: string; opts: QueueRemoval }) => arrApi.removeFromQueue(svc, id, opts),
        onSuccess: (_, {title, opts}) => {
            void refresh();
            toast.success(opts.blocklist ? `Removed and blocklisted ${title}` : `Removed ${title}`);
        },
        onError: fail("Could not remove it"),
    });
    const grab = useMutation({
        mutationFn: ({id}: { id: number; title: string }) => arrApi.grab(svc, id),
        onSuccess: (_, {title}) => {
            void refresh();
            toast.success(`Downloading ${title} now`);
        },
        onError: fail("Could not grab it"),
    });
    return {remove, grab};
}

/* Wanted ────────────────────────────────────────────────────────────────── */

export function useWanted(svc: ArrService, list: WantedList, monitored: boolean) {
    return useInfiniteQuery({
        queryKey: [svc, "wanted", list, "pages", monitored],
        queryFn: ({pageParam}) => arrApi.wanted<SonarrWantedEpisode | RadarrWantedMovie>(svc, list, pageParam, PAGE_SIZE, monitored),
        initialPageParam: 1,
        getNextPageParam: nextPage,
        retry: false,
    });
}

export function useWantedSearch(svc: ArrService) {
    const commands = SEARCH_COMMANDS[svc];
    const noun = svc === "sonarr" ? "episodes" : "movies";
    const items = useMutation({
        mutationFn: (ids: number[]) => arrApi.command(svc, {name: commands.items, [commands.idsKey]: ids}),
        onSuccess: (_, ids) => toast.success(`${ARR_NAME[svc]} is searching for ${ids.length === 1 ? noun.slice(0, -1) : `${ids.length} ${noun}`}`),
        onError: fail("Could not start the search"),
    });
    const all = useMutation({
        mutationFn: (list: WantedList) => arrApi.command(svc, {name: commands.all[list]}),
        onSuccess: (_, list) => toast.success(`${ARR_NAME[svc]} is searching for every ${list === "missing" ? "missing" : "below-cutoff"} ${noun.slice(0, -1)}`),
        onError: fail("Could not start the search"),
    });
    return {items, all};
}

/* History and blocklist ─────────────────────────────────────────────────── */

export function useArrHistory(svc: ArrService, event: HistoryFilter) {
    return useInfiniteQuery({
        queryKey: [svc, "history", "pages", event],
        queryFn: ({pageParam}) => arrApi.history(svc, pageParam, PAGE_SIZE, event),
        initialPageParam: 1,
        getNextPageParam: nextPage,
        retry: false,
    });
}

export function useMarkFailed(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({id}: { id: number; title: string }) => arrApi.markFailed(svc, id),
        onSuccess: (_, {title}) => {
            void qc.invalidateQueries({queryKey: [svc, "history"]});
            void qc.invalidateQueries({queryKey: [svc, "queue"]});
            toast.success(`Marked ${title} as failed`);
        },
        onError: fail("Could not mark it as failed"),
    });
}

export function useArrBlocklist(svc: ArrService) {
    return useInfiniteQuery({
        queryKey: [svc, "blocklist", "pages"],
        queryFn: ({pageParam}) => arrApi.blocklist(svc, pageParam, PAGE_SIZE),
        initialPageParam: 1,
        getNextPageParam: nextPage,
        retry: false,
    });
}

export function useUnblock(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (ids: number[]) => arrApi.unblock(svc, ids),
        onSuccess: (_, ids) => {
            void qc.invalidateQueries({queryKey: [svc, "blocklist"]});
            toast.success(ids.length === 1 ? "Removed from the blocklist" : `Removed ${ids.length} releases from the blocklist`);
        },
        onError: fail("Could not remove from the blocklist"),
    });
}

/* Many titles at once ───────────────────────────────────────────────────── */

export function useArrTags(svc: ArrService, enabled = true) {
    return useQuery({queryKey: [svc, "tags"], queryFn: () => arrApi.tags(svc), enabled, staleTime: 300_000});
}

export function useArrBulk(svc: ArrService) {
    const qc = useQueryClient();
    const refresh = () => {
        for (const key of ["series", "movies", "wanted", "queue"]) void qc.invalidateQueries({queryKey: [svc, key]});
    };
    const titles = (n: number) => `${n} ${n === 1 ? "title" : "titles"}`;
    const edit = useMutation({
        mutationFn: (e: BulkEdit) => arrApi.editMany(svc, e),
        onSuccess: (_, e) => {
            refresh();
            toast.success(`Changed ${titles(e.ids.length)}${e.rootFolderPath && e.moveFiles ? `; ${ARR_NAME[svc]} is moving the files` : ""}`);
        },
        onError: fail("Could not save"),
    });
    const remove = useMutation({
        mutationFn: (d: { ids: number[]; deleteFiles: boolean; addExclusion: boolean }) => arrApi.deleteMany(svc, d),
        onSuccess: (_, d) => {
            refresh();
            toast.success(`Deleted ${titles(d.ids.length)} from ${ARR_NAME[svc]}`);
        },
        onError: fail("Could not delete"),
    });
    return {edit, remove};
}

export function useSeasonPass() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (change: SeasonPassChange) => arrApi.seasonPass(change),
        onSuccess: async (_, change) => {
            if (change.monitor) toast.success(`Changed ${change.series.length} series`);
            void qc.invalidateQueries({queryKey: ["sonarr", "episodes"]});
            void qc.invalidateQueries({queryKey: ["sonarr", "wanted"]});
            await qc.invalidateQueries({queryKey: ["sonarr", "series"]});
        },
        onError: fail("Could not change it"),
    });
}

/* Import folders ────────────────────────────────────────────────────────── */

export function useUnmappedFolders(svc: ArrService) {
    return useQuery({queryKey: [svc, "unmapped"], queryFn: () => arrApi.unmapped(svc), retry: false});
}

export function useArrLookup(svc: ArrService, term: string) {
    return useQuery({
        queryKey: [svc, "lookup", term],
        queryFn: () => arrApi.lookup(svc, term),
        enabled: term.trim().length > 0,
        staleTime: 10 * 60_000,
        retry: false,
    });
}

export function useImportFolders(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (items: Record<string, unknown>[]) => arrApi.importFolders(svc, items),
        onSuccess: (added) => {
            void qc.invalidateQueries({queryKey: [svc, "unmapped"]});
            void qc.invalidateQueries({queryKey: [svc, svc === "sonarr" ? "series" : "movies"]});
            const n = Array.isArray(added) ? added.length : 0;
            toast.success(`Imported ${n} ${svc === "sonarr" ? "series" : n === 1 ? "movie" : "movies"}`);
        },
        onError: fail("Could not import"),
    });
}

/* Manual import ─────────────────────────────────────────────────────────── */

export function useManualImportCandidates(svc: ArrService, source: { downloadId?: string; folder?: string } | null) {
    return useQuery({
        queryKey: [svc, "manualimport", source?.downloadId ?? null, source?.folder ?? null],
        queryFn: () => arrApi.manualImportCandidates(svc, source!),
        enabled: !!source && !!(source.downloadId || source.folder),
        retry: false,
        staleTime: 0,
    });
}

export function useQualityDefinitions(svc: ArrService) {
    return useQuery({queryKey: [svc, "qualitydefinition"], queryFn: () => arrApi.qualityDefinitions(svc), staleTime: 300_000});
}

export function useManualImport(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({files, mode}: { files: Record<string, unknown>[]; mode: ImportMode }) => arrApi.manualImport(svc, files, mode),
        onSuccess: (_, {files}) => {
            for (const key of ["queue", "history", "wanted"]) void qc.invalidateQueries({queryKey: [svc, key]});
            toast.success(`${ARR_NAME[svc]} is importing ${files.length} ${files.length === 1 ? "file" : "files"}`);
        },
        onError: fail("Could not import"),
    });
}

/* Radarr collections ────────────────────────────────────────────────────── */

const COLLECTIONS = ["radarr", "collections"];

export function useRadarrCollections() {
    return useQuery({queryKey: COLLECTIONS, queryFn: arrApi.collections.list, retry: false, staleTime: 60_000});
}

/** Shows the change at once; monitoring makes Radarr add movies, so the list is read again a little later. */
export function useUpdateCollection() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({id, change}: { id: number; title: string; change: RadarrCollectionChange }) => arrApi.collections.update(id, change),
        onMutate: ({id, change}) => {
            qc.setQueryData<RadarrCollection[]>(COLLECTIONS, list => list?.map(c => c.id === id ? {...c, ...change} : c));
        },
        onSuccess: (_, {title, change}) => {
            if (change.monitored === true) {
                toast.success(`Monitoring ${title}; Radarr is adding its movies`);
                setTimeout(() => void qc.invalidateQueries({queryKey: COLLECTIONS}), 8000);
            } else if (change.monitored === false) toast.success(`Stopped monitoring ${title}`);
            else toast.success(`${title} saved`);
        },
        onError: (e) => {
            toast.error(errText(e));
            void qc.invalidateQueries({queryKey: COLLECTIONS});
        },
    });
}

export function useSearchCollection() {
    return useMutation({
        mutationFn: ({id}: { id: number; title: string; count: number }) => arrApi.collections.search(id),
        onSuccess: (_, {title, count}) => toast.success(`Searching for ${count === 1 ? "1 movie" : `${count} movies`} of ${title}`),
        onError: (e) => toast.error(errText(e)),
    });
}

export function useRefreshCollections() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: arrApi.collections.refresh,
        onSuccess: () => {
            toast.success("Refreshing collections from TMDB");
            setTimeout(() => void qc.invalidateQueries({queryKey: COLLECTIONS}), 10_000);
        },
        onError: (e) => toast.error(errText(e)),
    });
}
