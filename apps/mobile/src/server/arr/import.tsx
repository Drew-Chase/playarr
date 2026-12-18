// Import folders on the phone, as the web's LibraryImport: folders in Sonarr's
// and Radarr's root folders that no series or movie uses yet, each with a
// guess at what it is. Check the guesses, change the wrong ones, then add
// them. Needs arr.manage.
import {useMemo, useRef, useState} from "react";
import {ActivityIndicator, FlatList, Pressable, Text, View} from "react-native";
import {useQueries, useQueryClient} from "@tanstack/react-query";
import {
    ARR_NAME, arrApi, type ArrLookup, type ArrRootFolder, type ArrService, arrPoster, type UnmappedFolder, useRadarrProfiles, useSonarrProfiles,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, Tabs} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {Check, type Choice, Choose, Loading, Pager, Poster, ScrollSheet, SelectionBar, Toggle, useDebounced} from "./common";
import {errText, useArrLookup, useImportFolders, useUnmappedFolders} from "@playarr/app-native";

const PAGE = 25;

const SONARR_MONITOR: Choice[] = [
    {key: "all", label: "All episodes"}, {key: "future", label: "Future episodes"}, {key: "missing", label: "Missing episodes"},
    {key: "existing", label: "Existing episodes"}, {key: "firstSeason", label: "First season"}, {key: "lastSeason", label: "Last season"},
    {key: "pilot", label: "Pilot episode"}, {key: "none", label: "Nothing"},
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

/** Look a folder up by its name; when that finds nothing, again without a trailing year. */
async function guess(svc: ArrService, folder: string): Promise<ArrLookup[]> {
    const found = await arrApi.lookup(svc, folder);
    const bare = folder.replace(/\s*[([]\d{4}[)\]]\s*$/, "").trim();
    return found.length || bare === folder || !bare ? found : arrApi.lookup(svc, bare);
}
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
    return {...common, minimumAvailability: o.availability, monitored: o.monitor !== "none", addOptions: {monitor: o.monitor, searchForMovie: o.search}};
}

