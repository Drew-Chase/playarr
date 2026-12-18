// What the Sonarr and Radarr settings screens share, as at the top of the
// web's ArrSettingsPage: reading and changing the allowlisted settings proxy
// (`/{svc}/settings/{path}`) under the web's query keys, and turning the
// arrs' config objects and provider fields into rows.
import {type ReactNode, useMemo} from "react";
import {Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type ArrField, type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {errorText, type Field, Group, humanize, inferField, Loading, MultiSelectRow, Problem, SaveBar, SettingRow, useDraft} from "./kit";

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

/** A group that edits one of the arr's `config/*` objects. */
export function ConfigGroup({svc, resource, title, description, skip, choices, decorate, header}: {
    svc: ArrService; resource: string; title: string; description?: string; skip?: string[];
    /** Choices known only at run time, like tags. */
    choices?: Choices;
    /** Change a field before it shows, given the draft and a setter. */
    decorate?: (f: Field, draft: Json, set: (k: string, v: unknown) => void) => Field;
    /** Shown above the rows, given the draft. */
    header?: (draft: Json) => ReactNode;
}) {
    const {data, isLoading, error} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), `${title} saved`);
    const fields = useMemo(() => (data ? configFields(svc, data, skip, choices) : []), [svc, data, skip, choices]);
    return (
        <>
            {description ? <Text className="text-default-500 text-sm px-5 -mb-3">{description}</Text> : null}
            <Group title={title}>
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : null}
                {data && draft && header ? header(draft) : null}
                {data ? fields.map(f => decorate && draft ? decorate(f, draft, set) : f)
                    .map(f => <SettingRow key={f.key} field={f} value={draft?.[f.key]} onChange={v => set(f.key, v)}/>) : null}
                {data ? <SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft)} onReset={reset}/> : null}
            </Group>
        </>
    );
}

/* Provider fields ────────────────────────────────────────────────────────── */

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

/** Which tags a provider or profile applies to; none means all. */
export function TagRow({tags, value, onChange}: { tags: Tag[]; value: number[]; onChange: (v: number[]) => void }) {
    if (!tags.length) return null;
    return (
        <MultiSelectRow title="Tags" help="Only use this for series or movies with at least one of these tags; none means all"
                        options={tags.map(t => ({value: String(t.id), label: t.label}))} value={value.map(String)}
                        onChange={v => onChange(v.map(Number))}/>
    );
}

/** A tag's label by id. */
export const tagName = (tags: Tag[], id: number) => tags.find(t => t.id === id)?.label ?? String(id);

export function Chips({children}: { children: ReactNode }) {
    return <View className="flex-row flex-wrap gap-1">{children}</View>;
}
