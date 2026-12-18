// Playarr's own Usenet header index (`/api/header-index`): its settings,
// newsgroups and the releases it found.
import {api, apiUrl} from "./api.ts";

export interface HeaderIndexSettings {
    enabled: boolean;
    /** A downloader news server id; empty for the first one that is on. */
    server_id: string;
    every_minutes: number;
    initial_articles: number;
    max_articles_per_run: number;
    /** 0 for none. */
    backfill_days: number;
    backfill_per_run: number;
    min_completion: number;
    min_size_mb: number;
}

export interface HeaderGroup {
    name: string;
    enabled: boolean;
    first_article: number | null;
    last_article: number | null;
    oldest_post: number | null;
    newest_post: number | null;
    backfill_done: boolean;
    headers: number;
    last_run_at: number | null;
    last_error: string | null;
    added_at: number;
}

export interface HeaderIndexOverview {
    settings: HeaderIndexSettings;
    servers: { id: string; name: string }[];
    /** Why nothing can be read, when so. */
    problem: string | null;
    groups: HeaderGroup[];
    stats: { collections: number; binaries: number; parts: number; releases: number; release_bytes: number };
}

export interface HeaderRelease {
    id: number;
    guid: string;
    name: string;
    group: string;
    poster: string;
    posted: number;
    added_at: number;
    size: number;
    files: number;
    completion: number;
    category: number;
    season: number | null;
    episode: number | null;
    grabs: number;
}

const group = (name: string) => `/header-index/groups/${encodeURIComponent(name)}`;

export const headerIndexApi = {
    overview: () => api.get<HeaderIndexOverview>("/header-index"),
    saveSettings: (s: HeaderIndexSettings) => api.put<HeaderIndexSettings>("/header-index/settings", s),
    addGroup: (name: string) => api.post<{ name: string }>("/header-index/groups", {name}),
    setGroup: (name: string, enabled: boolean) => api.put(group(name), {enabled}),
    removeGroup: (name: string) => api.delete(group(name)),
    releases: (q: string, category: number | null, page: number, pageSize = 25) => {
        const p = new URLSearchParams({q, page: String(page), pageSize: String(pageSize)});
        if (category) p.set("category", String(category));
        return api.get<{ total: number; releases: HeaderRelease[] }>(`/header-index/releases?${p}`);
    },
    grab: (id: number) => api.post<{ job_id: string; message: string }>(`/header-index/releases/${id}/grab`),
    removeRelease: (id: number) => api.delete(`/header-index/releases/${id}`),
    nzbUrl: (id: number) => apiUrl(`/header-index/releases/${id}/nzb`),
};

const CATEGORIES: Record<number, string> = {
    2000: "Movies", 2030: "Movies SD", 2040: "Movies HD", 2045: "Movies UHD",
    5000: "TV", 5030: "TV SD", 5040: "TV HD", 5045: "TV UHD",
    8000: "Other", 8010: "Other",
};

export const categoryName = (id: number) => CATEGORIES[id] ?? CATEGORIES[Math.floor(id / 1000) * 1000] ?? String(id);
