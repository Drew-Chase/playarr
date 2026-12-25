import {api, apiFetch, ApiError, errorText} from "./api.ts";

/* Playarr's own Usenet downloader (`/api/usenet`) and indexers
   (`/api/indexers`). Mirrors src-actix/usenet and src-actix/indexers. */

export type UsenetPriority = "low" | "normal" | "high" | "force";
export const PRIORITIES: { key: UsenetPriority; label: string }[] = [
    {key: "force", label: "Force"}, {key: "high", label: "High"}, {key: "normal", label: "Normal"}, {key: "low", label: "Low"},
];

export type JobStatus =
    "queued" | "paused" | "checking" | "downloading" | "verifying" | "repairing" | "unpacking" | "moving" | "running"
    | "completed" | "failed";

export interface QueueJob {
    id: string;
    index: number;
    name: string;
    category: string;
    priority: UsenetPriority;
    status: JobStatus;
    size: number;
    downloaded: number;
    progress: number;
    /** Seconds left at the current speed, while downloading. */
    eta: number | null;
    speed: number;
    missing_articles: number;
    added_at: number;
    has_password: boolean;
    /** Why it doesn't start, when something holds it back. */
    waiting: string | null;
    source: string;
}

/** A speed limit; 0 (or 100 percent) means none. */
export interface SpeedLimit { value: number; unit: "mbs" | "percent" }

export type ScheduleAction = "pause" | "resume" | "limit";

export interface ScheduleEntry {
    enabled: boolean;
    /** 1 (Monday) to 7; empty means every day. */
    days: number[];
    /** "HH:MM" in the server's time zone. */
    time: string;
    action: ScheduleAction;
    limit?: SpeedLimit | null;
}

export interface LimitStatus extends SpeedLimit {
    /** Bytes per second; 0 means no limit. */
    bytes: number;
    /** MB per second; 0 when not known. */
    line_speed: number;
    /** What the schedule does next. */
    next: { at: number; action: ScheduleAction; limit: SpeedLimit | null } | null;
}

export interface UsenetQueue {
    enabled: boolean;
    paused: boolean;
    /** Why nothing downloads, such as a full disk. */
    hold: string | null;
    limit: LimitStatus;
    speed: number;
    jobs: QueueJob[];
}

export type FileKind = { kind: "data" } | { kind: "par2_index" } | { kind: "par2_volume"; blocks: number };

export interface JobFile {
    index: number;
    name: string;
    kind: FileKind;
    size: number;
    downloaded: number;
    segments: number;
    done: number;
    missing: number;
    crc_errors: number;
    deferred: boolean;
}

export interface PostStep {
    stage: string;
    message: string;
    ok: boolean;
    at: number;
    /** What a script printed. */
    output?: string;
}

export interface Par2Status {
    stage: string;
    progress: number;
    damaged_blocks: number;
    recovery_blocks: number;
    message: string;
}

export interface JobDetail extends QueueJob {
    files: JobFile[];
    post_log: PostStep[];
    fail_message: string | null;
    work_dir: string;
    par2: Par2Status | null;
}

export interface UsenetHistoryItem {
    id: string;
    name: string;
    category: string;
    status: JobStatus;
    size: number;
    downloaded: number;
    added_at: number;
    completed_at: number | null;
    download_secs: number;
    fail_message: string | null;
    storage: string | null;
    missing_articles: number;
    post_log: PostStep[];
    source: string;
    work_dir: string;
    /** Bytes each server sent, by server id. */
    servers: Record<string, number>;
    can_retry: boolean;
    /** Its files are still there, so it can go on without downloading. */
    can_reprocess: boolean;
    can_run_script: boolean;
}

/** What one server sent; `name` is null once it is removed from the settings. */
export interface ServerDays {
    server_id: string;
    name: string | null;
    /** Bytes per day, in the order of `ServerHistory.days`. */
    daily: number[];
    articles: number;
    missing: number;
    errors: number;
    total: number;
    today: number;
    week: number;
    month: number;
}

export interface ServerHistory { days: string[]; servers: ServerDays[] }

export interface NewsServerStatus {
    id: string;
    name: string;
    host: string;
    priority: number;
    connections: number;
    active: number;
    idle: number;
    bytes: number;
    articles: number;
    missing: number;
    errors: number;
    available: boolean;
    last_error: string | null;
    retry_in: number | null;
    quota: { used: number; limit: number; resets_at: number | null } | null;
}

export interface UsenetStats {
    speed: number;
    history: { at: number; bytes: number }[];
    cache_used: number;
    servers: NewsServerStatus[];
    totals: { server_id: string; total: number; today: number; week: number; month: number }[];
}

