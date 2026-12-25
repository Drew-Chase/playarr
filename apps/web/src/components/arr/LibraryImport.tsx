import {Button, Checkbox, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Pagination, Select, SelectItem, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueries, useQueryClient} from "@tanstack/react-query";
import {AnimatePresence, motion} from "framer-motion";
import {useMemo, useState} from "react";
import {useSearchParams} from "react-router-dom";
import {useArrLookup, useImportFolders, useUnmappedFolders} from "../../hooks/useArr.ts";
import {useDebounce} from "../../hooks/useDebounce.ts";
import {useRadarrProfiles, useSonarrProfiles} from "@playarr/core";
import {ARR_NAME, arrApi, type ArrService, arrPoster} from "@playarr/core";
import type {ArrLookup, ArrRootFolder, UnmappedFolder} from "@playarr/core";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

const PAGE = 25;
type Choice = { key: string; label: string };

const SONARR_MONITOR: Choice[] = [
    {key: "all", label: "All episodes"},
    {key: "future", label: "Future episodes"},
    {key: "missing", label: "Missing episodes"},
    {key: "existing", label: "Existing episodes"},
    {key: "firstSeason", label: "First season"},
    {key: "lastSeason", label: "Last season"},
    {key: "pilot", label: "Pilot episode"},
    {key: "none", label: "Nothing"},
];
const RADARR_MONITOR: Choice[] = [{key: "movieOnly", label: "Monitor the movie"}, {key: "none", label: "Don't monitor it"}];
const TYPES: Choice[] = [{key: "standard", label: "Standard"}, {key: "daily", label: "Daily"}, {key: "anime", label: "Anime"}];
const AVAILABILITY: Choice[] = [{key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"}, {key: "released", label: "Released"}];

interface Options {
    profile: string;
    monitor: string;
    type: string;
    seasonFolder: boolean;
    availability: string;
    search: boolean;
}

const guessKey = (svc: ArrService, folder: string) => [svc, "lookup", "folder", folder];

/**
 * Look a folder up by its name. Folders often carry a year that's a year off
 * ("Kraven the Hunter (2023)"), so when that finds nothing the year is dropped.
 */
async function guess(svc: ArrService, folder: string): Promise<ArrLookup[]> {
    const found = await arrApi.lookup(svc, folder);
    const bare = folder.replace(/\s*[([]\d{4}[)\]]\s*$/, "").trim();
    return found.length || bare === folder || !bare ? found : arrApi.lookup(svc, bare);
}
// Sonarr's titles sometimes carry the year already ("Heartland (2007)").
const label = (m: ArrLookup) => `${m.title}${m.year && !m.title.endsWith(`(${m.year})`) ? ` (${m.year})` : ""}`;
const noun = (svc: ArrService, n: number) => svc === "sonarr" ? "series" : n === 1 ? "movie" : "movies";

/** The body the arr's import wants for one folder. */
function importBody(svc: ArrService, match: ArrLookup, folder: UnmappedFolder, root: ArrRootFolder, o: Options): Record<string, unknown> {
    const common = {...match, path: folder.path, rootFolderPath: root.path, qualityProfileId: Number(o.profile), tags: []};
    if (svc === "sonarr") {
        return {
            ...common, seriesType: o.type, seasonFolder: o.seasonFolder, monitored: o.monitor !== "none", monitorNewItems: "all",
            addOptions: {monitor: o.monitor, searchForMissingEpisodes: o.search, searchForCutoffUnmetEpisodes: false},
        };
    }
    return {
        ...common, minimumAvailability: o.availability, monitored: o.monitor !== "none",
        addOptions: {monitor: o.monitor, searchForMovie: o.search},
    };
}

function Poster({match, className = "w-8 h-12"}: { match?: ArrLookup; className?: string }) {
    const src = arrPoster(match?.images);
    return src
        ? <img src={src} alt="" loading="lazy" className={`${className} rounded object-cover bg-content3 shrink-0`}/>
        : <div className={`${className} rounded bg-content3 shrink-0 grid place-items-center text-default-400`}><Icon icon="mdi:image-off-outline" width="16"/></div>;
}

/** Search the arr for the right series or movie when the first guess is wrong. */
function ChangeMatch({svc, folder, onPick, onClose}: { svc: ArrService; folder: UnmappedFolder; onPick: (m: ArrLookup) => void; onClose: () => void }) {
    const [term, setTerm] = useState(folder.name);
    const debounced = useDebounce(term.trim(), 400);
    const {data, isFetching, isError, error} = useArrLookup(svc, debounced);
    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    <span>Match {folder.name}</span>
                    <span className="text-xs font-normal text-default-500 truncate">{folder.path}</span>
                </ModalHeader>
                <ModalBody>
                    <Input autoFocus size="sm" aria-label="Search" placeholder={`Search ${ARR_NAME[svc]}`} value={term} onValueChange={setTerm} isClearable
                           startContent={<Icon icon="mdi:magnify" width="18"/>} endContent={isFetching ? <Spinner size="sm"/> : null}/>
                    {isError ? <Problem text={(error as Error).message}/> : (
                        <div className="flex flex-col gap-1 min-h-40">
                            {data?.length === 0 && <p className="text-sm text-default-500 py-6 text-center">Nothing found. Try another name, or the TVDB or TMDB id.</p>}
                            {data?.slice(0, 20).map((m, i) => {
                                const added = !!m.id;
                                return (
                                    <button key={`${m.tvdbId ?? m.tmdbId ?? i}`} type="button" disabled={added} onClick={() => onPick(m)}
                                            className="flex gap-3 items-start text-left rounded-xl p-2 hover:bg-white/[0.05] disabled:opacity-50 disabled:hover:bg-transparent">
                                        <Poster match={m} className="w-10 h-[60px]"/>
                                        <div className="min-w-0 flex-1">
                                            <p className="font-medium text-sm flex items-center gap-2">
                                                <span className="truncate">{label(m)}</span>
                                                {added && <Chip size="sm" variant="flat">Already added</Chip>}
                                            </p>
                                            <p className="text-xs text-default-500">{m.network ?? m.studio ?? ""}</p>
                                            {m.overview && <p className="text-xs text-default-400 line-clamp-2 mt-0.5">{m.overview}</p>}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </ModalBody>
                <ModalFooter><Button variant="light" onPress={onClose}>Cancel</Button></ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function Importer({svc}: { svc: ArrService }) {
    const sonarr = svc === "sonarr";
    const qc = useQueryClient();
    const {data: roots, isLoading, isError, error, refetch, isFetching} = useUnmappedFolders(svc);
    const sonarrProfiles = useSonarrProfiles(sonarr), radarrProfiles = useRadarrProfiles(!sonarr);
    const profiles = (sonarr ? sonarrProfiles.data : radarrProfiles.data) ?? [];
    const importer = useImportFolders(svc);

    const [rootId, setRootId] = useState<string>("");
    const [page, setPage] = useState(1);
    const [chosen, setChosen] = useState<Map<string, ArrLookup>>(new Map());
    const [ticked, setTicked] = useState<Map<string, boolean>>(new Map());
    const [changing, setChanging] = useState<UnmappedFolder | null>(null);
    const [reviewing, setReviewing] = useState(false);
    const [opts, setOpts] = useState<Options>({profile: "", monitor: sonarr ? "all" : "movieOnly", type: "standard", seasonFolder: true, availability: "released", search: false});
    const set = <K extends keyof Options>(key: K) => (value: Options[K]) => setOpts(o => ({...o, [key]: value}));

    const withFolders = useMemo(() => (roots ?? []).filter(r => (r.unmappedFolders?.length ?? 0) > 0), [roots]);
    const root = withFolders.find(r => String(r.id) === rootId) ?? withFolders[0];
    const folders = useMemo(() => [...(root?.unmappedFolders ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true})), [root]);
    const pages = Math.max(1, Math.ceil(folders.length / PAGE));
    const current = Math.min(page, pages);
    const shown = folders.slice((current - 1) * PAGE, current * PAGE);
    const profile = opts.profile || (profiles[0] ? String(profiles[0].id) : "");

    // Only this page is looked up, so a root with hundreds of folders doesn't send hundreds of lookups at once.
    const lookups = useQueries({
        queries: shown.map(f => ({
            queryKey: guessKey(svc, f.name),
            queryFn: () => guess(svc, f.name),
            staleTime: 10 * 60_000,
            retry: false,
        })),
    });
    const guessed = (f: UnmappedFolder) => qc.getQueryData<ArrLookup[]>(guessKey(svc, f.name))?.[0];
    const matchOf = (f: UnmappedFolder) => chosen.get(f.path) ?? guessed(f);
    const canImport = (f: UnmappedFolder) => {
        const m = matchOf(f);
        return !!m && !m.id;
    };
    const isTicked = (f: UnmappedFolder) => canImport(f) && (ticked.get(f.path) ?? true);
    const picked = folders.filter(isTicked);
    const tick = (f: UnmappedFolder, on: boolean) => setTicked(t => new Map(t).set(f.path, on));
    const pageReady = shown.filter(canImport);
    const allOnPage = pageReady.length > 0 && pageReady.every(isTicked);

    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (isError || !roots) return <Problem text={(error as Error | null)?.message ?? `${ARR_NAME[svc]} doesn't answer`}/>;
    if (!root) {
        return <EmptyState icon="mdi:folder-check-outline" title="Nothing to import"
                           body={roots.length ? `Every folder in ${sonarr ? "Sonarr" : "Radarr"}'s root folders belongs to a ${sonarr ? "series" : "movie"}.` : `${ARR_NAME[svc]} has no root folders yet.`}/>;
    }

    const start = () => importer.mutate(picked.map(f => importBody(svc, matchOf(f)!, f, root, {...opts, profile})), {
        onSuccess: () => {
            setReviewing(false);
            setTicked(new Map());
            setChosen(new Map());
        },
    });

    return (
        <div className="flex flex-col gap-4 pb-20">
            <p className="text-sm text-default-500 max-w-3xl">
                Folders in {ARR_NAME[svc]}'s root folders that no {sonarr ? "series" : "movie"} uses yet. Check each guess, change the ones that are wrong,
                then add them. {ARR_NAME[svc]} keeps the files where they are.
            </p>
            <div className="grid grid-cols-2 lg:flex lg:flex-wrap gap-3 items-end">
                {withFolders.length > 1 && (
                    <Select size="sm" label="Root folder" className="col-span-2 lg:w-64" selectedKeys={[String(root.id)]}
                            onSelectionChange={k => {
                                setRootId(String(Array.from(k)[0] ?? ""));
                                setPage(1);
                            }}>
                        {withFolders.map(r => <SelectItem key={String(r.id)} textValue={r.path}>{r.path} · {r.unmappedFolders?.length}</SelectItem>)}
                    </Select>
                )}
                <Select size="sm" label="Quality profile" className="lg:w-48" selectedKeys={profile ? [profile] : []} isRequired
                        onSelectionChange={k => set("profile")(String(Array.from(k)[0] ?? ""))}>
                    {profiles.map(p => <SelectItem key={String(p.id)}>{p.name}</SelectItem>)}
                </Select>
                <Select size="sm" label="Monitor" className="lg:w-48" selectedKeys={[opts.monitor]} onSelectionChange={k => set("monitor")(String(Array.from(k)[0] ?? opts.monitor))}>
                    {(sonarr ? SONARR_MONITOR : RADARR_MONITOR).map(c => <SelectItem key={c.key}>{c.label}</SelectItem>)}
                </Select>
                {sonarr ? (
                    <Select size="sm" label="Series type" className="lg:w-40" selectedKeys={[opts.type]} onSelectionChange={k => set("type")(String(Array.from(k)[0] ?? opts.type))}>
                        {TYPES.map(c => <SelectItem key={c.key}>{c.label}</SelectItem>)}
                    </Select>
                ) : (
                    <Select size="sm" label="Minimum availability" className="lg:w-48" selectedKeys={[opts.availability]}
                            onSelectionChange={k => set("availability")(String(Array.from(k)[0] ?? opts.availability))}>
                        {AVAILABILITY.map(c => <SelectItem key={c.key}>{c.label}</SelectItem>)}
                    </Select>
                )}
                <div className="col-span-2 lg:flex-1 flex flex-wrap items-center gap-4 lg:ml-2 lg:self-center">
                    {sonarr && <Checkbox size="sm" isSelected={opts.seasonFolder} onValueChange={set("seasonFolder")}>Season folders</Checkbox>}
                    <Checkbox size="sm" isSelected={opts.search} onValueChange={set("search")}>
                        Search for {sonarr ? "missing episodes" : "the movie"} when added
                    </Checkbox>
                <Button size="sm" variant="light" className="ml-auto" isLoading={isFetching} startContent={!isFetching && <Icon icon="mdi:refresh" width="16"/>}
                        onPress={() => refetch()}>Rescan</Button>
                </div>
            </div>

            <div className="rounded-2xl bg-content1 ring-1 ring-white/[0.07] overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="text-xs text-default-500 text-left [&>th]:font-medium [&>th]:px-3 [&>th]:py-3 whitespace-nowrap border-b border-white/[0.06]">
                            <th className="w-10 !pl-4">
                                <Checkbox aria-label="Select this page" isSelected={allOnPage} isDisabled={pageReady.length === 0}
                                          isIndeterminate={!allOnPage && pageReady.some(isTicked)}
                                          onValueChange={on => setTicked(t => {
                                              const next = new Map(t);
                                              for (const f of pageReady) next.set(f.path, on);
                                              return next;
                                          })}/>
                            </th>
                            <th>Folder</th>
                            <th className="w-6 hidden sm:table-cell" aria-hidden/>
                            <th>{sonarr ? "Series" : "Movie"}</th>
                            <th className="!pr-4 w-24"/>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                        {shown.map((f, i) => {
                            const q = lookups[i];
                            const match = matchOf(f);
                            const ok = canImport(f);
                            return (
                                <tr key={f.path} className={`[&>td]:px-3 [&>td]:py-2 ${isTicked(f) ? "bg-primary/[0.06]" : ""}`}>
                                    <td className="!pl-4">
                                        <Checkbox aria-label={`Import ${f.name}`} isDisabled={!ok} isSelected={isTicked(f)} onValueChange={on => tick(f, on)}/>
                                    </td>
                                    <td className="max-w-0 w-2/5">
                                        <p className="flex items-center gap-2 min-w-0">
                                            <Icon icon="mdi:folder-outline" width="18" className="text-default-400 shrink-0"/>
                                            <span className="truncate font-medium" title={f.path}>{f.name}</span>
                                        </p>
                                    </td>
                                    <td className="hidden sm:table-cell text-default-400"><Icon icon="mdi:arrow-right" width="16"/></td>
                                    <td className="max-w-0 w-3/5">
                                        {!match && (q?.isLoading || q?.isFetching) ? (
                                            <span className="flex items-center gap-2 text-default-500"><Spinner size="sm"/> Looking it up…</span>
                                        ) : q?.isError && !match ? (
                                            <span className="text-warning text-xs">{(q.error as Error).message}</span>
                                        ) : match ? (
                                            <div className="flex items-center gap-3 min-w-0">
                                                <Poster match={match}/>
                                                <div className="min-w-0">
                                                    <p className="truncate font-medium">{label(match)}</p>
                                                    <p className="text-xs text-default-500 truncate">
                                                        {match.id ? `Already in ${ARR_NAME[svc]}` : chosen.has(f.path) ? "Chosen by you" : (match.network ?? match.studio ?? "Best guess")}
                                                    </p>
                                                </div>
                                            </div>
                                        ) : <span className="text-default-500">No match found</span>}
                                    </td>
                                    <td className="!pr-4 text-right">
                                        <Button size="sm" variant="flat" onPress={() => setChanging(f)}>{match ? "Change" : "Find"}</Button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {pages > 1 && <Pagination className="self-center" showControls page={current} total={pages} onChange={setPage}/>}

            <AnimatePresence>
                {picked.length > 0 && !reviewing && (
                    <motion.div initial={{y: 40, opacity: 0}} animate={{y: 0, opacity: 1}} exit={{y: 40, opacity: 0}}
                                className="fixed bottom-[var(--floating-bar-bottom)] inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
                        <div role="toolbar" aria-label="Selection" className="pointer-events-auto flex items-center gap-2 rounded-2xl bg-content2 ring-1 ring-white/10 shadow-2xl pl-5 pr-2 py-2">
                            <span className="text-sm font-medium mr-2 whitespace-nowrap">{picked.length} selected</span>
                            <Button size="sm" variant="light" onPress={() => setTicked(new Map(folders.map(f => [f.path, false])))}>Clear</Button>
                            <Button size="sm" color="primary" isDisabled={!profile} onPress={() => setReviewing(true)}>Import {picked.length}</Button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {changing && <ChangeMatch svc={svc} folder={changing} onClose={() => setChanging(null)} onPick={m => {
                setChosen(c => new Map(c).set(changing.path, m));
                tick(changing, true);
                setChanging(null);
            }}/>}

            <Modal isOpen={reviewing} onClose={() => setReviewing(false)} size="lg" backdrop="blur" scrollBehavior="inside">
                <ModalContent>
                    <ModalHeader>Import {picked.length} {noun(svc, picked.length)}?</ModalHeader>
                    <ModalBody className="gap-3">
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                            <dt className="text-default-500">Root folder</dt><dd>{root.path}</dd>
                            <dt className="text-default-500">Quality profile</dt><dd>{profiles.find(p => String(p.id) === profile)?.name}</dd>
                            <dt className="text-default-500">Monitor</dt><dd>{(sonarr ? SONARR_MONITOR : RADARR_MONITOR).find(c => c.key === opts.monitor)?.label}</dd>
                            <dt className="text-default-500">Search</dt><dd>{opts.search ? `Yes, ${ARR_NAME[svc]} starts searching` : "No"}</dd>
                        </dl>
                        <ul className="text-sm divide-y divide-white/[0.05] rounded-xl bg-content2/50 px-3 max-h-72 overflow-y-auto">
                            {picked.map(f => (
                                <li key={f.path} className="py-1.5 flex items-center gap-2 min-w-0">
                                    <span className="truncate text-default-500 w-2/5" title={f.path}>{f.name}</span>
                                    <Icon icon="mdi:arrow-right" width="14" className="text-default-400 shrink-0"/>
                                    <span className="truncate">{label(matchOf(f)!)}</span>
                                </li>
                            ))}
                        </ul>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setReviewing(false)}>Back</Button>
                        <Button color="primary" isLoading={importer.isPending} onPress={start}>Import</Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}

/** Add series and movies for folders already in Sonarr's and Radarr's root folders. */
export default function LibraryImport() {
    const [params, setParams] = useSearchParams();
    const tab = params.get("tab") === "movies" ? "movies" : "series";
    return (
        <div className="flex flex-col gap-4">
            <Tabs variant="underlined" aria-label="Import folders" selectedKey={tab} onSelectionChange={k => setParams({tab: String(k)}, {replace: true})}>
                <Tab key="series" title="Series"/>
                <Tab key="movies" title="Movies"/>
            </Tabs>
            <Importer key={tab} svc={tab === "movies" ? "radarr" : "sonarr"}/>
        </div>
    );
}
