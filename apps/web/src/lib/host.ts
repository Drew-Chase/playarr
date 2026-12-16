import {api} from "@playarr/core";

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

export interface HostAlert { key: string; title: string; message: string; since: number }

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