export interface UsenetCategory {
    name: string;
    priority: UsenetPriority;
    folder: string;
    script: string;
}

export interface NewsServer {
    id: string;
    name: string;
    host: string;
    port: number;
    tls: boolean;
    username: string;
    /** Sent only when changing it; empty keeps the saved one. */
    password?: string;
    has_password?: boolean;
    connections: number;
    priority: number;
    retention_days: number;
    optional: boolean;
    enabled: boolean;
    pipelining: number;
    /** 0: no quota. */
    quota_gb: number;
    quota_period: "day" | "week" | "month" | "total";
    /** Day of the week (1 is Monday) or month it starts over. */
    quota_reset_day: number;
}

export interface PostProcessing {
    par2_path: string;
    sevenzip_path: string;
    unrar_path: string;
    passwords: string[];
    unpack: boolean;
    direct_unpack: boolean;
    delete_archives: boolean;
    abort_unrecoverable: boolean;
    check_availability: boolean;
    keep_failed_files: boolean;
    deobfuscate: boolean;
    remove_samples: boolean;
    /** Without the dot. */
    unwanted_extensions: string[];
    unwanted_action: "fail" | "delete" | "off";
    abort_encrypted: boolean;
    /** For categories without a script of their own. */
    script: string;
    script_on_failure: boolean;
    script_can_fail: boolean;
    script_timeout_minutes: number;
}

export interface UsenetSettings {
    enabled: boolean;
    servers: NewsServer[];
    categories: UsenetCategory[];
    incomplete_dir: string;
    complete_dir: string;
    watch_dir: string;
    has_api_key: boolean;
    article_cache_mb: number;
    min_free_gb: number;
    /** Octal, such as "775"; empty leaves them as they are. */
    permissions: string;
    /** MB per second; 0 when not known. */
    line_speed: number;
    speed_limit: SpeedLimit;
    schedule: ScheduleEntry[];
    /** The server's clock when the settings were read. */
    server_time: string;
    post: PostProcessing;
}

export interface UsenetFolder {
    label: string;
    path: string;
    exists: boolean;
    writable: boolean;
    free: number | null;
    total: number | null;
}

export interface UsenetFolders {
    folders: UsenetFolder[];
    leftovers: { name: string; size: number; files: number; modified: number | null }[];
}

/** How Sonarr or Radarr finds the finished folder. */
export interface ArrFolder {
    service: string;
    /** Has a download client for Playarr's downloader. */
    connected: boolean;
    mapped_to?: string | null;
    sees?: boolean;
    error?: string;
}

export interface AddOptions {
    name?: string;
    category?: string;
    priority?: UsenetPriority;
    password?: string;
    paused?: boolean;
}

/* Indexers ──────────────────────────────────────────────────────────────── */

export interface Indexer {
    id: string;
    name: string;
    url: string;
    api_path: string;
    /** Sent only when changing it; empty keeps the saved one. */
    api_key: string;
    has_api_key?: boolean;
    categories: number[];
    priority: number;
    enabled: boolean;
    enable_rss: boolean;
    enable_interactive: boolean;
    enable_automatic: boolean;
    api_limit: number | null;
    grab_limit: number | null;
    timeout_secs: number;
}

export interface IndexerCategory { id: number; name: string; subcats: IndexerCategory[] }

export interface IndexerCaps {
    limit_max: number | null;
    limit_default: number | null;
    search: string[] | null;
    tv_search: string[] | null;
    movie_search: string[] | null;
    categories: IndexerCategory[];
    server_title: string | null;
}

export interface IndexerHealth {
    id: string;
    failures: number;
    disabled_until: number | null;
    last_error: string | null;
    last_failure_at: number | null;
    last_success_at: number | null;
    queries_today: number;
    grabs_today: number;
    caps_fetched_at: number | null;
}

export interface IndexerSummary {
    id: string;
    name: string;
    enabled: boolean;
    priority: number;
    status: IndexerHealth;
    api_limit: number | null;
    grab_limit: number | null;
}

export type SearchKind = "search" | "tv" | "movie";

export interface SearchQuery {
    q?: string;
    kind?: SearchKind;
    imdbid?: string;
    tvdbid?: number;
    tmdbid?: number;
    season?: number;
    ep?: number;
    cat?: number[];
    indexers?: string[];
}

export interface SearchResult {
    id: string;
    indexer_id: string;
    indexer: string;
    also_on: string[];
    title: string;
    guid: string;
    info_url: string | null;
    size: number;
    published: number | null;
    categories: number[];
    grabs: number | null;
    files: number | null;
    poster: string | null;
    group: string | null;
    imdb_id: string | null;
    tvdb_id: number | null;
    tmdb_id: number | null;
    season: string | null;
    episode: string | null;
    password: boolean;
}

