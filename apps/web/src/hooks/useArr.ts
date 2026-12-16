import {keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import type {BandwidthRange, WatchHistoryFilters} from "../lib/types.ts";
import {toast} from "sonner";
import {ARR_NAME, arrApi, type ArrService, type BulkEdit, type FileEdit, type HistoryFilter, type ImportMode, type QueueRemoval, type SeasonPassChange, SEARCH_COMMANDS, type WantedList} from "../lib/arr.ts";
import type {RadarrMovie, SonarrSeries} from "../lib/types.ts";
import {type PlexActivity, plexApi} from "../lib/plex.ts";

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** The full queue of one arr, polled while the page is open. */
export function useArrQueue(svc: ArrService, enabled = true) {
    return useQuery({
        queryKey: [svc, "queue", "activity"],
        queryFn: () => arrApi.queue(svc, 1, 200),
        enabled,
        refetchInterval: 5000,
        retry: false,
    });
}

export function useWanted(svc: ArrService, list: WantedList, page: number, pageSize: number, monitored: boolean) {
    return useQuery({
        queryKey: [svc, "wanted", list, page, pageSize, monitored],
        queryFn: () => arrApi.wanted(svc, list, page, pageSize, monitored),
        placeholderData: keepPreviousData,
        retry: false,
    });
}

export function useArrTags(svc: ArrService, enabled = true) {
    return useQuery({
        queryKey: [svc, "tags"],
        queryFn: () => arrApi.tags(svc),
        enabled,
        staleTime: 60_000,
    });
}

/** Remove or grab queue items. Both refresh every view of that arr's queue. */
export function useQueueActions(svc: ArrService) {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: [svc, "queue"]});
    const remove = useMutation({
        mutationFn: ({id, opts}: { id: number; title: string; opts: QueueRemoval }) => arrApi.removeFromQueue(svc, id, opts),
        onSuccess: (_, {title, opts}) => {
            refresh();
            toast.success(`Removed ${title}`, {
                description: opts.blocklist && !opts.skipRedownload ? `${ARR_NAME[svc]} is searching for another release.` : undefined,
            });
        },
        onError: (err) => toast.error(`Could not remove it: ${errorMessage(err)}`),
    });
    const grab = useMutation({
        mutationFn: ({id}: { id: number; title: string }) => arrApi.grab(svc, id),
        onSuccess: (_, {title}) => {
            refresh();
            toast.success(`Sent ${title} to the download client`);
        },
        onError: (err) => toast.error(`Could not grab it: ${errorMessage(err)}`),
    });
    return {remove, grab};
}

/** Search for wanted items: some by id, or the whole list. */
export function useWantedSearch(svc: ArrService) {
    const commands = SEARCH_COMMANDS[svc];
    const items = useMutation({
        mutationFn: (ids: number[]) => arrApi.command(svc, {name: commands.items, [commands.idsKey]: ids}),
        onSuccess: (_, ids) => toast.success(`Searching for ${ids.length} ${ids.length === 1 ? "item" : "items"}`, {description: `${ARR_NAME[svc]} grabs any release that fits the quality profile.`}),
        onError: (err) => toast.error(`Could not start the search: ${errorMessage(err)}`),
    });
    const all = useMutation({
        mutationFn: (list: WantedList) => arrApi.command(svc, {name: commands.all[list]}),
        onSuccess: () => toast.success(`${ARR_NAME[svc]} is searching the whole list`),
        onError: (err) => toast.error(`Could not start the search: ${errorMessage(err)}`),
    });
    return {items, all};
}

