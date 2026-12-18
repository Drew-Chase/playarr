// What the Server area's Status sections share between the phone and the TV
// that draws nothing: how a service, a stream, a Sonarr or Radarr download
// and an update are described, the time spans of the charts, and the labels
// and colours of watch history, backups and logs. Each app draws its own
// rows, cards and charts with them.
import type {
    LogLevel, PlexNowPlaying, QueueItem, ServiceHealth, UpdateProgress,
} from "@playarr/core";
import {colors} from "@playarr/theme";

/** The download clients' names, by their type in the config. */
export const DOWNLOAD_CLIENT_NAMES: Record<string, string> = {sabnzbd: "SABnzbd", nzbget: "NZBGet", qbittorrent: "qBittorrent", transmission: "Transmission"};

/** Sonarr's and Radarr's "1.02:04:10" (days.hours:minutes:seconds) as "1 d 2 h" or "4 min". */
export function arrTimeLeft(span: string): string {
    const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)/.exec(span);
    if (!m) return span;
    const [d, h, min] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])];
    if (d) return `${d} d ${h} h`;
    if (h) return `${h} h ${min} min`;
    return `${Math.max(1, min)} min`;
}

export type StatusColor = "success" | "danger" | "default" | "warning";

/** A service's (or a download client's) state in a word, and its colour. */
export function serviceState(s: ServiceHealth | { enabled: boolean; reachable: boolean | null }): { text: string; color: StatusColor } {
    if ("configured" in s && !s.configured) return {text: "Not set up", color: "default"};
    if ("enabled" in s && !s.enabled) return {text: "Off", color: "default"};
    if (s.reachable === null || s.reachable === undefined) return {text: "Checking", color: "default"};
    if (!s.reachable) return {text: "Can't reach", color: "danger"};
    if ("issues" in s && s.issues) return {text: `${s.issues} ${s.issues === 1 ? "issue" : "issues"}`, color: "warning"};
    return {text: "Working", color: "success"};
}

/** The spans the machine's charts cover, in minutes. */
export const HOST_SPANS = [{key: "10", title: "10 min"}, {key: "60", title: "1 hour"}];
/** How often the machine's figures are read for a span. */
export const hostRefetch = (span: string) => (span === "10" ? 5000 : 20_000);
/** A chart's time axis: "2:05 PM" for Unix seconds. */
export const chartClock = (t: number) => new Date(t * 1000).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
/** Megabits per second, with fewer decimals as it grows. */
export const formatMbps = (v: number) => `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} Mbps`;
/** Bytes per second as megabits per second. */
export const bytesToMbps = (b: number) => (b * 8) / 1e6;

/** A Sonarr or Radarr download: how far it is, whether it needs attention, and its state in words. */
export function arrQueueState(item: QueueItem): { done: number; warn: boolean; state: string } {
    const done = item.size ? ((item.size - item.sizeleft) / item.size) * 100 : 0;
    const waiting = item.trackedDownloadState && item.trackedDownloadState !== "downloading";
    const warn = item.trackedDownloadStatus === "warning" || item.trackedDownloadStatus === "error";
    const state = warn ? "Needs attention" : waiting ? (item.trackedDownloadState === "importPending" ? "Waiting to import" : item.trackedDownloadState!)
        : item.status === "queued" ? "Queued" : item.timeleft ? `${arrTimeLeft(item.timeleft)} left` : item.status;
    return {done, warn, state};
}

/** An update being installed, in words; null when nothing is happening. */
export function updateProgressText(p: UpdateProgress): string | null {
    switch (p.step) {
        case "downloading":
            return `Downloading ${p.total ? Math.round((p.received / p.total) * 100) : 0}%`;
        case "installing":
            return "Installing";
        case "restarting":
            return "Restarting";
        case "failed":
            return `Failed: ${p.error}`;
        default:
            return null;
    }
}

/* Now playing */

/** How a stream's video, audio or subtitles reach the player, as the web's SessionDetails. */
export const STREAM_DECISION: Record<string, { label: string; icon: string; color: string }> = {
    directplay: {label: "Direct Play", icon: "mdi:play-circle-outline", color: colors.success.DEFAULT},
    copy: {label: "Direct Stream", icon: "mdi:swap-horizontal", color: colors.primary.DEFAULT},
    transcode: {label: "Transcode", icon: "mdi:cog-transfer-outline", color: colors.warning.DEFAULT},
    burn: {label: "Burn in", icon: "mdi:fire", color: colors.warning.DEFAULT},
};

/** Kilobits per second as "12 Mbps"; null for none. */
export const kbpsLabel = (kbps?: number | null) => (kbps ? `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps` : null);

/** "1 h 12 min left" of a stream. */
export function streamTimeLeft(s: PlexNowPlaying): string {
    const left = Math.max(0, Math.round((s.duration - s.viewOffset) / 60_000));
    if (left >= 60) return `${Math.floor(left / 60)} h ${left % 60} min left`;
    return `${left} min left`;
}

/** The message a stopped stream's viewer sees. */
export const STOP_STREAM_MESSAGE = "The server's owner stopped this stream.";

/* Watch history, statistics, backups, logs, Sonarr and Radarr */

/** The periods watch history and statistics cover, in days ("0": all). */
export const WATCH_PERIODS = [{key: "7", title: "7 days"}, {key: "30", title: "30 days"}, {key: "90", title: "90 days"}, {key: "0", title: "All"}];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** How a backup came to be. */
export const BACKUP_KIND = {manual: "Made by hand", scheduled: "On schedule", uploaded: "Uploaded", "pre-restore": "Before a restore"} as const;

export const LOG_LEVELS: { key: string; title: string }[] = [{key: "all", title: "All"}, {key: "info", title: "Info"}, {key: "warn", title: "Warnings"}, {key: "error", title: "Errors"}];
export const LOG_LEVEL_COLOR: Record<LogLevel, string> = {
    error: colors.danger.DEFAULT, warn: colors.warning.DEFAULT, info: colors.default[500], debug: colors.default[400], trace: colors.default[400],
};

/** A Sonarr or Radarr health check's colour, by its type. */
export const ARR_HEALTH_COLOR = {ok: "success", notice: "default", warning: "warning", error: "danger"} as const;
