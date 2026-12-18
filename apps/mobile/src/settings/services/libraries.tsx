// Settings › Libraries, as the web's LibrariesPage: every library on the
// Plex server with add, edit and delete (folders picked on the Plex server),
// each library's recommendation rows, and server maintenance.
import {useEffect, useMemo, useState} from "react";
import {ActivityIndicator, Pressable, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {libraryAdminApi, type LibraryType, type ManagedHub, type PlexActivity, plexApi, type ServerFolder, useLibraries} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, toast} from "@playarr/ui-native";
import {Bar, Line} from "../../server/ui";
import {
    ask, Editor, EditorField, errorText, Group, Loading, Note, plexSettingField, plexSettingValue, Problem, Screen, SelectRow, SettingRow,
    Toggle, ToggleRow,
} from "./kit";

const TYPES: { key: LibraryType; label: string; icon: string }[] = [
    {key: "movie", label: "Movies", icon: "mdi:movie-open"},
    {key: "show", label: "TV shows", icon: "mdi:television-classic"},
];
const typeOf = (t?: string) => TYPES.find(x => x.key === t) ?? {key: t as LibraryType, label: t ?? "Library", icon: "mdi:folder-play"};

/* Folder picker ──────────────────────────────────────────────────────────── */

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
        <View className="mx-4 rounded-large border border-divider bg-content1 overflow-hidden">
            <View className="flex-row items-center gap-1 px-2 py-1 border-b border-divider">
                <Button size="sm" variant="light" pill icon="mdi:arrow-up" accessibilityLabel="Up one folder" isDisabled={!trail.length}
                        onPress={() => setTrail(t => t.slice(0, -1))}/>
                <Text className="flex-1 text-default-500 text-xs font-mono" numberOfLines={1}>{current?.path ?? "Plex server"}</Text>
            </View>
            <View>
                {isLoading ? <ActivityIndicator className="py-6" color={colors.primary.DEFAULT}/>
                    : isError ? <Text className="px-4 py-3 text-danger text-sm">{errorText(error)}</Text>
                        : !folders?.length ? <Text className="px-4 py-3 text-default-500 text-sm">No folders in here.</Text>
                            : folders.map(f => (
                                <Pressable key={f.key} onPress={() => setTrail(t => [...t, f])} accessibilityRole="button"
                                           className="flex-row items-center gap-3 px-4 py-3 border-b border-divider">
                                    <Icon icon="mdi:folder-outline" size={18} color={colors.default[400]}/>
                                    <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>{f.title || f.path}</Text>
                                    <Icon icon="mdi:chevron-right" size={18} color={colors.default[400]}/>
                                </Pressable>
                            ))}
            </View>
            <View className="p-3 gap-2 border-t border-divider">
                <Input value={typed} onChangeText={setTyped} placeholder="Or type a path on the Plex server" autoCapitalize="none" autoCorrect={false}/>
                <View className="flex-row justify-end gap-2">
                    <Button size="sm" variant="light" onPress={onCancel}>Cancel</Button>
                    <Button size="sm" color="primary" isDisabled={!typed.trim() && !current} onPress={() => onPick(typed.trim() || current!.path)}>
                        {typed.trim() ? "Add path" : "Add this folder"}
                    </Button>
                </View>
            </View>
        </View>
    );
}

