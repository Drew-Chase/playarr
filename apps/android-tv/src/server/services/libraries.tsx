// Settings › Libraries on the TV, the phone's LibrariesSection
// (apps/mobile/src/settings/services/libraries.tsx): every library on the
// Plex server with add, edit and delete (folders picked on the Plex server,
// a level at a time, or typed), each library's recommendation rows (where
// each shows and their order), and server maintenance with what Plex is busy
// with. /server?section=libraries&library=<id> opens that library's editor,
// as the library screen's Manage panel does.
import {useEffect, useMemo, useRef, useState} from "react";
import {useLocalSearchParams, useRouter} from "expo-router";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {libraryAdminApi, type LibraryType, type ManagedHub, type PlexActivity, plexApi, type ServerFolder, useLibraries} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, SidePanel, toast} from "@playarr/ui-native";
import {errorText, HUB_PLACES, useCan, LIBRARY_TYPES, libraryTypeOf, moveInOrder, plexSettingField, plexSettingValue} from "@playarr/app-native";
import {
    ChoiceRow, DetailsPanel, Empty, Failed, Group, ListRow, Loading, Note, Row, SectionPage, TextDialog, TextRow, ToggleRow, useConfirm,
} from "../kit";
import {Editor, FieldRow} from "./ui";

/* Folder picker ──────────────────────────────────────────────────────────── */

/** Folders on the Plex server, one level at a time, with a typed path as a way out. */
function FolderPicker({onPick, onClose}: { onPick: (path: string) => void; onClose: () => void }) {
    const [trail, setTrail] = useState<ServerFolder[]>([]);
    const [typing, setTyping] = useState(false);
    // Moved by the person: focus the first line of the new level
    const moved = useRef(false);
    const current = trail[trail.length - 1];
    const {data: folders, isLoading, isError, error} = useQuery({
        queryKey: ["plex", "browse", current?.key ?? ""],
        queryFn: () => libraryAdminApi.browse(current?.key),
        staleTime: 60_000,
    });
    const go = (next: ServerFolder[]) => {
        moved.current = true;
        setTrail(next);
    };
    return (
        <SidePanel isOpen onClose={onClose} title={current?.path ?? "Folders on the Plex server"}>
            {current ? (
                <Row key={`up-${current.key}`} label="Add this folder" icon="mdi:folder-plus-outline" detail={current.path} chevron={false}
                     hasTVPreferredFocus={moved.current} onPress={() => onPick(current.path)}/>
            ) : null}
            {trail.length ? <Row label="Up one folder" icon="mdi:arrow-up" chevron={false} onPress={() => go(trail.slice(0, -1))}/> : null}
            {isLoading ? <Loading/> : isError ? <Note tone="danger">{errorText(error)}</Note>
                : !folders?.length ? <Note>No folders in here.</Note>
                    : folders.map((f, i) => (
                        <Row key={f.key} label={f.title || f.path} icon="mdi:folder-outline" hasTVPreferredFocus={!current && moved.current && i === 0}
                             onPress={() => go([...trail, f])}/>
                    ))}
            <Row label="Type a path" icon="mdi:form-textbox" detail="A folder as the Plex server sees it" onPress={() => setTyping(true)}/>
            {typing ? (
                <TextDialog title="A folder on the Plex server" kind="path" value={current?.path ?? ""} canBeEmpty={false} doneLabel="Add"
                            webPath="section" what="the folder" onClose={() => setTyping(false)} onDone={onPick}/>
            ) : null}
        </SidePanel>
    );
}

/* Editor ─────────────────────────────────────────────────────────────────── */

