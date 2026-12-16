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
    Select,
    SelectItem,
    Switch,
    Table,
    TableBody,
    TableCell,
    TableColumn,
    TableHeader,
    TableRow,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type ReactNode, useEffect, useMemo, useState} from "react";
import {toast} from "sonner";
import {serverSettingsApi as sapi, type ArrField, type ArrProvider, type ArrService} from "../../lib/serverSettings.ts";
import type {RedactedSettings} from "../../lib/types.ts";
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
    fileDate: opts([["none", "None"], ["localAirDate", "Local air date"], ["utcAirDate", "UTC air date"]]),
    colonReplacementFormat: opts([[0, "Delete"], [1, "Replace with dash"], [2, "Replace with space dash"], [3, "Replace with space dash space"], [4, "Smart replace"]]),
};
const RADARR_CHOICES: Record<string, { value: string; label: string }[]> = {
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
};

const UNITS: Record<string, string> = {
    recycleBinCleanupDays: "days", minimumFreeSpaceWhenImporting: "MB", retention: "days", minimumAge: "minutes", maximumSize: "MB",
    rssSyncInterval: "minutes", checkForFinishedDownloadInterval: "minutes", usenetDelay: "minutes", torrentDelay: "minutes",
    availabilityDelay: "days", maximumSingleEpisodeAge: "days",
};

/** Long text settings that read better as their own full-width row. */
const WIDE = /Format$/;

function configFields(svc: ArrService, obj: Json, skip: string[] = []): Field[] {
    const choices = {...CHOICES, ...(svc === "sonarr" ? SONARR_CHOICES : RADARR_CHOICES)};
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
function ConfigCard({svc, id, resource, title, description, skip}: {
    svc: ArrService; id: string; resource: string; title: string; description?: string; skip?: string[];
}) {
    const {data, isLoading, error} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), `${title} saved`);
    const fields = useMemo(() => (data ? configFields(svc, data, skip) : []), [svc, data, skip]);
    return (
        <SettingsCard id={id} title={title} description={description}
                      actions={data && <SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft)} onReset={reset}/>}>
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
                            <Input label="Must contain" description="Comma-separated; a release needs at least one" size="sm"
                                   value={terms(editing.required).join(", ")}
                                   onValueChange={v => setEditing({...editing, required: v.split(",").map(s => s.trim()).filter(Boolean)})}/>
                            <Input label="Must not contain" description="Comma-separated; a release with any of these is rejected" size="sm"
                                   value={terms(editing.ignored).join(", ")}
                                   onValueChange={v => setEditing({...editing, ignored: v.split(",").map(s => s.trim()).filter(Boolean)})}/>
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

type CustomFormat = { id: number; name: string; specifications?: unknown[]; includeCustomFormatWhenRenaming?: boolean };

function CustomFormats({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<CustomFormat[]>(svc, "customformat");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `customformat/${id}`), "Custom format deleted");
    return (
        <SettingsCard id="custom-formats" title="Custom formats"
                      description="Release traits that quality profiles score. Create and edit their conditions in the arr itself.">
            {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <p className="text-sm text-default-500">None yet.</p> : (
                <div className="flex flex-wrap gap-2">
                    {data.map(f => (
                        <Chip key={f.id} variant="flat" onClose={() => remove.mutate(f.id)}>
                            {f.name} <span className="text-default-500">· {f.specifications?.length ?? 0} conditions</span>
                        </Chip>
                    ))}
                </div>
            )}
        </SettingsCard>
    );
}

function Tags({tags, isLoading}: { tags: Tag[]; isLoading: boolean }) {
    return (
        <SettingsCard id="tags" title="Tags" description="Tags tie series or movies to profiles, indexers, clients and connections">
            {isLoading ? <Loading/> : tags.length === 0 ? <p className="text-sm text-default-500">No tags.</p> : (
                <div className="flex flex-wrap gap-2">{tags.map(t => <Chip key={t.id} variant="bordered">{t.label}</Chip>)}</div>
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
                    <ProviderCard svc={svc} id="connect" kind="notification" title="Connections" noun="Connection" tags={tags}
                                  description="Notifications and scripts run on grabs, imports, upgrades and more"/>
                    <ProviderCard svc={svc} id="metadata" kind="metadata" title="Metadata" noun="Metadata" tags={tags}
                                  description="Metadata files written for media centers like Kodi"/>
                    <Tags tags={tags} isLoading={tagsQuery.isLoading}/>
                    <ConfigCard svc={svc} id="ui" resource="ui" title="Interface" description={`${name}'s own calendar, date and theme settings`}/>
                </>
            )}
        </SettingsPage>
    );
}

/** A `config/*` editor without its own card, for sharing a card. */
function ConfigInline({svc, resource}: { svc: ArrService; resource: string }) {
    const {data, isLoading, error} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), "Download handling saved");
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={errorText(error)}/>;
    return (
        <div className="flex flex-col gap-4">
            <SettingsList>
                {configFields(svc, data).map(f => <SettingControl key={f.key} field={f} value={draft?.[f.key]} onChange={v => set(f.key, v)}/>)}
            </SettingsList>
            <div className="flex justify-end gap-2"><SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft)} onReset={reset}/></div>
        </div>
    );
}
