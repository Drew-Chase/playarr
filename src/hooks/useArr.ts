import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {ARR_NAME, arrApi, type ArrService, type QueueRemoval, SEARCH_COMMANDS, type WantedList} from "../lib/arr.ts";
import type {RadarrMovie, SonarrSeries} from "../lib/types.ts";
import {plexApi} from "../lib/plex.ts";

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