/** Edit or delete a series or movie. Both refresh the arr's library list. */
export function useArrMediaEdits(svc: ArrService) {
    const qc = useQueryClient();
    const listKey = svc === "sonarr" ? ["sonarr", "series"] : ["radarr", "movies"];
    const refresh = () => Promise.all([
        qc.invalidateQueries({queryKey: listKey}),
        qc.invalidateQueries({queryKey: [svc, "wanted"]}),
        qc.invalidateQueries({queryKey: [svc, "queue"]}),
    ]);
    const update = useMutation({
        mutationFn: ({media, moveFiles}: { media: SonarrSeries | RadarrMovie; moveFiles: boolean }): Promise<unknown> =>
            svc === "sonarr"
                ? arrApi.updateSeries(media as SonarrSeries, moveFiles)
                : arrApi.updateMovie(media as RadarrMovie, moveFiles),
        onSuccess: (_, {media, moveFiles}) => {
            refresh();
            toast.success(`Saved ${media.title}`, {description: moveFiles ? `${ARR_NAME[svc]} is moving the files.` : undefined});
        },
        onError: (err) => toast.error(`Could not save: ${errorMessage(err)}`),
    });
    const remove = useMutation({
        mutationFn: ({id, opts}: { id: number; title: string; opts: { deleteFiles: boolean; addExclusion: boolean } }) =>
            arrApi.deleteMedia(svc, id, opts),
        onSuccess: (_, {title, opts}) => {
            refresh();
            toast.success(`Deleted ${title} from ${ARR_NAME[svc]}`, {description: opts.deleteFiles ? "Its files were deleted too." : "Its files were left on disk."});
        },
        onError: (err) => toast.error(`Could not delete: ${errorMessage(err)}`),
    });
    const createTag = useMutation({
        mutationFn: (label: string) => arrApi.createTag(svc, label),
        onSuccess: () => qc.invalidateQueries({queryKey: [svc, "tags"]}),
        onError: (err) => toast.error(`Could not create the tag: ${errorMessage(err)}`),
    });
    return {update, remove, createTag};
}

/**
 * What is playing on the Plex server now. Admin only, because it shows every
 * user's viewing; the nav badge and the Activity page share this cache entry.
 */
/** Playarr's watch party rooms, beside the Plex sessions. */
export function useWatchPartyRooms(refetchInterval = 5000) {
    return useQuery({
        queryKey: ["watch-party", "rooms", "dashboard"],
        queryFn: () => plexApi.watchPartyRooms(),
        refetchInterval,
        refetchIntervalInBackground: false,
        retry: false,
    });
}

/** Plex host and process CPU and memory, refreshed like Plex's dashboard. */
export function useServerResources() {
    return useQuery({
        queryKey: ["plex", "statistics", "resources"],
        queryFn: () => plexApi.serverResources(),
        refetchInterval: 6000,
        refetchIntervalInBackground: false,
        retry: false,
    });
}

export function useBandwidth(range: BandwidthRange, refetchInterval = range === "live" ? 10_000 : 60_000) {
    return useQuery({
        queryKey: ["plex", "statistics", "bandwidth", range],
        queryFn: () => plexApi.bandwidth(range),
        refetchInterval,
        refetchIntervalInBackground: false,
        placeholderData: (previous) => previous,
        retry: false,
    });
}

export function useNowPlaying(enabled: boolean, refetchInterval = 10_000) {
    return useQuery({
        queryKey: ["plex", "sessions"],
        queryFn: () => plexApi.nowPlaying(),
        enabled,
        refetchInterval: enabled ? refetchInterval : false,
        refetchIntervalInBackground: false,
        retry: false,
    });
}

/* History ─────────────────────────────────────────────────────────────── */

export function useArrHistory(svc: ArrService, page: number, pageSize: number, event: HistoryFilter, mediaId?: number) {
    return useQuery({
        queryKey: [svc, "history", page, pageSize, event, mediaId ?? null],
        queryFn: () => arrApi.history(svc, page, pageSize, event, mediaId),
        placeholderData: keepPreviousData,
        retry: false,
    });
}

/* Blocklist ───────────────────────────────────────────────────────────── */

export function useArrBlocklist(svc: ArrService, page: number, pageSize: number) {
    return useQuery({
        queryKey: [svc, "blocklist", page, pageSize],
        queryFn: () => arrApi.blocklist(svc, page, pageSize),
        placeholderData: keepPreviousData,
        retry: false,
    });
}

/** Let the arr grab these releases again. */
export function useUnblock(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (ids: number[]) => arrApi.unblock(svc, ids),
        onSuccess: (_, ids) => {
            qc.invalidateQueries({queryKey: [svc, "blocklist"]});
            toast.success(ids.length === 1 ? "Removed from the blocklist" : `Removed ${ids.length} releases from the blocklist`,
                {description: `${ARR_NAME[svc]} may grab ${ids.length === 1 ? "it" : "them"} again.`});
        },
        onError: (err) => toast.error(`Could not remove from the blocklist: ${errorMessage(err)}`),
    });
}

/** Root folders and the folders in them waiting to be imported. */
export function useUnmappedFolders(svc: ArrService) {
    return useQuery({
        queryKey: [svc, "unmapped"],
        queryFn: () => arrApi.unmapped(svc),
        retry: false,
    });
}

