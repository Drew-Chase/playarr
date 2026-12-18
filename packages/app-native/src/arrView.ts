// What the phone's and the TV's Sonarr and Radarr screens work out the same
// way, with nothing drawn: which arrs are set up, how a queue item, a wanted
// title or a history event reads, the choices of the bulk editor and the
// importers, the bodies Import folders and Manual import send, and how far a
// Radarr collection is. The screens are the web's Activity, LibraryEditor,
// LibraryImport, ManualImportModal and RadarrCollections.
import {
    type ArrBlocklistItem, type ArrHistoryRecord, type ArrLookup, type ArrManualImportItem, type ArrQualityDefinition, type ArrQueueItem,
    type ArrRootFolder, type ArrService, arrApi, arrPoster, type HistoryFilter, type RadarrCollection, type RadarrCollectionMovie,
    type RadarrMovie, type RadarrWantedMovie, type SonarrSeries, type SonarrWantedEpisode, type UnmappedFolder, useServiceUrls,
} from "@playarr/core";

/** A chip's colour, as HeroUI names them. */
export type ArrTone = "primary" | "success" | "danger" | "default" | "warning";

/** A choice of a select: its value and its label. */
export interface ArrChoice {
    key: string;
    label: string;
    detail?: string;
}

/** "S01E02". */
export const episodeCode = (season?: number, episode?: number) =>
    `S${String(season ?? 0).padStart(2, "0")}E${String(episode ?? 0).padStart(2, "0")}`;

/** An arr's ISO time as "Mar 4, 2025, 9:30 PM"; "" when missing or not a date. */
export function arrWhen(iso?: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});
}

/** An arr's ISO time as "Mar 4, 2025". */
export function arrDay(iso?: string | null): string | undefined {
    if (!iso) return undefined;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? undefined : d.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

/** Which arrs are connected, as the web's Activity page works it out, and their addresses. */
export function useArrSources() {
    const {data: urls, isLoading} = useServiceUrls();
    const sources = [urls?.sonarr_url && "sonarr", urls?.radarr_url && "radarr"].filter(Boolean) as ArrService[];
    return {sources, isLoading, urls: {sonarr: urls?.sonarr_url || undefined, radarr: urls?.radarr_url || undefined} as Partial<Record<ArrService, string>>};
}

/* Queue ─────────────────────────────────────────────────────────────────── */

export interface QueueEntry {
    svc: ArrService;
    item: ArrQueueItem;
}

export function queueStatus(item: ArrQueueItem): { label: string; color: ArrTone } {
    const state = item.trackedDownloadState;
    if (item.status === "delay") return {label: "Delayed", color: "default"};
    if (state === "importBlocked") return {label: "Import blocked", color: "danger"};
    if (state === "importPending") return {label: "Waiting to import", color: "warning"};
    if (state === "importing") return {label: "Importing", color: "success"};
    if (state === "failedPending" || state === "failed" || item.status === "failed") return {label: "Failed", color: "danger"};
    if (item.status === "paused") return {label: "Paused", color: "default"};
    if (item.status === "queued") return {label: "Queued", color: "default"};
    if (item.status === "completed") return {label: "Completed", color: "success"};
    if (item.status === "downloadClientUnavailable") return {label: "Client unavailable", color: "danger"};
    if (item.trackedDownloadStatus === "warning") return {label: "Warning", color: "warning"};
    return {label: "Downloading", color: "primary"};
}

export function queueTitle({svc, item}: QueueEntry): { title: string; sub: string; poster?: string } {
    if (svc === "sonarr") {
        const ep = item.episode;
        return {
            title: item.series?.title ?? item.title,
            sub: ep ? `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}` : item.title,
            poster: arrPoster(item.series?.images),
        };
    }
    return {title: item.movie?.title ?? item.title, sub: item.movie?.year ? String(item.movie.year) : item.title, poster: arrPoster(item.movie?.images)};
}

/** How far a queue item is, 0–100. */
export const queuePercent = (item: ArrQueueItem) =>
    item.size > 0 ? Math.max(0, Math.min(100, ((item.size - item.sizeleft) / item.size) * 100)) : 0;

/** What the arr says about a queue item (warnings and errors), each once. */
export function queueMessages(item: ArrQueueItem): string[] {
    return [
        ...(item.statusMessages ?? []).flatMap(m => m.messages.length ? m.messages : [m.title]),
        ...(item.errorMessage ? [item.errorMessage] : []),
    ].filter((m, i, all) => m && all.indexOf(m) === i);
}

/** Sonarr's and Radarr's "1.02:04:10" (days.hours:minutes:seconds) as "1 d 2 h" or "4 min". */
export function timeLeft(span: string): string {
    const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)/.exec(span);
    if (!m) return span;
    const [d, h, min] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])];
    if (d) return `${d} d ${h} h`;
    if (h) return `${h} h ${min} min`;
    return `${Math.max(1, min)} min`;
}

