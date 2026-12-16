import {Button, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Pagination, Select, SelectItem, Spinner, Switch, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMemo, useState} from "react";
import {Link} from "react-router-dom";
import {useRadarrProfiles, useRadarrRootFolders} from "../../hooks/useDiscover.ts";
import {useRadarrCollections, useRefreshCollections, useSearchCollection, useUpdateCollection} from "../../hooks/useRadarrCollections.ts";
import type {RadarrCollection, RadarrCollectionChange, RadarrCollectionMovie} from "../../lib/types.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

const PAGE = 48;
type Filter = "all" | "monitored" | "incomplete";
const AVAILABILITY = [{key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"}, {key: "released", label: "Released"}];

type State = "downloaded" | "missing" | "absent" | "excluded";
const STATE: Record<State, { label: string; color: "success" | "warning" | "default" | "danger"; icon: string }> = {
    downloaded: {label: "Downloaded", color: "success", icon: "mdi:check-circle"},
    missing: {label: "No file", color: "warning", icon: "mdi:file-question-outline"},
    absent: {label: "Not added", color: "default", icon: "mdi:plus-circle-outline"},
    excluded: {label: "Excluded", color: "danger", icon: "mdi:cancel"},
};

function state(m: RadarrCollectionMovie): State {
    if (m.movieId != null) return m.hasFile ? "downloaded" : "missing";
    return m.isExcluded ? "excluded" : "absent";
}

/** Movies the library has a file for, and the ones a search could find. */
function counts(c: RadarrCollection) {
    let have = 0, searchable = 0, absent = 0;
    for (const m of c.movies) {
        const s = state(m);
        if (s === "downloaded") have++;
        else if (s === "missing" && m.monitored) searchable++;
        else if (s === "absent") absent++;
    }
    return {have, searchable, absent, total: c.movies.length};
}

/**
 * Radarr's TMDB collections as a poster grid. Monitoring one has Radarr add
 * every movie of it; each opens to its movies and the settings they're added
 * with.
 */
export default function RadarrCollections() {
    const {data, isLoading, error} = useRadarrCollections();
    const refresh = useRefreshCollections();
    const [filter, setFilter] = useState<Filter>("all");
    const [term, setTerm] = useState("");
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState<number | null>(null);

    const shown = useMemo(() => {
        const t = term.trim().toLowerCase();
        return (data ?? [])
            .filter(c => !t || c.title.toLowerCase().includes(t) || c.movies.some(m => m.title.toLowerCase().includes(t)))
            .filter(c => filter === "all" || (filter === "monitored" ? c.monitored : counts(c).have < c.movies.length))
            .sort((a, b) => a.title.localeCompare(b.title));
    }, [data, term, filter]);
    const pages = Math.max(1, Math.ceil(shown.length / PAGE));
    const current = Math.min(page, pages);
    const opened = data?.find(c => c.id === open);

    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (!data) return <Problem text={(error as Error | null)?.message ?? "Radarr doesn't answer"}/>;

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
                <Input size="sm" className="max-w-xs" placeholder="Search collections and movies" value={term} isClearable
                       onValueChange={v => { setTerm(v); setPage(1); }} onClear={() => setTerm("")}
                       startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}/>
                <Tabs size="sm" selectedKey={filter} onSelectionChange={k => { setFilter(k as Filter); setPage(1); }} aria-label="Show">
                    <Tab key="all" title={`All ${data.length}`}/>
                    <Tab key="monitored" title={`Monitored ${data.filter(c => c.monitored).length}`}/>
                    <Tab key="incomplete" title="Incomplete"/>
                </Tabs>
                <div className="flex-1"/>
                <Tooltip content="Look every collection up on TMDB again, and add new movies of monitored ones">
                    <Button size="sm" variant="flat" isLoading={refresh.isPending} onPress={() => refresh.mutate()}
                            startContent={!refresh.isPending && <Icon icon="mdi:refresh" width="18"/>}>Refresh</Button>
                </Tooltip>
            </div>

            {shown.length === 0 ? (
                <EmptyState icon="mdi:movie-roll" title={data.length ? "No collection matches" : "No collections yet"}
                            body={data.length ? "Try another name or filter." : "Radarr lists a collection once it has one of its movies."}/>
            ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
                    {shown.slice((current - 1) * PAGE, current * PAGE).map(c => <CollectionCard key={c.id} c={c} onOpen={() => setOpen(c.id)}/>)}
                </div>
            )}
            {pages > 1 && <Pagination className="self-center" total={pages} page={current} onChange={setPage} showControls size="sm"/>}

            {opened && <CollectionModal c={opened} onClose={() => setOpen(null)}/>}
        </div>
    );
}

