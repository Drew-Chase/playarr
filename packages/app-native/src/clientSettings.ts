// What the Settings group's download and news screens of both apps share,
// with no UI: download clients, the built-in downloader's settings (news
// servers, schedule, categories, post-processing), notification targets,
// indexers and RSS rules. The phone's src/settings/clients/* and the TV's
// src/server/clients/* draw them.
import {useState} from "react";
import {
    type DownloadClientConfig, type Indexer, NEWZNAB_CATEGORIES, type NewsServer, type NotificationTarget, type NotifyService, type PostProcessing,
    PRIORITIES, type RedactedSettings, type RssHandled, type RssRule, type ScheduleAction, type SpeedLimit, type UsenetPriority,
} from "@playarr/core";
import {formatBytes} from "./media";

/** A choice in a list: its value and what it says. */
export interface ClientOption<T extends string> {
    value: T;
    label: string;
}

/** A new id for an item the server keeps by id (crypto.randomUUID isn't on every phone). */
export function randomId(): string {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
        const r = Math.random() * 16 | 0;
        return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/**
 * Edits of a saved object, kept apart from it until saved or thrown away:
 * the draft is the saved object until something is set.
 */
export function useEditBuffer<T extends object>(source: T | undefined) {
    const [draft, setDraft] = useState<T | null>(null);
    const value = draft ?? source;
    return {
        draft: value,
        dirty: draft !== null,
        set: <K extends keyof T>(k: K, v: T[K]) => setDraft(d => ({...(d ?? source as T), [k]: v})),
        replace: (next: T) => setDraft(next),
        reset: () => setDraft(null),
    };
}

/* Download clients ───────────────────────────────────────────────────────── */

export type DownloadClientType = DownloadClientConfig["type"];
export type SavedDownloadClient = RedactedSettings["download_clients"][number];

/** A client being edited, with what the server says is saved for it. */
export interface DownloadClientRow extends DownloadClientConfig {
    key: string;
    has_api_key?: boolean;
    has_credentials?: boolean;
}

export const CLIENT_TYPES: { value: DownloadClientType; label: string; icon: string }[] = [
    {value: "sabnzbd", label: "SABnzbd", icon: "mdi:newspaper-variant-outline"},
    {value: "nzbget", label: "NZBGet", icon: "mdi:newspaper-variant-multiple-outline"},
    {value: "qbittorrent", label: "qBittorrent", icon: "mdi:magnet"},
    {value: "transmission", label: "Transmission", icon: "mdi:transmission-tower"},
];
export const clientTypeOf = (t: string) => CLIENT_TYPES.find(x => x.value === t);
/** NZBGet and Transmission sign in with a name and password. */
export const clientNeedsCredentials = (t: string) => t === "nzbget" || t === "transmission";

let counter = 0;
export const clientRowOf = (c: SavedDownloadClient): DownloadClientRow => ({
    key: `saved-${counter++}`, name: c.name, type: c.type as DownloadClientType, url: c.url, api_key: "", username: "", password: "",
    enabled: c.enabled, has_api_key: c.has_api_key, has_credentials: c.has_credentials,
});
export const emptyClientRow = (): DownloadClientRow =>
    ({key: `new-${counter++}`, name: "", type: "sabnzbd", url: "", api_key: "", username: "", password: "", enabled: true});
/** What the server takes for the list of clients. */
export const clientConfigOf = ({name, type, url, api_key, username, password, enabled}: DownloadClientRow): DownloadClientConfig =>
    ({name, type, url, api_key, username, password, enabled});

export const validHttpUrl = (url: string) => /^https?:\/\/\S+$/i.test(url.trim());

/* The downloader ─────────────────────────────────────────────────────────── */

/** Monday first, as the server counts them. */
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const PRIORITY_OPTIONS: ClientOption<UsenetPriority>[] = PRIORITIES.map(p => ({value: p.key, label: p.label}));
export const SPEED_UNITS: ClientOption<SpeedLimit["unit"]>[] = [{value: "mbs", label: "MB/s"}, {value: "percent", label: "% of the line"}];
export const SCHEDULE_ACTIONS: ClientOption<ScheduleAction>[] = [
    {value: "limit", label: "Limit speed to"}, {value: "pause", label: "Pause"}, {value: "resume", label: "Resume"},
];
export const QUOTA_PERIODS: ClientOption<NewsServer["quota_period"]>[] = [
    {value: "day", label: "Day"}, {value: "week", label: "Week"}, {value: "month", label: "Month"}, {value: "total", label: "In total (a block)"},
];
export const UNWANTED_ACTIONS: ClientOption<PostProcessing["unwanted_action"]>[] = [
    {value: "fail", label: "Fail the download"}, {value: "delete", label: "Delete those files"}, {value: "off", label: "Allow them"},
];

export const newNewsServer = (): NewsServer => ({
    id: randomId(), name: "", host: "", port: 563, tls: true, username: "", password: "", connections: 8,
    priority: 0, retention_days: 0, optional: false, enabled: true, pipelining: 2,
    quota_gb: 0, quota_period: "month", quota_reset_day: 1,
});

/** A whole number, at least `min`. */
export const whole = (v: number | null, min = 0) => Math.max(min, Math.round(v ?? 0));

/** "Every day", or "Mon, Tue". */
export const daysLabel = (days: number[]) => (days.length === 0 || days.length === 7 ? "Every day" : days.map(d => DAYS[d - 1]?.slice(0, 3)).join(", "));

/** 24-hour HH:MM. */
export const validClock = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

/** A news server's line of facts. */
export const newsServerFacts = (s: NewsServer) => [
    `${s.host}:${s.port}`, `${s.connections} connections`, s.retention_days ? `${s.retention_days} days` : null,
    s.quota_gb ? `${s.quota_gb} GB ${s.quota_period === "total" ? "in total" : `a ${s.quota_period}`}` : null,
    s.tls ? null : "Not encrypted",
].filter((x): x is string => !!x);

export const POST_TOGGLES: { key: keyof PostProcessing; title: string; detail?: string }[] = [
    {key: "check_availability", title: "Check availability first",
        detail: "Ask the servers for a sample of articles before downloading, and fail a release early when too many are gone."},
    {key: "abort_unrecoverable", title: "Stop downloads that can't be completed",
        detail: "Fail a download as soon as more data is missing than its par2 files can repair."},
    {key: "unpack", title: "Unpack archives", detail: "Extract RAR, 7z and ZIP archives after downloading."},
    {key: "direct_unpack", title: "Unpack while downloading", detail: "Extract each archive set as soon as all of its parts are in."},
    {key: "delete_archives", title: "Delete archives after unpacking"},
    {key: "keep_failed_files", title: "Keep the files of failed downloads"},
];
export const CLEANUP_TOGGLES: typeof POST_TOGGLES = [
    {key: "deobfuscate", title: "Fix random names",
        detail: "Name the main file after the download when its own name is a random string. Names from par2 files are always restored."},
    {key: "remove_samples", title: "Delete samples", detail: "Only when the full video is there too."},
    {key: "abort_encrypted", title: "Stop encrypted downloads early",
        detail: "Fail a download as soon as its archive turns out to need a password nobody knows."},
];
export const POST_PROGRAMS: { key: "par2_path" | "sevenzip_path" | "unrar_path"; label: string; help: string }[] = [
    {key: "par2_path", label: "par2", help: "par2cmdline or par2cmdline-turbo, for repairs. Empty: look on the PATH."},
    {key: "sevenzip_path", label: "7-Zip", help: "7z, for 7z, ZIP and (without unrar) RAR. Empty: look on the PATH."},
    {key: "unrar_path", label: "unrar", help: "Preferred for RAR when present. Empty: look on the PATH."},
];

/** Whether a limit in percent is set while the line speed isn't (it then does nothing). */
export function needsLineSpeed(lineSpeed: number, limits: (SpeedLimit | null | undefined)[]): boolean {
    return !lineSpeed && limits.some(l => l?.unit === "percent" && l.value > 0 && l.value < 100);
}

/** "21:40" and "+01:00" from the server's time, "2026-12-15T21:40:03+01:00". */
export function serverClock(serverTime: string): { clock?: string; zone?: string } {
    const [, clock, zone] = /T(\d\d:\d\d).*?([+-]\d\d:\d\d|Z)$/.exec(serverTime) ?? [];
    return {clock, zone};
}

/** "host:port" of a server address, with the scheme's port when it has none. */
export function hostAndPort(origin: string): string {
    const host = origin.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    return /:\d+$/.test(host) ? host : `${host}:${origin.startsWith("https:") ? 443 : 80}`;
}

/* Notifications ──────────────────────────────────────────────────────────── */

export type NotifyTextKey = "url" | "secret" | "recipient" | "username" | "sender";
export type NotifyField = { key: NotifyTextKey; label: string; placeholder?: string; help?: string; optional?: boolean; secret?: boolean };

/** What each service needs to know. */
export const NOTIFY_SERVICES: Record<NotifyService, { name: string; icon: string; fields: NotifyField[] }> = {
    discord: {name: "Discord", icon: "mdi:message-text-outline", fields: [
        {key: "url", label: "Webhook URL", placeholder: "https://discord.com/api/webhooks/…", secret: true, help: "In Discord: the channel's settings, Integrations, Webhooks."},
    ]},
    slack: {name: "Slack", icon: "mdi:slack", fields: [
        {key: "url", label: "Webhook URL", placeholder: "https://hooks.slack.com/services/…", secret: true, help: "From an incoming webhook of a Slack app."},
    ]},
    telegram: {name: "Telegram", icon: "mdi:send-outline", fields: [
        {key: "secret", label: "Bot token", secret: true, help: "From @BotFather."},
        {key: "recipient", label: "Chat ID", placeholder: "-1001234567890", help: "Of a person, group or channel the bot can write to."},
    ]},
    ntfy: {name: "ntfy", icon: "mdi:bell-ring-outline", fields: [
        {key: "recipient", label: "Topic", help: "On ntfy.sh anyone who knows the topic can read it, so pick one that is hard to guess."},
        {key: "url", label: "Server", placeholder: "https://ntfy.sh", optional: true},
        {key: "secret", label: "Access token", optional: true, secret: true},
    ]},
    gotify: {name: "Gotify", icon: "mdi:bell-badge-outline", fields: [
        {key: "url", label: "Server", placeholder: "https://gotify.example.com"},
        {key: "secret", label: "Application token", secret: true},
    ]},
    email: {name: "Email", icon: "mdi:email-outline", fields: [
        {key: "url", label: "Mail server", placeholder: "smtp.example.com"},
        {key: "username", label: "Username", optional: true},
        {key: "secret", label: "Password", optional: true, secret: true},
        {key: "sender", label: "From", placeholder: "Playarr <playarr@example.com>"},
        {key: "recipient", label: "To", placeholder: "you@example.com, someone@example.com", help: "Recipients don't see each other."},
    ]},
    webhook: {name: "Webhook", icon: "mdi:webhook", fields: [
        {key: "url", label: "URL", placeholder: "https://…", secret: true, help: "Gets a POST with JSON: event, title, message, level, timestamp and data."},
        {key: "secret", label: "Authorization header", placeholder: "Bearer …", optional: true, secret: true},
    ]},
};

export const MAIL_SECURITY: { value: NotificationTarget["security"]; label: string }[] = [
    {value: "tls", label: "TLS (port 465)"}, {value: "starttls", label: "STARTTLS (port 587)"}, {value: "none", label: "None (port 25)"},
];

/** A useful start: what needs attention or was waited for. */
export const USUAL_EVENTS = ["request.created", "request.available", "download.failed", "service.down", "service.up", "host.alert", "update.available"];

export const newNotifyTarget = (service: NotifyService, events: string[] = USUAL_EVENTS): NotificationTarget => ({
    id: randomId(), name: NOTIFY_SERVICES[service].name, enabled: true, service, events,
    url: "", secret: "", recipient: "", username: "", sender: "", port: 0, security: "tls",
});

/** Whether the server keeps a secret field of the target (it doesn't send it back). */
export const notifyFieldSaved = (t: NotificationTarget, initial: NotificationTarget, f: NotifyField) =>
    !!(f.key === "url" ? f.secret && t.has_url : f.key === "secret" && t.has_secret && t.url === initial.url);

/** Whether the target has everything its service needs. */
export const notifyTargetComplete = (t: NotificationTarget, initial: NotificationTarget) =>
    t.name.trim() !== "" && NOTIFY_SERVICES[t.service].fields.every(f => f.optional || t[f.key].trim() !== "" || notifyFieldSaved(t, initial, f));

/** "Every event", or "3 events: Requests, Downloads". */
export function notifyEventsSummary(t: NotificationTarget, events: { key: string; group: string }[]): string {
    if (!t.events.length) return "No events chosen";
    if (t.events.length === events.length) return "Every event";
    const groups = [...new Set(events.filter(e => t.events.includes(e.key)).map(e => e.group))];
    return `${t.events.length} ${t.events.length === 1 ? "event" : "events"}: ${groups.join(", ")}`;
}

/* Indexers ───────────────────────────────────────────────────────────────── */

export const newIndexer = (): Indexer => ({
    id: randomId(), name: "", url: "", api_path: "/api", api_key: "", categories: [], priority: 25, enabled: true,
    enable_rss: true, enable_interactive: true, enable_automatic: true, api_limit: null, grab_limit: null, timeout_secs: 30,
});

/** A whole number between min and max; empty or 0 is the fallback. */
export const clampWhole = (v: number | null, min: number, max: number, fallback: number) =>
    (v == null || !v ? fallback : Math.max(min, Math.min(max, Math.round(v))));

export const NEWZNAB_CHOICES = Object.entries(NEWZNAB_CATEGORIES).map(([id, name]) => ({value: Number(id), label: name}));

/* RSS rules ──────────────────────────────────────────────────────────────── */

export const newRssRule = (): RssRule => ({
    id: randomId(), name: "", enabled: true, indexers: [], categories: [], must_match: "", must_not_match: "",
    min_size_mb: null, max_size_mb: null, once: true, category: "", priority: null, paused: false,
});

export const RSS_INTERVALS: ClientOption<string>[] = [[15, "Every 15 minutes"], [30, "Every 30 minutes"], [60, "Every hour"], [180, "Every 3 hours"], [720, "Twice a day"]]
    .map(([value, label]) => ({value: String(value), label: String(label)}));

const mb = (n: number) => formatBytes(n * 1024 * 1024);

/** "TV, Movies · matches … · 1 GB to 4 GB", to tell rules apart at a glance. */
export function describeRssRule(rule: RssRule): string {
    return [
        rule.categories.map(c => NEWZNAB_CATEGORIES[c] ?? c).join(", ") || "Any category",
        rule.must_match && `matches ${rule.must_match}`,
        rule.must_not_match && `not ${rule.must_not_match}`,
        rule.min_size_mb != null && rule.max_size_mb != null ? `${mb(rule.min_size_mb)} to ${mb(rule.max_size_mb)}`
            : rule.min_size_mb != null ? `from ${mb(rule.min_size_mb)}` : rule.max_size_mb != null && `up to ${mb(rule.max_size_mb)}`,
    ].filter(Boolean).join(" · ");
}

/** A rule needs a name, and a pattern or a category. */
export const rssRuleComplete = (rule: RssRule) => rule.name.trim() !== "" && (rule.must_match.trim() !== "" || rule.categories.length > 0);

export const RSS_OUTCOMES: Record<RssHandled["outcome"], { label: string; color: "success" | "danger" | "default" }> = {
    grabbed: {label: "Downloaded", color: "success"},
    failed: {label: "Failed", color: "danger"},
    duplicate: {label: "Duplicate", color: "default"},
    skipped: {label: "Skipped", color: "default"},
};
