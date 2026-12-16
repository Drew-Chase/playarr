import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "@playarr/core";

/** One of Playarr's own background jobs. Times are Unix seconds. */
export interface PlayarrTask {
    key: string;
    name: string;
    description: string;
    /** Whether "Run now" works for it. */
    runnable: boolean;
    running_since: number | null;
    last_started: number | null;
    last_finished: number | null;
    last_ms: number | null;
    /** Why the last run failed; null when it worked. */
    last_error: string | null;
    next_at: number | null;
    /** Turned off in the settings for now. */
    off: boolean;
    runs: number;
    failures: number;
    log: { at: number; level: "info" | "error"; message: string }[];
}

const KEY = ["playarr", "tasks"];

export function usePlayarrTasks(enabled = true) {
    return useQuery({queryKey: KEY, queryFn: () => api.get<PlayarrTask[]>("/tasks"), refetchInterval: 5000, enabled});
}

export function useRunPlayarrTask() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (t: PlayarrTask) => api.post<{ success: boolean }>(`/tasks/${encodeURIComponent(t.key)}/run`),
        onSuccess: (_, t) => {
            toast.success(`${t.name} started`);
            setTimeout(() => qc.invalidateQueries({queryKey: KEY}), 800);
        },
        onError: (e: Error) => toast.error(e.message),
    });
}