export interface IndexerOutcome {
    id: string;
    name: string;
    status: "ok" | "error" | "skipped";
    message: string | null;
    count: number;
    elapsed_ms: number;
}

export interface SearchResponse { results: SearchResult[]; indexers: IndexerOutcome[] }

export interface IndexerCounts {
    queries: number;
    grabs: number;
    failures: number;
    /** Queries that got an answer, which the average is of. */
    answered: number;
    /** Average response time of answered queries; null when none were. */
    avg_ms: number | null;
}

/** One indexer's use over a period, per day (UTC), with today against its limits. */
export interface IndexerStats {
    id: string;
    name: string;
    enabled: boolean;
    api_limit: number | null;
    grab_limit: number | null;
    queries_today: number;
    grabs_today: number;
    failures_in_row: number;
    disabled_until: number | null;
    last_error: string | null;
    totals: IndexerCounts;
    days: (IndexerCounts & { day: string })[];
}

export interface IndexerStatsResponse { from: string; to: string; indexers: IndexerStats[] }

export type SearchPurpose = "interactive" | "automatic" | "rss";

/** A search sent to the indexers. */
export interface IndexerSearchRecord {
    id: number;
    /** Unix seconds. */
    at: number;
    purpose: SearchPurpose;
    kind: "search" | "tv" | "movie";
    query: string;
    categories: number[];
    results: number;
    elapsed_ms: number;
    indexers: IndexerOutcome[] | null;
}

export type GrabTarget = "playarr" | "sonarr" | "radarr";

/** The Newznab top-level categories, for filters and labels. */
export const NEWZNAB_CATEGORIES: Record<number, string> = {
    1000: "Console", 2000: "Movies", 3000: "Audio", 4000: "PC", 5000: "TV", 6000: "XXX", 7000: "Books", 8000: "Other",
};

export function categoryLabel(id: number): string {
    return NEWZNAB_CATEGORIES[Math.floor(id / 1000) * 1000] ?? String(id);
}

/** An error from a response that didn't go through `api`. */
async function failure(response: Response): Promise<ApiError> {
    const error = await response.json().catch(() => ({error: `HTTP ${response.status}`}));
    return new ApiError(errorText(error.error || `Request failed: ${response.status}`), response.status);
}

async function upload<T>(path: string, form: FormData): Promise<T> {
    const response = await apiFetch(path, {method: "POST", body: form});
    if (!response.ok) throw await failure(response);
    return response.json();
}

export const usenetApi = {
    queue: () => api.get<UsenetQueue>("/usenet/queue"),
    setPaused: (paused: boolean) => api.post(`/usenet/queue/${paused ? "pause" : "resume"}`),
    setLimit: (limit: SpeedLimit) => api.put<LimitStatus>("/usenet/limit", limit),
    job: (id: string) => api.get<JobDetail>(`/usenet/jobs/${encodeURIComponent(id)}`),
    jobAction: (id: string, action: "pause" | "resume") => api.post(`/usenet/jobs/${encodeURIComponent(id)}/${action}`),
    updateJob: (id: string, body: { priority?: UsenetPriority; category?: string; name?: string; password?: string }) =>
        api.put<JobDetail>(`/usenet/jobs/${encodeURIComponent(id)}`, body),
    moveJob: (id: string, index: number) => api.post<{ index: number }>(`/usenet/jobs/${encodeURIComponent(id)}/move`, {index}),
    deleteJob: (id: string, deleteFiles = true) =>
        api.delete(`/usenet/jobs/${encodeURIComponent(id)}?delete_files=${deleteFiles}`),
    history: (params: { search?: string; failed?: boolean; start?: number; limit?: number } = {}) =>
        api.get<{ items: UsenetHistoryItem[]; total: number }>("/usenet/history", Object.fromEntries(
            Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]))),
    deleteHistory: (id: string, deleteFiles = false) =>
        api.delete(`/usenet/history/${encodeURIComponent(id)}?delete_files=${deleteFiles}`),
    retry: (id: string) => api.post<{ id: string }>(`/usenet/history/${encodeURIComponent(id)}/retry`),
    historyItem: (id: string) => api.get<UsenetHistoryItem>(`/usenet/history/${encodeURIComponent(id)}`),
    reprocess: (id: string) => api.post(`/usenet/history/${encodeURIComponent(id)}/reprocess`),
    serverHistory: (days: number) => api.get<ServerHistory>("/usenet/stats/servers", {days: String(days)}),
    stats: () => api.get<UsenetStats>("/usenet/stats"),
    categories: () => api.get<UsenetCategory[]>("/usenet/categories"),
    uploadNzbs: (files: File[], opts: AddOptions) => {
        const form = new FormData();
        files.forEach(f => form.append("file", f, f.name));
        Object.entries(opts).forEach(([k, v]) => {
            if (v !== undefined && v !== "") form.append(k, String(v));
        });
        return upload<{ ids: string[]; errors: string[] }>("/usenet/jobs/upload", form);
    },
    addUrl: (url: string, opts: AddOptions) => api.post<{ ids: string[] }>("/usenet/jobs/url", {url, ...opts}),
    settings: () => api.get<UsenetSettings>("/usenet/settings"),
    saveSettings: (s: Omit<UsenetSettings, "has_api_key" | "server_time">) => api.put<UsenetSettings>("/usenet/settings", s),
    apiKey: () => api.get<{ api_key: string }>("/usenet/settings/api-key"),
    regenerateApiKey: () => api.post<{ api_key: string }>("/usenet/settings/api-key"),
    folders: () => api.get<UsenetFolders>("/usenet/folders"),
    deleteLeftovers: (names: string[]) => api.post<{ deleted: number }>("/usenet/folders/leftovers/delete", {names}),
    arrFolders: () => api.get<{ path: string; services: ArrFolder[] }>("/usenet/folders/arr"),
    mapArrFolder: (service: string, local_path: string) => api.post<ArrFolder>(`/usenet/folders/arr/${service}`, {local_path}),
    testServer: (server: NewsServer) => api.post<{ success: boolean; message: string }>("/usenet/servers/test", server),
};

