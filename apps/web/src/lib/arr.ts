import {api} from "@playarr/core";
import type {
    ArrBackup,
    ArrBlocklistItem,
    ArrDisk,
    ArrHealthCheck,
    ArrLogEntry,
    ArrSystemStatus,
    ArrTask,
    ArrUpdate,
    ArrHistoryRecord,
    ArrLookup,
    RadarrCollection,
    RadarrCollectionChange,
    ArrManualImportItem,
    ArrMediaFile,
    ArrPage,
    ArrQualityDefinition,
    ArrQuality,
    ArrQueueItem,
    ArrRename,
    ArrRootFolder,
    ArrTag,
    RadarrMovie,
    RadarrWantedMovie,
    SonarrSeries,
    SonarrWantedEpisode,
} from "@playarr/core";

export type ArrService = "sonarr" | "radarr";
export type WantedList = "missing" | "cutoff";
export type HistoryFilter = "all" | "grabbed" | "imported" | "failed";
export type ImportMode = "move" | "copy";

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

export interface FileEdit {
    ids: number[];
    quality?: ArrQuality;
    languages?: { id: number; name: string }[];
    releaseGroup?: string;
}

/** Changes for many titles; what is left out stays as each title has it. */
export interface BulkEdit {
    ids: number[];
    monitored?: boolean;
    qualityProfileId?: number;
    rootFolderPath?: string;
    moveFiles?: boolean;
    tags?: number[];
    applyTags?: "add" | "remove" | "replace";
    seriesType?: string;
    seasonFolder?: boolean;
    monitorNewItems?: string;
    minimumAvailability?: string;
}

export interface SeasonPassChange {
    series: { id: number; monitored?: boolean; seasons?: { seasonNumber: number; monitored: boolean }[] }[];
    /** One of Sonarr's ways to pick episodes, instead of switching seasons. */
    monitor?: string;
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

    history: (svc: ArrService, page: number, pageSize: number, event: HistoryFilter, mediaId?: number) =>
        api.get<ArrPage<ArrHistoryRecord>>(`/${svc}/history`, {
            page: String(page), pageSize: String(pageSize), event,
            ...(mediaId !== undefined ? {mediaId: String(mediaId)} : {}),
        }),

    system: {
        status: (svc: ArrService) => api.get<ArrSystemStatus>(`/${svc}/system/status`),
        health: (svc: ArrService) => api.get<ArrHealthCheck[]>(`/${svc}/system/health`),
        checkHealth: (svc: ArrService) => api.post<unknown>(`/${svc}/system/health`),
        disks: (svc: ArrService) => api.get<ArrDisk[]>(`/${svc}/system/disks`),
        tasks: (svc: ArrService) => api.get<ArrTask[]>(`/${svc}/system/tasks`),
        runTask: (svc: ArrService, taskName: string) => api.post<unknown>(`/${svc}/system/tasks/${encodeURIComponent(taskName)}`),
        backups: (svc: ArrService) => api.get<ArrBackup[]>(`/${svc}/system/backups`),
        backUp: (svc: ArrService) => api.post<unknown>(`/${svc}/system/backups`),
        updates: (svc: ArrService) => api.get<ArrUpdate[]>(`/${svc}/system/updates`),
        installUpdate: (svc: ArrService) => api.post<unknown>(`/${svc}/system/updates`),
        logs: (svc: ArrService, page: number, pageSize: number, level: string) =>
            api.get<ArrPage<ArrLogEntry>>(`/${svc}/system/logs`, {page: String(page), pageSize: String(pageSize), level}),
    },

    /** Radarr's TMDB collections. */
    collections: {
        list: () => api.get<RadarrCollection[]>("/radarr/collections"),
        update: (id: number, change: RadarrCollectionChange) => api.put<unknown>(`/radarr/collections/${id}`, change),
        search: (id: number) => api.post<unknown>(`/radarr/collections/${id}/search`),
        refresh: () => api.post<unknown>("/radarr/collections/refresh"),
    },

    /** Root folders with the folders in them no series or movie uses yet. */
    unmapped: (svc: ArrService) => api.get<ArrRootFolder[]>(`/${svc}/import`),

    /** What a name might be, as the arr finds it on TVDB or TMDB. */
    lookup: (svc: ArrService, term: string) => api.get<ArrLookup[]>(`/${svc}/lookup`, {term}),

    /** Add series or movies for folders already on disk. */
    importFolders: (svc: ArrService, items: Record<string, unknown>[]) => api.post<ArrLookup[]>(`/${svc}/import`, items),

    blocklist: (svc: ArrService, page: number, pageSize: number) =>
        api.get<ArrPage<ArrBlocklistItem>>(`/${svc}/blocklist`, {page: String(page), pageSize: String(pageSize)}),

    unblock: (svc: ArrService, ids: number[]) => ids.length === 1
        ? api.delete<{ success: boolean }>(`/${svc}/blocklist/${ids[0]}`)
        : api.delete<{ success: boolean }>(`/${svc}/blocklist/bulk`, undefined, {ids}),

    markFailed: (svc: ArrService, historyId: number) => api.post<{ success: boolean }>(`/${svc}/history/failed/${historyId}`),

    manualImportCandidates: (svc: ArrService, source: { downloadId?: string; folder?: string }) =>
        api.get<ArrManualImportItem[]>(`/${svc}/manualimport`, source.downloadId ? {downloadId: source.downloadId} : {folder: source.folder ?? ""}),

    manualImport: (svc: ArrService, files: Record<string, unknown>[], importMode: ImportMode) =>
        api.post<unknown>(`/${svc}/manualimport`, {files, importMode}),

    editMany: (svc: ArrService, edit: BulkEdit) => api.put<unknown>(`/${svc}/editor`, edit),

    deleteMany: (svc: ArrService, body: { ids: number[]; deleteFiles: boolean; addExclusion: boolean }) =>
        api.delete<unknown>(`/${svc}/editor`, undefined, body),

    seasonPass: (change: SeasonPassChange) => api.post<unknown>("/sonarr/seasonpass", change),

    files: (svc: ArrService, mediaId: number) => api.get<ArrMediaFile[]>(`/${svc}/files`, {mediaId: String(mediaId)}),

    editFiles: (svc: ArrService, edit: FileEdit) => api.put<unknown>(`/${svc}/files`, edit),

    deleteFiles: (svc: ArrService, ids: number[]) => api.delete<unknown>(`/${svc}/files`, undefined, {ids}),

    languages: (svc: ArrService) => api.get<{ id: number; name: string }[]>(`/${svc}/language`),

    renamePreview: (svc: ArrService, mediaId: number) => api.get<ArrRename[]>(`/${svc}/rename`, {mediaId: String(mediaId)}),

    rename: (svc: ArrService, mediaId: number, files: number[]) => api.post<unknown>(`/${svc}/rename`, {mediaId, files}),

    /** Names the given naming settings would make, without saving them. */
    namingExamples: (svc: ArrService, config: Record<string, unknown>) => api.post<Record<string, unknown>>(`/${svc}/naming/examples`, config),

    qualityDefinitions: (svc: ArrService) => api.get<ArrQualityDefinition[]>(`/${svc}/qualitydefinition`),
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
    if (!url || !/^https?:\/\//.test(url)) return undefined;
    // TMDB serves "original" posters at full size; thumbnails only need a small one.
    return url.replace("image.tmdb.org/t/p/original/", "image.tmdb.org/t/p/w185/");
}
