// What the Settings group's service screens of both apps share, with no UI:
// the Plex, Sonarr and Radarr connections, the Sonarr and Radarr settings
// proxy (`/{svc}/settings/{path}`) under the web's query keys, turning the
// arrs' config objects, provider fields and quality settings into fields,
// and the data of the libraries screen. The phone's src/settings/services/*
// and the TV's src/server/services/* draw them.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type ArrField, type ArrProvider, type ArrService, type LibraryType, type RedactedSettings, serverSettingsApi as sapi} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {type Field, humanize, inferField} from "./settingsFields";

/* Connections ────────────────────────────────────────────────────────────── */

export type Service = "plex" | "sonarr" | "radarr";

export const SERVICE_META: Record<Service, { name: string; placeholder: string; secret: string }> = {
    plex: {name: "Plex", placeholder: "http://192.168.1.100:32400", secret: "Server admin token"},
    sonarr: {name: "Sonarr", placeholder: "http://localhost:8989", secret: "API key"},
    radarr: {name: "Radarr", placeholder: "http://localhost:7878", secret: "API key"},
};

/** The redacted settings, under the web's query key. */
export function useServiceSettings() {
    return useQuery({queryKey: ["settings"], queryFn: () => api.get<RedactedSettings>("/settings")});
}

/** Whether the server keeps the service's secret (it never sends it). */
export function hasServiceSecret(settings: RedactedSettings | undefined, service: Service): boolean {
    const current = settings?.[service];
    return current ? ("has_token" in current ? current.has_token : current.has_api_key) : false;
}

/** The body of a connection's save: Plex keeps its token when none is typed, the arrs take the key as typed. */
export const connectionBody = (service: Service, url: string, secret: string) =>
    service === "plex" ? {url, token: secret || undefined} : {url, api_key: secret};

/** The body of a connection's test. */
export const connectionTestBody = (service: Service, url: string, secret: string) =>
    service === "plex" ? {url, token: secret} : {url, api_key: secret};

/* Libraries ──────────────────────────────────────────────────────────────── */

export const LIBRARY_TYPES: { key: LibraryType; label: string; icon: string }[] = [
    {key: "movie", label: "Movies", icon: "mdi:movie-open"},
    {key: "show", label: "TV shows", icon: "mdi:television-classic"},
];

export const libraryTypeOf = (t?: string) =>
    LIBRARY_TYPES.find(x => x.key === t) ?? {key: t as LibraryType, label: t ?? "Library", icon: "mdi:folder-play"};

/** Where a recommendation row of a library can show. */
export const HUB_PLACES = [
    {key: "recommended", label: "Library", hint: "On the library's Recommended tab"},
    {key: "own_home", label: "Your Home", hint: "On your Home in Plex apps"},
    {key: "shared_home", label: "Friends' Home", hint: "On Home for people you share the server with"},
] as const;

/** The new order of rows after moving one, and the row it now follows (null: first). */
export function moveInOrder(order: string[], index: number, by: -1 | 1): { id: string; after: string | null; order: string[] } | null {
    const to = index + by;
    if (to < 0 || to >= order.length) return null;
    const next = [...order];
    const [id] = next.splice(index, 1);
    next.splice(to, 0, id);
    return {id, after: to > 0 ? next[to - 1] : null, order: next};
}

/* Sonarr and Radarr ──────────────────────────────────────────────────────── */

export type Json = Record<string, unknown>;
export type Tag = { id: number; label: string };

export function useArr<T>(svc: ArrService, path: string, enabled = true) {
    return useQuery({queryKey: ["arr-settings", svc, path], queryFn: () => sapi.arrGet<T>(svc, path), retry: false, enabled});
}

/** A change to the arr's settings, refreshing what was read and toasting. */
export function useArrMutation<V>(svc: ArrService, run: (v: V) => Promise<unknown>, success: string | ((v: V) => string)) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: run,
        onSuccess: (_r, v) => {
            toast.success(typeof success === "function" ? success(v) : success);
            void queryClient.invalidateQueries({queryKey: ["arr-settings", svc]});
        },
        onError: (e: Error) => toast.error(e.message),
    });
}

export const gb = (bytes?: number) => (bytes == null ? "–" : bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : `${(bytes / 1e9).toFixed(0)} GB`);

const opts = (pairs: [string | number, string][]) => pairs.map(([value, label]) => ({value: String(value), label}));
export type Choices = Record<string, { value: string; label: string }[]>;

