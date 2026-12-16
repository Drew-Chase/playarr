import {api} from "@playarr/core";

export type LogSource = "playarr" | "plex";
export type LogLevel = "error" | "warn" | "info" | "debug" | "trace";

export interface LogFile {
    name: string;
    size: number;
    /** Seconds since 1970. */
    modified: number | null;
}

export interface LogEntry {
    time: string | null;
    level: LogLevel | null;
    text: string;
}

export interface LogQuery {
    file: string;
    /** This serious or more. */
    level: LogLevel | null;
    q: string;
    limit: number;
}

export const logsApi = {
    files: (source: LogSource, refresh = false) => api.get<LogFile[]>(`/logs/${source}`, refresh ? {refresh: "true"} : undefined),
    entries: (source: LogSource, {file, level, q, limit}: LogQuery) =>
        api.get<{ lines: LogEntry[]; total: number }>(`/logs/${source}/entries`, {file, limit: String(limit), ...(level ? {level} : {}), ...(q ? {q} : {})}),
    downloadUrl: (source: LogSource, file: string) => `/api/logs/${source}/download?file=${encodeURIComponent(file)}`,
};
