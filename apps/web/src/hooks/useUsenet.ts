import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {indexerApi, rssApi, type SearchPurpose, type SearchQuery, usenetApi} from "../lib/usenet.ts";

/** Each indexer's use per day over the last `days` days. */
export function useIndexerStats(days: number) {
    return useQuery({queryKey: ["indexers", "stats", days], queryFn: () => indexerApi.stats(days), refetchInterval: 60_000, placeholderData: keepPreviousData});
}

/** The searches sent to the indexers, newest first. */
export function useIndexerSearches(page: number, pageSize: number, purpose?: SearchPurpose) {
    return useQuery({
        queryKey: ["indexers", "searches", page, pageSize, purpose],
        queryFn: () => indexerApi.searches(page, pageSize, purpose),
        refetchInterval: 30_000,
        placeholderData: keepPreviousData,
    });
}

export function useClearIndexerSearches() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: indexerApi.clearSearches,
        onSuccess: () => {
            toast.success("Search history cleared");
            void qc.invalidateQueries({queryKey: ["indexers", "searches"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });
}

/** The downloader's queue, refreshed every second while shown. */
export function useUsenetQueue(enabled = true) {
    return useQuery({queryKey: ["usenet", "queue"], queryFn: usenetApi.queue, refetchInterval: 1000, enabled});
}

/** Speed history and server status, refreshed every 2 s. */
export function useUsenetStats(enabled = true) {
    return useQuery({queryKey: ["usenet", "stats"], queryFn: usenetApi.stats, refetchInterval: 2000, enabled});
}

export function useUsenetJob(id: string | null) {
    return useQuery({
        queryKey: ["usenet", "job", id],
        queryFn: () => usenetApi.job(id!),
        enabled: !!id,
        refetchInterval: 1500,
        retry: false,
    });
}

export function useUsenetHistory(search: string, failed: boolean) {
    return useQuery({
        queryKey: ["usenet", "history", search, failed],
        queryFn: () => usenetApi.history({search, failed, limit: 100}),
        refetchInterval: 5000,
    });
}

/** One finished job; its log grows while a script runs again. */
export function useUsenetHistoryItem(id: string | null) {
    return useQuery({
        queryKey: ["usenet", "history-item", id],
        queryFn: () => usenetApi.historyItem(id!),
        enabled: !!id,
        refetchInterval: 3000,
        retry: false,
    });
}

/** What each server sent on each of the last days. */
export function useServerHistory(days: number) {
    return useQuery({
        queryKey: ["usenet", "server-history", days],
        queryFn: () => usenetApi.serverHistory(days),
        refetchInterval: 60_000,
        placeholderData: keepPreviousData,
    });
}

export function useUsenetCategories(enabled = true) {
    return useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000, enabled});
}

export function useUsenetSettings() {
    return useQuery({queryKey: ["usenet", "settings"], queryFn: usenetApi.settings, retry: false});
}

/** Free space of the downloader's folders, and leftovers. */
export function useUsenetFolders() {
    return useQuery({queryKey: ["usenet", "folders"], queryFn: usenetApi.folders, refetchInterval: 60_000});
}

/** Whether Sonarr and Radarr find the finished folder. */
export function useUsenetArrFolders() {
    return useQuery({queryKey: ["usenet", "arr-folders"], queryFn: usenetApi.arrFolders, staleTime: 60_000, refetchOnWindowFocus: false});
}

/**
 * Run a downloader change, toast its failure and refresh the queue (and the
 * aggregated downloads list, which includes the downloader).
 */
export function useUsenetAction<A>(fn: (arg: A) => Promise<unknown>, success?: (arg: A) => string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: (_d, arg) => {
            if (success) toast.success(success(arg));
        },
        onError: (e: Error) => toast.error(e.message),
        onSettled: () => {
            void queryClient.invalidateQueries({queryKey: ["usenet"]});
            void queryClient.invalidateQueries({queryKey: ["downloads"]});
        },
    });
}

export function useIndexers() {
    return useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
}

/** The RSS rules and the last sync; quick to follow while one runs. */
export function useRss() {
    return useQuery({queryKey: ["indexers", "rss"], queryFn: rssApi.get, refetchInterval: q => (q.state.data?.last_run.running ? 2000 : 60_000)});
}

export function useRssHistory() {
    return useQuery({queryKey: ["indexers", "rss", "history"], queryFn: rssApi.history, refetchInterval: 60_000});
}

/** Whether Sonarr and Radarr search through Playarr. */
export function useIndexerApps() {
    return useQuery({queryKey: ["indexers", "apps"], queryFn: indexerApi.apps, staleTime: 60_000, refetchOnWindowFocus: false});
}

export function useIndexerStatus(enabled = true) {
    return useQuery({queryKey: ["indexers", "status"], queryFn: indexerApi.status, refetchInterval: 30_000, enabled});
}

/**
 * Indexer search results. Searches cost API hits, so results stay fresh for
 * five minutes and never refetch on their own.
 */
export function useIndexerSearch(query: SearchQuery | null) {
    return useQuery({
        queryKey: ["indexers", "search", query],
        queryFn: () => indexerApi.search(query!),
        enabled: !!query,
        staleTime: 5 * 60_000,
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: false,
        retry: false,
    });
}