/** Choices for config values the arrs keep as codes. */
const CHOICES: Choices = {
    downloadPropersAndRepacks: opts([["preferAndUpgrade", "Prefer and upgrade"], ["doNotUpgrade", "Do not upgrade automatically"], ["doNotPrefer", "Do not prefer"]]),
    rescanAfterRefresh: opts([["always", "Always"], ["afterManual", "After a manual refresh"], ["never", "Never"]]),
    episodeTitleRequired: opts([["always", "Always"], ["bulkSeasonReleases", "Only for bulk season releases"], ["never", "Never"]]),
    firstDayOfWeek: opts([[0, "Sunday"], [1, "Monday"]]),
    theme: opts([["auto", "Auto"], ["dark", "Dark"], ["light", "Light"]]),
    multiEpisodeStyle: opts([[0, "Extend"], [1, "Duplicate"], [2, "Repeat"], [3, "Scene"], [4, "Range"], [5, "Prefixed range"]]),
    preferredProtocol: opts([["usenet", "Usenet"], ["torrent", "Torrent"]]),
    certificationCountry: opts([["us", "United States"], ["au", "Australia"], ["br", "Brazil"], ["ca", "Canada"], ["fr", "France"], ["de", "Germany"], ["gb", "United Kingdom"], ["in", "India"], ["ie", "Ireland"], ["it", "Italy"], ["nz", "New Zealand"], ["ro", "Romania"], ["es", "Spain"]]),
};
const SONARR_CHOICES: Choices = {
    listSyncLevel: opts([["disabled", "Do nothing"], ["logOnly", "Only log it"], ["keepAndUnmonitor", "Unmonitor it"], ["keepAndTag", "Tag it"]]),
    fileDate: opts([["none", "None"], ["localAirDate", "Local air date"], ["utcAirDate", "UTC air date"]]),
    colonReplacementFormat: opts([[0, "Delete"], [1, "Replace with dash"], [2, "Replace with space dash"], [3, "Replace with space dash space"], [4, "Smart replace"]]),
};
const RADARR_CHOICES: Choices = {
    listSyncLevel: opts([["disabled", "Do nothing"], ["logOnly", "Only log it"], ["keepAndUnmonitor", "Unmonitor it"], ["removeAndKeep", "Remove it, keep the files"], ["removeAndDelete", "Remove it and delete the files"]]),
    fileDate: opts([["none", "None"], ["cinemas", "In cinemas date"], ["release", "Physical release date"]]),
    colonReplacementFormat: opts([["delete", "Delete"], ["dash", "Replace with dash"], ["spaceDash", "Replace with space dash"], ["spaceDashSpace", "Replace with space dash space"], ["smart", "Smart replace"]]),
};

/** Short explanations for the settings people most often wonder about. */
export const HELP: Record<string, string> = {
    copyUsingHardlinks: "Hardlink files from the download folder instead of copying them, so seeding torrents don't take double the space",
    importExtraFiles: "Also import subtitles and other files that sit next to the video",
    extraFileExtensions: "Comma-separated, like srt,nfo",
    recycleBin: "Deleted files go here instead of being removed",
    recycleBinCleanupDays: "Empty the recycle bin of files older than this; 0 keeps them",
    minimumFreeSpaceWhenImporting: "Stop importing when less space than this is left",
    setPermissionsLinux: "Set the permissions below on imported files and folders",
    skipFreeSpaceCheckWhenImporting: "Turn on when the free space check fails on your storage",
    deleteEmptyFolders: "Remove folders left empty by a rescan",
    retention: "Usenet retention; 0 means unlimited",
    minimumAge: "Wait this long after a Usenet release is posted before grabbing it",
    maximumSize: "Skip releases bigger than this; 0 means unlimited",
    rssSyncInterval: "How often to check indexers' RSS feeds; 0 turns RSS sync off",
    enableCompletedDownloadHandling: "Import finished downloads from the download clients automatically",
    autoRedownloadFailed: "Search for another release when a download fails",
    checkForFinishedDownloadInterval: "How often to ask the download clients for finished downloads",
    listSyncLevel: "What happens to a title in the library once it is no longer on any of your import lists",
    listSyncTag: "The tag given to titles that dropped off every list, when they are tagged",
};