/* RSS rules ─────────────────────────────────────────────────────────────── */

export interface RssRule {
    id: string;
    name: string;
    enabled: boolean;
    /** Indexer ids; empty means all with RSS on. */
    indexers: string[];
    categories: number[];
    /** Regular expressions on the release's name. */
    must_match: string;
    must_not_match: string;
    min_size_mb: number | null;
    max_size_mb: number | null;
    /** Only the first release of each episode or movie. */
    once: boolean;
    /** The downloader's category; empty for its default. */
    category: string;
    priority: UsenetPriority | null;
    paused: boolean;
}

export interface RssConfig { enabled: boolean; interval_minutes: number; rules: RssRule[] }

export interface RssOverview extends RssConfig {
    last_run: { at: number | null; next_at: number | null; running: boolean; checked: number; grabbed: number; indexers: IndexerOutcome[] };
}

/** A release a rule matched, and what came of it. */
export interface RssHandled {
    id: string;
    rule_id: string;
    rule_name: string;
    title: string;
    indexer: string;
    size: number;
    published: number | null;
    outcome: "grabbed" | "failed" | "duplicate" | "skipped";
    message: string | null;
    at: number;
}

export const rssApi = {
    get: () => api.get<RssOverview>("/indexers/rss"),
    save: (config: RssConfig) => api.put<RssOverview>("/indexers/rss", config),
    run: () => api.post<RssOverview>("/indexers/rss/run"),
    preview: (rule: RssRule) => api.post<{ checked: number; matches: SearchResult[]; indexers: IndexerOutcome[] }>("/indexers/rss/preview", rule),
    history: () => api.get<RssHandled[]>("/indexers/rss/history"),
    grab: (id: string) => api.post<{ job_id: string }>(`/indexers/rss/history/${id}/grab`),
};

export interface IndexerApp {
    service: "Sonarr" | "Radarr";
    /** Playarr is one of its indexers. */
    connected: boolean;
    enabled: boolean;
    /** Playarr's address there. */
    url?: string | null;
    /** Other Usenet indexers it uses. */
    others: number;
    error?: string;
}

