import {api} from "./api.ts";
import type {
    ArrPage,
    ArrQueueItem,
    ArrTag,
    RadarrMovie,
    RadarrWantedMovie,
    SonarrSeries,
    SonarrWantedEpisode,
} from "./types.ts";

export type ArrService = "sonarr" | "radarr";
export type WantedList = "missing" | "cutoff";

export const ARR_NAME: Record<ArrService, string> = {sonarr: "Sonarr", radarr: "Radarr"};

function query(params: Record<string, string | number | boolean | undefined>): string {
    const pairs = Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]);
    return pairs.length ? `?${new URLSearchParams(pairs).toString()}` : "";
}

export interface QueueRemoval {
    removeFromClient: boolean;
    blocklist: boolean;
    skipRedownload: boolean;
}

/** Sonarr and Radarr calls through the Playarr proxy (`/api/sonarr`, `/api/radarr`). */
export const arrApi = {
    queue: (svc: ArrService, page = 1, pageSize = 100) =>
        api.get<ArrPage<ArrQueueItem>>(`/${svc}/queue`, {page: String(page), pageSize: String(pageSize)}),

    removeFromQueue: (svc: ArrService, id: number, opts: QueueRemoval) =>
        api.delete<{ success: boolean }>(`/${svc}/queue/${id}${query({...opts})}`),

    grab: (svc: ArrService, id: number) => api.post<{ success: boolean }>(`/${svc}/queue/grab/${id}`),

    wanted: <T = SonarrWantedEpisode | RadarrWantedMovie>(svc: ArrService, list: WantedList, page: number, pageSize: number, monitored: boolean) =>
        api.get<ArrPage<T>>(`/${svc}/wanted/${list}`, {page: String(page), pageSize: String(pageSize), monitored: String(monitored)}),

    tags: (svc: ArrService) => api.get<ArrTag[]>(`/${svc}/tag`),

    createTag: (svc: ArrService, label: string) => api.post<ArrTag>(`/${svc}/tag`, {label}),

    updateSeries: (series: SonarrSeries, moveFiles: boolean) =>
        api.put<SonarrSeries>(`/sonarr/series/${series.id}${query({moveFiles})}`, series),

    updateMovie: (movie: RadarrMovie, moveFiles: boolean) =>
        api.put<RadarrMovie>(`/radarr/movie/${movie.id}${query({moveFiles})}`, movie),

    deleteMedia: (svc: ArrService, id: number, opts: { deleteFiles: boolean; addExclusion: boolean }) =>
        api.delete<{ success: boolean }>(`/${svc}/${svc === "sonarr" ? "series" : "movie"}/${id}${query({...opts})}`),

    command: (svc: ArrService, body: Record<string, unknown>) => api.post<unknown>(`/${svc}/command`, body),
};

/** Search commands for the Wanted lists. */
export const SEARCH_COMMANDS: Record<ArrService, { items: string; idsKey: string; all: Record<WantedList, string> }> = {
    sonarr: {items: "EpisodeSearch", idsKey: "episodeIds", all: {missing: "MissingEpisodeSearch", cutoff: "CutoffUnmetEpisodeSearch"}},
    radarr: {items: "MoviesSearch", idsKey: "movieIds", all: {missing: "MissingMoviesSearch", cutoff: "CutOffUnmetMoviesSearch"}},
};

/** The poster an arr reports for a series or movie (prefers its remote URL). */
export function arrPoster(images?: { coverType: string; url?: string; remoteUrl?: string }[]): string | undefined {
    const poster = images?.find(i => i.coverType === "poster");
    const url = poster?.remoteUrl || poster?.url;
    return url && /^https?:\/\//.test(url) ? url : undefined;
}
