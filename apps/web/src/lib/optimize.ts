import {api} from "@playarr/core";

export interface OptimizedVersion {
    id: string;
    title: string;
    target: string;
    total: number;
    done: number;
    state: string;
    error: string | null;
}

export interface QueuedConversion {
    id: string;
    playlist: string;
    generator: string;
    rating_key: string;
    title: string;
    subtitle: string;
    target: string;
    thumb: string | null;
    /** 0 to 100 while Plex works on it. */
    progress: number | null;
}

export interface OptimizeOverview {
    paused: boolean;
    queue: QueuedConversion[];
    items: OptimizedVersion[];
}

export type Preset = "mobile" | "tv" | "original" | "custom";

export interface OptimizeRequest {
    /** One item, or a whole library. */
    rating_key?: string;
    library?: string;
    preset: Preset;
    device?: string;
    bitrate?: number | null;
    folder?: number | null;
    unwatched?: boolean;
    limit?: number | null;
}

export const DEVICES = ["Universal TV", "Universal Mobile", "Android", "iOS", "Windows", "Xbox One"];
/** kbps, as Plex has them. */
export const QUALITIES: [number, string][] = [
    [20000, "20 Mbps, 1080p"], [12000, "12 Mbps, 1080p"], [10000, "10 Mbps, 1080p"], [8000, "8 Mbps, 1080p"],
    [4000, "4 Mbps, 720p"], [3000, "3 Mbps, 720p"], [2000, "2 Mbps, 720p"], [1500, "1.5 Mbps, 480p"],
];

type Done = { success: boolean };

export const optimizeApi = {
    get: () => api.get<OptimizeOverview>("/plex/optimize"),
    files: (id: string) => api.get<{ size: number; items: { title: string; files: string[]; size: number }[] }>(`/plex/optimize/${id}`),
    folders: (section: string) => api.get<{ id: number; path: string }[]>(`/plex/optimize/folders/${section}`),
    create: (body: OptimizeRequest) => api.post<Done>("/plex/optimize", body),
    remove: (id: string) => api.delete<Done>(`/plex/optimize/${id}`),
    pause: (paused: boolean) => api.put<Done>("/plex/optimize/paused", {paused}),
    first: (q: QueuedConversion) => api.put<Done>(`/plex/optimize/queue/${q.id}/first`),
    cancel: (q: QueuedConversion) => api.delete<Done>(`/plex/optimize/queue/${q.playlist}/${q.generator}/${q.rating_key}`),
};
