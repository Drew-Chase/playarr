import {api} from "@playarr/core";

export type BackupKind = "manual" | "scheduled" | "uploaded" | "pre-restore";

/** A zip of config.toml and playarr.db in the backups folder. */
export interface Backup {
    name: string;
    kind: BackupKind;
    size: number;
    /** Unix seconds. */
    created_at: number;
}

export interface BackupSettings {
    scheduled: boolean;
    every_days: number;
    keep: number;
}

export interface BackupsOverview {
    settings: BackupSettings;
    backups: Backup[];
    /** Where the backups are kept, on Playarr's machine. */
    folder: string;
    /** Whether the signed-in user may download, upload and restore. */
    can_restore: boolean;
}

const path = (name: string) => `/backups/${encodeURIComponent(name)}`;

export const backupsApi = {
    overview: () => api.get<BackupsOverview>("/backups"),
    create: () => api.post<Backup>("/backups"),
    saveSettings: (s: BackupSettings) => api.put<BackupSettings>("/backups/settings", s),
    remove: (name: string) => api.delete<{ success: boolean }>(path(name)),
    upload: (file: File) => api.upload<Backup>("/backups/upload", file),
    restore: (name: string) => api.post<{ before: Backup; restarting: boolean }>(`${path(name)}/restore`),
    downloadUrl: (name: string) => `/api${path(name)}`,
};