function MonitorToggle({c}: { c: RadarrCollection }) {
    const update = useUpdateCollection();
    return (
        <Tooltip content={c.monitored ? "Monitored: Radarr adds its movies. Click to stop" : "Monitor: have Radarr add all of its movies"}>
            <button type="button" aria-label={c.monitored ? `Stop monitoring ${c.title}` : `Monitor ${c.title}`}
                    className="absolute top-2 left-2 w-8 h-8 rounded-full bg-black/60 backdrop-blur flex items-center justify-center hover:bg-black/80 transition-colors"
                    onClick={e => { e.stopPropagation(); update.mutate({id: c.id, title: c.title, change: {monitored: !c.monitored}}); }}>
                <Icon icon={c.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} width="18" className={c.monitored ? "text-primary" : "text-white"}/>
            </button>
        </Tooltip>
    );
}

function CollectionCard({c, onOpen}: { c: RadarrCollection; onOpen: () => void }) {
    const {have, total} = counts(c);
    const complete = have === total;
    return (
        <div className="group flex flex-col gap-2">
            <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={e => e.key === "Enter" && onOpen()}
                 className="relative aspect-[2/3] rounded-xl overflow-hidden bg-content2 ring-1 ring-white/[0.07] cursor-pointer">
                {c.poster
                    ? <img src={c.poster} alt="" loading="lazy" className="w-full h-full object-cover transition-transform group-hover:scale-[1.03]"/>
                    : <div className="w-full h-full flex items-center justify-center"><Icon icon="mdi:movie-roll" width="40" className="text-default-400"/></div>}
                <MonitorToggle c={c}/>
                <div className="absolute bottom-2 left-2 right-2">
                    <div className="h-1 rounded-full bg-black/50 overflow-hidden">
                        <div className={`h-full ${complete ? "bg-primary" : "bg-warning"}`} style={{width: `${total ? have / total * 100 : 0}%`}}/>
                    </div>
                </div>
            </div>
            <div className="min-w-0">
                <button type="button" onClick={onOpen} className="text-sm font-medium line-clamp-1 text-left hover:text-primary">{c.title}</button>
                <p className="text-xs text-default-500">{have} of {total} downloaded</p>
            </div>
        </div>
    );
}