/** What a folder or a typed name might be. Kept a while: lookups go out to TVDB or TMDB. */
export function useArrLookup(svc: ArrService, term: string, enabled = true) {
    return useQuery({
        queryKey: [svc, "lookup", term],
        queryFn: () => arrApi.lookup(svc, term),
        enabled: enabled && term.trim().length > 0,
        staleTime: 10 * 60_000,
        retry: false,
    });
}

/** Add series or movies for folders already on disk. */
export function useImportFolders(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (items: Record<string, unknown>[]) => arrApi.importFolders(svc, items),
        onSuccess: (added) => {
            qc.invalidateQueries({queryKey: [svc, "unmapped"]});
            qc.invalidateQueries({queryKey: [svc, svc === "sonarr" ? "series" : "movies"]});
            const n = Array.isArray(added) ? added.length : 0;
            toast.success(`Imported ${n} ${svc === "sonarr" ? "series" : (n === 1 ? "movie" : "movies")}`,
                {description: `${ARR_NAME[svc]} is reading the files in ${n === 1 ? "its folder" : "their folders"}.`});
        },
        onError: (err) => toast.error(`Could not import: ${errorMessage(err)}`),
    });
}

/** Blocklist a grabbed release and search for another. */
export function useMarkFailed(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({id}: { id: number; title: string }) => arrApi.markFailed(svc, id),
        onSuccess: (_, {title}) => {
            qc.invalidateQueries({queryKey: [svc, "history"]});
            qc.invalidateQueries({queryKey: [svc, "queue"]});
            toast.success(`Marked ${title} as failed`, {description: `${ARR_NAME[svc]} blocklisted the release and is searching for another.`});
        },
        onError: (err) => toast.error(`Could not mark it as failed: ${errorMessage(err)}`),
    });
}

/* Many titles at once ────────────────────────────────────────────────── */

/** Change or delete many series or movies together. */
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
            toast.success(`Changed ${titles(e.ids.length)}`, {description: e.rootFolderPath && e.moveFiles ? `${ARR_NAME[svc]} is moving the files.` : undefined});
        },
        onError: (err) => toast.error(`Could not save: ${errorMessage(err)}`),
    });
    const remove = useMutation({
        mutationFn: (d: { ids: number[]; deleteFiles: boolean; addExclusion: boolean }) => arrApi.deleteMany(svc, d),
        onSuccess: (_, d) => {
            refresh();
            toast.success(`Deleted ${titles(d.ids.length)} from ${ARR_NAME[svc]}`, {description: d.deleteFiles ? "Their files were deleted too." : "Their files were left on disk."});
        },
        onError: (err) => toast.error(`Could not delete: ${errorMessage(err)}`),
    });
    return {edit, remove};
}

/** Switch monitoring of series and seasons. */
export function useSeasonPass() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (change: SeasonPassChange) => arrApi.seasonPass(change),
        // Waits for the new list, so a season doesn't flip back for a moment
        onSuccess: async (_, change) => {
            if (change.monitor) toast.success(`Changed ${change.series.length} series`);
            void qc.invalidateQueries({queryKey: ["sonarr", "episodes"]});
            void qc.invalidateQueries({queryKey: ["sonarr", "wanted"]});
            await qc.invalidateQueries({queryKey: ["sonarr", "series"]});
        },
        onError: (err) => toast.error(`Could not change it: ${errorMessage(err)}`),
    });
}

/* Files ───────────────────────────────────────────────────────────────── */

export function useArrFiles(svc: ArrService, mediaId: number) {
    return useQuery({queryKey: [svc, "files", mediaId], queryFn: () => arrApi.files(svc, mediaId), retry: false});
}

export function useArrLanguages(svc: ArrService) {
    return useQuery({queryKey: [svc, "languages"], queryFn: () => arrApi.languages(svc), staleTime: Infinity});
}

export function useRenamePreview(svc: ArrService, mediaId: number) {
    // Never from the cache: names may have changed since.
    return useQuery({queryKey: [svc, "rename", mediaId], queryFn: () => arrApi.renamePreview(svc, mediaId), retry: false, staleTime: 0, gcTime: 0});
}