export const indexerApi = {
    apiKey: () => api.get<{ api_key: string }>("/indexers/api-key"),
    regenerateApiKey: () => api.post<{ api_key: string }>("/indexers/api-key"),
    apps: () => api.get<IndexerApp[]>("/indexers/apps"),
    connectApp: (service: string, url: string) => api.post<IndexerApp>(`/indexers/apps/${service}`, {url}),
    disconnectApp: (service: string) => api.delete<IndexerApp>(`/indexers/apps/${service}`),
    list: () => api.get<Indexer[]>("/indexers"),
    save: (all: Indexer[]) => api.put<Indexer[]>("/indexers", all),
    test: (ix: Indexer) => api.post<{ caps: IndexerCaps }>("/indexers/test", ix),
    refreshCaps: (id: string) => api.post<IndexerCaps>(`/indexers/${encodeURIComponent(id)}/caps`),
    resetFailures: async (id: string) => {
        const response = await apiFetch(`/indexers/${encodeURIComponent(id)}/failures`, {method: "DELETE"});
        if (!response.ok) throw await failure(response);
        return response;
    },
    status: () => api.get<IndexerSummary[]>("/indexers/status"),
    stats: (days: number) => api.get<IndexerStatsResponse>("/indexers/stats", {days: String(days)}),
    searches: (page: number, pageSize: number, purpose?: SearchPurpose) =>
        api.get<{ total: number; records: IndexerSearchRecord[] }>("/indexers/searches", {
            page: String(page), pageSize: String(pageSize), ...(purpose ? {purpose} : {}),
        }),
    clearSearches: () => api.delete<{ success: boolean }>("/indexers/searches"),
    search: (q: SearchQuery) => {
        const params: Record<string, string> = {};
        for (const [k, v] of Object.entries(q)) {
            if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
            params[k] = Array.isArray(v) ? v.join(",") : String(v);
        }
        return api.get<SearchResponse>("/indexers/search", params);
    },
    grab: (body: { id: string; target: GrabTarget; category?: string; priority?: UsenetPriority; paused?: boolean }) =>
        api.post<{ target: GrabTarget; job_id: string | null; message: string }>("/indexers/grab", body),
};

/** "No limit", "60%" or "12 MB/s". */
export function limitLabel(l: SpeedLimit | null | undefined): string {
    if (!l || l.value <= 0 || (l.unit === "percent" && l.value >= 100)) return "No limit";
    return l.unit === "percent" ? `${l.value}%` : `${l.value} MB/s`;
}

/** What a schedule entry does, as "Limit to 25%". */
export function scheduleLabel(action: ScheduleAction, limit?: SpeedLimit | null): string {
    if (action !== "limit") return action === "pause" ? "Pause" : "Resume";
    const label = limitLabel(limit);
    return label === "No limit" ? label : `Limit to ${label}`;
}

/** "1:02:05" from seconds. */
export function formatEta(secs: number | null | undefined): string | null {
    if (secs == null) return null;
    const h = Math.floor(secs / 3600), m = Math.floor(secs / 60) % 60, s = Math.floor(secs % 60);
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * A link to the indexer search for a title. IDs are used where the indexer
 * supports them; the title (with year, or SxxEyy) is the fallback.
 */
export function indexerSearchPath(t: {
    kind: "movie" | "tv"; title: string; year?: number | string | null; imdbid?: string | null; tvdbid?: number | null;
    tmdbid?: number | null; season?: number | null; ep?: number | null;
}): string {
    const p = new URLSearchParams({kind: t.kind});
    let q = t.title;
    if (t.kind === "movie" && t.year) q += ` ${t.year}`;
    if (t.season != null) q += ` S${String(t.season).padStart(2, "0")}${t.ep != null ? `E${String(t.ep).padStart(2, "0")}` : ""}`;
    p.set("q", q);
    if (t.imdbid) p.set("imdbid", t.imdbid);
    if (t.tvdbid) p.set("tvdbid", String(t.tvdbid));
    if (t.tmdbid) p.set("tmdbid", String(t.tmdbid));
    if (t.season != null) p.set("season", String(t.season));
    if (t.ep != null) p.set("ep", String(t.ep));
    return `/server/indexer-search?${p}`;
}

/** The search link for a Plex item, from its title and agent GUIDs. */
export function plexIndexerSearchPath(item: {
    type: string; title: string; year?: number; grandparentTitle?: string; parentTitle?: string; parentIndex?: number; index?: number;
    Guid?: { id: string }[];
}): string {
    const guid = (scheme: string) => item.Guid?.find(g => g.id.startsWith(`${scheme}://`))?.id.slice(scheme.length + 3);
    if (item.type === "movie") {
        const tmdb = Number(guid("tmdb"));
        return indexerSearchPath({kind: "movie", title: item.title, year: item.year, imdbid: guid("imdb"), tmdbid: tmdb || null});
    }
    if (item.type === "show") {
        return indexerSearchPath({kind: "tv", title: item.title, tvdbid: Number(guid("tvdb")) || null, imdbid: guid("imdb")});
    }
    // Seasons and episodes carry their own GUIDs, not the show's.
    const show = item.type === "season" ? item.parentTitle ?? item.title : item.grandparentTitle ?? item.title;
    const season = item.type === "season" ? item.index : item.parentIndex;
    return indexerSearchPath({kind: "tv", title: show, season, ep: item.type === "episode" ? item.index : null});
}