export const UNITS: Record<string, string> = {
    recycleBinCleanupDays: "days", minimumFreeSpaceWhenImporting: "MB", retention: "days", minimumAge: "minutes", maximumSize: "MB",
    rssSyncInterval: "minutes", checkForFinishedDownloadInterval: "minutes", usenetDelay: "minutes", torrentDelay: "minutes",
    availabilityDelay: "days", maximumSingleEpisodeAge: "days",
};

/** Naming formats, which get a token picker. */
export const FORMAT = /Format$/;

export function configFields(svc: ArrService, obj: Json, skip: string[] = [], extra: Choices = {}): Field[] {
    const choices = {...CHOICES, ...(svc === "sonarr" ? SONARR_CHOICES : RADARR_CHOICES), ...extra};
    return Object.entries(obj)
        .filter(([k, v]) => k !== "id" && !skip.includes(k) && (v === null || typeof v !== "object"))
        .map(([k, v]) => inferField(k, v, {
            help: HELP[k],
            unit: UNITS[k],
            ...(choices[k] ? {kind: "select" as const, options: choices[k]} : {}),
        }));
}

/** The building blocks of naming formats people use most; the arr accepts more. */
export const NAMING_TOKENS: Record<ArrService, { title: string; tokens: string[] }[]> = {
    sonarr: [
        {title: "Series", tokens: ["{Series Title}", "{Series CleanTitle}", "{Series TitleYear}", "{Series TitleThe}", "{Series Year}", "{TvdbId}", "{ImdbId}"]},
        {title: "Episode", tokens: ["{season:00}", "{episode:00}", "{absolute:000}", "{Air-Date}", "{Episode Title}", "{Episode CleanTitle}"]},
        {title: "Quality and release", tokens: ["{Quality Full}", "{Quality Title}", "{Custom Formats}", "{Release Group}", "{MediaInfo VideoCodec}", "{MediaInfo VideoDynamicRangeType}", "{MediaInfo AudioCodec}", "{MediaInfo AudioChannels}", "{Original Title}"]},
    ],
    radarr: [
        {title: "Movie", tokens: ["{Movie Title}", "{Movie CleanTitle}", "{Movie TitleThe}", "{Release Year}", "{Movie Collection}", "{TmdbId}", "{ImdbId}", "{Edition Tags}"]},
        {title: "Quality and release", tokens: ["{Quality Full}", "{Quality Title}", "{Custom Formats}", "{Release Group}", "{MediaInfo VideoCodec}", "{MediaInfo VideoDynamicRangeType}", "{MediaInfo AudioCodec}", "{MediaInfo AudioChannels}", "{Original Title}"]},
    ],
};

/** The arr's root folders. */
export type RootFolder = { id: number; path: string; accessible?: boolean; freeSpace?: number; unmappedFolders?: unknown[] };
/** A remote path mapping: what a download client calls a folder, and what the arr calls it. */
export type Mapping = { id?: number; host: string; remotePath: string; localPath: string };

/** Sonarr keeps `{tvdbId, title}`, Radarr `{tmdbId, movieTitle, movieYear}` under another name. */
export type Exclusion = { id: number; tvdbId?: number; title?: string; tmdbId?: number; movieTitle?: string; movieYear?: number };
export const exclusionPath = (svc: ArrService) => svc === "sonarr" ? "importlistexclusion" : "exclusions";
export const exclusionTitle = (e: Exclusion) => e.title ?? e.movieTitle ?? "Untitled";

/* Tags */

export type TagDetail = Tag & Record<string, number[] | number | string>;
const USES: [string, string, string][] = [
    ["seriesIds", "series", "series"], ["movieIds", "movie", "movies"], ["indexerIds", "indexer", "indexers"],
    ["downloadClientIds", "download client", "download clients"], ["notificationIds", "connection", "connections"],
    ["importListIds", "import list", "import lists"], ["delayProfileIds", "delay profile", "delay profiles"],
    ["releaseProfileIds", "release profile", "release profiles"], ["autoTagIds", "auto tag", "auto tags"],
];

/** What uses a tag: "3 series", "1 indexer". */
export function tagUses(t?: TagDetail): string[] {
    if (!t) return [];
    return USES.flatMap(([key, one, many]) => {
        const n = Array.isArray(t[key]) ? (t[key] as number[]).length : 0;
        return n ? [`${n} ${n === 1 ? one : many}`] : [];
    });
}