/** Correct, delete or rename the files of a series or movie. */
export function useArrFileActions(svc: ArrService) {
    const qc = useQueryClient();
    const refresh = () => {
        for (const key of ["files", "episodes", "wanted", "series", "movies"]) void qc.invalidateQueries({queryKey: [svc, key]});
    };
    const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
    const edit = useMutation({
        mutationFn: (e: FileEdit) => arrApi.editFiles(svc, e),
        onSuccess: (_, e) => {
            refresh();
            toast.success(`Changed ${files(e.ids.length)}`);
        },
        onError: (err) => toast.error(`Could not save: ${errorMessage(err)}`),
    });
    const remove = useMutation({
        mutationFn: (ids: number[]) => arrApi.deleteFiles(svc, ids),
        onSuccess: (_, ids) => {
            refresh();
            toast.success(`Deleted ${files(ids.length)}`);
        },
        onError: (err) => toast.error(`Could not delete: ${errorMessage(err)}`),
    });
    const rename = useMutation({
        mutationFn: (r: { mediaId: number; files: number[] }) => arrApi.rename(svc, r.mediaId, r.files),
        onSuccess: (_, r) => {
            // The arr renames in the background
            setTimeout(refresh, 5000);
            toast.success(`${ARR_NAME[svc]} is renaming ${files(r.files.length)}`);
        },
        onError: (err) => toast.error(`Could not rename: ${errorMessage(err)}`),
    });
    return {edit, remove, rename};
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
    return useQuery({
        queryKey: [svc, "qualitydefinition"],
        queryFn: () => arrApi.qualityDefinitions(svc),
        staleTime: 300_000,
    });
}

export function useManualImport(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({files, mode}: { files: Record<string, unknown>[]; mode: ImportMode }) => arrApi.manualImport(svc, files, mode),
        onSuccess: (_, {files, mode}) => {
            qc.invalidateQueries({queryKey: [svc, "queue"]});
            qc.invalidateQueries({queryKey: [svc, "history"]});
            qc.invalidateQueries({queryKey: [svc, "wanted"]});
            toast.success(`${ARR_NAME[svc]} is importing ${files.length} ${files.length === 1 ? "file" : "files"}`, {
                description: mode === "copy" ? "The originals stay where they are." : "The files are moved into your library.",
            });
        },
        onError: (err) => toast.error(`Could not import: ${errorMessage(err)}`),
    });
}

/* Plex: streams, refresh, analyze and delete ──────────────────────────── */

export function useTerminateSession() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({sessionId, reason}: { sessionId: string; reason: string; user: string }) => plexApi.terminateSession(sessionId, reason),
        onSuccess: (_, {user}) => {
            qc.invalidateQueries({queryKey: ["plex", "sessions"]});
            toast.success(`Stopped ${user}'s stream`);
        },
        onError: (err) => toast.error(`Could not stop the stream: ${errorMessage(err)}`),
    });
}

/** Refresh metadata or analyze one item. Plex works on it in the background. */
export function useItemMaintenance(ratingKey: string, title: string) {
    const qc = useQueryClient();
    const refresh = useMutation({
        mutationFn: (force: boolean) => plexApi.refreshItem(ratingKey, force),
        onSuccess: () => {
            toast.success(`Refreshing ${title}`, {description: "Plex updates the details in the background; reload in a minute to see them."});
            setTimeout(() => qc.invalidateQueries({queryKey: ["plex", "metadata", ratingKey]}), 15_000);
        },
        onError: (err) => toast.error(`Could not refresh: ${errorMessage(err)}`),
    });
    const analyze = useMutation({
        mutationFn: () => plexApi.analyzeItem(ratingKey),
        onSuccess: () => toast.success(`Analyzing ${title}`, {description: "Plex reads the files' streams and bitrate in the background."}),
        onError: (err) => toast.error(`Could not analyze: ${errorMessage(err)}`),
    });
    return {refresh, analyze};
}

/**
 * What the Plex server is working on (scans, refreshes, optimizing), polled
 * every 2 s while something runs and every 10 s otherwise. Needs libraries.manage.
 */
export function usePlexActivities(enabled = true) {
    return useQuery<PlexActivity[]>({
        queryKey: ["plex", "activities"],
        queryFn: plexApi.activities,
        // Quick while Plex is working so the bars move, slow while it is idle.
        refetchInterval: (q) => (q.state.data?.length ? 2000 : 10_000),
        enabled,
        retry: false,
    });
}