/* Editor ─────────────────────────────────────────────────────────────────── */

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
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(editing ? `Saved ${name.trim()}` : `Added ${name.trim()}. Plex is scanning its folders.`);
            onClose();
        },
        onError: e => toast.error(`Could not save the library: ${errorText(e)}`),
    });

    const loading = editing && details.isLoading;
    const shown = (available ?? []).filter(s => showAdvanced || !s.advanced);
    const languages = [...(options.data?.languages ?? []), ...(options.data?.languages.some(l => l.value === language) ? [] : [{value: language, label: language}])];

    return (
        <Editor isOpen onClose={onClose} title={editing ? `Edit ${details.data?.name ?? "library"}` : "Add a library"}
                subtitle="Folders are on the Plex server, which may not be this phone"
                action={<Button size="sm" color="primary" isLoading={save.isPending} isDisabled={!name.trim() || locations.length === 0 || loading}
                                onPress={() => save.mutate()}>{editing ? "Save" : "Add"}</Button>}>
            {loading ? <Loading/> : details.isError ? <Problem text={errorText(details.error)}/> : (
                <>
                    {!editing ? (
                        <View className="flex-row gap-2 px-4" accessibilityRole="radiogroup" accessibilityLabel="Library type">
                            {TYPES.map(t => {
                                const on = type === t.key;
                                return (
                                    <Pressable key={t.key} accessibilityRole="radio" accessibilityState={{checked: on}}
                                               onPress={() => {
                                                   setType(t.key);
                                                   setAgent(undefined);
                                                   setScanner(undefined);
                                                   setSettings({});
                                               }}
                                               className={`flex-1 items-center gap-1.5 rounded-large py-4 border ${on ? "border-primary bg-primary/10" : "border-divider bg-content1"}`}>
                                        <Icon icon={t.icon} size={26} color={on ? colors.primary.DEFAULT : colors.default[600]}/>
                                        <Text className={`text-sm font-semibold ${on ? "text-primary" : "text-default-600"}`}>{t.label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    ) : null}

                    <EditorField>
                        <Input label="Name" value={name} onChangeText={setName} placeholder={typeOf(type).label} maxLength={120}/>
                    </EditorField>
                    <Group title="Language">
                        <SelectRow title="Metadata language" options={languages} value={language} onChange={setLanguage}/>
                    </Group>

                    <Group title="Folders" right={!picking ? <Button size="sm" variant="light" color="primary" icon="mdi:folder-plus-outline"
                                                                     onPress={() => setPicking(true)}>Add folder</Button> : undefined}>
                        {locations.length === 0 && !picking ? <Note>Add at least one folder for Plex to scan.</Note> : null}
                        {locations.map(path => (
                            <View key={path} className="flex-row items-center gap-3 pl-4 pr-2 py-2">
                                <Icon icon="mdi:folder" size={18} color={colors.primary.DEFAULT}/>
                                <Text className="flex-1 text-foreground text-xs font-mono" numberOfLines={2}>{path}</Text>
                                <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel={`Remove ${path}`}
                                        onPress={() => setLocations(ls => ls.filter(l => l !== path))}/>
                            </View>
                        ))}
                    </Group>
                    {picking ? (
                        <FolderPicker onCancel={() => setPicking(false)} onPick={path => {
                            setLocations(ls => ls.includes(path) ? ls : [...ls, path]);
                            setPicking(false);
                        }}/>
                    ) : null}

                    <Group title="Options">
                        <ToggleRow title="Show advanced" value={showAdvanced} onChange={setShowAdvanced}/>
                        <SelectRow title="Agent" help="Where Plex gets titles, artwork and details" options={options.data?.agents ?? []}
                                   value={agent ?? options.data?.defaultAgent ?? ""}
                                   onChange={v => {
                                       setAgent(v);
                                       setSettings({});
                                   }}/>
                        {!editing ? (
                            <SelectRow title="Scanner" help="How Plex reads the folders" options={options.data?.scanners ?? []}
                                       value={scanner ?? options.data?.defaultScanner ?? ""} onChange={setScanner}/>
                        ) : null}
                        {options.isLoading ? <Loading/> : null}
                        {shown.map(s => (
                            <SettingRow key={s.id} field={plexSettingField(s)} value={s.id in settings ? settings[s.id] : baseline[s.id]}
                                        onChange={v => setSettings(d => ({...d, [s.id]: v}))}/>
                        ))}
                    </Group>
                </>
            )}
        </Editor>
    );
}

/* Recommendations ────────────────────────────────────────────────────────── */

const PLACES = [
    {key: "recommended", label: "Library", hint: "On the library's Recommended tab"},
    {key: "own_home", label: "Your Home", hint: "On your Home in Plex apps"},
    {key: "shared_home", label: "Friends' Home", hint: "On Home for people you share the server with"},
] as const;

/**
 * Plex's recommendation rows for one library: their order (moved up and
 * down here, dragged on the web), and where each one shows.
 */
function Recommendations() {
    const qc = useQueryClient();
    const {data: libraries = []} = useLibraries();
    const [library, setLibrary] = useState<string | null>(null);
    const current = library ?? libraries[0]?.key ?? null;
    const queryKey = ["plex", "library-hubs", current];
    const {data: hubs, isLoading, isError, error} = useQuery({
        queryKey, queryFn: () => libraryAdminApi.hubs(current!), enabled: !!current, retry: false,
    });
    const update = useMutation({
        mutationFn: (hub: ManagedHub) => libraryAdminApi.updateHub(current!, hub.identifier, hub),
        onMutate: hub => qc.setQueryData<ManagedHub[]>(queryKey, old => old?.map(h => h.identifier === hub.identifier ? hub : h)),
        onError: e => toast.error(`Could not change the row: ${errorText(e)}`),
        onSettled: () => void qc.invalidateQueries({queryKey}),
    });
    const move = useMutation({
        mutationFn: ({hub, after}: { hub: string; after: string | null; order: string[] }) => libraryAdminApi.moveHub(current!, hub, after),
        onMutate: ({order}) => qc.setQueryData<ManagedHub[]>(queryKey, old => old && order.map(id => old.find(h => h.identifier === id)!).filter(Boolean)),
        onError: e => toast.error(`Could not move the row: ${errorText(e)}`),
        onSettled: () => void qc.invalidateQueries({queryKey}),
    });
    /** Send only the row that moved: place it after its new neighbour. */
    const shift = (index: number, by: -1 | 1) => {
        const order = (hubs ?? []).map(h => h.identifier);
        const to = index + by;
        if (to < 0 || to >= order.length) return;
        const [id] = order.splice(index, 1);
        order.splice(to, 0, id);
        move.mutate({hub: id, after: to > 0 ? order[to - 1] : null, order});
    };

    return (
        <Group title="Library recommendations">
            <SelectRow title="Library" help="The rows Plex apps show for it, in order, and where each one appears"
                       options={libraries.map(l => ({value: l.key, label: l.title}))} value={current ?? ""} onChange={setLibrary}/>
            {!current ? <Note>No libraries yet.</Note>
                : isLoading ? <Loading/>
                    : isError ? <Problem text={`Couldn't read the library's rows: ${errorText(error)}`}/>
                        : !hubs?.length ? <Note>Plex lists no recommendation rows for this library.</Note>
                            : hubs.map((hub, i) => (
                                <View key={hub.identifier} className="px-4 py-3 gap-2">
                                    <View className="flex-row items-center gap-1">
                                        <Text className="flex-1 text-foreground text-sm font-medium" numberOfLines={2}>{hub.title}</Text>
                                        <Button size="sm" variant="light" pill icon="mdi:arrow-up" accessibilityLabel={`Move ${hub.title} up`}
                                                isDisabled={i === 0 || move.isPending} onPress={() => shift(i, -1)}/>
                                        <Button size="sm" variant="light" pill icon="mdi:arrow-down" accessibilityLabel={`Move ${hub.title} down`}
                                                isDisabled={i === hubs.length - 1 || move.isPending} onPress={() => shift(i, 1)}/>
                                    </View>
                                    <View className="flex-row justify-between">
                                        {PLACES.map(p => (
                                            <View key={p.key} className="items-center gap-1 flex-1">
                                                <Toggle value={hub[p.key]} label={`${hub.title}: ${p.hint}`} onChange={on => update.mutate({...hub, [p.key]: on})}/>
                                                <Text className="text-default-500 text-[11px]">{p.label}</Text>
                                            </View>
                                        ))}
                                    </View>
                                </View>
                            ))}
        </Group>
    );
}

/* Maintenance ────────────────────────────────────────────────────────────── */

/** Server-wide clean-up jobs, and what Plex is busy with right now. */
function Maintenance() {
    const qc = useQueryClient();
    const activities = useQuery({
        queryKey: ["plex", "activities"], queryFn: plexApi.activities, retry: false,
        refetchInterval: q => (q.state.data?.length ? 2000 : 10_000),
    });
    const done = () => void qc.invalidateQueries({queryKey: ["plex", "activities"]});
    const cleanBundles = useMutation({
        mutationFn: plexApi.cleanBundles,
        onSuccess: () => {
            toast.success("Cleaning bundles");
            done();
        },
        onError: e => toast.error(`Could not clean bundles: ${errorText(e)}`),
    });
    const optimize = useMutation({
        mutationFn: plexApi.optimizeDatabase,
        onSuccess: () => {
            toast.success("Optimizing the Plex database");
            done();
        },
        onError: e => toast.error(`Could not optimize the database: ${errorText(e)}`),
    });
    const cancel = useMutation({
        mutationFn: (a: PlexActivity) => plexApi.cancelActivity(a.uuid),
        onSuccess: (_, a) => {
            toast.success(`Cancelled ${a.title}`);
            done();
        },
        onError: e => toast.error(errorText(e)),
    });
    return (
        <>
            <Group title="Maintenance">
                <Line title="Clean bundles" detail="Delete artwork and metadata that no item in any library uses any more."
                      right={<Button size="sm" variant="flat" isLoading={cleanBundles.isPending}
                                     onPress={() => ask("Clean bundles?", "Plex deletes artwork and data no item uses any more.", "Clean",
                                         () => cleanBundles.mutate())}>Run</Button>}/>
                <Line title="Optimize database" detail="Compact and reindex the Plex database. Plex may answer slowly until it finishes."
                      right={<Button size="sm" variant="flat" isLoading={optimize.isPending} onPress={() => optimize.mutate()}>Run</Button>}/>
            </Group>
            <Group title="Running now">
                {activities.isLoading ? <Loading/> : activities.isError ? <Problem text={errorText(activities.error)}/>
                    : !activities.data?.length ? <Note>Plex is idle.</Note>
                        : activities.data.map(a => (
                            <Line key={a.uuid} title={a.title} detail={a.subtitle}
                                  right={a.cancellable ? <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel={`Cancel ${a.title}`}
                                                                 isLoading={cancel.isPending && cancel.variables?.uuid === a.uuid}
                                                                 onPress={() => cancel.mutate(a)}/> : undefined}>
                                {a.progress >= 0 ? <Bar value={a.progress}/> : null}
                            </Line>
                        ))}
            </Group>
        </>
    );
}

/* Page ───────────────────────────────────────────────────────────────────── */

type WithLocations = { Location?: { path: string }[] };

export function LibrariesSection() {
    const qc = useQueryClient();
    const {data: libraries, isLoading, isError, error, refetch, isRefetching} = useLibraries();
    const [editing, setEditing] = useState<string | "new" | null>(null);
    const remove = useMutation({
        mutationFn: (l: { key: string; title: string }) => libraryAdminApi.remove(l.key),
        onSuccess: (_, l) => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(`Deleted ${l.title}`);
        },
        onError: e => toast.error(`Could not delete the library: ${errorText(e)}`),
    });
    const confirmDelete = (l: { key: string; title: string }) => ask(`Delete ${l.title}?`,
        "Plex forgets this library: its watch history, collections, playlist entries and edited details. The files in its folders stay on disk. This can't be undone.",
        "Delete library", () => remove.mutate(l));

    return (
        <Screen refreshing={isRefetching} onRefresh={() => {
            void refetch();
            void qc.invalidateQueries({queryKey: ["plex", "library-hubs"]});
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        }}>
            <Group title="Libraries" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => setEditing("new")}>Add library</Button>}>
                {isLoading ? <Loading/> : isError ? <Problem text={errorText(error)}/> : !libraries?.length ? (
                    <Note>No libraries yet. Add one to start filling Plex.</Note>
                ) : libraries.map(l => {
                    const t = typeOf(l.type);
                    const folders = ((l as unknown as WithLocations).Location ?? []).map(x => x.path);
                    const busy = remove.isPending && remove.variables?.key === l.key;
                    return (
                        <Pressable key={l.key} onPress={() => setEditing(l.key)} accessibilityRole="button" accessibilityLabel={`Edit ${l.title}`}
                                   className="flex-row items-center gap-3 pl-4 pr-2 py-3">
                            <View className="w-10 h-10 rounded-medium bg-primary/10 items-center justify-center">
                                <Icon icon={t.icon} size={22} color={colors.primary.DEFAULT}/>
                            </View>
                            <View className="flex-1 gap-0.5">
                                <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{l.title}</Text>
                                <Text className="text-default-500 text-xs" numberOfLines={2}>{t.label}{folders.length ? ` · ${folders.join(", ")}` : ""}</Text>
                            </View>
                            <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${l.title}`}
                                    isLoading={busy} onPress={() => confirmDelete({key: l.key, title: l.title})}/>
                        </Pressable>
                    );
                })}
            </Group>
            <Recommendations/>
            <Maintenance/>
            {editing ? <LibraryEditor id={editing === "new" ? undefined : editing} onClose={() => setEditing(null)}/> : null}
        </Screen>
    );
}
