import {useEffect, useMemo, useState} from "react";
import {
    Button,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Progress,
    Select,
    SelectItem,
    Spinner,
    Switch,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {useLibraries} from "../../hooks/usePlex.ts";
import {usePlexActivities, useServerMaintenance} from "../../hooks/useArr.ts";
import {libraryAdminApi, type LibraryType, type ServerFolder} from "../../lib/smart.ts";
import {Loading, Problem, SettingControl, SettingsCard, SettingsList, plexSettingField, plexSettingValue} from "./SettingsKit.tsx";

const TYPES: { key: LibraryType; label: string; icon: string }[] = [
    {key: "movie", label: "Movies", icon: "mdi:movie-open"},
    {key: "show", label: "TV shows", icon: "mdi:television-classic"},
    {key: "artist", label: "Music", icon: "mdi:music"},
    {key: "photo", label: "Photos", icon: "mdi:image-multiple"},
];
const typeOf = (t?: string) => TYPES.find(x => x.key === t) ?? {key: t as LibraryType, label: t ?? "Library", icon: "mdi:folder-play"};
const errText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Folders on the Plex server, one level at a time, with a typed path as a way out. */
function FolderPicker({onPick, onCancel}: { onPick: (path: string) => void; onCancel: () => void }) {
    const [trail, setTrail] = useState<ServerFolder[]>([]);
    const [typed, setTyped] = useState("");
    const current = trail[trail.length - 1];
    const {data: folders, isLoading, isError, error} = useQuery({
        queryKey: ["plex", "browse", current?.key ?? ""],
        queryFn: () => libraryAdminApi.browse(current?.key),
        staleTime: 60_000,
    });

    return (
        <div className="rounded-large ring-1 ring-white/10 bg-content2/40 overflow-hidden">
            <div className="flex items-center gap-1 px-3 py-2 border-b border-white/5 text-sm min-w-0">
                <Button isIconOnly size="sm" variant="light" aria-label="Up one folder" isDisabled={!trail.length}
                        onPress={() => setTrail(t => t.slice(0, -1))}>
                    <Icon icon="mdi:arrow-up" width="18"/>
                </Button>
                <span className="truncate font-mono text-xs text-default-500">{current?.path ?? "Plex server"}</span>
            </div>
            <div className="max-h-64 overflow-y-auto py-1" role="list">
                {isLoading ? <div className="flex justify-center py-6"><Spinner size="sm"/></div>
                    : isError ? <p className="px-4 py-3 text-sm text-danger">{errText(error)}</p>
                        : !folders?.length ? <p className="px-4 py-3 text-sm text-default-500">No folders in here.</p>
                            : folders.map(f => (
                                <button key={f.key} type="button" role="listitem" onClick={() => setTrail(t => [...t, f])}
                                        className="w-full flex items-center gap-3 px-4 py-2 text-left text-sm hover:bg-white/5 focus-visible:bg-white/5 focus-visible:outline-none">
                                    <Icon icon="mdi:folder-outline" width="18" className="text-default-400 shrink-0"/>
                                    <span className="flex-1 truncate">{f.title || f.path}</span>
                                    <Icon icon="mdi:chevron-right" width="18" className="text-default-400"/>
                                </button>
                            ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-t border-white/5">
                <Input size="sm" aria-label="Folder path" placeholder="Or type a path on the Plex server" className="flex-1 min-w-48"
                       value={typed} onValueChange={setTyped}/>
                <Button size="sm" variant="light" onPress={onCancel}>Cancel</Button>
                <Button size="sm" color="primary" isDisabled={!typed.trim() && !current}
                        onPress={() => onPick(typed.trim() || current!.path)}>
                    {typed.trim() ? "Add path" : "Add this folder"}
                </Button>
            </div>
        </div>
    );
}

/** Add a library, or change one: type, name, language, folders, agent and Plex's options. */
function LibraryEditor({id, onClose}: { id?: string; onClose: () => void }) {
    const qc = useQueryClient();
    const editing = !!id;
    const details = useQuery({queryKey: ["plex", "library-admin", id], queryFn: () => libraryAdminApi.details(id!), enabled: editing});

    const [type, setType] = useState<LibraryType>("movie");
    const [name, setName] = useState("");
    const [language, setLanguage] = useState("en-US");
    const [agent, setAgent] = useState<string | undefined>();
    const [scanner, setScanner] = useState<string | undefined>();
    const [locations, setLocations] = useState<string[]>([]);
    const [picking, setPicking] = useState(false);
    const [settings, setSettings] = useState<Record<string, unknown>>({});
    const [showAdvanced, setShowAdvanced] = useState(false);

    useEffect(() => {
        const d = details.data;
        if (!d) return;
        setType(d.type);
        setName(d.name);
        setLanguage(d.language);
        setAgent(d.agent);
        setScanner(d.scanner);
        setLocations(d.locations);
    }, [details.data]);

    const options = useQuery({
        queryKey: ["plex", "library-options", type, agent ?? ""],
        queryFn: () => libraryAdminApi.options(type, agent),
        enabled: !editing || !!details.data,
        staleTime: 300_000,
    });
    // Settings come from the library itself when editing, from the agent's defaults when adding.
    const available = editing && (!agent || agent === details.data?.agent) ? details.data?.settings : options.data?.settings;
    const baseline = useMemo(() => Object.fromEntries((available ?? []).map(s => [s.id, plexSettingValue(s)])), [available]);
    const changedSettings = Object.fromEntries(Object.entries(settings).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(baseline[k])));

    const save = useMutation({
        mutationFn: () => {
            const body = {name: name.trim(), language, agent, locations, settings: changedSettings};
            return editing ? libraryAdminApi.edit(id!, body) : libraryAdminApi.create({...body, type, scanner});
        },
        onSuccess: () => {
            qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(editing ? `Saved ${name.trim()}` : `Added ${name.trim()}. Plex is scanning its folders.`);
            onClose();
        },
        onError: (e) => toast.error(`Could not save the library: ${errText(e)}`),
    });

    const loading = editing && details.isLoading;
    const shown = (available ?? []).filter(s => showAdvanced || !s.advanced);

    return (
        <Modal isOpen onClose={onClose} size="3xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    <span>{editing ? `Edit ${details.data?.name ?? "library"}` : "Add a library"}</span>
                    <span className="text-sm font-normal text-default-500">Folders are on the Plex server, which may not be this machine.</span>
                </ModalHeader>
                <ModalBody className="gap-6">
                    {loading ? <Loading/> : details.isError ? <Problem text={errText(details.error)}/> : (
                        <>
                            {!editing && (
                                <div role="radiogroup" aria-label="Library type" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {TYPES.map(t => (
                                        <button key={t.key} type="button" role="radio" aria-checked={type === t.key}
                                                onClick={() => {
                                                    setType(t.key);
                                                    setAgent(undefined);
                                                    setScanner(undefined);
                                                    setSettings({});
                                                }}
                                                className={`flex flex-col items-center gap-1.5 rounded-large py-4 ring-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                                                    type === t.key ? "ring-primary bg-primary/10 text-primary" : "ring-white/10 hover:bg-white/5 text-default-600"}`}>
                                            <Icon icon={t.icon} width="26"/>
                                            <span className="text-sm font-semibold">{t.label}</span>
                                        </button>
                                    ))}
                                </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <Input label="Name" labelPlacement="outside" placeholder={typeOf(type).label} isRequired maxLength={120}
                                       value={name} onValueChange={setName} autoFocus={!editing}/>
                                <Select label="Metadata language" labelPlacement="outside" selectedKeys={[language]}
                                        onSelectionChange={k => setLanguage(String([...k][0] ?? language))}>
                                    {[...(options.data?.languages ?? []), ...(options.data?.languages.some(l => l.value === language) ? [] : [{value: language, label: language}])]
                                        .map(l => <SelectItem key={l.value}>{l.label}</SelectItem>)}
                                </Select>
                            </div>

                            <section className="flex flex-col gap-2">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-sm font-medium">Folders</h3>
                                    {!picking && (
                                        <Button size="sm" variant="flat" startContent={<Icon icon="mdi:folder-plus-outline" width="16"/>} onPress={() => setPicking(true)}>
                                            Add folder
                                        </Button>
                                    )}
                                </div>
                                {locations.length === 0 && !picking && (
                                    <p className="text-sm text-default-500">Add at least one folder for Plex to scan.</p>
                                )}
                                {locations.map(path => (
                                    <div key={path} className="flex items-center gap-3 rounded-medium bg-content2/50 px-3 py-2">
                                        <Icon icon="mdi:folder" width="18" className="text-primary shrink-0"/>
                                        <span className="flex-1 truncate font-mono text-xs">{path}</span>
                                        <Button isIconOnly size="sm" variant="light" aria-label={`Remove ${path}`}
                                                onPress={() => setLocations(ls => ls.filter(l => l !== path))}>
                                            <Icon icon="mdi:close" width="16"/>
                                        </Button>
                                    </div>
                                ))}
                                {picking && (
                                    <FolderPicker onCancel={() => setPicking(false)} onPick={path => {
                                        setLocations(ls => ls.includes(path) ? ls : [...ls, path]);
                                        setPicking(false);
                                    }}/>
                                )}
                            </section>

                            <section className="flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-4">
                                    <h3 className="text-sm font-medium">Options</h3>
                                    <Switch size="sm" isSelected={showAdvanced} onValueChange={setShowAdvanced}>
                                        <span className="text-xs text-default-500">Show advanced</span>
                                    </Switch>
                                </div>
                                <SettingsList>
                                    <SettingControl field={{key: "agent", label: "Agent", help: "Where Plex gets titles, artwork and details", kind: "select", options: options.data?.agents ?? []}}
                                                    value={agent ?? options.data?.defaultAgent ?? ""}
                                                    onChange={v => {
                                                        setAgent(String(v));
                                                        setSettings({});
                                                    }}/>
                                    {!editing && (
                                        <SettingControl field={{key: "scanner", label: "Scanner", help: "How Plex reads the folders", kind: "select", options: options.data?.scanners ?? []}}
                                                        value={scanner ?? options.data?.defaultScanner ?? ""} onChange={v => setScanner(String(v))}/>
                                    )}
                                    {options.isLoading && <div className="py-4"><Spinner size="sm"/></div>}
                                    {shown.map(s => (
                                        <SettingControl key={s.id} field={plexSettingField(s)}
                                                        value={s.id in settings ? settings[s.id] : baseline[s.id]}
                                                        onChange={v => setSettings(d => ({...d, [s.id]: v}))}/>
                                    ))}
                                </SettingsList>
                            </section>
                        </>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isLoading={save.isPending} isDisabled={!name.trim() || locations.length === 0 || loading}
                            onPress={() => save.mutate()}>
                        {editing ? "Save" : "Add library"}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** Every library on the Plex server, with add, edit and delete. */
/** Server-wide clean-up jobs, and what Plex is busy with right now. */
function MaintenanceCard() {
    const {cleanBundles, optimize} = useServerMaintenance();
    const {data: activities, isError, error} = usePlexActivities();
    const actions = [
        {
            key: "bundles", icon: "mdi:broom", title: "Clean bundles",
            text: "Delete artwork and metadata that no item in any library uses any more.",
            run: cleanBundles,
        },
        {
            key: "optimize", icon: "mdi:database-cog-outline", title: "Optimize database",
            text: "Compact and reindex the Plex database. Plex may answer slowly until it finishes.",
            run: optimize,
        },
    ] as const;
    return (
        <SettingsCard id="maintenance" title="Maintenance" description="Keep the Plex server tidy and fast">
            <ul className="divide-y divide-white/5 -my-2">
                {actions.map(a => (
                    <li key={a.key} className="flex items-center gap-4 py-3">
                        <span className="w-10 h-10 rounded-xl bg-default-100 text-default-600 flex items-center justify-center shrink-0">
                            <Icon icon={a.icon} width="22"/>
                        </span>
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium">{a.title}</p>
                            <p className="text-xs text-default-500">{a.text}</p>
                        </div>
                        <Button size="sm" variant="flat" isLoading={a.run.isPending} onPress={() => a.run.mutate()}>Run</Button>
                    </li>
                ))}
            </ul>
            <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-default-400 mb-2">Running now</p>
                {isError ? <Problem text={errText(error)}/> : !activities?.length ? (
                    <p className="text-sm text-default-500">Plex is idle.</p>
                ) : (
                    <ul className="flex flex-col gap-3">
                        {activities.map(a => (
                            <li key={a.uuid} className="flex flex-col gap-1.5">
                                <div className="flex items-baseline justify-between gap-3 text-sm">
                                    <span className="font-medium truncate">{a.title}</span>
                                    <span className="text-xs text-default-500 tabular-nums shrink-0">{a.progress >= 0 ? `${a.progress}%` : ""}</span>
                                </div>
                                {a.subtitle && <p className="text-xs text-default-500 truncate -mt-1">{a.subtitle}</p>}
                                <Progress size="sm" color="primary" aria-label={a.title}
                                          isIndeterminate={a.progress < 0} value={Math.max(0, a.progress)}/>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </SettingsCard>
    );
}

export default function LibrariesPage() {
    const qc = useQueryClient();
    const {data: libraries, isLoading, isError, error} = useLibraries();
    const [editing, setEditing] = useState<string | "new" | null>(null);
    const [deleting, setDeleting] = useState<{ key: string; title: string } | null>(null);
    const [confirm, setConfirm] = useState("");
    const remove = useMutation({
        mutationFn: (key: string) => libraryAdminApi.remove(key),
        onSuccess: () => {
            qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(`Deleted ${deleting?.title}`);
            setDeleting(null);
        },
        onError: (e) => toast.error(`Could not delete the library: ${errText(e)}`),
    });

    type WithLocations = { Location?: { path: string }[] };
    return (
        <div className="flex flex-col gap-5">
            <SettingsCard id="libraries" title="Libraries" description="What Plex scans, and how it fills in details"
                          actions={<Button size="sm" color="primary" startContent={<Icon icon="mdi:plus" width="16"/>} onPress={() => setEditing("new")}>Add library</Button>}>
                {isLoading ? <Loading/> : isError ? <Problem text={errText(error)}/> : !libraries?.length ? (
                    <p className="text-sm text-default-500">No libraries yet. Add one to start filling Plex.</p>
                ) : (
                    <ul className="divide-y divide-white/5 -my-2">
                        {libraries.map(l => {
                            const t = typeOf(l.type);
                            const folders = ((l as unknown as WithLocations).Location ?? []).map(x => x.path);
                            return (
                                <li key={l.key} className="flex items-center gap-4 py-3">
                                    <span className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                        <Icon icon={t.icon} width="22"/>
                                    </span>
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-medium truncate">{l.title}</p>
                                        <p className="text-xs text-default-500 truncate">
                                            {t.label}{folders.length ? ` · ${folders.join(", ")}` : ""}
                                        </p>
                                    </div>
                                    <Button size="sm" variant="flat" onPress={() => setEditing(l.key)}>Edit</Button>
                                    <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${l.title}`}
                                            onPress={() => {
                                                setConfirm("");
                                                setDeleting({key: l.key, title: l.title});
                                            }}>
                                        <Icon icon="mdi:trash-can-outline" width="18"/>
                                    </Button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </SettingsCard>

            <MaintenanceCard/>

            {editing && <LibraryEditor id={editing === "new" ? undefined : editing} onClose={() => setEditing(null)}/>}

            <Modal isOpen={!!deleting} onClose={() => setDeleting(null)} size="md" backdrop="blur">
                <ModalContent>
                    <ModalHeader>Delete {deleting?.title}?</ModalHeader>
                    <ModalBody className="gap-3">
                        <p className="text-sm text-default-500">
                            Plex forgets this library: its watch history, collections, playlist entries and edited details.
                            The files in its folders stay on disk. This can't be undone.
                        </p>
                        <Input size="sm" label={`Type ${deleting?.title} to confirm`} labelPlacement="outside" value={confirm} onValueChange={setConfirm}/>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setDeleting(null)}>Cancel</Button>
                        <Button color="danger" isLoading={remove.isPending} isDisabled={confirm.trim() !== deleting?.title}
                                onPress={() => deleting && remove.mutate(deleting.key)}>
                            Delete library
                        </Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}
