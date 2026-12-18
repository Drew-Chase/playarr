// The library editor on the phone, as the web's LibraryEditor and SeasonPass
// (apps/web/src/components/arr): every series or movie, filtered and sorted,
// to select many and change their monitoring, quality profile, root folder,
// tags and the rest, or delete them; and every series' seasons to switch
// monitoring. Needs arr.manage.
import {useMemo, useState} from "react";
import {Alert, FlatList, Pressable, Switch, Text, View} from "react-native";
import {
    ARR_NAME, type ArrService, type ArrTag, type BulkEdit, type RadarrMovie, type SonarrSeason, type SonarrSeries, useRadarrMovies, useRadarrProfiles,
    useRadarrRootFolders, useSonarrProfiles, useSonarrRootFolders, useSonarrSeries,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Tabs} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {Check, type Choice, Choose, ChooseMany, Loading, ScrollSheet, SearchField, SelectionBar, Toggle} from "./common";
import {errText, useArrBulk, useArrTags, useSeasonPass} from "./hooks";

type Media = SonarrSeries | RadarrMovie;
type SortKey = "title" | "quality" | "root" | "size";

const sizeOf = (m: Media) => ("seasons" in m ? m.statistics?.sizeOnDisk : m.sizeOnDisk) ?? 0;
const TYPES: Choice[] = [{key: "standard", label: "Standard"}, {key: "daily", label: "Daily"}, {key: "anime", label: "Anime"}];
const AVAILABILITY: Choice[] = [{key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"}, {key: "released", label: "Released"}];
const YES_NO = (yes: string, no: string): Choice[] => [{key: "true", label: yes}, {key: "false", label: no}];
const titles = (n: number) => `${n} ${n === 1 ? "title" : "titles"}`;
const SORTS: Choice[] = [
    {key: "title", label: "Title"}, {key: "quality", label: "Quality profile"}, {key: "root", label: "Folder"}, {key: "size", label: "Size, largest first"},
];
const keep = (choices: Choice[], label = "No change"): Choice[] => [{key: "", label}, ...choices];

/** What to change on the selected titles; untouched fields stay as each title has them. */
function EditSheet({svc, ids, profiles, roots, tags, onClose, onDone}: {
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
    const save = () => edit.mutate({ids, ...changes}, {onSuccess: onDone});
    return (
        <ScrollSheet title={`Edit ${titles(ids.length)}`} onClose={onClose}
                     actions={<>
                         <Button variant="flat" onPress={onClose}>Cancel</Button>
                         <Button color="primary" isDisabled={!Object.keys(changes).length} isLoading={edit.isPending}
                                 onPress={() => applyTags === "replace" && !tagIds.length
                                     ? Alert.alert("Remove every tag?", `Saving removes every tag from ${titles(ids.length)}.`, [
                                         {text: "Cancel", style: "cancel"}, {text: "Save", style: "destructive", onPress: save}])
                                     : save()}>Save</Button>
                     </>}>
            <Choose label="Monitored" value={v.monitored} onChange={set("monitored")} choices={keep(YES_NO("Monitored", "Not monitored"))}/>
            <Choose label="Quality profile" value={v.quality} onChange={set("quality")} choices={keep(profiles)}/>
            {svc === "sonarr" ? (
                <>
                    <Choose label="Series type" value={v.type} onChange={set("type")} choices={keep(TYPES)}/>
                    <Choose label="Season folders" value={v.folders} onChange={set("folders")} choices={keep(YES_NO("Use season folders", "Don't use them"))}/>
                    <Choose label="New seasons" value={v.newSeasons} onChange={set("newSeasons")}
                            choices={keep([{key: "all", label: "Monitor them"}, {key: "none", label: "Don't monitor them"}])}/>
                </>
            ) : <Choose label="Minimum availability" value={v.availability} onChange={set("availability")} choices={keep(AVAILABILITY)}/>}
            <Choose label="Root folder" value={v.root} onChange={set("root")} choices={keep(roots)}/>
            {v.root ? (
                <View className="rounded-medium bg-warning/10 px-3 py-1">
                    <Toggle title="Move the files to the new folder" value={moveFiles} onChange={setMoveFiles}
                            detail={moveFiles ? `${ARR_NAME[svc]} moves the existing files, which can take a while.` : `Only the path in ${ARR_NAME[svc]} changes; move the files yourself.`}/>
                </View>
            ) : null}
            <ChooseMany label="Tags" values={tagIds} onChange={setTagIds} placeholder={applyTags === "replace" ? "No tags" : "No change"}
                        choices={tags.map(t => ({key: String(t.id), label: t.label}))}/>
            <Choose label="Apply tags" value={applyTags} onChange={k => setApplyTags(k as typeof applyTags)}
                    choices={[{key: "add", label: "Add to the tags they have"}, {key: "remove", label: "Remove these tags"}, {key: "replace", label: "Replace all their tags"}]}/>
            {applyTags === "replace" && !tagIds.length ? <Text className="text-warning text-xs">Saving now removes every tag from these titles.</Text> : null}
        </ScrollSheet>
    );
}

function DeleteSheet({svc, media, onClose, onDone}: { svc: ArrService; media: Media[]; onClose: () => void; onDone: () => void }) {
    const {remove} = useArrBulk(svc);
    const [deleteFiles, setDeleteFiles] = useState(false);
    const [addExclusion, setAddExclusion] = useState(false);
    const size = media.reduce((n, m) => n + sizeOf(m), 0);
    const go = () => Alert.alert(`Delete ${titles(media.length)} from ${ARR_NAME[svc]}?`,
        deleteFiles ? `Their folders are deleted with everything in them (${formatBytes(size)}). This can't be undone.` : "The files stay on disk, so Plex keeps showing them.", [
            {text: "Cancel", style: "cancel"},
            {text: deleteFiles ? "Delete with files" : "Delete", style: "destructive",
                onPress: () => remove.mutate({ids: media.map(m => m.id), deleteFiles, addExclusion}, {onSuccess: onDone})},
        ]);
    return (
        <ScrollSheet title={`Delete ${titles(media.length)}?`} onClose={onClose}
                     actions={<>
                         <Button variant="flat" onPress={onClose}>Cancel</Button>
                         <Button color="danger" isLoading={remove.isPending} onPress={go}>{deleteFiles ? "Delete with files" : "Delete"}</Button>
                     </>}>
            <View className="rounded-large bg-content2 px-3 py-1">
                {media.slice(0, 50).map(m => (
                    <View key={m.id} className="flex-row gap-3 py-1">
                        <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>{m.title}</Text>
                        <Text className="text-default-500 text-sm">{formatBytes(sizeOf(m))}</Text>
                    </View>
                ))}
                {media.length > 50 ? <Text className="text-default-500 text-xs py-1">and {media.length - 50} more</Text> : null}
            </View>
            <Toggle title={`Delete their files from disk (${formatBytes(size)})`} value={deleteFiles} onChange={setDeleteFiles} danger/>
            <Toggle title="Don't add them again from import lists" value={addExclusion} onChange={setAddExclusion}/>
            <Text className={`text-sm ${deleteFiles ? "text-danger" : "text-default-500"}`}>
                {deleteFiles ? "The folders are deleted with everything in them." : "The files stay on disk, so Plex keeps showing them."}
            </Text>
        </ScrollSheet>
    );
}

/** A small button that opens a filter's choices in place. */
function FilterSheet({filter, profiles, tags, sort, onFilter, onSort, onClose}: {
    filter: { monitored: string; quality: string; tag: string }; profiles: Choice[]; tags: ArrTag[]; sort: SortKey;
    onFilter: (f: Partial<{ monitored: string; quality: string; tag: string }>) => void; onSort: (k: SortKey) => void; onClose: () => void;
}) {
    return (
        <ScrollSheet title="Filter and sort" onClose={onClose} actions={<Button color="primary" onPress={onClose}>Done</Button>}>
            <Choose label="Monitored" value={filter.monitored} onChange={v => onFilter({monitored: v})} choices={keep(YES_NO("Monitored", "Not monitored"), "Any")}/>
            <Choose label="Quality profile" value={filter.quality} onChange={v => onFilter({quality: v})} choices={keep(profiles, "Any")}/>
            <Choose label="Tag" value={filter.tag} onChange={v => onFilter({tag: v})}
                    choices={keep([{key: "none", label: "No tags"}, ...tags.map(t => ({key: String(t.id), label: t.label}))], "Any")}/>
            <Choose label="Sort by" value={sort} onChange={v => onSort(v as SortKey)} choices={SORTS}/>
        </ScrollSheet>
    );
}

function MassEditor({svc}: { svc: ArrService }) {
    const sonarr = svc === "sonarr";
    const series = useSonarrSeries(sonarr);
    const movies = useRadarrMovies(!sonarr);
    const sonarrProfiles = useSonarrProfiles(sonarr), radarrProfiles = useRadarrProfiles(!sonarr);
    const sonarrRoots = useSonarrRootFolders(sonarr), radarrRoots = useRadarrRootFolders(!sonarr);
    const {data: tags = []} = useArrTags(svc);
    const list = sonarr ? series : movies;
    const data = list.data as Media[] | undefined;
    const profileData = sonarr ? sonarrProfiles.data : radarrProfiles.data;
    const profiles = useMemo(() => (profileData ?? []).map(p => ({key: String(p.id), label: p.name})), [profileData]);
    const roots = ((sonarr ? sonarrRoots.data : radarrRoots.data) ?? []).map(r => ({key: r.path, label: r.path}));

    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState({monitored: "", quality: "", tag: ""});
    const [sort, setSort] = useState<SortKey>("title");
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [dialog, setDialog] = useState<"edit" | "delete" | "filter" | null>(null);

    const profileName = (id: number) => profiles.find(p => p.key === String(id))?.label ?? "–";
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        const name = new Map(profiles.map(p => [p.key, p.label]));
        const by: Record<SortKey, (a: Media, b: Media) => number> = {
            title: () => 0,
            quality: (a, b) => (name.get(String(a.qualityProfileId)) ?? "").localeCompare(name.get(String(b.qualityProfileId)) ?? ""),
            root: (a, b) => a.path.localeCompare(b.path),
            size: (a, b) => sizeOf(b) - sizeOf(a),
        };
        return (data ?? [])
            .filter(m => (!q || m.title.toLowerCase().includes(q))
                && (!filter.monitored || String(m.monitored) === filter.monitored)
                && (!filter.quality || String(m.qualityProfileId) === filter.quality)
                && (!filter.tag || (filter.tag === "none" ? !m.tags?.length : m.tags?.includes(Number(filter.tag)))))
            .sort((a, b) => by[sort](a, b) || a.title.localeCompare(b.title, undefined, {numeric: true}));
    }, [data, search, filter, sort, profiles]);

    if (list.isLoading) return <Loading/>;
    if (list.isError || !data) return <Empty title={`${ARR_NAME[svc]} doesn't answer`} text={list.error ? errText(list.error) : undefined}/>;

    // Only what the filters show counts, so nothing unseen is changed.
    const chosen = rows.filter(m => picked.has(m.id));
    const all = chosen.length === rows.length && rows.length > 0;
    const filtered = !!(filter.monitored || filter.quality || filter.tag) || sort !== "title";
    const toggle = (id: number) => setPicked(p => {
        const next = new Set(p);
        if (!next.delete(id)) next.add(id);
        return next;
    });
    const done = () => {
        setDialog(null);
        setPicked(new Set());
    };

    return (
        <View className="flex-1">
            <FlatList
                data={rows} keyExtractor={m => String(m.id)} contentContainerClassName="pb-28" keyboardShouldPersistTaps="handled"
                ListHeaderComponent={(
                    <View className="px-4 pb-2 gap-2">
                        <View className="flex-row items-center gap-2">
                            <View className="flex-1"><SearchField value={search} onChange={setSearch} placeholder="Search titles"/></View>
                            <Button variant={filtered ? "flat" : "light"} color={filtered ? "primary" : "default"} pill icon="mdi:filter-variant"
                                    accessibilityLabel="Filter and sort" onPress={() => setDialog("filter")}/>
                        </View>
                        <View className="flex-row items-center gap-3">
                            <Check on={all} partial={chosen.length > 0} label={`Select all ${rows.length}`} disabled={!rows.length}
                                   onPress={() => setPicked(new Set(all ? [] : rows.map(m => m.id)))}/>
                            <Text className="text-default-500 text-xs">{rows.length === data.length ? titles(rows.length) : `${rows.length} of ${titles(data.length)}`}</Text>
                        </View>
                    </View>
                )}
                ListEmptyComponent={<Empty icon={<Icon icon="mdi:filter-off-outline" size={40} color={colors.default[400]}/>}
                                           title={data.length ? "Nothing matches" : "Nothing here yet"}
                                           text={data.length ? "Try other filters or another search." : `${ARR_NAME[svc]} has no titles.`}/>}
                renderItem={({item: m}) => {
                    const on = picked.has(m.id);
                    const kind = "seasons" in m ? TYPES.find(t => t.key === m.seriesType)?.label : AVAILABILITY.find(a => a.key === m.minimumAvailability)?.label;
                    const tagNames = m.tags?.map(t => tags.find(x => x.id === t)?.label ?? `#${t}`) ?? [];
                    return (
                        <Pressable onPress={() => toggle(m.id)} accessibilityRole="checkbox" accessibilityState={{checked: on}} accessibilityLabel={m.title}
                                   className={`flex-row items-center gap-3 px-4 py-2.5 border-b border-divider ${on ? "bg-primary/10" : "active:bg-content1"}`}>
                            <Check on={on} label={`Select ${m.title}`} onPress={() => toggle(m.id)}/>
                            <View className="flex-1 gap-0.5">
                                <View className="flex-row items-center gap-1.5">
                                    <Icon icon={m.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} size={16} color={m.monitored ? colors.primary.DEFAULT : colors.default[400]}/>
                                    <Text className="flex-1 text-foreground text-sm font-medium" numberOfLines={1}>
                                        {m.title}{m.year ? <Text className="text-default-500 font-normal"> {m.year}</Text> : null}
                                    </Text>
                                </View>
                                <Text className="text-default-500 text-xs" numberOfLines={1}>{[profileName(m.qualityProfileId), kind, formatBytes(sizeOf(m))].filter(Boolean).join(" · ")}</Text>
                                <Text className="text-default-400 text-xs" numberOfLines={1}>{[m.path, ...tagNames].join(" · ")}</Text>
                            </View>
                        </Pressable>
                    );
                }}
            />
            {!dialog ? (
                <SelectionBar count={chosen.length}>
                    <Button size="sm" variant="light" onPress={() => setPicked(new Set())}>Clear</Button>
                    <Button size="sm" variant="flat" color="danger" onPress={() => setDialog("delete")}>Delete</Button>
                    <Button size="sm" color="primary" onPress={() => setDialog("edit")}>Edit</Button>
                </SelectionBar>
            ) : null}
            {dialog === "filter" ? (
                <FilterSheet filter={filter} profiles={profiles} tags={tags} sort={sort} onSort={setSort} onClose={() => setDialog(null)}
                             onFilter={f => setFilter(cur => ({...cur, ...f}))}/>
            ) : null}
            {dialog === "edit" ? <EditSheet svc={svc} ids={chosen.map(m => m.id)} profiles={profiles} roots={roots} tags={tags} onClose={() => setDialog(null)} onDone={done}/> : null}
            {dialog === "delete" ? <DeleteSheet svc={svc} media={chosen} onClose={() => setDialog(null)} onDone={done}/> : null}
        </View>
    );
}

/* Season pass ───────────────────────────────────────────────────────────── */

const MONITOR: Choice[] = [
    ["all", "All episodes"], ["future", "Future episodes"], ["missing", "Missing episodes"], ["existing", "Existing episodes"],
    ["recent", "Recent episodes"], ["pilot", "Only the pilot"], ["firstSeason", "First season"], ["lastSeason", "Last season"],
    ["monitorSpecials", "Add specials"], ["unmonitorSpecials", "Leave out specials"], ["none", "Nothing"],
].map(([key, label]) => ({key, label}));

function SeasonChip({season, title, disabled, onPress}: { season: SonarrSeason; title: string; disabled: boolean; onPress: () => void }) {
    const name = season.seasonNumber === 0 ? "Specials" : `Season ${season.seasonNumber}`;
    const {episodeFileCount: have = 0, totalEpisodeCount: total = 0} = season.statistics ?? {};
    return (
        <Pressable onPress={onPress} disabled={disabled} accessibilityRole="switch" accessibilityState={{checked: season.monitored, disabled}}
                   accessibilityLabel={`${title}, ${name}: ${have} of ${total} episodes, ${season.monitored ? "monitored" : "not monitored"}`}
                   className={`flex-row items-center gap-1 h-8 px-2.5 rounded-medium ${season.monitored ? "bg-primary/15" : "bg-default-100"}`}
                   style={{opacity: disabled ? 0.6 : 1}}>
            <Icon icon={season.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} size={14} color={season.monitored ? colors.primary.DEFAULT : colors.default[500]}/>
            <Text className={`text-xs font-medium ${season.monitored ? "text-foreground" : "text-default-500"}`}>
                {season.seasonNumber === 0 ? "SP" : `S${String(season.seasonNumber).padStart(2, "0")}`}
            </Text>
            <Text className={`text-xs ${total > 0 && have >= total ? "text-success" : "text-default-500"}`}>{have}/{total}</Text>
        </Pressable>
    );
}

function SeasonPass() {
    const {data, isLoading, isError, error} = useSonarrSeries();
    const pass = useSeasonPass();
    const [search, setSearch] = useState("");
    const [onlyMonitored, setOnlyMonitored] = useState(false);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [applying, setApplying] = useState(false);
    const [monitor, setMonitor] = useState("all");
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (data ?? []).filter(s => (!q || s.title.toLowerCase().includes(q)) && (!onlyMonitored || s.monitored))
            .sort((a, b) => a.title.localeCompare(b.title, undefined, {numeric: true}));
    }, [data, search, onlyMonitored]);

    if (isLoading) return <Loading/>;
    if (isError || !data) return <Empty title="Sonarr doesn't answer" text={error ? errText(error) : undefined}/>;
    const chosen = rows.filter(s => picked.has(s.id));
    const all = rows.length > 0 && chosen.length === rows.length;
    const busy = (s: SonarrSeries) => pass.isPending && !!pass.variables?.series.some(x => x.id === s.id);
    const toggleSeason = (s: SonarrSeries, n: number) => pass.mutate({
        series: [{id: s.id, seasons: s.seasons.map(x => ({seasonNumber: x.seasonNumber, monitored: x.seasonNumber === n ? !x.monitored : x.monitored}))}],
    });
    const toggle = (id: number) => setPicked(p => {
        const next = new Set(p);
        if (!next.delete(id)) next.add(id);
        return next;
    });

    return (
        <View className="flex-1">
            <FlatList
                data={rows} keyExtractor={s => String(s.id)} contentContainerClassName="pb-28" keyboardShouldPersistTaps="handled"
                ListHeaderComponent={(
                    <View className="px-4 pb-2 gap-2">
                        <SearchField value={search} onChange={setSearch} placeholder="Search series"/>
                        <View className="flex-row items-center gap-3">
                            <Check on={all} partial={chosen.length > 0} label={`Select all ${rows.length}`} disabled={!rows.length}
                                   onPress={() => setPicked(new Set(all ? [] : rows.map(s => s.id)))}/>
                            <Text className="text-default-500 text-xs flex-1">{rows.length} series</Text>
                            <Text className="text-foreground text-sm">Monitored only</Text>
                            <Switch value={onlyMonitored} onValueChange={setOnlyMonitored} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel="Monitored only"/>
                        </View>
                    </View>
                )}
                ListEmptyComponent={<Empty icon={<Icon icon="mdi:television-off" size={40} color={colors.default[400]}/>} title="No series"
                                           text={data.length ? "Nothing matches." : "Sonarr has no series yet."}/>}
                renderItem={({item: s}) => (
                    <View className={`px-4 py-3 gap-2 border-b border-divider ${picked.has(s.id) ? "bg-primary/10" : ""}`}>
                        <View className="flex-row items-center gap-2">
                            <Check on={picked.has(s.id)} label={`Select ${s.title}`} onPress={() => toggle(s.id)}/>
                            <Button size="sm" variant="light" pill isDisabled={busy(s)} icon={s.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"}
                                    color={s.monitored ? "primary" : "default"} accessibilityLabel={s.monitored ? `Stop monitoring ${s.title}` : `Monitor ${s.title}`}
                                    onPress={() => pass.mutate({series: [{id: s.id, monitored: !s.monitored}]})}/>
                            <Text className={`flex-1 text-sm font-medium ${s.monitored ? "text-foreground" : "text-default-500"}`} numberOfLines={1}>{s.title}</Text>
                        </View>
                        <View className="flex-row flex-wrap gap-1.5" style={{opacity: s.monitored ? 1 : 0.6}}>
                            {[...s.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber).map(x => (
                                <SeasonChip key={x.seasonNumber} season={x} title={s.title} disabled={busy(s)} onPress={() => toggleSeason(s, x.seasonNumber)}/>
                            ))}
                        </View>
                    </View>
                )}
            />
            {!applying ? (
                <SelectionBar count={chosen.length}>
                    <Button size="sm" variant="light" onPress={() => setPicked(new Set())}>Clear</Button>
                    <Button size="sm" color="primary" icon="mdi:bookmark-multiple-outline" onPress={() => setApplying(true)}>Monitor…</Button>
                </SelectionBar>
            ) : null}
            {applying ? (
                <ScrollSheet title={`Monitor ${chosen.length} series`} onClose={() => setApplying(false)}
                             actions={<>
                                 <Button variant="flat" onPress={() => setApplying(false)}>Cancel</Button>
                                 <Button color="primary" isLoading={pass.isPending}
                                         onPress={() => pass.mutate({series: chosen.map(s => ({id: s.id})), monitor}, {
                                             onSuccess: () => {
                                                 setPicked(new Set());
                                                 setApplying(false);
                                             },
                                         })}>Apply</Button>
                             </>}>
                    <Choose label="What to monitor" value={monitor} onChange={setMonitor} choices={MONITOR}/>
                </ScrollSheet>
            ) : null}
        </View>
    );
}

const TABS = [{key: "series", title: "Series"}, {key: "movies", title: "Movies"}, {key: "seasons", title: "Season pass"}];

/** Change many series or movies at once, and choose which seasons are monitored. */
export function LibraryEditor() {
    const [tab, setTab] = useState("series");
    return (
        <View className="flex-1">
            <View className="px-3 pt-1 pb-2"><Tabs tabs={TABS} selected={tab} onChange={setTab}/></View>
            {tab === "seasons" ? <SeasonPass/> : <MassEditor key={tab} svc={tab === "movies" ? "radarr" : "sonarr"}/>}
        </View>
    );
}
