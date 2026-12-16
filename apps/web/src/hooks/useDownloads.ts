import {useQuery} from "@tanstack/react-query";
import {api} from "../lib/api.ts";
import type {DownloadStatus} from "../lib/types.ts";

/**
 * Download client status, shared across components under one query key.
 * `intervalMs` controls how often it refreshes while mounted.
 */
export function useDownloads(enabled = true, intervalMs = 2000) {
    return useQuery({
        queryKey: ["downloads"],
        queryFn: () => api.get<DownloadStatus>("/downloads"),
        refetchInterval: intervalMs,
        enabled,
    });
}

/** Number of queue items that are actively transferring (not paused). */
export function countActiveDownloads(status: DownloadStatus | undefined): number {
    return status?.queue.filter(item => item.status !== "paused").length ?? 0;
}
