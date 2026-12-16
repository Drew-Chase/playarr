import {Button, Checkbox, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Pagination, Select, SelectItem, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence, motion} from "framer-motion";
import {useMemo, useState} from "react";
import {useSearchParams} from "react-router-dom";
import {useArrBulk, useArrTags} from "../../hooks/useArr.ts";
import {useRadarrMovies, useRadarrProfiles, useRadarrRootFolders, useSonarrProfiles, useSonarrRootFolders, useSonarrSeries} from "../../hooks/useDiscover.ts";
import {ARR_NAME, type ArrService, type BulkEdit} from "../../lib/arr.ts";
import type {ArrTag, RadarrMovie, SonarrSeries} from "../../lib/types.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";
import SeasonPass from "./SeasonPass.tsx";

type Media = SonarrSeries | RadarrMovie;
type SortKey = "title" | "quality" | "root" | "size";
type Choice = { key: string; label: string };

const PAGE = 50;
const sizeOf = (m: Media) => ("seasons" in m ? m.statistics?.sizeOnDisk : m.sizeOnDisk) ?? 0;
const TYPES: Choice[] = [{key: "standard", label: "Standard"}, {key: "daily", label: "Daily"}, {key: "anime", label: "Anime"}];
const AVAILABILITY: Choice[] = [{key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"}, {key: "released", label: "Released"}];
const YES_NO = (yes: string, no: string): Choice[] => [{key: "true", label: yes}, {key: "false", label: no}];
const titles = (n: number) => `${n} ${n === 1 ? "title" : "titles"}`;

function Choose({label, value, choices, onChange, keep = "No change"}: {
    label: string; value: string; choices: Choice[]; onChange: (v: string) => void; keep?: string;
}) {
    return (
        <Select size="sm" label={label} selectedKeys={[value]} onSelectionChange={k => onChange(String(Array.from(k)[0] ?? ""))}>
            {[{key: "", label: keep}, ...choices].map(c => <SelectItem key={c.key}>{c.label}</SelectItem>)}
        </Select>
    );
}

/** What to change on the selected titles; untouched fields stay as each title has them. */
function EditModal({svc, ids, profiles, roots, tags, onClose, onDone}: {
    svc: ArrService; ids: number[]; profiles: Choice[]; roots: Choice[]; tags: ArrTag[]; onClose: () => void; onDone: () => void;
}) {
    const {edit} = useArrBulk(svc);
    const [v, setV] = useState({monitored: "", quality: "", root: "", type: "", folders: "", newSeasons: "", availability: ""});
    const [tagIds, setTagIds] = useState<string[]>([]);
    const [applyTags, setApplyTags] = useState<"add" | "remove" | "replace">("add");
    const [moveFiles, setMoveFiles] = useState(true);
    const set = (key: keyof typeof v) => (value: string) => setV(cur => ({...cur, [key]: value}));
    const changes: Omit<BulkEdit, "ids"> = {
        ...(v.monitored && {monitored: v.monitored === "true"}),
        ...(v.quality && {qualityProfileId: Number(v.quality)}),
        ...(v.root && {rootFolderPath: v.root, moveFiles}),
        ...(v.type && {seriesType: v.type}),
        ...(v.folders && {seasonFolder: v.folders === "true"}),
        ...(v.newSeasons && {monitorNewItems: v.newSeasons}),
        ...(v.availability && {minimumAvailability: v.availability}),
        ...((tagIds.length > 0 || applyTags === "replace") && {tags: tagIds.map(Number), applyTags}),
    };
    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>Edit {titles(ids.length)}</ModalHeader>
                <ModalBody>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Choose label="Monitored" value={v.monitored} onChange={set("monitored")} choices={YES_NO("Monitored", "Not monitored")}/>
                        <Choose label="Quality profile" value={v.quality} onChange={set("quality")} choices={profiles}/>
                        {svc === "sonarr" ? (
                            <>
                                <Choose label="Series type" value={v.type} onChange={set("type")} choices={TYPES}/>
                                <Choose label="Season folders" value={v.folders} onChange={set("folders")} choices={YES_NO("Use season folders", "Don't use them")}/>
                                <Choose label="New seasons" value={v.newSeasons} onChange={set("newSeasons")}
                                        choices={[{key: "all", label: "Monitor them"}, {key: "none", label: "Don't monitor them"}]}/>
                            </>
                        ) : <Choose label="Minimum availability" value={v.availability} onChange={set("availability")} choices={AVAILABILITY}/>}
                        <Choose label="Root folder" value={v.root} onChange={set("root")} choices={roots}/>
                        <Select size="sm" label="Tags" selectionMode="multiple" placeholder={applyTags === "replace" ? "No tags" : "No change"} selectedKeys={tagIds}
                                onSelectionChange={k => setTagIds(Array.from(k).map(String))}>
                            {tags.map(t => <SelectItem key={String(t.id)}>{t.label}</SelectItem>)}
                        </Select>
                        <Select size="sm" label="Apply tags" selectedKeys={[applyTags]}
                                onSelectionChange={k => setApplyTags((Array.from(k)[0] as typeof applyTags | undefined) ?? "add")}>
                            <SelectItem key="add">Add to the tags they have</SelectItem>
                            <SelectItem key="remove">Remove these tags</SelectItem>
                            <SelectItem key="replace">Replace all their tags</SelectItem>
                        </Select>
                    </div>
                    {applyTags === "replace" && !tagIds.length && <p className="text-xs text-warning">Saving now removes every tag from these titles.</p>}
                    {v.root && (
                        <div className="rounded-medium bg-warning/10 px-3 py-2">
                            <Checkbox size="sm" isSelected={moveFiles} onValueChange={setMoveFiles}>Move the files to the new folder</Checkbox>
                            <p className="text-xs text-default-500 mt-1 ml-7">
                                {moveFiles ? `${ARR_NAME[svc]} moves the existing files, which can take a while.` : `Only the path in ${ARR_NAME[svc]} changes; move the files yourself.`}
                            </p>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!Object.keys(changes).length} isLoading={edit.isPending}
                            onPress={() => edit.mutate({ids, ...changes}, {onSuccess: onDone})}>Change {titles(ids.length)}</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function DeleteModal({svc, media, onClose, onDone}: { svc: ArrService; media: Media[]; onClose: () => void; onDone: () => void }) {
    const {remove} = useArrBulk(svc);
    const [deleteFiles, setDeleteFiles] = useState(false);
    const [addExclusion, setAddExclusion] = useState(false);
    const size = media.reduce((n, m) => n + sizeOf(m), 0);
    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>Delete {titles(media.length)} from {ARR_NAME[svc]}?</ModalHeader>
                <ModalBody className="gap-4">
                    <ul className="max-h-48 overflow-y-auto rounded-large bg-content2 px-4 py-2 text-sm">
                        {media.map(m => <li key={m.id} className="py-1 flex gap-3"><span className="truncate">{m.title}</span>
                            <span className="ml-auto shrink-0 text-default-500 tabular-nums">{formatFileSize(sizeOf(m))}</span></li>)}
                    </ul>
                    <Checkbox isSelected={deleteFiles} onValueChange={setDeleteFiles} color="danger"><span className="text-sm">Delete their files from disk ({formatFileSize(size)})</span></Checkbox>
                    <Checkbox isSelected={addExclusion} onValueChange={setAddExclusion}><span className="text-sm">Don't add them again from import lists</span></Checkbox>
                    <p className={`text-sm ${deleteFiles ? "text-danger" : "text-default-500"}`}>
                        {deleteFiles ? "The folders are deleted with everything in them." : "The files stay on disk, so Plex keeps showing them."}
                    </p>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="danger" isLoading={remove.isPending}
                            onPress={() => remove.mutate({ids: media.map(m => m.id), deleteFiles, addExclusion}, {onSuccess: onDone})}>
                        {deleteFiles ? "Delete with files" : `Delete ${titles(media.length)}`}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function SortHeader({label, k, sort, onSort, className = ""}: {
    label: string; k: SortKey; sort: { key: SortKey; desc: boolean }; onSort: (k: SortKey) => void; className?: string;
}) {
    const on = sort.key === k;
    return (
        <th className={className} aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
            <button type="button" onClick={() => onSort(k)} className={`inline-flex items-center gap-1 hover:text-foreground ${on ? "text-foreground" : ""}`}>
                {label}<Icon icon={sort.desc ? "mdi:arrow-down" : "mdi:arrow-up"} width="14" className={on ? "" : "invisible"}/>
            </button>
        </th>
    );
}

/** A table of every series or movie, to change or delete many together. */
function MassEditor({svc}: { svc: ArrService }) {
    const sonarr = svc === "sonarr";
    const series = useSonarrSeries(sonarr);
    const movies = useRadarrMovies(!sonarr);
    const sonarrProfiles = useSonarrProfiles(sonarr), radarrProfiles = useRadarrProfiles(!sonarr);
    const sonarrRoots = useSonarrRootFolders(sonarr), radarrRoots = useRadarrRootFolders(!sonarr);
    const {data: tags = []} = useArrTags(svc);
    const {isLoading, isError, error} = sonarr ? series : movies;
    const data = (sonarr ? series.data : movies.data) as Media[] | undefined;
    const profiles = ((sonarr ? sonarrProfiles.data : radarrProfiles.data) ?? []).map(p => ({key: String(p.id), label: p.name}));
    const roots = ((sonarr ? sonarrRoots.data : radarrRoots.data) ?? []).map(r => ({key: r.path, label: r.path}));

    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState({monitored: "", quality: "", tag: ""});
    const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({key: "title", desc: false});
    const [page, setPage] = useState(1);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);

    const profileName = (id: number) => profiles.find(p => p.key === String(id))?.label ?? "–";
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        const name = new Map(profiles.map(p => [p.key, p.label]));
        const by: Record<SortKey, (a: Media, b: Media) => number> = {
            title: () => 0,
            quality: (a, b) => (name.get(String(a.qualityProfileId)) ?? "").localeCompare(name.get(String(b.qualityProfileId)) ?? ""),
            root: (a, b) => a.path.localeCompare(b.path),
            size: (a, b) => sizeOf(a) - sizeOf(b),
        };
        return (data ?? [])
            .filter(m => (!q || m.title.toLowerCase().includes(q))
                && (!filter.monitored || String(m.monitored) === filter.monitored)
                && (!filter.quality || String(m.qualityProfileId) === filter.quality)
                && (!filter.tag || (filter.tag === "none" ? !m.tags?.length : m.tags?.includes(Number(filter.tag)))))
            .sort((a, b) => (sort.desc ? -1 : 1) * (by[sort.key](a, b) || a.title.localeCompare(b.title, undefined, {numeric: true})));
        // `profiles` is rebuilt each render; its source is what matters
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, search, filter, sort, sonarrProfiles.data, radarrProfiles.data]);

    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (isError || !data) return <Problem text={(error as Error | null)?.message ?? `${ARR_NAME[svc]} doesn't answer`}/>;

    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    const current = Math.min(page, pages);
    const shown = rows.slice((current - 1) * PAGE, current * PAGE);
    // Only what the filters show counts, so nothing unseen is changed.
    const chosen = rows.filter(m => picked.has(m.id));
    const toggle = (id: number) => setPicked(p => {
        const next = new Set(p);
        if (!next.delete(id)) next.add(id);
        return next;
    });
    const narrow = (change: Partial<typeof filter>) => {
        setFilter(f => ({...f, ...change}));
        setPage(1);
    };
    const done = () => {
        setDialog(null);
        setPicked(new Set());
    };
    const all = chosen.length === rows.length && rows.length > 0;

    return (
        <div className="flex flex-col gap-4 pb-20">
            <div className="grid grid-cols-2 lg:flex gap-3">
                <Input size="sm" className="col-span-2 lg:w-72" aria-label="Search titles" placeholder="Search titles" isClearable value={search}
                       startContent={<Icon icon="mdi:magnify" width="18"/>} onValueChange={v => {
                    setSearch(v);
                    setPage(1);
                }}/>
                {([["monitored", "Monitored", YES_NO("Monitored", "Not monitored")], ["quality", "Quality profile", profiles],
                    ["tag", "Tag", [{key: "none", label: "No tags"}, ...tags.map(t => ({key: String(t.id), label: t.label}))]]] as [keyof typeof filter, string, Choice[]][])
                    .map(([key, label, choices]) => (
                        <Select key={key} size="sm" aria-label={label} className="lg:w-48" selectedKeys={[filter[key]]}
                                onSelectionChange={k => narrow({[key]: String(Array.from(k)[0] ?? "")})}>
                            {[{key: "", label: `${label}: any`}, ...choices].map(c => <SelectItem key={c.key}>{c.label}</SelectItem>)}
                        </Select>
                    ))}
                <p className="text-xs text-default-500 self-center lg:ml-auto tabular-nums">{rows.length === data.length ? titles(rows.length) : `${rows.length} of ${titles(data.length)}`}</p>
            </div>
            {rows.length === 0 ? <EmptyState icon="mdi:filter-off-outline" title={data.length ? "Nothing matches" : "Nothing here yet"}
                                             body={data.length ? "Try other filters or another search." : `${ARR_NAME[svc]} has no titles.`}/> : (
                <div className="rounded-2xl bg-content1 ring-1 ring-white/[0.07] overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-xs text-default-500 text-left [&>th]:font-medium [&>th]:px-3 [&>th]:py-3 whitespace-nowrap border-b border-white/[0.06]">
                                <th className="w-10 !pl-4">
                                    <Checkbox aria-label={`Select all ${rows.length}`} isSelected={all} isIndeterminate={chosen.length > 0 && !all}
                                              onValueChange={on => setPicked(new Set(on ? rows.map(m => m.id) : []))}/>
                                </th>
                                <SortHeader label="Title" k="title" sort={sort} onSort={k => setSort(s => ({key: k, desc: s.key === k && !s.desc}))}/>
                                {([["Quality profile", "quality"], ["Folder", "root"]] as [string, SortKey][]).map(([l, k]) =>
                                    <SortHeader key={k} label={l} k={k} sort={sort} className="hidden md:table-cell" onSort={x => setSort(s => ({key: x, desc: s.key === x && !s.desc}))}/>)}
                                <th className="hidden lg:table-cell">{sonarr ? "Type" : "Availability"}</th>
                                <th className="hidden lg:table-cell">Tags</th>
                                <SortHeader label="Size" k="size" sort={sort} className="!text-right !pr-4" onSort={k => setSort(s => ({key: k, desc: s.key === k ? !s.desc : true}))}/>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04]">
                            {shown.map(m => (
                                <tr key={m.id} onClick={() => toggle(m.id)}
                                    className={`cursor-pointer [&>td]:px-3 [&>td]:py-2 ${picked.has(m.id) ? "bg-primary/10" : "hover:bg-white/[0.03]"}`}>
                                    <td className="!pl-4" onClick={e => e.stopPropagation()}>
                                        <Checkbox aria-label={`Select ${m.title}`} isSelected={picked.has(m.id)} onValueChange={() => toggle(m.id)}/>
                                    </td>
                                    <td className="max-w-0 w-full md:w-auto md:max-w-sm">
                                        <p className="flex items-center gap-2 min-w-0">
                                            <Icon icon={m.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} width="16" title={m.monitored ? "Monitored" : "Not monitored"}
                                                  className={`shrink-0 ${m.monitored ? "text-primary" : "text-default-400"}`}/>
                                            <span className="truncate font-medium">{m.title}</span>
                                            {!!m.year && <span className="text-default-500 shrink-0">{m.year}</span>}
                                        </p>
                                        <p className="md:hidden text-xs text-default-500 mt-0.5 ml-6">{profileName(m.qualityProfileId)}</p>
                                    </td>
                                    <td className="hidden md:table-cell whitespace-nowrap">{profileName(m.qualityProfileId)}</td>
                                    <td className="hidden md:table-cell max-w-xs"><p className="truncate text-default-500" title={m.path}>{m.path}</p></td>
                                    <td className="hidden lg:table-cell whitespace-nowrap">
                                        {"seasons" in m ? TYPES.find(t => t.key === m.seriesType)?.label : AVAILABILITY.find(a => a.key === m.minimumAvailability)?.label}
                                    </td>
                                    <td className="hidden lg:table-cell">
                                        <div className="flex gap-1">{m.tags?.map(t => <Chip key={t} size="sm" variant="flat">{tags.find(x => x.id === t)?.label ?? `#${t}`}</Chip>)}</div>
                                    </td>
                                    <td className="text-right tabular-nums whitespace-nowrap !pr-4">{formatFileSize(sizeOf(m))}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {pages > 1 && <Pagination className="self-center" showControls page={current} total={pages} onChange={setPage}/>}
            <AnimatePresence>
                {chosen.length > 0 && !dialog && (
                    <motion.div initial={{y: 40, opacity: 0}} animate={{y: 0, opacity: 1}} exit={{y: 40, opacity: 0}}
                                className="fixed bottom-[calc(1.5rem+var(--music-bar))] inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
                        <div role="toolbar" aria-label="Selection" className="pointer-events-auto flex items-center gap-2 rounded-2xl bg-content2 ring-1 ring-white/10 shadow-2xl pl-5 pr-2 py-2">
                            <span className="text-sm font-medium mr-2 whitespace-nowrap">{chosen.length} selected</span>
                            <Button size="sm" variant="light" onPress={() => setPicked(new Set())}>Clear</Button>
                            <Button size="sm" variant="flat" color="danger" onPress={() => setDialog("delete")}>Delete</Button>
                            <Button size="sm" color="primary" onPress={() => setDialog("edit")}>Edit</Button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            {dialog === "edit" && <EditModal svc={svc} ids={chosen.map(m => m.id)} profiles={profiles} roots={roots} tags={tags} onClose={() => setDialog(null)} onDone={done}/>}
            {dialog === "delete" && <DeleteModal svc={svc} media={chosen} onClose={() => setDialog(null)} onDone={done}/>}
        </div>
    );
}

/** Change many series or movies at once, and choose which seasons are monitored. */
export default function LibraryEditor() {
    const [params, setParams] = useSearchParams();
    const tab = params.get("tab") ?? "series";
    return (
        <div className="flex flex-col gap-4">
            <Tabs variant="underlined" aria-label="Library editor" selectedKey={tab} onSelectionChange={k => setParams({tab: String(k)}, {replace: true})}>
                <Tab key="series" title="Series"/>
                <Tab key="movies" title="Movies"/>
                <Tab key="seasons" title="Season pass"/>
            </Tabs>
            {tab === "seasons" ? <SeasonPass/> : <MassEditor key={tab} svc={tab === "movies" ? "radarr" : "sonarr"}/>}
        </div>
    );
}