/** Search the arr for the right series or movie when the first guess is wrong. */
function ChangeMatch({svc, folder, onPick, onClose}: { svc: ArrService; folder: UnmappedFolder; onPick: (m: ArrLookup) => void; onClose: () => void }) {
    const [term, setTerm] = useState(folder.name);
    const debounced = useDebounced(term.trim());
    const {data, isFetching, isError, error} = useArrLookup(svc, debounced);
    return (
        <ScrollSheet title={`Match ${folder.name}`} onClose={onClose}>
            <Text className="text-default-500 text-xs" numberOfLines={2}>{folder.path}</Text>
            <Input placeholder={`Search ${ARR_NAME[svc]}`} value={term} onChangeText={setTerm} autoCorrect={false} accessibilityLabel="Search"/>
            {isFetching ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
            {isError ? <Text className="text-danger text-sm">{errText(error)}</Text> : null}
            {data?.length === 0 ? <Text className="text-default-500 text-sm py-4 text-center">Nothing found. Try another name, or the TVDB or TMDB id.</Text> : null}
            {data?.slice(0, 20).map((m, i) => {
                const added = !!m.id;
                return (
                    <Pressable key={`${m.tvdbId ?? m.tmdbId ?? i}`} disabled={added} onPress={() => onPick(m)} accessibilityRole="button" accessibilityLabel={label(m)}
                               className="flex-row gap-3 items-start rounded-medium p-2 active:bg-content2" style={{opacity: added ? 0.5 : 1}}>
                        <Poster uri={arrPoster(m.images)}/>
                        <View className="flex-1 gap-0.5">
                            <Text className="text-foreground text-sm font-medium" numberOfLines={2}>{label(m)}</Text>
                            {added ? <Chip>Already added</Chip> : null}
                            {m.network ?? m.studio ? <Text className="text-default-500 text-xs">{m.network ?? m.studio}</Text> : null}
                            {m.overview ? <Text className="text-default-400 text-xs" numberOfLines={2}>{m.overview}</Text> : null}
                        </View>
                    </Pressable>
                );
            })}
        </ScrollSheet>
    );
}

function Importer({svc}: { svc: ArrService }) {
    const sonarr = svc === "sonarr";
    const qc = useQueryClient();
    const {data: roots, isLoading, isError, error, refetch, isFetching} = useUnmappedFolders(svc);
    const sonarrProfiles = useSonarrProfiles(sonarr), radarrProfiles = useRadarrProfiles(!sonarr);
    const profiles = (sonarr ? sonarrProfiles.data : radarrProfiles.data) ?? [];
    const importer = useImportFolders(svc);

    const [rootId, setRootId] = useState("");
    const [page, setPage] = useState(1);
    const listRef = useRef<FlatList<UnmappedFolder>>(null);
    const [chosen, setChosen] = useState<Map<string, ArrLookup>>(new Map());
    const [ticked, setTicked] = useState<Map<string, boolean>>(new Map());
    const [changing, setChanging] = useState<UnmappedFolder | null>(null);
    const [sheet, setSheet] = useState<"options" | "review" | null>(null);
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
        queries: shown.map(f => ({queryKey: guessKey(svc, f.name), queryFn: () => guess(svc, f.name), staleTime: 10 * 60_000, retry: false})),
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

    if (isLoading) return <Loading/>;
    if (isError || !roots) return <Empty title={`${ARR_NAME[svc]} doesn't answer`} text={error ? errText(error) : undefined}/>;
    if (!root) {
        return <Empty icon={<Icon icon="mdi:folder-check-outline" size={40} color={colors.default[400]}/>} title="Nothing to import"
                      text={roots.length ? `Every folder in ${ARR_NAME[svc]}'s root folders belongs to a ${sonarr ? "series" : "movie"}.` : `${ARR_NAME[svc]} has no root folders yet.`}/>;
    }
    const monitorChoices = sonarr ? SONARR_MONITOR : RADARR_MONITOR;
    const start = () => importer.mutate(picked.map(f => importBody(svc, matchOf(f)!, f, root, {...opts, profile})), {
        onSuccess: () => {
            setSheet(null);
            setTicked(new Map());
            setChosen(new Map());
        },
    });

    return (
        <View className="flex-1">
            <FlatList
                ref={listRef} data={shown} keyExtractor={f => f.path} contentContainerClassName="pb-28"
                ListHeaderComponent={(
                    <View className="px-4 pb-2 gap-3">
                        <Text className="text-default-500 text-sm">
                            Folders in {ARR_NAME[svc]}'s root folders that no {sonarr ? "series" : "movie"} uses yet. Check each guess, change the ones that are
                            wrong, then add them. {ARR_NAME[svc]} keeps the files where they are.
                        </Text>
                        {withFolders.length > 1 ? (
                            <Choose label="Root folder" value={String(root.id)} onChange={v => {
                                setRootId(v);
                                setPage(1);
                            }} choices={withFolders.map(r => ({key: String(r.id), label: `${r.path} · ${r.unmappedFolders?.length}`}))}/>
                        ) : null}
                        <View className="flex-row items-center gap-2">
                            <Check on={allOnPage} partial={pageReady.some(isTicked)} label="Select this page" disabled={!pageReady.length}
                                   onPress={() => setTicked(t => {
                                       const next = new Map(t);
                                       for (const f of pageReady) next.set(f.path, !allOnPage);
                                       return next;
                                   })}/>
                            <Text className="text-default-500 text-xs flex-1">{folders.length} folders</Text>
                            <Button size="sm" variant="flat" icon="mdi:tune-variant" onPress={() => setSheet("options")}>Options</Button>
                            <Button size="sm" variant="light" pill icon="mdi:refresh" isLoading={isFetching} accessibilityLabel="Rescan" onPress={() => void refetch()}/>
                        </View>
                    </View>
                )}
                ListFooterComponent={<Pager page={current} pages={pages} onChange={p => {
                    setPage(p);
                    listRef.current?.scrollToOffset({offset: 0, animated: false});
                }}/>}
                renderItem={({item: f, index: i}) => {
                    const q = lookups[i];
                    const match = matchOf(f);
                    const ok = canImport(f);
                    return (
                        <View className={`flex-row items-center gap-3 px-4 py-2.5 border-b border-divider ${isTicked(f) ? "bg-primary/5" : ""}`}>
                            <Check on={isTicked(f)} label={`Import ${f.name}`} disabled={!ok} onPress={() => tick(f, !isTicked(f))}/>
                            <View className="flex-1 gap-1">
                                <View className="flex-row items-center gap-1.5">
                                    <Icon icon="mdi:folder-outline" size={16} color={colors.default[400]}/>
                                    <Text className="flex-1 text-foreground text-sm font-medium" numberOfLines={1}>{f.name}</Text>
                                </View>
                                {!match && (q?.isLoading || q?.isFetching) ? (
                                    <View className="flex-row items-center gap-2"><ActivityIndicator size="small" color={colors.primary.DEFAULT}/>
                                        <Text className="text-default-500 text-xs">Looking it up…</Text></View>
                                ) : q?.isError && !match ? (
                                    <Text className="text-warning text-xs">{errText(q.error)}</Text>
                                ) : match ? (
                                    <View className="flex-row items-center gap-2">
                                        <Poster uri={arrPoster(match.images)} width={28}/>
                                        <View className="flex-1">
                                            <Text className="text-foreground text-xs font-medium" numberOfLines={1}>{label(match)}</Text>
                                            <Text className="text-default-500 text-xs" numberOfLines={1}>
                                                {match.id ? `Already in ${ARR_NAME[svc]}` : chosen.has(f.path) ? "Chosen by you" : (match.network ?? match.studio ?? "Best guess")}
                                            </Text>
                                        </View>
                                    </View>
                                ) : <Text className="text-default-500 text-xs">No match found</Text>}
                            </View>
                            <Button size="sm" variant="flat" onPress={() => setChanging(f)}>{match ? "Change" : "Find"}</Button>
                        </View>
                    );
                }}
            />
            {!sheet && !changing ? (
                <SelectionBar count={picked.length}>
                    <Button size="sm" variant="light" onPress={() => setTicked(new Map(folders.map(f => [f.path, false])))}>Clear</Button>
                    <Button size="sm" color="primary" isDisabled={!profile} onPress={() => setSheet("review")}>{`Import ${picked.length}`}</Button>
                </SelectionBar>
            ) : null}

            {changing ? <ChangeMatch svc={svc} folder={changing} onClose={() => setChanging(null)} onPick={m => {
                setChosen(c => new Map(c).set(changing.path, m));
                tick(changing, true);
                setChanging(null);
            }}/> : null}

            {sheet === "options" ? (
                <ScrollSheet title="Add them with" onClose={() => setSheet(null)} actions={<Button color="primary" onPress={() => setSheet(null)}>Done</Button>}>
                    <Choose label="Quality profile" value={profile} onChange={set("profile")} choices={profiles.map(p => ({key: String(p.id), label: p.name}))}/>
                    <Choose label="Monitor" value={opts.monitor} onChange={set("monitor")} choices={monitorChoices}/>
                    {sonarr
                        ? <Choose label="Series type" value={opts.type} onChange={set("type")} choices={TYPES}/>
                        : <Choose label="Minimum availability" value={opts.availability} onChange={set("availability")} choices={AVAILABILITY}/>}
                    {sonarr ? <Toggle title="Season folders" value={opts.seasonFolder} onChange={set("seasonFolder")}/> : null}
                    <Toggle title={`Search for ${sonarr ? "missing episodes" : "the movie"} when added`} value={opts.search} onChange={set("search")}/>
                </ScrollSheet>
            ) : null}

            {sheet === "review" ? (
                <ScrollSheet title={`Import ${picked.length} ${noun(svc, picked.length)}?`} onClose={() => setSheet(null)}
                             actions={<>
                                 <Button variant="flat" onPress={() => setSheet("options")}>Options</Button>
                                 <Button color="primary" isLoading={importer.isPending} onPress={start}>Import</Button>
                             </>}>
                    {[["Root folder", root.path], ["Quality profile", profiles.find(p => String(p.id) === profile)?.name],
                        ["Monitor", monitorChoices.find(c => c.key === opts.monitor)?.label],
                        ["Search", opts.search ? `Yes, ${ARR_NAME[svc]} starts searching` : "No"]].map(([k, v]) => (
                        <View key={k} className="flex-row gap-3">
                            <Text className="text-default-500 text-sm w-28">{k}</Text>
                            <Text className="text-foreground text-sm flex-1">{v}</Text>
                        </View>
                    ))}
                    <View className="rounded-large bg-content2 px-3 py-1">
                        {picked.map(f => (
                            <View key={f.path} className="flex-row items-center gap-2 py-1.5">
                                <Text className="text-default-500 text-xs flex-1" numberOfLines={1}>{f.name}</Text>
                                <Icon icon="mdi:arrow-right" size={14} color={colors.default[400]}/>
                                <Text className="text-foreground text-xs flex-1" numberOfLines={1}>{label(matchOf(f)!)}</Text>
                            </View>
                        ))}
                    </View>
                </ScrollSheet>
            ) : null}
        </View>
    );
}

const TABS = [{key: "series", title: "Series"}, {key: "movies", title: "Movies"}];

/** Add series and movies for folders already in Sonarr's and Radarr's root folders. */
export function LibraryImport() {
    const [tab, setTab] = useState("series");
    return (
        <View className="flex-1">
            <View className="px-3 pt-1 pb-2"><Tabs tabs={TABS} selected={tab} onChange={setTab}/></View>
            <Importer key={tab} svc={tab === "movies" ? "radarr" : "sonarr"}/>
        </View>
    );
}