/** Add a library, or change one: type, name, language, folders, agent and Plex's options. */
function LibraryEditor({id, onClose, onDeleted}: { id?: string; onClose: () => void; onDeleted: () => void }) {
    const qc = useQueryClient();
    const confirm = useConfirm();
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
    const [touched, setTouched] = useState(false);
    const touch = <T, >(set: (v: T) => void) => (v: T) => {
        setTouched(true);
        set(v);
    };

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
    const remove = useMutation({
        mutationFn: () => libraryAdminApi.remove(id!),
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(`Deleted ${details.data?.name ?? "the library"}`);
            onDeleted();
        },
        onError: e => toast.error(`Could not delete the library: ${errorText(e)}`),
    });

    const loading = editing && details.isLoading;
    const shown = (available ?? []).filter(s => showAdvanced || !s.advanced);
    const languages = [...(options.data?.languages ?? []), ...(options.data?.languages.some(l => l.value === language) ? [] : [{value: language, label: language}])];
    const problem = loading ? null : !name.trim() ? "Give the library a name" : locations.length === 0 ? "Add at least one folder" : null;

    return (
        <Editor title={editing ? `Edit ${details.data?.name ?? "library"}` : "Add a library"} subtitle="Folders are on the Plex server, which may not be this TV"
                onClose={onClose} dirty={touched} onSave={() => save.mutate()} saveLabel={editing ? "Save" : "Add"} saving={save.isPending}
                canSave={!problem && !loading} problem={touched ? problem : null}
                extra={editing && details.data ? (
                    <Button variant="flat" color="danger" icon="mdi:trash-can-outline"
                            onPress={() => confirm.ask({
                             title: `Delete ${details.data!.name}?`,
                             message: "Plex forgets this library: its watch history, collections, playlist entries and edited details. The files in its folders stay on disk. This can't be undone.",
                             confirmLabel: "Delete library",
                             onConfirm: () => remove.mutate(),
                         })}>Delete</Button>
                ) : undefined}>
            {loading ? <Loading/> : details.isError ? <Failed title="Couldn't read the library" error={details.error} onRetry={() => void details.refetch()}/> : (
                <>
                    <Group title="Library">
                        {!editing ? (
                            <ChoiceRow label="Type" value={type} options={LIBRARY_TYPES.map(t => ({value: t.key, label: t.label}))}
                                       onChange={touch((t: LibraryType) => {
                                           setType(t);
                                           setAgent(undefined);
                                           setScanner(undefined);
                                           setSettings({});
                                       })}/>
                        ) : null}
                        <TextRow label="Name" value={name} placeholder={libraryTypeOf(type).label} maxLength={120} canBeEmpty={false} onChange={touch(setName)}/>
                        <ChoiceRow label="Metadata language" value={language} options={languages} onChange={touch(setLanguage)}/>
                    </Group>

                    <Group title="Folders" detail={locations.length ? "OK on a folder takes it out of the library" : undefined}>
                        {locations.map(path => (
                            <Row key={path} label={path} icon="mdi:folder" chevron={false}
                                 onPress={() => confirm.ask({
                                     title: "Take this folder out?", message: `${path}\n\nPlex stops scanning it once you save. Its files stay on disk.`,
                                     confirmLabel: "Take out", danger: false,
                                     onConfirm: () => touch(setLocations)(locations.filter(l => l !== path)),
                                 })}/>
                        ))}
                        {!locations.length ? <Note>Add at least one folder for Plex to scan.</Note> : null}
                        <Row label="Add a folder" icon="mdi:folder-plus-outline" detail="Browse the Plex server's folders, or type a path"
                             onPress={() => setPicking(true)}/>
                    </Group>

                    <Group title="Options">
                        <ChoiceRow label="Agent" detail="Where Plex gets titles, artwork and details" options={options.data?.agents ?? []}
                                   value={agent ?? options.data?.defaultAgent ?? ""}
                                   onChange={touch((v: string) => {
                                       setAgent(v);
                                       setSettings({});
                                   })}/>
                        {!editing ? (
                            <ChoiceRow label="Scanner" detail="How Plex reads the folders" options={options.data?.scanners ?? []}
                                       value={scanner ?? options.data?.defaultScanner ?? ""} onChange={touch(setScanner)}/>
                        ) : null}
                        <ToggleRow label="Show advanced" value={showAdvanced} onChange={setShowAdvanced}/>
                        {options.isLoading ? <Loading/> : null}
                        {shown.map(s => (
                            <FieldRow key={s.id} field={plexSettingField(s)} value={s.id in settings ? settings[s.id] : baseline[s.id]}
                                      onChange={v => {
                                          setTouched(true);
                                          setSettings(d => ({...d, [s.id]: v}));
                                      }}/>
                        ))}
                    </Group>
                </>
            )}
            {picking ? (
                <FolderPicker onClose={() => setPicking(false)} onPick={path => {
                    setPicking(false);
                    touch(setLocations)(locations.includes(path) ? locations : [...locations, path]);
                }}/>
            ) : null}
            {confirm.dialog}
        </Editor>
    );
}

/* Recommendations ────────────────────────────────────────────────────────── */

/**
 * Plex's recommendation rows for one library: OK on one opens where it
 * shows (each place turns on or off) and moving it up or down.
 */
