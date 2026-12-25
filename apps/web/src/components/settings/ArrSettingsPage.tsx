import {NamingExamples, TokenButton} from "./NamingCard.tsx";
import {
    Button,
    Checkbox,
    Chip,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Pagination,
    Select,
    Spinner,
    SelectItem,
    Switch,
    Table,
    TableBody,
    TableCell,
    TableColumn,
    TableHeader,
    TableRow,
    Textarea,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type ReactNode, useEffect, useMemo, useState} from "react";
import {toast} from "sonner";
import {serverSettingsApi as sapi, type ArrField, type ArrProvider, type ArrService} from "@playarr/core";
import type {ArrLookup, RedactedSettings} from "@playarr/core";
import {useArrLookup} from "../../hooks/useArr.ts";
import {useDebounce} from "../../hooks/useDebounce.ts";
import RadarrSettings from "./RadarrSettings.tsx";
import SonarrSettings from "./SonarrSettings.tsx";
import {type Field, Loading, Problem, SaveBar, SettingControl, SettingsCard, SettingsGrid, SettingsList, SettingsPage, humanize, inferField, useDraft} from "./SettingsKit.tsx";

type Json = Record<string, unknown>;
type Tag = { id: number; label: string };

/* Data ───────────────────────────────────────────────────────────────────── */

function useArr<T>(svc: ArrService, path: string, enabled = true) {
    return useQuery({queryKey: ["arr-settings", svc, path], queryFn: () => sapi.arrGet<T>(svc, path), retry: false, enabled});
}

/** A change to the arr's settings, refreshing what was read and toasting. */
function useArrMutation<V>(svc: ArrService, run: (v: V) => Promise<unknown>, success: string | ((v: V) => string)) {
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

const errorText = (e: unknown) => (e instanceof Error ? e.message : "No answer");

const gb = (bytes?: number) => (bytes == null ? "–" : bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : `${(bytes / 1e9).toFixed(0)} GB`);

/* Plain config objects ───────────────────────────────────────────────────── */

const opts = (pairs: [string | number, string][]) => pairs.map(([value, label]) => ({value: String(value), label}));

/** Choices for config values the arrs keep as codes. */
const CHOICES: Record<string, { value: string; label: string }[]> = {
    downloadPropersAndRepacks: opts([["preferAndUpgrade", "Prefer and upgrade"], ["doNotUpgrade", "Do not upgrade automatically"], ["doNotPrefer", "Do not prefer"]]),
    rescanAfterRefresh: opts([["always", "Always"], ["afterManual", "After a manual refresh"], ["never", "Never"]]),
    episodeTitleRequired: opts([["always", "Always"], ["bulkSeasonReleases", "Only for bulk season releases"], ["never", "Never"]]),
    firstDayOfWeek: opts([[0, "Sunday"], [1, "Monday"]]),
    theme: opts([["auto", "Auto"], ["dark", "Dark"], ["light", "Light"]]),
    multiEpisodeStyle: opts([[0, "Extend"], [1, "Duplicate"], [2, "Repeat"], [3, "Scene"], [4, "Range"], [5, "Prefixed range"]]),
    preferredProtocol: opts([["usenet", "Usenet"], ["torrent", "Torrent"]]),
    certificationCountry: opts([["us", "United States"], ["au", "Australia"], ["br", "Brazil"], ["ca", "Canada"], ["fr", "France"], ["de", "Germany"], ["gb", "United Kingdom"], ["in", "India"], ["ie", "Ireland"], ["it", "Italy"], ["nz", "New Zealand"], ["ro", "Romania"], ["es", "Spain"]]),
};
const SONARR_CHOICES: Record<string, { value: string; label: string }[]> = {
    listSyncLevel: opts([["disabled", "Do nothing"], ["logOnly", "Only log it"], ["keepAndUnmonitor", "Unmonitor it"], ["keepAndTag", "Tag it"]]),
    fileDate: opts([["none", "None"], ["localAirDate", "Local air date"], ["utcAirDate", "UTC air date"]]),
    colonReplacementFormat: opts([[0, "Delete"], [1, "Replace with dash"], [2, "Replace with space dash"], [3, "Replace with space dash space"], [4, "Smart replace"]]),
};
const RADARR_CHOICES: Record<string, { value: string; label: string }[]> = {
    listSyncLevel: opts([["disabled", "Do nothing"], ["logOnly", "Only log it"], ["keepAndUnmonitor", "Unmonitor it"], ["removeAndKeep", "Remove it, keep the files"], ["removeAndDelete", "Remove it and delete the files"]]),
    fileDate: opts([["none", "None"], ["cinemas", "In cinemas date"], ["release", "Physical release date"]]),
    colonReplacementFormat: opts([["delete", "Delete"], ["dash", "Replace with dash"], ["spaceDash", "Replace with space dash"], ["spaceDashSpace", "Replace with space dash space"], ["smart", "Smart replace"]]),
};

/** Short explanations for the settings people most often wonder about. */
const HELP: Record<string, string> = {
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

const UNITS: Record<string, string> = {
    recycleBinCleanupDays: "days", minimumFreeSpaceWhenImporting: "MB", retention: "days", minimumAge: "minutes", maximumSize: "MB",
    rssSyncInterval: "minutes", checkForFinishedDownloadInterval: "minutes", usenetDelay: "minutes", torrentDelay: "minutes",
    availabilityDelay: "days", maximumSingleEpisodeAge: "days",
};

/** Long text settings that read better as their own full-width row. */
const WIDE = /Format$/;

function configFields(svc: ArrService, obj: Json, skip: string[] = [], extra: typeof CHOICES = {}): Field[] {
    const choices = {...CHOICES, ...(svc === "sonarr" ? SONARR_CHOICES : RADARR_CHOICES), ...extra};
    return Object.entries(obj)
        .filter(([k, v]) => k !== "id" && !skip.includes(k) && (v === null || typeof v !== "object"))
        .map(([k, v]) => inferField(k, v, {
            help: HELP[k],
            unit: UNITS[k],
            ...(choices[k] ? {kind: "select" as const, options: choices[k]} : {}),
            ...(WIDE.test(k) || /(Path|Folder|Extensions)$/.test(k) ? {wide: true} : {}),
        }));
}

/** A card that edits one of the arr's `config/*` objects. */
function ConfigCard({svc, id, resource, title, description, skip, choices}: {
    svc: ArrService; id: string; resource: string; title: string; description?: string; skip?: string[];
    /** Choices known only at run time, like tags. */
    choices?: typeof CHOICES;
}) {
    const {data, isLoading, error} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset, commit} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), `${title} saved`);
    const fields = useMemo(() => (data ? configFields(svc, data, skip, choices) : []), [svc, data, skip, choices]);
    return (
        <SettingsCard id={id} title={title} description={description}
                      actions={data && <SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft, {onSuccess: () => commit(draft)})} onReset={reset}/>}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : (
                <SettingsList>
                    {resource === "naming" && draft && <NamingExamples svc={svc} draft={draft}/>}
                    {fields.map(f => resource === "naming" && WIDE.test(f.key) && f.kind !== "select" ? {
                        ...f, kind: "text" as const,
                        action: <TokenButton svc={svc} label={f.label} onPick={t => set(f.key, `${draft?.[f.key] ?? ""}${t}`)}/>,
                    } : f).map(f => <SettingControl key={f.key} field={f} value={draft?.[f.key]} onChange={v => set(f.key, v)}/>)}
                </SettingsList>
            )}
        </SettingsCard>
    );
}

/* Providers: indexers, download clients, lists, connections, metadata ───── */

/** Provider-level switches and numbers worth showing, beside the fields. */
const PROVIDER_SKIP = /^(id|implementation|implementationName|configContract|infoLink|message|presets|fields|tags|protocol|supports.*|name|privacy)$/;

function providerFields(p: ArrProvider): Field[] {
    return Object.entries(p)
        .filter(([k, v]) => !PROVIDER_SKIP.test(k) && (typeof v === "boolean" || typeof v === "number"))
        .map(([k, v]) => inferField(k, v, {help: HELP[k], unit: UNITS[k]}));
}