/** Clean bundles and optimize the database, server-wide (owner only). */
export function useServerMaintenance() {
    const queryClient = useQueryClient();
    const done = () => void queryClient.invalidateQueries({queryKey: ["plex", "activities"]});
    const cleanBundles = useMutation({
        mutationFn: plexApi.cleanBundles,
        onSuccess: () => {
            toast.success("Cleaning bundles", {description: "Plex deletes artwork and data no item uses any more."});
            done();
        },
        onError: (err) => toast.error(`Could not clean bundles: ${errorMessage(err)}`),
    });
    const optimize = useMutation({
        mutationFn: plexApi.optimizeDatabase,
        onSuccess: () => {
            toast.success("Optimizing the Plex database", {description: "Plex may be slow to answer until it finishes."});
            done();
        },
        onError: (err) => toast.error(`Could not optimize the database: ${errorMessage(err)}`),
    });
    return {cleanBundles, optimize};
}

export function useDeletionPreview(ratingKey: string, enabled: boolean) {
    return useQuery({
        queryKey: ["plex", "deletion", ratingKey],
        queryFn: () => plexApi.deletionPreview(ratingKey),
        enabled,
        staleTime: 0,
        retry: false,
    });
}

export function useLibraryMaintenance(sectionKey: string, title: string) {
    const refresh = useMutation({
        mutationFn: (force: boolean) => plexApi.refreshLibrary(sectionKey, force),
        onSuccess: (_, force) => toast.success(force ? `Refreshing all metadata in ${title}` : `Scanning ${title} for new files`, {description: "Plex works on it in the background."}),
        onError: (err) => toast.error(`Could not start it: ${errorMessage(err)}`),
    });
    const analyze = useMutation({
        mutationFn: () => plexApi.analyzeLibrary(sectionKey),
        onSuccess: () => toast.success(`Analyzing ${title}`, {description: "Plex works through the library in the background; large libraries take a while."}),
        onError: (err) => toast.error(`Could not start it: ${errorMessage(err)}`),
    });
    const emptyTrash = useMutation({
        mutationFn: () => plexApi.emptyTrash(sectionKey),
        onSuccess: () => toast.success(`Emptying the trash in ${title}`, {description: "Items for files that are gone are removed."}),
        onError: (err) => toast.error(`Could not empty the trash: ${errorMessage(err)}`),
    });
    return {refresh, analyze, emptyTrash};
}

const HISTORY_PAGE = 50;

/** Plex's watch history, newest first, a page at a time. */
export function useWatchHistory(filters: WatchHistoryFilters) {
    return useInfiniteQuery({
        queryKey: ["plex", "history", filters],
        queryFn: ({pageParam}) => plexApi.watchHistory(filters, pageParam, HISTORY_PAGE),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length > 0 && loaded < last.total ? loaded : undefined;
        },
        retry: false,
    });
}

/** Plays by day, hour and platform, top titles and users, and recorded peaks. */
export function useWatchStats(filters: WatchHistoryFilters, enabled = true) {
    return useQuery({
        queryKey: ["plex", "history", "stats", filters],
        queryFn: () => plexApi.watchStats(filters),
        placeholderData: keepPreviousData,
        staleTime: 60_000,
        enabled,
        retry: false,
    });
}

/** The Plex server's local accounts, for filtering history by user. */
export function usePlexAccounts() {
    return useQuery({
        queryKey: ["plex", "history", "accounts"],
        queryFn: plexApi.plexAccounts,
        staleTime: 5 * 60_000,
        retry: false,
    });
}

/** Cancel a Plex background activity that allows it. */
export function useCancelActivity() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (a: PlexActivity) => plexApi.cancelActivity(a.uuid),
        onSuccess: (_, a) => {
            toast.success(`Cancelled ${a.title}`);
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        },
        onError: (err) => toast.error(`Could not cancel: ${errorMessage(err)}`),
    });
}

/** Plex's scheduled Butler tasks and their window. */
export function useButler() {
    return useQuery({queryKey: ["plex", "butler"], queryFn: plexApi.butler, retry: false});
}

/** Run a Butler task now. */
export function useRunButlerTask() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (t: { name: string; title: string }) => plexApi.runButlerTask(t.name),
        onSuccess: (_, t) => {
            toast.success(`Started ${t.title}`, {description: "Plex runs it in the background."});
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        },
        onError: (err) => toast.error(`Could not start the task: ${errorMessage(err)}`),
    });
}
