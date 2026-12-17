// The server's own state: service health (`/status`), Playarr's machine
// (`/host`), the download clients (`/downloads`) and Sonarr's and Radarr's
// queues. Shared by the web UI's Server area and the apps' Server screen.
import {api} from "./api.ts";
import type {DownloadStatus, QueueResponse} from "./types.ts";

/** One service as the background health check last saw it. */
export interface ServiceHealth {
    configured: boolean;
    /** null: not checked yet. */
    reachable: boolean | null;
    version: string | null;
    last_checked?: number;
    /** Warnings and errors from Sonarr's or Radarr's own health checks. */
    issues?: number;
}

export interface DownloadClientHealth {
    name: string;
    client_type: string;
    enabled: boolean;
    reachable: boolean | null;
    last_checked?: number;
}

/** `GET /api/status`, open before sign-in. */
export interface ServerStatus {
    version: string;
    setup_complete: boolean;
    uptime_ms: number;
    start_time: number;
    debug: boolean;
    os: string;
    arch: string;
    active_watch_parties: number;
    services: {
        plex: ServiceHealth;
        sonarr: ServiceHealth;
        radarr: ServiceHealth;
        download_clients: DownloadClientHealth[];
    };
}

/** One measurement: percentages of the whole machine, and bytes a second. */
export interface HostSample {
    at: number;
    cpu: number;
    process_cpu: number;
    memory: number;
    process_memory: number;
    received: number;
    sent: number;
}

export interface HostVolume {
    free: number;
    total: number | null;
    folders: { label: string; path: string }[];
}

export interface HostAlert {
    key: string;
    title: string;
    message: string;
    since: number;
}

/** Zero turns an alert off. */
export interface HostThresholds {
    disk_free_gb: number;
    disk_free_percent: number;
    cpu_percent: number;
    memory_percent: number;
    minutes: number;
}

export interface HostOverview {
    machine: { name: string | null; os: string | null; processor: string | null; cores: number; memory: number };
    uptime: number;
    samples: HostSample[];
    volumes: HostVolume[];
    alerts: HostAlert[];
    thresholds: HostThresholds;
}

export const hostApi = {
    get: (minutes: number) => api.get<HostOverview>(`/host?minutes=${minutes}`),
    setThresholds: (t: HostThresholds) => api.put<HostThresholds>("/host/thresholds", t),
};

export const serverApi = {
    status: () => api.get<ServerStatus>("/status"),
    /** Every download client and the built-in downloader together. */
    downloads: () => api.get<DownloadStatus>("/downloads"),
    /** Pauses or resumes every client at once (`downloads.manage`). */
    pauseDownloads: (pause: boolean) => api.post<unknown>("/downloads/pause", {action: pause ? "pause" : "resume"}),
    /** What Sonarr or Radarr is fetching (`activity.view`). */
    arrQueue: (svc: "sonarr" | "radarr", pageSize = 50) =>
        api.get<QueueResponse>(`/${svc}/queue`, {page: "1", pageSize: String(pageSize)}),
};