function Recommendations() {
    const qc = useQueryClient();
    const {data: libraries = []} = useLibraries();
    const [library, setLibrary] = useState<string | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const current = library ?? libraries[0]?.key ?? null;
    const queryKey = ["plex", "library-hubs", current];
    const {data: hubs, isLoading, isError, error, refetch} = useQuery({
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
    const shift = (index: number, by: -1 | 1) => {
        const moved = moveInOrder((hubs ?? []).map(h => h.identifier), index, by);
        if (moved) move.mutate({hub: moved.id, after: moved.after, order: moved.order});
    };
    const index = hubs?.findIndex(h => h.identifier === open) ?? -1;
    const hub = index >= 0 ? hubs![index] : null;

    return (
        <Group title="Library recommendations" detail="The rows Plex apps show for a library, in order, and where each one appears">
            <ChoiceRow label="Library" value={current ?? ""} options={libraries.map(l => ({value: l.key, label: l.title}))} onChange={setLibrary}/>
            {!current ? <Note>No libraries yet.</Note>
                : isLoading ? <Loading/>
                    : isError ? <Failed title="Couldn't read the library's rows" error={error} onRetry={() => void refetch()}/>
                        : !hubs?.length ? <Note>Plex lists no recommendation rows for this library.</Note>
                            : hubs.map((h, i) => {
                                const places = HUB_PLACES.filter(p => h[p.key]).map(p => p.label);
                                return (
                                    <ListRow key={h.identifier} title={`${i + 1}. ${h.title}`} meta={[places.length ? `Shows in ${places.join(", ")}` : "Hidden everywhere"]}
                                             onPress={() => setOpen(h.identifier)}/>
                                );
                            })}
            <DetailsPanel isOpen={!!hub} onClose={() => setOpen(null)} title={hub?.title ?? ""}
                          actions={hub ? [
                              ...HUB_PLACES.map(p => ({
                                  // The label stays as it turns on and off: it keys the row, which keeps focus
                                  label: p.label, detail: `${hub[p.key] ? "Shown" : "Hidden"}. ${p.hint}`,
                                  icon: hub[p.key] ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline",
                                  onPress: () => update.mutate({...hub, [p.key]: !hub[p.key]}),
                              })),
                              {label: "Move up", icon: "mdi:arrow-up", detail: index === 0 ? "It's first" : undefined, onPress: () => shift(index, -1)},
                              {label: "Move down", icon: "mdi:arrow-down", detail: index === hubs!.length - 1 ? "It's last" : undefined, onPress: () => shift(index, 1)},
                          ] : []}/>
        </Group>
    );
}

/* Maintenance ────────────────────────────────────────────────────────────── */

/** Server-wide clean-up jobs, and what Plex is busy with right now. */
function Maintenance() {
    const qc = useQueryClient();
    const confirm = useConfirm();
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
                <Row label="Clean bundles" icon="mdi:broom" detail="Delete artwork and metadata that no item in any library uses any more." chevron={false}
                     onPress={() => !cleanBundles.isPending && confirm.ask({
                         title: "Clean bundles?", message: "Plex deletes artwork and data no item uses any more.", confirmLabel: "Clean",
                         onConfirm: () => cleanBundles.mutate(),
                     })}/>
                <Row label="Optimize database" icon="mdi:database-cog-outline" chevron={false}
                     detail="Compact and reindex the Plex database. Plex may answer slowly until it finishes."
                     onPress={() => !optimize.isPending && optimize.mutate()}/>
            </Group>
            <Group title="Running now">
                {activities.isLoading ? <Loading/> : activities.isError ? <Note tone="danger">{errorText(activities.error)}</Note>
                    : !activities.data?.length ? <Note>Plex is idle.</Note>
                        : activities.data.map(a => (
                            <ListRow key={a.uuid} title={a.title} subtitle={a.subtitle} icon="mdi:cog-sync-outline" iconColor={colors.primary.DEFAULT}
                                     progress={a.progress >= 0 ? a.progress / 100 : undefined}
                                     meta={[a.progress >= 0 ? `${a.progress}%` : "Working…", a.cancellable ? "OK cancels it" : null]}
                                     onPress={a.cancellable ? () => confirm.ask({
                                         title: `Cancel ${a.title}?`, message: "Plex stops it where it is.", confirmLabel: "Cancel it",
                                         onConfirm: () => cancel.mutate(a),
                                     }) : undefined}/>
                        ))}
            </Group>
            {confirm.dialog}
        </>
    );
}

/* Page ───────────────────────────────────────────────────────────────────── */

type WithLocations = { Location?: { path: string }[] };

export default function LibrariesSection() {
    const router = useRouter();
    const can = useCan();
    const {library: asked} = useLocalSearchParams<{ library?: string }>();
    const {data: libraries, isLoading, isError, error, refetch} = useLibraries();
    const [editing, setEditing] = useState<string | "new" | null>(null);
    // Opened from a library's Manage panel: its editor first
    useEffect(() => {
        if (asked) setEditing(asked);
    }, [asked]);
    const close = () => {
        setEditing(null);
        if (asked) router.setParams({library: undefined});
    };

    return (
        <SectionPage>
            <Group title="Libraries">
                <Row label="Add a library" icon="mdi:plus" detail="Movies or TV shows, from folders on the Plex server" onPress={() => setEditing("new")}/>
                {isLoading ? <Loading/> : isError ? <Failed error={error} onRetry={() => void refetch()}/> : !libraries?.length ? (
                    <Empty icon="mdi:bookshelf" title="No libraries yet" text="Add one to start filling Plex."/>
                ) : libraries.map(l => {
                    const t = libraryTypeOf(l.type);
                    const folders = ((l as unknown as WithLocations).Location ?? []).map(x => x.path);
                    return (
                        <ListRow key={l.key} title={l.title} icon={t.icon} iconColor={colors.primary.DEFAULT}
                                 meta={[t.label, folders.join(", ")]} onPress={() => setEditing(l.key)}/>
                    );
                })}
            </Group>
            <Recommendations/>
            {/* The section needs libraries.edit; maintenance and Plex's activities need libraries.manage */}
            {can("libraries.manage") ? <Maintenance/> : null}
            {editing ? <LibraryEditor key={editing} id={editing === "new" ? undefined : editing} onClose={close} onDeleted={close}/> : null}
        </SectionPage>
    );
}
