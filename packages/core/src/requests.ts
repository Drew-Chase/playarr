// Requests for movies and shows (/api/requests), shared by the web UI and the apps.
import {api} from "./api.ts";
import type {TmdbTvDetail} from "./types.ts";

export type RequestStatus = "pending" | "adding" | "approved" | "available" | "denied";

/** How a title is added; what is left out uses the service's defaults. */
export interface RequestOptions {
    qualityProfileId?: number;
    rootFolderPath?: string;
    monitor?: string;
    minimumAvailability?: string;
    seriesType?: string;
    seasonFolder?: boolean;
    search?: boolean;
    searchCutoff?: boolean;
}

export interface TitleRequest {
    id: number;
    mediaType: "movie" | "tv";
    tmdbId: number;
    tvdbId?: number | null;
    title: string;
    year?: number | null;
    poster?: string | null;
    status: RequestStatus;
    options: RequestOptions;
    reason?: string | null;
    /** Unix seconds, like the other times. */
    requestedAt: number;
    decidedAt?: number | null;
    availableAt?: number | null;
    user?: { id: number; title: string; thumb?: string | null } | null;
    decidedBy?: string | null;
}

export interface NewTitleRequest {
    mediaType: "movie" | "tv";
    tmdbId: number;
    tvdbId?: number;
    poster?: string | null;
    options?: RequestOptions;
}

export interface RequestQuota {
    /** Requests are added right away. */
    automatic: boolean;
    movies: { limit: number; used: number } | null;
    shows: { limit: number; used: number } | null;
    days: number | null;
}

export interface RequestLimit {
    movies: number | null;
    shows: number | null;
    days: number;
}

export interface RequestLimits {
    limits: Record<string, RequestLimit>;
    roles: { id: string; name: string }[];
    people: { id: string; name: string }[];
}

export const requestsApi = {
    list: (status: string, page: number) =>
        api.get<{ items: TitleRequest[]; total: number; pageSize: number }>("/requests", {status, page: String(page)}),
    mine: () => api.get<TitleRequest[]>("/requests/mine"),
    summary: () => api.get<{ pending: number; notices: TitleRequest[] }>("/requests/summary"),
    seen: (ids: number[]) => api.post("/requests/notices/seen", {ids}),
    quota: () => api.get<RequestQuota>("/requests/quota"),
    create: (request: NewTitleRequest) => api.post<TitleRequest>("/requests", request),
    edit: (id: number, options: RequestOptions) => api.put<TitleRequest>(`/requests/${id}`, options),
    approve: (id: number) => api.post<TitleRequest>(`/requests/${id}/approve`),
    deny: (id: number, reason: string) => api.post<TitleRequest>(`/requests/${id}/deny`, {reason}),
    remove: (id: number) => api.delete(`/requests/${id}`),
    limits: () => api.get<RequestLimits>("/requests/limits"),
    setLimit: (subject: string, limit: RequestLimit) => api.put(`/requests/limits/${subject}`, limit),
};

/** Request a title known only by its TMDB id, with the defaults. */
export async function requestTitle(mediaType: "movie" | "tv", tmdbId: number, poster?: string | null): Promise<TitleRequest> {
    if (mediaType === "movie") return requestsApi.create({mediaType, tmdbId, poster});
    // Sonarr knows shows by their TVDB id
    const tv = await api.get<TmdbTvDetail>(`/discover/tv/${tmdbId}`);
    const tvdbId = tv.external_ids?.tvdb_id;
    if (!tvdbId) throw new Error("TMDB has no TVDB id for this show");
    return requestsApi.create({mediaType, tmdbId, tvdbId, poster});
}

/** What happened to a title that was just requested, for a message. */
export function requestedMessage(r: TitleRequest): string {
    return r.status === "pending" ? `Requested "${r.title}". You'll hear when it's approved` : `Added "${r.title}" to ${r.mediaType === "movie" ? "Radarr" : "Sonarr"}`;
}
