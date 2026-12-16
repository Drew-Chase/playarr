import {api} from "@playarr/core";

export type UpdateProgress =
    | { step: "idle" | "installing" | "restarting" }
    | { step: "downloading"; received: number; total: number }
    | { step: "failed"; error: string };

export interface PlayarrRelease {
    version: string;
    /** Markdown. */
    notes: string;
    url: string;
    published_at: string | null;
}

export interface PlayarrUpdate {
    current: string;
    /** Newer than this one, newest first. */
    releases: PlayarrRelease[];
    checked_at: number | null;
    error: string | null;
    /** Why it can't install updates itself, and what to do instead. */
    blocked: { reason: "development" | "container" | "platform" | "permission"; message: string; command: string | null } | null;
    progress: UpdateProgress;
    /** Whether it looks for updates without being asked. */
    check: boolean;
}

export interface PlexUpdate {
    version: string;
    can_install: boolean;
    checked_at: number | null;
    release: { version: string; added: string[]; fixed: string[]; state: string; url: string | null } | null;
    progress: UpdateProgress;
}

export const updatesApi = {
    get: () => api.get<PlayarrUpdate>("/updates"),
    check: () => api.post<PlayarrUpdate>("/updates/check"),
    install: () => api.post<PlayarrUpdate>("/updates/install"),
    setCheck: (check: boolean) => api.put<PlayarrUpdate>("/updates/settings", {check}),
    plex: () => api.get<PlexUpdate>("/updates/plex"),
    checkPlex: () => api.post<PlexUpdate>("/updates/plex/check"),
    installPlex: () => api.post<PlexUpdate>("/updates/plex/install"),
};

/** Busy means downloading, installing or restarting. */
export const isUpdating = (p: UpdateProgress | undefined) => !!p && p.step !== "idle" && p.step !== "failed";