function arrField(f: ArrField): Field {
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

function fieldValue(f: ArrField): unknown {
    if (f.type === "tag" && Array.isArray(f.value)) return f.value.join(", ");
    if (f.type === "select" && f.selectOptions?.length && !Array.isArray(f.value)) return f.value == null ? "" : String(f.value);
    return f.value;
}

function toFieldValue(f: ArrField, v: unknown): unknown {
    if (f.type === "tag") return String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
    if (f.type === "select" && f.selectOptions?.length) {
        const match = f.selectOptions.find(o => String(o.value) === String(v));
        return match ? match.value : v;
    }
    return v;
}

function TagPicker({tags, value, onChange}: { tags: Tag[]; value: number[]; onChange: (v: number[]) => void }) {
    if (!tags.length) return null;
    return (
        <div className="flex flex-col gap-1.5">
            <div>
                <p className="text-sm font-medium">Tags</p>
                <p className="text-xs text-default-500 mt-0.5">Only use this for series or movies with at least one of these tags; none means all</p>
            </div>
            <Select aria-label="Tags" size="sm" selectionMode="multiple" selectedKeys={value.map(String)}
                    onSelectionChange={keys => onChange(Array.from(keys).map(Number))}>
                {tags.map(t => <SelectItem key={String(t.id)}>{t.label}</SelectItem>)}
            </Select>
        </div>
    );
}

function ProviderModal({svc, kind, noun, initial, tags, onClose}: {
    svc: ArrService; kind: string; noun: string; initial: ArrProvider; tags: Tag[]; onClose: () => void;
}) {
    const [p, setP] = useState<ArrProvider>(initial);
    const [advanced, setAdvanced] = useState(false);
    const [testing, setTesting] = useState(false);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: ArrProvider) =>
        isNew ? sapi.arrPost(svc, kind, body) : sapi.arrPut(svc, `${kind}/${body.id}`, body), `${noun} saved`);
    const remove = useArrMutation(svc, () => sapi.arrDelete(svc, `${kind}/${initial.id}`), `${noun} deleted`);
    const setField = (name: string, value: unknown) =>
        setP(cur => ({...cur, fields: cur.fields.map(f => (f.name === name ? {...f, value} : f))}));
    const visible = p.fields
        .filter(f => f.hidden !== "hidden" && !(f.hidden === "hiddenIfNotSet" && (f.value == null || f.value === "")))
        .filter(f => advanced || !f.advanced)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const hasAdvanced = p.fields.some(f => f.advanced && f.hidden !== "hidden");

    const test = async () => {
        setTesting(true);
        try {
            await sapi.arrPost(svc, `${kind}/test`, p);
            toast.success(`${p.name || noun} works`);
        } catch (e) {
            toast.error(errorText(e));
        } finally {
            setTesting(false);
        }
    };

    return (
        <Modal isOpen onClose={onClose} size="3xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    <span>{isNew ? `Add ${noun.toLowerCase()}` : p.name}</span>
                    <span className="text-sm font-normal text-default-500">{p.implementationName ?? p.implementation}</span>
                </ModalHeader>
                <ModalBody className="gap-5">
                    <Input label="Name" size="sm" value={p.name} onValueChange={name => setP({...p, name})} isRequired/>
                    <SettingsGrid>
                        {providerFields(p).map(f => (
                            <SettingControl key={f.key} field={f} value={p[f.key]} onChange={v => setP({...p, [f.key]: v})}/>
                        ))}
                    </SettingsGrid>
                    <SettingsGrid>
                        {visible.map(f => f.type === "info" ? (
                            <p key={f.name} className="text-sm text-default-500 lg:col-span-2">{f.helpText ?? f.label}</p>
                        ) : (
                            <SettingControl key={f.name} field={arrField(f)} value={fieldValue(f)} onChange={v => setField(f.name, toFieldValue(f, v))}/>
                        ))}
                    </SettingsGrid>
                    {Array.isArray(p.tags) && <TagPicker tags={tags} value={p.tags} onChange={t => setP({...p, tags: t})}/>}
                    {hasAdvanced && (
                        <Switch size="sm" isSelected={advanced} onValueChange={setAdvanced}>
                            <span className="text-sm">Show advanced settings</span>
                        </Switch>
                    )}
                </ModalBody>
                <ModalFooter className="justify-between">
                    <div>
                        {!isNew && (
                            <Button color="danger" variant="light" isLoading={remove.isPending}
                                    onPress={() => remove.mutate(undefined, {onSuccess: onClose})}>Delete</Button>
                        )}
                    </div>
                    <div className="flex gap-2">
                        <Button variant="bordered" isLoading={testing} onPress={test}
                                startContent={!testing ? <Icon icon="mdi:connection" width="18"/> : undefined}>Test</Button>
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button color="primary" isLoading={save.isPending} isDisabled={!p.name.trim()}
                                onPress={() => save.mutate(p, {onSuccess: onClose})}>Save</Button>
                    </div>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function SchemaPicker({schema, noun, onPick, onClose}: { schema: ArrProvider[]; noun: string; onPick: (p: ArrProvider) => void; onClose: () => void }) {
    const [filter, setFilter] = useState("");
    const list = schema
        .flatMap(s => [s, ...(s.presets ?? []).map(pr => ({...s, ...pr, fields: pr.fields ?? s.fields}))])
        .filter(s => (s.implementationName ?? s.implementation).toLowerCase().includes(filter.toLowerCase()) || s.name?.toLowerCase().includes(filter.toLowerCase()));
    return (
        <Modal isOpen onClose={onClose} size="3xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader>Add {noun.toLowerCase()}</ModalHeader>
                <ModalBody className="pb-6">
                    <Input size="sm" placeholder="Filter" value={filter} onValueChange={setFilter} autoFocus
                           startContent={<Icon icon="mdi:magnify" width="18"/>}/>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {list.map((s, i) => (
                            <button key={`${s.implementation}-${s.name}-${i}`} type="button"
                                    className="text-left rounded-lg border border-white/10 hover:border-primary/60 hover:bg-white/5 px-3 py-2.5 transition-colors"
                                    onClick={() => onPick({...s, id: undefined, name: s.name && s.name !== s.implementation ? s.name : (s.implementationName ?? s.implementation)})}>
                                <p className="text-sm font-medium">{s.name && s.name !== s.implementationName ? s.name : (s.implementationName ?? s.implementation)}</p>
                                {s.name && s.name !== s.implementationName && <p className="text-xs text-default-500">{s.implementationName}</p>}
                            </button>
                        ))}
                    </div>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}

/** Flags that say whether a provider is in use, per kind. */
function enabledFlags(p: ArrProvider): string[] {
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

function ProviderCard({svc, id, kind, title, noun, description, tags, children}: {
    svc: ArrService; id: string; kind: string; title: string; noun: string; description?: string; tags: Tag[]; children?: ReactNode;
}) {
    const {data, isLoading, error} = useArr<ArrProvider[]>(svc, kind);
    const [picking, setPicking] = useState(false);
    const [editing, setEditing] = useState<ArrProvider | null>(null);
    const schema = useArr<ArrProvider[]>(svc, `${kind}/schema`, picking);
    return (
        <SettingsCard id={id} title={title} description={description}
                      actions={<Button size="sm" variant="flat" onPress={() => setPicking(true)}
                                       startContent={<Icon icon="mdi:plus" width="16"/>}>Add</Button>}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? (
                <p className="text-sm text-default-500">None yet.</p>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 min-[1800px]:grid-cols-4 gap-2">
                    {data.map(p => {
                        const flags = enabledFlags(p);
                        const off = flags.length === 0;
                        return (
                            <button key={p.id} type="button" onClick={() => setEditing(p)}
                                    className="text-left rounded-lg border border-white/10 hover:border-primary/60 hover:bg-white/5 px-3.5 py-3 transition-colors flex flex-col gap-1.5">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${off ? "bg-default-400" : "bg-primary"}`}/>
                                    <span className="font-medium truncate">{p.name}</span>
                                </div>
                                <span className="text-xs text-default-500">{p.implementationName ?? p.implementation}</span>
                                <div className="flex flex-wrap gap-1">
                                    {off ? <Chip size="sm" variant="flat">Off</Chip> : flags.map(f => <Chip key={f} size="sm" variant="flat" color="primary">{f}</Chip>)}
                                    {(p.tags ?? []).map(t => <Chip key={t} size="sm" variant="bordered">{tags.find(x => x.id === t)?.label ?? t}</Chip>)}
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}
            {children}
            {picking && (schema.isLoading ? null : schema.data ? (
                <SchemaPicker schema={schema.data} noun={noun} onClose={() => setPicking(false)}
                              onPick={p => {
                                  setPicking(false);
                                  setEditing(p);
                              }}/>
            ) : null)}
            {editing && <ProviderModal svc={svc} kind={kind} noun={noun} initial={editing} tags={tags} onClose={() => setEditing(null)}/>}
        </SettingsCard>
    );
}

/* Root folders and remote path mappings ──────────────────────────────────── */

type RootFolder = { id: number; path: string; accessible?: boolean; freeSpace?: number; unmappedFolders?: unknown[] };

function RootFolders({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<RootFolder[]>(svc, "rootfolder");
    const [path, setPath] = useState("");
    const add = useArrMutation(svc, (p: string) => sapi.arrPost(svc, "rootfolder", {path: p}), "Root folder added");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `rootfolder/${id}`), "Root folder removed");
    return (
        <SettingsCard id="root-folders" title="Root folders" description={`Where ${svc === "sonarr" ? "series" : "movie"} folders are created`}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : (
                <Table aria-label="Root folders" removeWrapper>
                    <TableHeader>
                        <TableColumn>Path</TableColumn>
                        <TableColumn>Free space</TableColumn>
                        <TableColumn>Unmapped folders</TableColumn>
                        <TableColumn className="w-12"> </TableColumn>
                    </TableHeader>
                    <TableBody emptyContent="No root folders">
                        {data.map(r => (
                            <TableRow key={r.id}>
                                <TableCell className="font-mono text-sm">
                                    <span className="flex items-center gap-2">
                                        {r.accessible === false && <Icon icon="mdi:alert" className="text-warning" width="16"/>}
                                        {r.path}
                                    </span>
                                </TableCell>
                                <TableCell>{gb(r.freeSpace)}</TableCell>
                                <TableCell>{r.unmappedFolders?.length ?? 0}</TableCell>
                                <TableCell>
                                    <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Remove ${r.path}`}
                                            onPress={() => remove.mutate(r.id)}><Icon icon="mdi:delete-outline" width="18"/></Button>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}
            <div className="flex gap-2 max-w-2xl">
                <Input size="sm" aria-label="New root folder" placeholder="/data/media/tv" value={path} onValueChange={setPath}/>
                <Button size="sm" color="primary" variant="flat" isDisabled={!path.trim()} isLoading={add.isPending}
                        onPress={() => add.mutate(path.trim(), {onSuccess: () => setPath("")})}>Add folder</Button>
            </div>
        </SettingsCard>
    );
}

type Mapping = { id?: number; host: string; remotePath: string; localPath: string };

function RemotePathMappings({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<Mapping[]>(svc, "remotepathmapping");
    const [draft, setDraft] = useState<Mapping>({host: "", remotePath: "", localPath: ""});
    const add = useArrMutation(svc, (m: Mapping) => sapi.arrPost(svc, "remotepathmapping", m), "Mapping added");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `remotepathmapping/${id}`), "Mapping removed");
    return (
        <div className="flex flex-col gap-3 pt-2 border-t border-white/5">
            <div>
                <h3 className="text-sm font-semibold">Remote path mappings</h3>
                <p className="text-xs text-default-500">For download clients that see their files under a different path than {svc === "sonarr" ? "Sonarr" : "Radarr"} does</p>
            </div>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length > 0 && (
                <Table aria-label="Remote path mappings" removeWrapper>
                    <TableHeader>
                        <TableColumn>Host</TableColumn>
                        <TableColumn>Remote path</TableColumn>
                        <TableColumn>Local path</TableColumn>
                        <TableColumn className="w-12"> </TableColumn>
                    </TableHeader>
                    <TableBody>
                        {data.map(m => (
                            <TableRow key={m.id}>
                                <TableCell>{m.host}</TableCell>
                                <TableCell className="font-mono text-sm">{m.remotePath}</TableCell>
                                <TableCell className="font-mono text-sm">{m.localPath}</TableCell>
                                <TableCell>
                                    <Button isIconOnly size="sm" variant="light" color="danger" aria-label="Remove mapping"
                                            onPress={() => m.id && remove.mutate(m.id)}><Icon icon="mdi:delete-outline" width="18"/></Button>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_1fr_auto] gap-2">
                <Input size="sm" aria-label="Host" placeholder="Host" value={draft.host} onValueChange={host => setDraft({...draft, host})}/>
                <Input size="sm" aria-label="Remote path" placeholder="Remote path" value={draft.remotePath} onValueChange={remotePath => setDraft({...draft, remotePath})}/>
                <Input size="sm" aria-label="Local path" placeholder="Local path" value={draft.localPath} onValueChange={localPath => setDraft({...draft, localPath})}/>
                <Button size="sm" color="primary" variant="flat" isLoading={add.isPending}
                        isDisabled={!draft.host.trim() || !draft.remotePath.trim() || !draft.localPath.trim()}
                        onPress={() => add.mutate(draft, {onSuccess: () => setDraft({host: "", remotePath: "", localPath: ""})})}>Add mapping</Button>
            </div>
        </div>
    );
}

/* Quality ────────────────────────────────────────────────────────────────── */

type QualityItem = { id?: number; name?: string; quality?: { id: number; name: string }; items: QualityItem[]; allowed: boolean };
type Profile = {
    id?: number; name: string; upgradeAllowed: boolean; cutoff: number; items: QualityItem[];
    minFormatScore?: number; cutoffFormatScore?: number; minUpgradeFormatScore?: number;
    formatItems?: { format: number; name: string; score: number }[];
    [key: string]: unknown;
};

const itemId = (q: QualityItem) => q.quality?.id ?? q.id ?? 0;
const itemName = (q: QualityItem) => q.quality?.name ?? q.name ?? "?";

function ProfileModal({svc, initial, onClose}: { svc: ArrService; initial: Profile; onClose: () => void }) {
    const [p, setP] = useState<Profile>(initial);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: Profile) => (isNew ? sapi.arrPost(svc, "qualityprofile", body) : sapi.arrPut(svc, `qualityprofile/${body.id}`, body)), "Profile saved");
    const remove = useArrMutation(svc, () => sapi.arrDelete(svc, `qualityprofile/${initial.id}`), "Profile deleted");
    // The arrs list qualities lowest first; show the best first, as they do.
    const items = [...p.items].reverse();
    const allowed = items.filter(q => q.allowed);
    const toggle = (target: QualityItem) =>
        setP({...p, items: p.items.map(q => (q === target ? {...q, allowed: !q.allowed} : q))});
    return (
        <Modal isOpen onClose={onClose} size="4xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader>{isNew ? "New quality profile" : p.name}</ModalHeader>
                <ModalBody className="gap-5">
                    <SettingsGrid>
                        <Input label="Name" size="sm" value={p.name} onValueChange={name => setP({...p, name})}/>
                        <Select label="Upgrade until" size="sm" selectedKeys={[String(p.cutoff)]}
                                onSelectionChange={k => {
                                    const v = Array.from(k)[0];
                                    if (v != null) setP({...p, cutoff: Number(v)});
                                }}>
                            {allowed.map(q => <SelectItem key={String(itemId(q))}>{itemName(q)}</SelectItem>)}
                        </Select>
                        <SettingControl field={{key: "upgradeAllowed", label: "Upgrades allowed", kind: "bool", help: "Keep looking for better releases until the cutoff is met"}}
                                        value={p.upgradeAllowed} onChange={v => setP({...p, upgradeAllowed: !!v})}/>
                        {typeof p.minFormatScore === "number" && (
                            <SettingControl field={{key: "minFormatScore", label: "Minimum custom format score", kind: "number"}}
                                            value={p.minFormatScore} onChange={v => setP({...p, minFormatScore: Number(v ?? 0)})}/>
                        )}
                        {typeof p.cutoffFormatScore === "number" && (
                            <SettingControl field={{key: "cutoffFormatScore", label: "Upgrade until custom format score", kind: "number"}}
                                            value={p.cutoffFormatScore} onChange={v => setP({...p, cutoffFormatScore: Number(v ?? 0)})}/>
                        )}
                    </SettingsGrid>
                    <div>
                        <p className="text-sm font-medium mb-2">Qualities</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1">
                            {items.map(q => (
                                <Checkbox key={`${itemId(q)}-${itemName(q)}`} size="sm" isSelected={q.allowed} onValueChange={() => toggle(q)}>
                                    <span className="text-sm">{itemName(q)}</span>
                                    {q.items.length > 0 && <span className="text-xs text-default-500"> ({q.items.map(itemName).join(", ")})</span>}
                                </Checkbox>
                            ))}
                        </div>
                    </div>
                    {(p.formatItems?.length ?? 0) > 0 && (
                        <div>
                            <p className="text-sm font-medium mb-2">Custom format scores</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                {p.formatItems!.map((f, i) => (
                                    <Input key={f.format} size="sm" type="number" label={f.name} value={String(f.score)}
                                           onValueChange={v => setP({...p, formatItems: p.formatItems!.map((x, j) => (j === i ? {...x, score: Number(v || 0)} : x))})}/>
                                ))}
                            </div>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter className="justify-between">
                    <div>
                        {!isNew && <Button color="danger" variant="light" isLoading={remove.isPending}
                                           onPress={() => remove.mutate(undefined, {onSuccess: onClose})}>Delete</Button>}
                    </div>
                    <div className="flex gap-2">
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button color="primary" isLoading={save.isPending} isDisabled={!p.name.trim() || allowed.length === 0}
                                onPress={() => save.mutate(p, {onSuccess: onClose})}>Save</Button>
                    </div>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function QualityProfiles({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<Profile[]>(svc, "qualityprofile");
    const [editing, setEditing] = useState<Profile | null>(null);
    return (
        <SettingsCard id="quality-profiles" title="Quality profiles" description="Which qualities to grab, and when to stop upgrading">
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 min-[1800px]:grid-cols-4 gap-2">
                    {data.map(p => {
                        const allowed = [...p.items].reverse().filter(q => q.allowed);
                        const cutoff = allowed.find(q => itemId(q) === p.cutoff);
                        return (
                            <div key={p.id} className="rounded-lg border border-white/10 px-3.5 py-3 flex flex-col gap-2">
                                <div className="flex items-center justify-between gap-2">
                                    <button type="button" className="font-medium text-left hover:text-primary truncate" onClick={() => setEditing(p)}>{p.name}</button>
                                    <div className="flex">
                                        <Button isIconOnly size="sm" variant="light" aria-label={`Copy ${p.name}`}
                                                onPress={() => setEditing({...p, id: undefined, name: `${p.name} (copy)`})}><Icon icon="mdi:content-copy" width="16"/></Button>
                                        <Button isIconOnly size="sm" variant="light" aria-label={`Edit ${p.name}`}
                                                onPress={() => setEditing(p)}><Icon icon="mdi:pencil-outline" width="16"/></Button>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                    {allowed.slice(0, 8).map(q => (
                                        <Chip key={`${itemId(q)}-${itemName(q)}`} size="sm" variant={q === cutoff ? "solid" : "flat"} color={q === cutoff ? "primary" : "default"}>{itemName(q)}</Chip>
                                    ))}
                                    {allowed.length > 8 && <Chip size="sm" variant="flat">+{allowed.length - 8}</Chip>}
                                </div>
                                <p className="text-xs text-default-500">{p.upgradeAllowed ? `Upgrades until ${cutoff ? itemName(cutoff) : "the cutoff"}` : "No upgrades"}</p>
                            </div>
                        );
                    })}
                </div>
            )}
            {editing && <ProfileModal svc={svc} initial={editing} onClose={() => setEditing(null)}/>}
        </SettingsCard>
    );
}

type Definition = { id: number; quality: { id: number; name: string }; title: string; weight: number; minSize: number; maxSize: number | null; preferredSize: number | null };

function QualityDefinitions({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<Definition[]>(svc, "qualitydefinition");
    const [rows, setRows] = useState<Definition[]>([]);
    useEffect(() => setRows(data ?? []), [data]);
    const dirty = JSON.stringify(rows) !== JSON.stringify(data ?? []);
    const save = useArrMutation(svc, (list: Definition[]) => sapi.arrPut(svc, "qualitydefinition/update", list), "Quality sizes saved");
    const edit = (id: number, key: keyof Definition, v: string) =>
        setRows(rs => rs.map(r => (r.id === id ? {...r, [key]: v === "" ? (key === "minSize" ? 0 : null) : Number(v)} : r)));
    return (
        <SettingsCard id="quality-sizes" title="Quality sizes" description="Size limits per quality, in megabytes per minute of runtime. Empty means unlimited."
                      actions={<SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(rows)} onReset={() => setRows(data ?? [])}/>}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-10 gap-y-2">
                    {[...rows].sort((a, b) => b.weight - a.weight).map(r => (
                        <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_5.5rem] items-center gap-2">
                            <span className="text-sm truncate" title={r.title}>{r.title}</span>
                            {(["minSize", "preferredSize", "maxSize"] as const).map(k => (
                                <Input key={k} size="sm" type="number" aria-label={`${r.title} ${humanize(k)}`} placeholder={k === "minSize" ? "0" : "∞"}
                                       value={r[k] == null ? "" : String(r[k])} onValueChange={v => edit(r.id, k, v)}/>
                            ))}
                        </div>
                    ))}
                    <div className="hidden xl:block"/>
                </div>
            )}
            {data && (
                <p className="text-xs text-default-500">Columns: minimum, preferred, maximum.</p>
            )}
        </SettingsCard>
    );
}

/* Delay and release profiles, custom formats, tags ───────────────────────── */

type DelayProfile = Json & { id: number; order: number; tags: number[] };

function DelayProfileModal({svc, initial, tags, onClose}: { svc: ArrService; initial: DelayProfile; tags: Tag[]; onClose: () => void }) {
    const [p, setP] = useState<DelayProfile>(initial);
    const save = useArrMutation(svc, (body: DelayProfile) => sapi.arrPut(svc, `delayprofile/${body.id}`, body), "Delay profile saved");
    const fields = configFields(svc, p, ["order"]);
    return (
        <Modal isOpen onClose={onClose} size="2xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader>Delay profile</ModalHeader>
                <ModalBody className="gap-5">
                    <SettingsGrid>
                        {fields.map(f => <SettingControl key={f.key} field={f} value={p[f.key]} onChange={v => setP({...p, [f.key]: v})}/>)}
                    </SettingsGrid>
                    {p.id !== 1 && <TagPicker tags={tags} value={p.tags ?? []} onChange={t => setP({...p, tags: t})}/>}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isLoading={save.isPending} onPress={() => save.mutate(p, {onSuccess: onClose})}>Save</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function DelayProfiles({svc, tags}: { svc: ArrService; tags: Tag[] }) {
    const {data, isLoading, error} = useArr<DelayProfile[]>(svc, "delayprofile");
    const [editing, setEditing] = useState<DelayProfile | null>(null);
    const minutes = (m: unknown) => (Number(m) ? `${m} min` : "No delay");
    return (
        <SettingsCard id="delay-profiles" title="Delay profiles" description="Wait before grabbing, so a better release has time to appear">
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : (
                <Table aria-label="Delay profiles" removeWrapper>
                    <TableHeader>
                        <TableColumn>Preferred</TableColumn>
                        <TableColumn>Usenet</TableColumn>
                        <TableColumn>Torrent</TableColumn>
                        <TableColumn>Tags</TableColumn>
                        <TableColumn className="w-12"> </TableColumn>
                    </TableHeader>
                    <TableBody>
                        {[...data].sort((a, b) => a.order - b.order).map(p => (
                            <TableRow key={p.id}>
                                <TableCell>{humanize(String(p.preferredProtocol ?? ""))}</TableCell>
                                <TableCell>{p.enableUsenet ? minutes(p.usenetDelay) : "Off"}</TableCell>
                                <TableCell>{p.enableTorrent ? minutes(p.torrentDelay) : "Off"}</TableCell>
                                <TableCell>
                                    {p.tags?.length ? <span className="flex flex-wrap gap-1">{p.tags.map(t => <Chip key={t} size="sm" variant="bordered">{tags.find(x => x.id === t)?.label ?? t}</Chip>)}</span>
                                        : <span className="text-default-500">Everything</span>}
                                </TableCell>
                                <TableCell>
                                    <Button isIconOnly size="sm" variant="light" aria-label="Edit delay profile" onPress={() => setEditing(p)}>
                                        <Icon icon="mdi:pencil-outline" width="16"/>
                                    </Button>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}
            {editing && <DelayProfileModal svc={svc} initial={editing} tags={tags} onClose={() => setEditing(null)}/>}
        </SettingsCard>
    );
}

type ReleaseProfile = { id?: number; name?: string; enabled: boolean; required: string[]; ignored: string[]; indexerId: number; tags: number[] };

function ReleaseProfiles({svc, tags}: { svc: ArrService; tags: Tag[] }) {
    const {data, isLoading, error} = useArr<ReleaseProfile[]>(svc, "releaseprofile");
    const [editing, setEditing] = useState<ReleaseProfile | null>(null);
    const save = useArrMutation(svc, (p: ReleaseProfile) => (p.id ? sapi.arrPut(svc, `releaseprofile/${p.id}`, p) : sapi.arrPost(svc, "releaseprofile", p)), "Release profile saved");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `releaseprofile/${id}`), "Release profile deleted");
    const terms = (list: unknown) => (Array.isArray(list) ? list.map(t => (typeof t === "string" ? t : (t as { key?: string }).key ?? "")).filter(Boolean) : []);
    return (
        <SettingsCard id="release-profiles" title="Release profiles" description="Words a release must have, or must not have, to be grabbed"
                      actions={<Button size="sm" variant="flat" startContent={<Icon icon="mdi:plus" width="16"/>}
                                       onPress={() => setEditing({enabled: true, required: [], ignored: [], indexerId: 0, tags: [], name: ""})}>Add</Button>}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <p className="text-sm text-default-500">None yet.</p> : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {data.map(p => (
                        <button key={p.id} type="button" onClick={() => setEditing(p)}
                                className="text-left rounded-lg border border-white/10 hover:border-primary/60 hover:bg-white/5 px-3.5 py-3 flex flex-col gap-1.5">
                            <span className="font-medium">{p.name || "Unnamed"}{!p.enabled && <span className="text-default-500 font-normal"> (off)</span>}</span>
                            <div className="flex flex-wrap gap-1">
                                {terms(p.required).map(t => <Chip key={`r-${t}`} size="sm" color="success" variant="flat">{t}</Chip>)}
                                {terms(p.ignored).map(t => <Chip key={`i-${t}`} size="sm" color="danger" variant="flat">{t}</Chip>)}
                            </div>
                        </button>
                    ))}
                </div>
            )}
            {editing && (
                <Modal isOpen onClose={() => setEditing(null)} size="2xl" backdrop="blur">
                    <ModalContent>
                        <ModalHeader>{editing.id ? editing.name || "Release profile" : "New release profile"}</ModalHeader>
                        <ModalBody className="gap-4">
                            <Input label="Name" size="sm" value={editing.name ?? ""} onValueChange={name => setEditing({...editing, name})}/>
                            <Switch size="sm" isSelected={editing.enabled} onValueChange={enabled => setEditing({...editing, enabled})}>
                                <span className="text-sm">Enabled</span>
                            </Switch>
                            <TermsInput label="Must contain" description="Comma-separated; a release needs at least one"
                                        initial={terms(editing.required)} onChange={required => setEditing({...editing, required})}/>
                            <TermsInput label="Must not contain" description="Comma-separated; a release with any of these is rejected"
                                        initial={terms(editing.ignored)} onChange={ignored => setEditing({...editing, ignored})}/>
                            <TagPicker tags={tags} value={editing.tags ?? []} onChange={t => setEditing({...editing, tags: t})}/>
                        </ModalBody>
                        <ModalFooter className="justify-between">
                            <div>
                                {editing.id && <Button color="danger" variant="light" isLoading={remove.isPending}
                                                       onPress={() => remove.mutate(editing.id!, {onSuccess: () => setEditing(null)})}>Delete</Button>}
                            </div>
                            <div className="flex gap-2">
                                <Button variant="light" onPress={() => setEditing(null)}>Cancel</Button>
                                <Button color="primary" isLoading={save.isPending} onPress={() => save.mutate(editing, {onSuccess: () => setEditing(null)})}>Save</Button>
                            </div>
                        </ModalFooter>
                    </ModalContent>
                </Modal>
            )}
        </SettingsCard>
    );
}

/** A comma-separated list. Keeps the text as typed, so commas and spaces can be entered. */
function TermsInput({label, description, initial, onChange}: {
    label: string; description: string; initial: string[]; onChange: (terms: string[]) => void;
}) {
    const [text, setText] = useState(initial.join(", "));
    return <Input label={label} description={description} size="sm" value={text} onValueChange={v => {
        setText(v);
        onChange(v.split(",").map(s => s.trim()).filter(Boolean));
    }}/>;
}

type Spec = { id?: number; name: string; implementation: string; implementationName?: string; negate: boolean; required: boolean; fields: ArrField[]; infoLink?: string };
type CustomFormat = { id?: number; name: string; includeCustomFormatWhenRenaming?: boolean; specifications: Spec[] };

/** One input for one field of a condition, compact enough to sit in a row. */
function SpecField({f, onChange}: { f: ArrField; onChange: (v: unknown) => void }) {
    const label = f.label || humanize(f.name);
    if (f.type === "checkbox") return <Checkbox size="sm" isSelected={!!f.value} onValueChange={onChange}>{label}</Checkbox>;
    if (f.type === "select" && f.selectOptions?.length) {
        return (
            <Select size="sm" label={label} className="min-w-40 flex-1" selectedKeys={f.value == null ? [] : [String(f.value)]}
                    onSelectionChange={k => {
                        const v = Array.from(k)[0];
                        onChange(f.selectOptions!.find(o => String(o.value) === String(v))?.value ?? v);
                    }}>
                {f.selectOptions.map(o => <SelectItem key={String(o.value)}>{o.name}</SelectItem>)}
            </Select>
        );
    }
    if (f.type === "number") {
        return <Input size="sm" type="number" label={label} className="w-36" value={f.value == null ? "" : String(f.value)} endContent={f.unit ? <span className="text-xs text-default-500">{f.unit}</span> : null}
                      onValueChange={v => onChange(v === "" ? 0 : Number(v))}/>;
    }
    return <Input size="sm" label={label} className="min-w-48 flex-1 font-mono" value={String(f.value ?? "")} onValueChange={onChange}/>;
}

/**
 * Turn a pasted custom format (the arr's own export, or a TRaSH guide's,
 * whose fields are `{"value": …}`) into one the arr takes, using the
 * schema's fields for anything the paste leaves out.
 */
function fromPaste(text: string, schema: Spec[]): CustomFormat {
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
const toExport = (cf: CustomFormat) => JSON.stringify({
    name: cf.name, includeCustomFormatWhenRenaming: !!cf.includeCustomFormatWhenRenaming,
    specifications: cf.specifications.map(s => ({
        name: s.name, implementation: s.implementation, negate: s.negate, required: s.required,
        fields: Object.fromEntries(s.fields.map(f => [f.name, f.value])),
    })),
}, null, 2);

function CustomFormatModal({svc, initial, schema, onClose}: { svc: ArrService; initial: CustomFormat; schema: Spec[]; onClose: () => void }) {
    const [cf, setCf] = useState<CustomFormat>(initial);
    const [pasting, setPasting] = useState(false);
    const [paste, setPaste] = useState("");
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: CustomFormat) =>
        isNew ? sapi.arrPost(svc, "customformat", body) : sapi.arrPut(svc, `customformat/${body.id}`, body), "Custom format saved");
    const setSpec = (i: number, change: Partial<Spec>) => setCf(c => ({...c, specifications: c.specifications.map((s, j) => (j === i ? {...s, ...change} : s))}));
    const setField = (i: number, name: string, value: unknown) =>
        setCf(c => ({...c, specifications: c.specifications.map((s, j) => (j === i ? {...s, fields: s.fields.map(f => (f.name === name ? {...f, value} : f))} : s))}));
    const add = (implementation: string) => {
        const base = schema.find(s => s.implementation === implementation);
        if (base) setCf(c => ({...c, specifications: [...c.specifications, {...base, name: "", negate: false, required: false}]}));
    };
    const incomplete = !cf.name.trim() || cf.specifications.length === 0 || cf.specifications.some(s => !s.name.trim());
    const applyPaste = () => {
        try {
            const parsed = fromPaste(paste, schema);
            setCf(c => ({...parsed, id: c.id}));
            setPasting(false);
            setPaste("");
        } catch (e) {
            toast.error(errorText(e));
        }
    };

    return (
        <Modal isOpen onClose={onClose} size="4xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader>{isNew ? "New custom format" : cf.name}</ModalHeader>
                <ModalBody className="gap-4">
                    <div className="flex flex-wrap items-center gap-4">
                        <Input label="Name" size="sm" className="flex-1 min-w-56" value={cf.name} onValueChange={name => setCf({...cf, name})} isRequired/>
                        <Switch size="sm" isSelected={!!cf.includeCustomFormatWhenRenaming} onValueChange={v => setCf({...cf, includeCustomFormatWhenRenaming: v})}>
                            <span className="text-sm">Use in file names</span>
                        </Switch>
                    </div>
                    {pasting ? (
                        <div className="flex flex-col gap-2">
                            <Textarea aria-label="Custom format JSON" minRows={6} maxRows={16} className="font-mono" placeholder='{"name": "…", "specifications": […]}'
                                      value={paste} onValueChange={setPaste}/>
                            <div className="flex gap-2 justify-end">
                                <Button size="sm" variant="light" onPress={() => setPasting(false)}>Cancel</Button>
                                <Button size="sm" color="primary" isDisabled={!paste.trim()} onPress={applyPaste}>Use this</Button>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2">
                            <div className="flex items-baseline gap-3">
                                <p className="text-sm font-medium">Conditions</p>
                                <p className="text-xs text-default-500">A release has this format when every required condition matches and, of each kind, at least one other does.</p>
                            </div>
                            {cf.specifications.length === 0 && <p className="text-sm text-default-500 py-3">No conditions yet.</p>}
                            {cf.specifications.map((s, i) => (
                                <div key={i} className="rounded-xl bg-content2/50 ring-1 ring-white/[0.06] p-3 flex flex-col gap-3">
                                    <div className="flex flex-wrap items-center gap-3">
                                        <Chip size="sm" variant="flat" color="primary">{s.implementationName ?? s.implementation}</Chip>
                                        <Input size="sm" aria-label="Condition name" placeholder="Condition name" className="flex-1 min-w-40" value={s.name}
                                               onValueChange={name => setSpec(i, {name})} isInvalid={!s.name.trim()}/>
                                        <Switch size="sm" isSelected={s.negate} onValueChange={negate => setSpec(i, {negate})}><span className="text-xs">Must not match</span></Switch>
                                        <Switch size="sm" isSelected={s.required} onValueChange={required => setSpec(i, {required})}><span className="text-xs">Required</span></Switch>
                                        <Button size="sm" isIconOnly variant="light" aria-label={`Remove ${s.name || "condition"}`}
                                                onPress={() => setCf(c => ({...c, specifications: c.specifications.filter((_, j) => j !== i)}))}>
                                            <Icon icon="mdi:trash-can-outline" width="18"/>
                                        </Button>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3">
                                        {s.fields.filter(f => f.hidden !== "hidden").map(f => <SpecField key={f.name} f={f} onChange={v => setField(i, f.name, v)}/>)}
                                    </div>
                                </div>
                            ))}
                            <Select size="sm" aria-label="Add a condition" placeholder="Add a condition" className="max-w-xs" selectedKeys={[]}
                                    startContent={<Icon icon="mdi:plus" width="16"/>} onSelectionChange={k => add(String(Array.from(k)[0] ?? ""))}>
                                {schema.map(s => <SelectItem key={s.implementation}>{s.implementationName ?? s.implementation}</SelectItem>)}
                            </Select>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter className="justify-between">
                    <div className="flex gap-1">
                        <Button variant="light" size="sm" startContent={<Icon icon="mdi:code-json" width="16"/>} onPress={() => setPasting(p => !p)}>Paste JSON</Button>
                        {cf.specifications.length > 0 && (
                            <Button variant="light" size="sm" startContent={<Icon icon="mdi:content-copy" width="16"/>}
                                    onPress={() => navigator.clipboard.writeText(toExport(cf)).then(() => toast.success("Copied"), () => toast.error("Couldn't copy"))}>Copy JSON</Button>
                        )}
                    </div>
                    <div className="flex gap-2">
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button color="primary" isLoading={save.isPending} isDisabled={incomplete} onPress={() => save.mutate(cf, {onSuccess: onClose})}>Save</Button>
                    </div>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** Ask before something goes that other settings may lean on. */
function ConfirmDelete({title, body, pending, onConfirm, onClose}: { title: string; body: ReactNode; pending: boolean; onConfirm: () => void; onClose: () => void }) {
    return (
        <Modal isOpen onClose={onClose} backdrop="blur">
            <ModalContent>
                <ModalHeader>{title}</ModalHeader>
                <ModalBody><div className="text-sm text-default-500">{body}</div></ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="danger" isLoading={pending} onPress={onConfirm}>Delete</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function CustomFormats({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<CustomFormat[]>(svc, "customformat");
    const {data: schema = []} = useArr<Spec[]>(svc, "customformat/schema");
    const [editing, setEditing] = useState<CustomFormat | null>(null);
    const [deleting, setDeleting] = useState<CustomFormat | null>(null);
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `customformat/${id}`), "Custom format deleted");
    return (
        <SettingsCard id="custom-formats" title="Custom formats"
                      description="Release traits that quality profiles score, such as HDR, a release group or a language. Give each a score in a quality profile."
                      actions={<Button size="sm" variant="flat" startContent={<Icon icon="mdi:plus" width="16"/>} isDisabled={!schema.length}
                                       onPress={() => setEditing({name: "", includeCustomFormatWhenRenaming: false, specifications: []})}>Add</Button>}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <p className="text-sm text-default-500">None yet.</p> : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                    {data.map(f => (
                        <div key={f.id} className="flex items-center gap-2 rounded-xl bg-content2/50 ring-1 ring-white/[0.06] pl-3 pr-1 py-1.5">
                            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(f)}>
                                <p className="text-sm font-medium truncate">{f.name}</p>
                                <p className="text-xs text-default-500 truncate">
                                    {f.specifications.length} {f.specifications.length === 1 ? "condition" : "conditions"}
                                    {f.includeCustomFormatWhenRenaming ? " · in file names" : ""}
                                </p>
                            </button>
                            <Button size="sm" isIconOnly variant="light" aria-label={`Delete ${f.name}`} onPress={() => setDeleting(f)}>
                                <Icon icon="mdi:trash-can-outline" width="18"/>
                            </Button>
                        </div>
                    ))}
                </div>
            )}
            {editing && <CustomFormatModal svc={svc} initial={editing} schema={schema} onClose={() => setEditing(null)}/>}
            {deleting && (
                <ConfirmDelete title={`Delete ${deleting.name}?`} pending={remove.isPending} onClose={() => setDeleting(null)}
                               onConfirm={() => remove.mutate(deleting.id!, {onSuccess: () => setDeleting(null)})}
                               body="Quality profiles lose the score they give it, and releases stop being matched against it."/>
            )}
        </SettingsCard>
    );
}

/* Import list exclusions ─────────────────────────────────────────────────── */

/** Sonarr keeps `{tvdbId, title}`, Radarr `{tmdbId, movieTitle, movieYear}` under another name. */
type Exclusion = { id: number; tvdbId?: number; title?: string; tmdbId?: number; movieTitle?: string; movieYear?: number };
const exclusionPath = (svc: ArrService) => svc === "sonarr" ? "importlistexclusion" : "exclusions";
const exclusionTitle = (e: Exclusion) => e.title ?? e.movieTitle ?? "Untitled";
const EXCLUSION_PAGE = 20;

function ListExclusions({svc}: { svc: ArrService }) {
    const path = exclusionPath(svc);
    const {data, isLoading, error} = useArr<Exclusion[]>(svc, path);
    const [filter, setFilter] = useState("");
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [adding, setAdding] = useState(false);
    const [deleting, setDeleting] = useState<number[] | null>(null);
    const remove = useArrMutation(svc, async (ids: number[]) => {
        for (const id of ids) await sapi.arrDelete(svc, `${path}/${id}`);
    }, ids => ids.length === 1 ? "Exclusion removed" : `${ids.length} exclusions removed`);

    const shown = useMemo(() => {
        const t = filter.trim().toLowerCase();
        return (data ?? []).filter(e => !t || exclusionTitle(e).toLowerCase().includes(t))
            .sort((a, b) => exclusionTitle(a).localeCompare(exclusionTitle(b)));
    }, [data, filter]);
    const pages = Math.max(1, Math.ceil(shown.length / EXCLUSION_PAGE));
    const current = Math.min(page, pages);
    const idName = svc === "sonarr" ? "TVDB" : "TMDB";

    return (
        <SettingsCard id="list-exclusions" title="List exclusions"
                      description={`${svc === "sonarr" ? "Series" : "Movies"} your import lists never add, even when a list has them`}
                      actions={<Button size="sm" variant="flat" onPress={() => setAdding(true)} startContent={<Icon icon="mdi:plus" width="16"/>}>Add</Button>}>
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? (
                <p className="text-sm text-default-500">None yet. Titles you delete with "don't add them again" land here too.</p>
            ) : (
                <div className="flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                        <Input size="sm" className="max-w-xs" placeholder="Filter" value={filter} isClearable
                               onValueChange={v => { setFilter(v); setPage(1); }} onClear={() => setFilter("")}
                               startContent={<Icon icon="mdi:magnify" width="16" className="text-default-400"/>}/>
                        <span className="text-xs text-default-500">{data.length} in all</span>
                        <div className="flex-1"/>
                        {selected.size > 0 && (
                            <Button size="sm" color="danger" variant="flat" onPress={() => setDeleting([...selected])}
                                    startContent={<Icon icon="mdi:delete-outline" width="16"/>}>Remove {selected.size}</Button>
                        )}
                    </div>
                    <Table aria-label="List exclusions" removeWrapper selectionMode="multiple"
                           selectedKeys={new Set([...selected].map(String))}
                           onSelectionChange={keys => setSelected(new Set(keys === "all" ? shown.map(e => e.id) : [...keys].map(Number)))}>
                        <TableHeader>
                            <TableColumn>Title</TableColumn>
                            <TableColumn>{idName} id</TableColumn>
                            <TableColumn width={60}>{" "}</TableColumn>
                        </TableHeader>
                        <TableBody>
                            {shown.slice((current - 1) * EXCLUSION_PAGE, current * EXCLUSION_PAGE).map(e => (
                                <TableRow key={String(e.id)}>
                                    <TableCell>{exclusionTitle(e)}{e.movieYear ? ` (${e.movieYear})` : ""}</TableCell>
                                    <TableCell className="text-default-500">{e.tvdbId ?? e.tmdbId ?? "–"}</TableCell>
                                    <TableCell>
                                        <Button isIconOnly size="sm" variant="light" aria-label={`Remove ${exclusionTitle(e)}`} onPress={() => setDeleting([e.id])}>
                                            <Icon icon="mdi:close" width="16"/>
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    {pages > 1 && <Pagination size="sm" className="self-center" total={pages} page={current} onChange={setPage}/>}
                </div>
            )}
            {adding && <AddExclusion svc={svc} existing={data ?? []} onClose={() => setAdding(false)}/>}
            {deleting && (
                <ConfirmDelete title={deleting.length === 1 ? "Remove this exclusion?" : `Remove ${deleting.length} exclusions?`}
                               body="Your import lists may add these titles again the next time they sync."
                               pending={remove.isPending} onClose={() => setDeleting(null)}
                               onConfirm={() => remove.mutate(deleting, {onSuccess: () => { setDeleting(null); setSelected(new Set()); }})}/>
            )}
        </SettingsCard>
    );
}

function AddExclusion({svc, existing, onClose}: { svc: ArrService; existing: Exclusion[]; onClose: () => void }) {
    const [term, setTerm] = useState("");
    const debounced = useDebounce(term, 400);
    const {data: found, isFetching} = useArrLookup(svc, debounced);
    const add = useArrMutation(svc, (m: ArrLookup) => sapi.arrPost(svc, exclusionPath(svc), svc === "sonarr"
        ? {tvdbId: m.tvdbId, title: m.title}
        : {tmdbId: m.tmdbId, movieTitle: m.title, movieYear: m.year ?? 0}), m => `${m.title} won't be added from lists`);
    const excluded = (m: ArrLookup) => existing.some(e => svc === "sonarr" ? e.tvdbId === m.tvdbId : e.tmdbId === m.tmdbId);
    return (
        <Modal isOpen onClose={onClose} size="lg" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>Exclude a {svc === "sonarr" ? "series" : "movie"} from import lists</ModalHeader>
                <ModalBody>
                    <Input autoFocus placeholder={svc === "sonarr" ? "Search for a series" : "Search for a movie"} value={term} onValueChange={setTerm}
                           startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}
                           endContent={isFetching && <Spinner size="sm"/>}/>
                    <div className="flex flex-col gap-1 min-h-[12rem]">
                        {(found ?? []).filter(m => svc === "sonarr" ? m.tvdbId : m.tmdbId).slice(0, 15).map(m => {
                            const done = excluded(m);
                            return (
                                <div key={`${m.tvdbId ?? m.tmdbId}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/5">
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm truncate">{m.title}{m.year && !m.title.endsWith(`(${m.year})`) ? ` (${m.year})` : ""}</p>
                                        {m.id != null && <p className="text-xs text-default-500">Already in {svc === "sonarr" ? "Sonarr" : "Radarr"}</p>}
                                    </div>
                                    <Button size="sm" variant="flat" color={done ? "default" : "danger"} isDisabled={done || add.isPending}
                                            onPress={() => add.mutate(m)}>{done ? "Excluded" : "Exclude"}</Button>
                                </div>
                            );
                        })}
                        {debounced && !isFetching && found?.length === 0 && <p className="text-sm text-default-500 py-4 text-center">Nothing found.</p>}
                    </div>
                </ModalBody>
                <ModalFooter><Button variant="light" onPress={onClose}>Done</Button></ModalFooter>
            </ModalContent>
        </Modal>
    );
}

type TagDetail = Tag & Record<string, number[] | number | string>;
const USES: [string, string, string][] = [
    ["seriesIds", "series", "series"], ["movieIds", "movie", "movies"], ["indexerIds", "indexer", "indexers"],
    ["downloadClientIds", "download client", "download clients"], ["notificationIds", "connection", "connections"],
    ["importListIds", "import list", "import lists"], ["delayProfileIds", "delay profile", "delay profiles"],
    ["releaseProfileIds", "release profile", "release profiles"], ["autoTagIds", "auto tag", "auto tags"],
];

function uses(t?: TagDetail): string[] {
    if (!t) return [];
    return USES.flatMap(([key, one, many]) => {
        const n = Array.isArray(t[key]) ? (t[key] as number[]).length : 0;
        return n ? [`${n} ${n === 1 ? one : many}`] : [];
    });
}

/** The arrs take lowercase letters, digits and dashes. */
const tagLabel = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");
const validTag = (s: string) => /^[a-z0-9-]{1,64}$/.test(s);

function Tags({svc, tags, isLoading}: { svc: ArrService; tags: Tag[]; isLoading: boolean }) {
    const {data: details = []} = useArr<TagDetail[]>(svc, "tag/detail");
    const [label, setLabel] = useState("");
    const [renaming, setRenaming] = useState<{ tag: Tag; label: string } | null>(null);
    const [deleting, setDeleting] = useState<Tag | null>(null);
    const create = useArrMutation(svc, (l: string) => sapi.arrPost(svc, "tag", {label: l}), l => `Added ${l}`);
    const rename = useArrMutation(svc, (t: Tag) => sapi.arrPut(svc, `tag/${t.id}`, t), "Tag renamed");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `tag/${id}`), "Tag deleted");
    const detail = (id: number) => details.find(d => d.id === id);
    const next = tagLabel(label);
    return (
        <SettingsCard id="tags" title="Tags" description="Tags tie series or movies to profiles, indexers, clients and connections">
            <form className="flex gap-2 max-w-md" onSubmit={e => {
                e.preventDefault();
                if (validTag(next)) create.mutate(next, {onSuccess: () => setLabel("")});
            }}>
                <Input size="sm" aria-label="New tag" placeholder="New tag" value={label} onValueChange={setLabel}
                       isInvalid={!!label && !validTag(next)} errorMessage="Letters, digits and dashes"/>
                <Button size="sm" type="submit" variant="flat" isDisabled={!validTag(next)} isLoading={create.isPending}>Add</Button>
            </form>
            {isLoading ? <Loading/> : tags.length === 0 ? <p className="text-sm text-default-500">No tags.</p> : (
                <ul className="divide-y divide-white/[0.05]">
                    {[...tags].sort((a, b) => a.label.localeCompare(b.label, undefined, {numeric: true})).map(t => {
                        const used = uses(detail(t.id));
                        return (
                            <li key={t.id} className="flex items-center gap-3 py-2">
                                {renaming?.tag.id === t.id ? (
                                    <form className="flex gap-2 flex-1" onSubmit={e => {
                                        e.preventDefault();
                                        const l = tagLabel(renaming.label);
                                        if (validTag(l)) rename.mutate({...t, label: l}, {onSuccess: () => setRenaming(null)});
                                    }}>
                                        <Input autoFocus size="sm" aria-label={`Rename ${t.label}`} value={renaming.label} className="max-w-xs"
                                               onValueChange={v => setRenaming({tag: t, label: v})} isInvalid={!validTag(tagLabel(renaming.label))}/>
                                        <Button size="sm" type="submit" color="primary" isLoading={rename.isPending} isDisabled={!validTag(tagLabel(renaming.label))}>Save</Button>
                                        <Button size="sm" variant="light" onPress={() => setRenaming(null)}>Cancel</Button>
                                    </form>
                                ) : (
                                    <>
                                        <Chip variant="bordered" size="sm">{t.label}</Chip>
                                        <p className="text-xs text-default-500 flex-1 truncate">{used.length ? used.join(" · ") : "Not used"}</p>
                                        <Button size="sm" isIconOnly variant="light" aria-label={`Rename ${t.label}`} onPress={() => setRenaming({tag: t, label: t.label})}>
                                            <Icon icon="mdi:pencil-outline" width="16"/>
                                        </Button>
                                        <Button size="sm" isIconOnly variant="light" aria-label={`Delete ${t.label}`} onPress={() => setDeleting(t)}>
                                            <Icon icon="mdi:trash-can-outline" width="16"/>
                                        </Button>
                                    </>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {deleting && (
                <ConfirmDelete title={`Delete the tag ${deleting.label}?`} pending={remove.isPending} onClose={() => setDeleting(null)}
                               onConfirm={() => remove.mutate(deleting.id, {onSuccess: () => setDeleting(null)})}
                               body={uses(detail(deleting.id)).length
                                   ? <>It's taken off {uses(detail(deleting.id)).join(", ")}. Indexers, clients, connections and profiles that had only this tag then apply to every title.</>
                                   : "Nothing uses it."}/>
            )}
        </SettingsCard>
    );
}

/* Page ───────────────────────────────────────────────────────────────────── */

/**
 * Everything in a Sonarr or Radarr Settings menu that Playarr can change,
 * in one long page, in the arr's own order.
 */
export default function ArrSettingsPage({svc, connection, onSaved}: {
    svc: ArrService; connection?: RedactedSettings["sonarr"]; onSaved: () => void;
}) {
    const name = svc === "sonarr" ? "Sonarr" : "Radarr";
    const configured = !!connection?.url && connection.has_api_key;
    const tagsQuery = useArr<Tag[]>(svc, "tag", configured);
    const tags = tagsQuery.data ?? [];
    const tagChoices = useMemo(() => svc === "sonarr"
        ? {listSyncTag: [{value: "0", label: "No tag"}, ...(tagsQuery.data ?? []).map(t => ({value: String(t.id), label: t.label}))]}
        : undefined, [svc, tagsQuery.data]);
    const sections = [
        {id: "connection", title: "Connection"},
        ...(configured ? [
            {id: "media-management", title: "Media management"},
            {id: "root-folders", title: "Root folders"},
            {id: "naming", title: "Naming"},
            {id: "quality-profiles", title: "Quality profiles"},
            {id: "quality-sizes", title: "Quality sizes"},
            {id: "custom-formats", title: "Custom formats"},
            {id: "delay-profiles", title: "Delay profiles"},
            ...(svc === "sonarr" ? [{id: "release-profiles", title: "Release profiles"}] : []),
            {id: "indexers", title: "Indexers"},
            {id: "indexer-options", title: "Indexer options"},
            {id: "download-clients", title: "Download clients"},
            {id: "download-options", title: "Download handling"},
            {id: "import-lists", title: "Import lists"},
            {id: "list-sync", title: "List sync"},
            {id: "list-exclusions", title: "List exclusions"},
            {id: "connect", title: "Connections"},
            {id: "metadata", title: "Metadata"},
            {id: "tags", title: "Tags"},
            {id: "ui", title: "Interface"},
        ] : []),
    ];

    return (
        <SettingsPage sections={sections}>
            <SettingsCard id="connection" title="Connection" description={`Where Playarr reaches ${name}`}>
                {svc === "sonarr" ? <SonarrSettings current={connection} onSaved={onSaved}/> : <RadarrSettings current={connection} onSaved={onSaved}/>}
            </SettingsCard>
            {!configured ? (
                <p className="text-sm text-default-500">Connect {name} to see and change its settings here.</p>
            ) : (
                <>
                    <ConfigCard svc={svc} id="media-management" resource="mediamanagement" title="Media management"
                                description="Importing, file handling, permissions and the recycle bin"/>
                    <RootFolders svc={svc}/>
                    <ConfigCard svc={svc} id="naming" resource="naming" title="Naming" description="How files and folders are named when they're imported"/>
                    <QualityProfiles svc={svc}/>
                    <QualityDefinitions svc={svc}/>
                    <CustomFormats svc={svc}/>
                    <DelayProfiles svc={svc} tags={tags}/>
                    {svc === "sonarr" && <ReleaseProfiles svc={svc} tags={tags}/>}
                    <ProviderCard svc={svc} id="indexers" kind="indexer" title="Indexers" noun="Indexer" tags={tags}
                                  description="Where releases are searched for"/>
                    <ConfigCard svc={svc} id="indexer-options" resource="indexer" title="Indexer options"
                                description="Retention, size limits and how often RSS feeds are checked"/>
                    <ProviderCard svc={svc} id="download-clients" kind="downloadclient" title="Download clients" noun="Download client" tags={tags}
                                  description={`Where ${name} sends what it grabs`}/>
                    <SettingsCard id="download-options" title="Download handling" description="Finished and failed downloads">
                        <ConfigInline svc={svc} resource="downloadclient"/>
                        <RemotePathMappings svc={svc}/>
                    </SettingsCard>
                    <ProviderCard svc={svc} id="import-lists" kind="importlist" title="Import lists" noun="Import list" tags={tags}
                                  description={`Lists ${name} adds ${svc === "sonarr" ? "series" : "movies"} from automatically`}/>
                    <ConfigCard svc={svc} id="list-sync" resource="importlist" title="List sync"
                                description="What happens to titles that drop off your lists" choices={tagChoices}/>
                    <ListExclusions svc={svc}/>
                    <ProviderCard svc={svc} id="connect" kind="notification" title="Connections" noun="Connection" tags={tags}
                                  description="Notifications and scripts run on grabs, imports, upgrades and more"/>
                    <ProviderCard svc={svc} id="metadata" kind="metadata" title="Metadata" noun="Metadata" tags={tags}
                                  description="Metadata files written for media centers like Kodi"/>
                    <Tags svc={svc} tags={tags} isLoading={tagsQuery.isLoading}/>
                    <ConfigCard svc={svc} id="ui" resource="ui" title="Interface" description={`${name}'s own calendar, date and theme settings`}/>
                </>
            )}
        </SettingsPage>
    );
}

/** A `config/*` editor without its own card, for sharing a card. */
function ConfigInline({svc, resource}: { svc: ArrService; resource: string }) {
    const {data, isLoading, error} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset, commit} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), "Download handling saved");
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={errorText(error)}/>;
    return (
        <div className="flex flex-col gap-4">
            <SettingsList>
                {configFields(svc, data).map(f => <SettingControl key={f.key} field={f} value={draft?.[f.key]} onChange={v => set(f.key, v)}/>)}
            </SettingsList>
            <div className="flex justify-end gap-2"><SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft, {onSuccess: () => commit(draft)})} onReset={reset}/></div>
        </div>
    );
}
