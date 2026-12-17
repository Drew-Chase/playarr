// Playarr's own background jobs (`/tasks`): what each does, when it last ran
// and next runs, and starting one now.
import {api} from "./api.ts";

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

export const tasksApi = {
    list: () => api.get<PlayarrTask[]>("/tasks"),
    run: (key: string) => api.post<{ success: boolean }>(`/tasks/${encodeURIComponent(key)}/run`),
};