/** The arrs take lowercase letters, digits and dashes. */
export const tagLabel = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");
export const validTag = (s: string) => /^[a-z0-9-]{1,64}$/.test(s);

/** A tag's label by id. */
export const tagName = (tags: Tag[], id: number) => tags.find(t => t.id === id)?.label ?? String(id);

/* Provider fields */

export function arrField(f: ArrField): Field {
    const base = {key: f.name, label: f.label || humanize(f.name), help: f.helpText, unit: f.unit};
    switch (f.type) {
        case "checkbox":
            return {...base, kind: "bool"};
        case "number":
            return {...base, kind: "number"};
        case "password":
            return {...base, kind: "password"};
        case "textarea":
            return {...base, kind: "longtext"};
        case "select":
            return f.selectOptions?.length
                ? {...base, kind: "select", options: f.selectOptions.map(o => ({value: String(o.value), label: o.name}))}
                : {...base, kind: "text"};
        case "textbox":
        case "url":
        case "path":
        case "filePath":
        case "tag":
            return {...base, kind: "text"};
        default:
            return {...base, kind: "text", readOnly: true};
    }
}

export function fieldValue(f: ArrField): unknown {
    if (f.type === "tag" && Array.isArray(f.value)) return f.value.join(", ");
    if (f.type === "select" && f.selectOptions?.length && !Array.isArray(f.value)) return f.value == null ? "" : String(f.value);
    return f.value;
}

export function toFieldValue(f: ArrField, v: unknown): unknown {
    if (f.type === "tag") return String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
    if (f.type === "select" && f.selectOptions?.length) {
        const match = f.selectOptions.find(o => String(o.value) === String(v));
        return match ? match.value : v;
    }
    return v;
}

/** Provider-level switches and numbers worth showing, beside the fields. */
const PROVIDER_SKIP = /^(id|implementation|implementationName|configContract|infoLink|message|presets|fields|tags|protocol|supports.*|name|privacy)$/;

export function providerFields(p: ArrProvider): Field[] {
    return Object.entries(p)
        .filter(([k, v]) => !PROVIDER_SKIP.test(k) && (typeof v === "boolean" || typeof v === "number"))
        .map(([k, v]) => inferField(k, v, {help: HELP[k], unit: UNITS[k]}));
}

/** Flags that say whether a provider is in use, per kind. */
export function enabledFlags(p: ArrProvider): string[] {
    const on: string[] = [];
    if (p.enable === true) on.push("Enabled");
    if (p.enableRss === true) on.push("RSS");
    if (p.enableAutomaticSearch === true) on.push("Automatic search");
    if (p.enableInteractiveSearch === true) on.push("Interactive search");
    if (p.enableAuto === true || p.enableAutomaticAdd === true) on.push("Adds automatically");
    for (const [k, v] of Object.entries(p)) {
        if (k.startsWith("on") && v === true && !k.startsWith("onHealth")) on.push(humanize(k.slice(2)));
    }
    return on.slice(0, 6);
}