function CollectionModal({c, onClose}: { c: RadarrCollection; onClose: () => void }) {
    const update = useUpdateCollection();
    const search = useSearchCollection();
    const profiles = useRadarrProfiles();
    const roots = useRadarrRootFolders();
    const [draft, setDraft] = useState<RadarrCollectionChange>({});
    const value = {...c, ...draft};
    const dirty = Object.keys(draft).length > 0;
    const {have, searchable, absent, total} = counts(c);
    const rootChoices = useMemo(() => {
        const paths = (roots.data ?? []).map(r => r.path);
        return c.rootFolderPath && !paths.includes(c.rootFolderPath) ? [c.rootFolderPath, ...paths] : paths;
    }, [roots.data, c.rootFolderPath]);

    return (
        <Modal isOpen onClose={onClose} size="4xl" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex items-start gap-4">
                    {c.poster && <img src={c.poster} alt="" className="w-16 aspect-[2/3] rounded-lg object-cover shrink-0"/>}
                    <div className="flex flex-col gap-1 min-w-0">
                        <span className="text-lg">{c.title}</span>
                        <span className="text-sm font-normal text-default-500">
                            {have} of {total} downloaded{absent ? ` · ${absent} not added` : ""}{searchable ? ` · ${searchable} without a file` : ""}
                        </span>
                    </div>
                </ModalHeader>
                <ModalBody className="gap-5">
                    {c.overview && <p className="text-sm text-default-500">{c.overview}</p>}

                    <div className="rounded-2xl bg-content2/50 ring-1 ring-white/[0.07] p-4 flex flex-col gap-4">
                        <Switch isSelected={c.monitored} isDisabled={update.isPending}
                                onValueChange={v => update.mutate({id: c.id, title: c.title, change: {monitored: v}})}>
                            <div className="flex flex-col">
                                <span className="text-sm">Monitor this collection</span>
                                <span className="text-xs text-default-500">Radarr adds every movie of it, now and as new ones come out</span>
                            </div>
                        </Switch>
                        <div className="grid sm:grid-cols-3 gap-3">
                            <Select size="sm" label="Quality profile" isLoading={profiles.isLoading}
                                    selectedKeys={[String(value.qualityProfileId)]}
                                    onSelectionChange={k => { const v = [...k][0]; if (v) setDraft(d => ({...d, qualityProfileId: Number(v)})); }}>
                                {(profiles.data ?? []).map(p => <SelectItem key={String(p.id)}>{p.name}</SelectItem>)}
                            </Select>
                            <Select size="sm" label="Root folder" isLoading={roots.isLoading} selectedKeys={value.rootFolderPath ? [value.rootFolderPath] : []}
                                    onSelectionChange={k => { const v = [...k][0]; if (v) setDraft(d => ({...d, rootFolderPath: String(v)})); }}>
                                {rootChoices.map(p => <SelectItem key={p}>{p}</SelectItem>)}
                            </Select>
                            <Select size="sm" label="Minimum availability" selectedKeys={[value.minimumAvailability]}
                                    onSelectionChange={k => { const v = [...k][0]; if (v) setDraft(d => ({...d, minimumAvailability: String(v)})); }}>
                                {AVAILABILITY.map(a => <SelectItem key={a.key}>{a.label}</SelectItem>)}
                            </Select>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            <Switch size="sm" isSelected={value.searchOnAdd} onValueChange={v => setDraft(d => ({...d, searchOnAdd: v}))}>
                                <span className="text-sm">Search for movies when they're added</span>
                            </Switch>
                            <div className="flex-1"/>
                            {dirty && <Button size="sm" variant="light" onPress={() => setDraft({})}>Reset</Button>}
                            <Button size="sm" color="primary" isDisabled={!dirty} isLoading={update.isPending}
                                    onPress={() => update.mutate({id: c.id, title: c.title, change: draft}, {onSuccess: () => setDraft({})})}>Save</Button>
                        </div>
                    </div>

                    <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-3">
                        {c.movies.map(m => <MovieTile key={m.tmdbId} m={m}/>)}
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Close</Button>
                    <Tooltip content={searchable ? "Search for the monitored movies of this collection that have no file" : "Every monitored movie in the library has a file"}>
                        <span>
                            <Button color="primary" variant="flat" isDisabled={!searchable} isLoading={search.isPending}
                                    startContent={!search.isPending && <Icon icon="mdi:magnify" width="18"/>}
                                    onPress={() => search.mutate({id: c.id, title: c.title, count: searchable})}>
                                Search {searchable || ""} missing
                            </Button>
                        </span>
                    </Tooltip>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function MovieTile({m}: { m: RadarrCollectionMovie }) {
    const s = STATE[state(m)];
    return (
        <Link to={`/detail/tmdb/movie/${m.tmdbId}`} className="group flex flex-col gap-1.5">
            <div className={`relative aspect-[2/3] rounded-lg overflow-hidden bg-content2 ${m.movieId == null ? "opacity-60 group-hover:opacity-100" : ""} transition-opacity`}>
                {m.poster
                    ? <img src={m.poster} alt="" loading="lazy" className="w-full h-full object-cover"/>
                    : <div className="w-full h-full flex items-center justify-center"><Icon icon="mdi:movie-outline" width="28" className="text-default-400"/></div>}
                <Chip size="sm" color={s.color} variant="solid" className="absolute bottom-1.5 left-1.5 h-5 text-[10px]"
                      startContent={<Icon icon={s.icon} width="12"/>}>{s.label}</Chip>
            </div>
            <span className="text-xs line-clamp-2 group-hover:text-primary">{m.title}{m.year ? ` (${m.year})` : ""}</span>
        </Link>
    );
}