/** A queue item can be imported by hand: it has a download id, and is stuck when the arr is waiting or blocked. */
export const queueStuck = (item: ArrQueueItem) => item.trackedDownloadState === "importBlocked" || item.trackedDownloadState === "importPending";

/* Wanted ────────────────────────────────────────────────────────────────── */

export interface WantedRow {
    id: number;
    title: string;
    sub: string;
    date?: string | null;
    poster?: string;
    quality?: string;
}

export function wantedRow(svc: ArrService, record: SonarrWantedEpisode | RadarrWantedMovie): WantedRow {
    if (svc === "sonarr") {
        const ep = record as SonarrWantedEpisode;
        return {
            id: ep.id, title: ep.series?.title ?? "", sub: `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}`,
            date: ep.airDateUtc, poster: arrPoster(ep.series?.images), quality: ep.episodeFile?.quality?.quality?.name,
        };
    }
    const movie = record as RadarrWantedMovie;
    return {id: movie.id, title: movie.title, sub: movie.year ? String(movie.year) : "", poster: arrPoster(movie.images), quality: movie.movieFile?.quality?.quality?.name};
}

/* History and blocklist ─────────────────────────────────────────────────── */

export const HISTORY_EVENTS: Record<string, { label: string; icon: string; color: ArrTone }> = {
    grabbed: {label: "Grabbed", icon: "mdi:download", color: "primary"},
    downloadFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    seriesFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    movieFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    downloadFailed: {label: "Failed", icon: "mdi:alert-circle-outline", color: "danger"},
    episodeFileDeleted: {label: "Deleted", icon: "mdi:trash-can-outline", color: "default"},
    movieFileDeleted: {label: "Deleted", icon: "mdi:trash-can-outline", color: "default"},
    episodeFileRenamed: {label: "Renamed", icon: "mdi:rename-outline", color: "default"},
    movieFileRenamed: {label: "Renamed", icon: "mdi:rename-outline", color: "default"},
    downloadIgnored: {label: "Ignored", icon: "mdi:eye-off-outline", color: "warning"},
};

/** An event the list above doesn't know, shown by its own name. */
export const historyEvent = (type: string) => HISTORY_EVENTS[type] ?? {label: type, icon: "mdi:information-outline", color: "default" as ArrTone};

export const HISTORY_FILTERS: { key: HistoryFilter; title: string }[] = [
    {key: "all", title: "All events"}, {key: "grabbed", title: "Grabbed"}, {key: "imported", title: "Imported"}, {key: "failed", title: "Failed"},
];

/** The title, the episode and the poster of a history event or a blocked release. */
export function describeArrRecord(svc: ArrService, r: ArrHistoryRecord | ArrBlocklistItem): { title: string; sub?: string; poster?: string } {
    if (svc === "sonarr") {
        const ep = "episode" in r ? r.episode : undefined;
        return {
            title: r.series?.title ?? ("eventType" in r ? r.sourceTitle : "Unknown series"),
            sub: ep ? `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}` : undefined,
            poster: arrPoster(r.series?.images),
        };
    }
    return {
        title: r.movie ? `${r.movie.title}${r.movie.year ? ` (${r.movie.year})` : ""}` : "eventType" in r ? r.sourceTitle : "Unknown movie",
        poster: arrPoster(r.movie?.images),
    };
}

/** The useful detail an event carries: where it came from or why it failed. */
export function historyDetail(r: ArrHistoryRecord): string | undefined {
    const d = r.data ?? {};
    if (r.eventType === "grabbed") return [d.indexer, d.downloadClientName ?? d.downloadClient].filter(Boolean).join(" → ") || undefined;
    if (r.eventType.endsWith("Imported")) return d.importedPath ? `→ ${d.importedPath}` : undefined;
    if (r.eventType === "downloadFailed" || r.eventType === "downloadIgnored") return d.message;
    if (r.eventType.endsWith("Deleted")) return d.reason ? `Reason: ${d.reason}` : undefined;
    return undefined;
}

/* The library editor ────────────────────────────────────────────────────── */

export type ArrMedia = SonarrSeries | RadarrMovie;

/** What a series or movie takes on disk. */
export const arrSizeOf = (m: ArrMedia) => ("seasons" in m ? m.statistics?.sizeOnDisk : m.sizeOnDisk) ?? 0;

