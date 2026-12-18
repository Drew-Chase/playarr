// What the item menu's dialogs show that isn't layout: the fields Edit
// details offers per type, the subtitle languages, the optimize presets, the
// Sonarr and Radarr history events, and small formatters. The phone's
// sheets (apps/mobile/src/item/dialogs.tsx) and the TV's panels
// (apps/android-tv/src/menu/dialogs.tsx) both draw from these.
import type {Preset, ReleaseResource} from "@playarr/core";

/** The fields Edit details offers, by the item types that have them. */
export const EDIT_FIELDS: { key: string; label: string; types: string[]; multiline?: boolean }[] = [
    {key: "title", label: "Title", types: ["movie", "show", "season", "episode", "collection"]},
    {key: "titleSort", label: "Sort title", types: ["movie", "show", "episode", "collection"]},
    {key: "originalTitle", label: "Original title", types: ["movie", "show"]},
    {key: "originallyAvailableAt", label: "Release date (YYYY-MM-DD)", types: ["movie", "show", "episode"]},
    {key: "contentRating", label: "Content rating", types: ["movie", "show", "episode"]},
    {key: "studio", label: "Studio or network", types: ["movie", "show"]},
    {key: "tagline", label: "Tagline", types: ["movie", "show"]},
    {key: "summary", label: "Summary", types: ["movie", "show", "season", "episode", "collection"], multiline: true},
];

/** The languages Add subtitles searches in, as [ISO code, name]. */
export const SUBTITLE_LANGUAGES: [string, string][] = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"],
    ["pt", "Portuguese"], ["nl", "Dutch"], ["sv", "Swedish"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"]];

export const OPTIMIZE_PRESETS: { key: Preset; title: string; detail: string }[] = [
    {key: "mobile", title: "Optimized for mobile", detail: "Smaller files that stream well on phones"},
    {key: "tv", title: "Optimized for TV", detail: "Full quality for televisions"},
    {key: "original", title: "Original quality", detail: "Same quality, in a format most players play directly"},
];

/** Plex's stream types, as Media info names them. */
export const STREAM_KIND: Record<number, string> = {1: "Video", 2: "Audio", 3: "Subtitles"};

/** Sonarr's and Radarr's history events, in words, with an icon. */
export const ARR_HISTORY_EVENTS: Record<string, { label: string; icon: string }> = {
    grabbed: {label: "Grabbed", icon: "mdi:download"},
    downloadFolderImported: {label: "Imported", icon: "mdi:check"},
    downloadFailed: {label: "Failed", icon: "mdi:alert-circle-outline"},
    movieFileDeleted: {label: "File deleted", icon: "mdi:delete-outline"},
    episodeFileDeleted: {label: "File deleted", icon: "mdi:delete-outline"},
    movieFileRenamed: {label: "Renamed", icon: "mdi:rename-outline"},
    episodeFileRenamed: {label: "Renamed", icon: "mdi:rename-outline"},
};

/** How old a release is: "3 d", "5 h" or "12 min". */
export function releaseAge(r: ReleaseResource): string {
    if (r.age >= 1) return `${r.age} d`;
    if (r.ageHours >= 1) return `${Math.round(r.ageHours)} h`;
    return `${Math.round(r.ageMinutes)} min`;
}

/** Releases with the approved and best-scored first, as the manual search lists them. */
export function sortReleases(list: ReleaseResource[] | undefined): ReleaseResource[] {
    return [...(list ?? [])].sort((a, b) => Number(b.approved) - Number(a.approved) || (b.customFormatScore ?? 0) - (a.customFormatScore ?? 0));
}

/** A Plex item setting's value as the text Plex takes ("1"/"0" for a bool). */
export const settingText = (v: unknown) => v == null ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v);

/** A Plex item setting's choices ("0:Off|1:On") as [value, label] pairs; undefined when it has none. */
export function settingChoices(enumValues: string | undefined): [string, string][] | undefined {
    return enumValues?.split("|").map(c => {
        const at = c.indexOf(":");
        return at < 0 ? [c, c] : [c.slice(0, at), c.slice(at + 1)];
    });
}