/** A provider's fields as they show: hidden ones left out, advanced ones only when asked for, in the arr's order. */
export function visibleProviderFields(p: ArrProvider, advanced: boolean): ArrField[] {
    return p.fields
        .filter(f => f.hidden !== "hidden" && !(f.hidden === "hiddenIfNotSet" && (f.value == null || f.value === "")))
        .filter(f => advanced || !f.advanced)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** The kinds of a provider to add, presets included, filtered by name. */
export function providerKinds(schema: ArrProvider[], filter = ""): ArrProvider[] {
    const f = filter.toLowerCase();
    return schema
        .flatMap(s => [s, ...(s.presets ?? []).map(pr => ({...s, ...pr, fields: pr.fields ?? s.fields}))])
        .filter(s => (s.implementationName ?? s.implementation).toLowerCase().includes(f) || s.name?.toLowerCase().includes(f));
}

/** A new provider from a kind of the schema, named after it. */
export const providerFromKind = (s: ArrProvider): ArrProvider =>
    ({...s, id: undefined, name: s.name && s.name !== s.implementation ? s.name : (s.implementationName ?? s.implementation)});

/* Quality */

export type QualityItem = { id?: number; name?: string; quality?: { id: number; name: string }; items: QualityItem[]; allowed: boolean };
export type QualityProfile = {
    id?: number; name: string; upgradeAllowed: boolean; cutoff: number; items: QualityItem[];
    minFormatScore?: number; cutoffFormatScore?: number; minUpgradeFormatScore?: number;
    formatItems?: { format: number; name: string; score: number }[];
    [key: string]: unknown;
};

export const qualityItemId = (q: QualityItem) => q.quality?.id ?? q.id ?? 0;
export const qualityItemName = (q: QualityItem) => q.quality?.name ?? q.name ?? "?";

export type QualityDefinition = { id: number; quality: { id: number; name: string }; title: string; weight: number; minSize: number; maxSize: number | null; preferredSize: number | null };
export const QUALITY_SIZES = [["minSize", "Min"], ["preferredSize", "Preferred"], ["maxSize", "Max"]] as const;

export type FormatSpec = { id?: number; name: string; implementation: string; implementationName?: string; negate: boolean; required: boolean; fields: ArrField[]; infoLink?: string };
export type CustomFormat = { id?: number; name: string; includeCustomFormatWhenRenaming?: boolean; specifications: FormatSpec[] };

/**
 * Turn a pasted custom format (the arr's own export, or a TRaSH guide's,
 * whose fields are `{"value": …}`) into one the arr takes, using the
 * schema's fields for anything the paste leaves out.
 */
export function customFormatFromPaste(text: string, schema: FormatSpec[]): CustomFormat {
    const raw = JSON.parse(text) as Json;
    if (typeof raw.name !== "string" || !Array.isArray(raw.specifications)) throw new Error("That isn't a custom format: it needs a name and specifications");
    const specifications = (raw.specifications as Json[]).map(s => {
        const base = schema.find(x => x.implementation === s.implementation);
        if (!base) throw new Error(`Unknown condition kind ${String(s.implementation)}`);
        const given = Array.isArray(s.fields)
            ? Object.fromEntries((s.fields as { name: string; value: unknown }[]).map(f => [f.name, f.value]))
            : (s.fields as Json | undefined) ?? {};
        return {
            ...base, name: String(s.name ?? base.implementationName), negate: !!s.negate, required: !!s.required,
            fields: base.fields.map(f => (f.name in given ? {...f, value: given[f.name]} : f)),
        };
    });
    return {name: raw.name, includeCustomFormatWhenRenaming: !!raw.includeCustomFormatWhenRenaming, specifications};
}

/** What the arr's own export looks like, for copying elsewhere. */
export const customFormatExport = (cf: CustomFormat) => JSON.stringify({
    name: cf.name, includeCustomFormatWhenRenaming: !!cf.includeCustomFormatWhenRenaming,
    specifications: cf.specifications.map(s => ({
        name: s.name, implementation: s.implementation, negate: s.negate, required: s.required,
        fields: Object.fromEntries(s.fields.map(f => [f.name, f.value])),
    })),
}, null, 2);

/** One field of a custom format's condition as a settings field. */
export function specField(f: ArrField): Field {
    const label = f.label || humanize(f.name);
    if (f.type === "checkbox") return {key: f.name, label, kind: "bool"};
    if (f.type === "select" && f.selectOptions?.length) {
        return {key: f.name, label, kind: "select", options: f.selectOptions.map(o => ({value: String(o.value), label: o.name}))};
    }
    if (f.type === "number") return {key: f.name, label, kind: "number", unit: f.unit};
    return {key: f.name, label, kind: "text"};
}

/** A condition field's value for a row, and the row's value for the field. */
export const specValue = (f: ArrField) => f.type === "select" && f.selectOptions?.length ? (f.value == null ? "" : String(f.value)) : f.value;
export const toSpecValue = (f: ArrField, v: unknown) => f.type === "select"
    ? (f.selectOptions?.find(o => String(o.value) === String(v))?.value ?? v)
    : f.type === "number" ? (v ?? 0) : v;

export type DelayProfile = Json & { id: number; order: number; tags: number[] };

export type ReleaseProfile = { id?: number; name?: string; enabled: boolean; required: string[]; ignored: string[]; indexerId: number; tags: number[] };
/** A release profile's terms as text, whether the arr sends strings or `{key}` objects. */
export const releaseTerms = (list: unknown) =>
    (Array.isArray(list) ? list.map(t => (typeof t === "string" ? t : (t as { key?: string }).key ?? "")).filter(Boolean) : []);
export const splitTerms = (v: string) => v.split(",").map(s => s.trim()).filter(Boolean);