export const SERIES_TYPES: ArrChoice[] = [{key: "standard", label: "Standard"}, {key: "daily", label: "Daily"}, {key: "anime", label: "Anime"}];
export const MIN_AVAILABILITY: ArrChoice[] = [
    {key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"}, {key: "released", label: "Released"},
];

/** "1 title", "4 titles". */
export const titleCount = (n: number) => `${n} ${n === 1 ? "title" : "titles"}`;

export type EditorSort = "title" | "quality" | "root" | "size";
export const EDITOR_SORTS: ArrChoice[] = [
    {key: "title", label: "Title"}, {key: "quality", label: "Quality profile"}, {key: "root", label: "Folder"}, {key: "size", label: "Size, largest first"},
];

export interface EditorFilter {
    monitored: string;
    quality: string;
    /** A tag id, "none" for titles without tags, "" for any. */
    tag: string;
}

/** The editor's list: searched, filtered and sorted, as the web's LibraryEditor does it. */
export function editorRows(data: ArrMedia[] | undefined, search: string, filter: EditorFilter, sort: EditorSort, profileName: Map<string, string>): ArrMedia[] {
    const q = search.trim().toLowerCase();
    const by: Record<EditorSort, (a: ArrMedia, b: ArrMedia) => number> = {
        title: () => 0,
        quality: (a, b) => (profileName.get(String(a.qualityProfileId)) ?? "").localeCompare(profileName.get(String(b.qualityProfileId)) ?? ""),
        root: (a, b) => a.path.localeCompare(b.path),
        size: (a, b) => arrSizeOf(b) - arrSizeOf(a),
    };
    return (data ?? [])
        .filter(m => (!q || m.title.toLowerCase().includes(q))
            && (!filter.monitored || String(m.monitored) === filter.monitored)
            && (!filter.quality || String(m.qualityProfileId) === filter.quality)
            && (!filter.tag || (filter.tag === "none" ? !m.tags?.length : m.tags?.includes(Number(filter.tag)))))
        .sort((a, b) => by[sort](a, b) || a.title.localeCompare(b.title, undefined, {numeric: true}));
}

/** What Sonarr's season pass can monitor in many series at once. */
export const SEASON_PASS_MONITOR: ArrChoice[] = [
    ["all", "All episodes"], ["future", "Future episodes"], ["missing", "Missing episodes"], ["existing", "Existing episodes"],
    ["recent", "Recent episodes"], ["pilot", "Only the pilot"], ["firstSeason", "First season"], ["lastSeason", "Last season"],
    ["monitorSpecials", "Add specials"], ["unmonitorSpecials", "Leave out specials"], ["none", "Nothing"],
].map(([key, label]) => ({key, label}));

/* Import folders ────────────────────────────────────────────────────────── */

export const SONARR_IMPORT_MONITOR: ArrChoice[] = [
    {key: "all", label: "All episodes"}, {key: "future", label: "Future episodes"}, {key: "missing", label: "Missing episodes"},
    {key: "existing", label: "Existing episodes"}, {key: "firstSeason", label: "First season"}, {key: "lastSeason", label: "Last season"},
    {key: "pilot", label: "Pilot episode"}, {key: "none", label: "Nothing"},
];
export const RADARR_IMPORT_MONITOR: ArrChoice[] = [{key: "movieOnly", label: "Monitor the movie"}, {key: "none", label: "Don't monitor it"}];

/** How the folders are added. */
export interface ImportOptions {
    profile: string;
    monitor: string;
    type: string;
    seasonFolder: boolean;
    availability: string;
    search: boolean;
}

export const defaultImportOptions = (svc: ArrService): ImportOptions =>
    ({profile: "", monitor: svc === "sonarr" ? "all" : "movieOnly", type: "standard", seasonFolder: true, availability: "released", search: false});

/** Folders an Import folders page shows at a time (and looks up at a time). */
export const IMPORT_PAGE = 25;

/** The query key of a folder's guess. */
export const folderGuessKey = (svc: ArrService, folder: string) => [svc, "lookup", "folder", folder];

/** Look a folder up by its name; when that finds nothing, again without a trailing year. */
export async function folderGuess(svc: ArrService, folder: string): Promise<ArrLookup[]> {
    const found = await arrApi.lookup(svc, folder);
    const bare = folder.replace(/\s*[([]\d{4}[)\]]\s*$/, "").trim();
    return found.length || bare === folder || !bare ? found : arrApi.lookup(svc, bare);
}

/** "Title (2021)". */
export const lookupLabel = (m: ArrLookup) => `${m.title}${m.year && !m.title.endsWith(`(${m.year})`) ? ` (${m.year})` : ""}`;

/** "series", "movie", "movies". */
export const importNoun = (svc: ArrService, n: number) => svc === "sonarr" ? "series" : n === 1 ? "movie" : "movies";

/** The body the arr's import wants for one folder. */
export function importBody(svc: ArrService, match: ArrLookup, folder: UnmappedFolder, root: ArrRootFolder, o: ImportOptions): Record<string, unknown> {
    const common = {...match, path: folder.path, rootFolderPath: root.path, qualityProfileId: Number(o.profile), tags: []};
    if (svc === "sonarr") {
        return {
            ...common, seriesType: o.type, seasonFolder: o.seasonFolder, monitored: o.monitor !== "none", monitorNewItems: "all",
            addOptions: {monitor: o.monitor, searchForMissingEpisodes: o.search, searchForCutoffUnmetEpisodes: false},
        };
    }
    return {...common, minimumAvailability: o.availability, monitored: o.monitor !== "none", addOptions: {monitor: o.monitor, searchForMovie: o.search}};
}

/* Manual import ─────────────────────────────────────────────────────────── */

/** What one file of a manual import will be imported as. */
export interface ManualDraft {
    selected: boolean;
    seriesId?: number;
    seasonNumber?: number;
    episodeIds: number[];
    movieId?: number;
    qualityId?: number;
    releaseGroup: string;
}

/** The arr's own guess for a file; chosen when it is mapped and nothing rejects it. */
export function initialManualDraft(item: ArrManualImportItem): ManualDraft {
    const mapped = !!(item.movie || (item.series && item.episodes?.length));
    return {
        selected: mapped && !(item.rejections?.length),
        seriesId: item.series?.id,
        seasonNumber: item.seasonNumber ?? item.episodes?.[0]?.seasonNumber,
        episodeIds: item.episodes?.map(e => e.id) ?? [],
        movieId: item.movie?.id,
        qualityId: item.quality?.quality.id,
        releaseGroup: item.releaseGroup ?? "",
    };
}

export const isManualMapped = (svc: ArrService, d: ManualDraft) => svc === "sonarr" ? !!d.seriesId && d.episodeIds.length > 0 : !!d.movieId;

/** The ManualImport command's entry for one file (as the web builds it). */
export function manualImportFile(svc: ArrService, item: ArrManualImportItem, d: ManualDraft, qualities: ArrQualityDefinition[]): Record<string, unknown> {
    const def = qualities.find(q => q.quality.id === d.qualityId);
    const quality = def && def.quality.id !== item.quality?.quality.id
        ? {quality: def.quality, revision: item.quality?.revision ?? {version: 1, real: 0, isRepack: false}}
        : item.quality;
    const common = {
        path: item.path,
        folderName: item.folderName,
        quality,
        languages: item.languages ?? [],
        releaseGroup: d.releaseGroup || undefined,
        downloadId: item.downloadId,
        indexerFlags: item.indexerFlags ?? 0,
    };
    return svc === "sonarr"
        ? {...common, seriesId: d.seriesId, episodeIds: d.episodeIds, releaseType: item.releaseType}
        : {...common, movieId: d.movieId};
}

/* Radarr collections ────────────────────────────────────────────────────── */

export type CollectionFilter = "all" | "monitored" | "incomplete";
export type CollectionMovieState = "downloaded" | "missing" | "absent" | "excluded";

export const COLLECTION_MOVIE_STATE: Record<CollectionMovieState, { label: string; color: "success" | "warning" | "default" | "danger"; icon: string }> = {
    downloaded: {label: "Downloaded", color: "success", icon: "mdi:check-circle"},
    missing: {label: "No file", color: "warning", icon: "mdi:file-question-outline"},
    absent: {label: "Not added", color: "default", icon: "mdi:plus-circle-outline"},
    excluded: {label: "Excluded", color: "danger", icon: "mdi:cancel"},
};

export function collectionMovieState(m: RadarrCollectionMovie): CollectionMovieState {
    if (m.movieId != null) return m.hasFile ? "downloaded" : "missing";
    return m.isExcluded ? "excluded" : "absent";
}

/** How many of a collection's movies are downloaded, could be searched for, or aren't in Radarr. */
export function collectionCounts(c: RadarrCollection) {
    let have = 0, searchable = 0, absent = 0;
    for (const m of c.movies) {
        const s = collectionMovieState(m);
        if (s === "downloaded") have++;
        else if (s === "missing" && m.monitored) searchable++;
        else if (s === "absent") absent++;
    }
    return {have, searchable, absent, total: c.movies.length};
}

/** The collections a search and a filter leave, by title. */
export function filterCollections(data: RadarrCollection[] | undefined, term: string, filter: CollectionFilter): RadarrCollection[] {
    const t = term.trim().toLowerCase();
    return (data ?? [])
        .filter(c => !t || c.title.toLowerCase().includes(t) || c.movies.some(m => m.title.toLowerCase().includes(t)))
        .filter(c => filter === "all" || (filter === "monitored" ? c.monitored : collectionCounts(c).have < c.movies.length))
        .sort((a, b) => a.title.localeCompare(b.title));
}
