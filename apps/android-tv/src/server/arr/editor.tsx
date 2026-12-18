// The library editor on the TV, the phone's (the web's LibraryEditor and
// SeasonPass): every series or movie, searched, filtered and sorted. OK ticks
// a title; the bar under the list edits the ticked ones (monitoring, quality
// profile, root folder, tags and the rest) or deletes them, each on a page in
// the section's place with a confirm where it can't be taken back. Season
// pass: OK on a series switches its seasons; Select ticks many for one
// "Monitor…". Needs arr.manage.
import {type ReactNode, useEffect, useMemo, useState} from "react";
import {View} from "react-native";
import {
    ARR_NAME, type ArrService, type ArrTag, type BulkEdit, type SonarrSeries, useRadarrMovies, useRadarrProfiles, useRadarrRootFolders,
    useSonarrProfiles, useSonarrRootFolders, useSonarrSeries,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, SidePanel} from "@playarr/ui-native";
import {
    type ArrMedia, arrSizeOf, EDITOR_SORTS, type EditorFilter, editorRows, type EditorSort, formatBytes, MIN_AVAILABILITY, SEASON_PASS_MONITOR,
    SERIES_TYPES, titleCount, useArrBulk, useArrTags, useSeasonPass,
} from "@playarr/app-native";
import {TabStrip} from "../../ui";
import {
    ChoicePanel, type ChoiceOption, ChoiceRow, Empty, Failed, Group, InfoRow, Loading, MultiChoiceRow, Note, Row, SectionPage, SwitchMark, TextRow,
    ToggleRow, useConfirm,
} from "../kit";
import {Line, ListHead, MoreRow, SelectBar, SelectButton, useLeaveGuard, usePage, useSelect, useSwitched} from "./ui";
import {useReportDirty} from "../context";

/** Lines drawn at first, and added each time the list nears its end (a TV draws every line it has). */
const CHUNK = 100;

const opts = (choices: { key: string; label: string }[]): ChoiceOption<string>[] => choices.map(c => ({value: c.key, label: c.label}));
const keep = (choices: ChoiceOption<string>[], label = "No change"): ChoiceOption<string>[] => [{value: "", label}, ...choices];
const YES_NO = (yes: string, no: string): ChoiceOption<string>[] => [{value: "true", label: yes}, {value: "false", label: no}];

/** Lines of a long list a chunk at a time, as a paged list: more as focus nears the end, or with Show more. */
function useChunks(length: number, reset: unknown) {
    const [limit, setLimit] = useState(CHUNK);
    useEffect(() => setLimit(CHUNK), [reset]);
    const paged = {hasNextPage: limit < length, isFetchingNextPage: false, fetchNextPage: () => setLimit(l => l + CHUNK)};
    return {limit, paged};
}

/* Edit and delete ───────────────────────────────────────────────────────── */

/** What to change on the ticked titles; untouched fields stay as each title has them. */
function EditPage({svc, ids, profiles, roots, tags, onClose, onDone}: {
    svc: ArrService; ids: number[]; profiles: ChoiceOption<string>[]; roots: ChoiceOption<string>[]; tags: ArrTag[]; onClose: () => void; onDone: () => void;
}) {
    const {edit} = useArrBulk(svc);
    const confirm = useConfirm();
    const [v, setV] = useState({monitored: "", quality: "", root: "", type: "", folders: "", newSeasons: "", availability: ""});
    const [tagIds, setTagIds] = useState<number[]>([]);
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
        ...((tagIds.length > 0 || applyTags === "replace") && {tags: tagIds, applyTags}),
    };
    const save = () => edit.mutate({ids, ...changes}, {onSuccess: onDone});
    const dirty = Object.keys(changes).length > 0 || applyTags !== "add";
    // No SaveBar here, so tell the hub itself: it then keeps this page through focus moves and asks before leaving.
    useReportDirty(dirty);
    const guard = useLeaveGuard(dirty, onClose);
    const name = ARR_NAME[svc];
    return (
        <SectionPage title={`Edit ${titleCount(ids.length)}`} description="Fields left on No change stay as each title has them."
                     footer={(
                         <SelectBar count={ids.length} label={Object.keys(changes).length ? "Ready to save" : "Nothing changed yet"}>
                             <Button variant="flat" onPress={onClose}>Cancel</Button>
                             <Button color="primary" icon="mdi:content-save-outline" isDisabled={!Object.keys(changes).length} isLoading={edit.isPending}
                                     onPress={() => applyTags === "replace" && !tagIds.length
                                         ? confirm.ask({title: "Remove every tag?", message: `Saving removes every tag from ${titleCount(ids.length)}.`, confirmLabel: "Save", onConfirm: save})
                                         : save()}>Save</Button>
                         </SelectBar>
                     )}>
            <Group>
                {/* Focus starts here as the page opens (from the bar's Edit) */}
                <Row label="Titles" value={`${ids.length} selected`} chevron={false} hasTVPreferredFocus/>
                <ChoiceRow label="Monitored" value={v.monitored} onChange={set("monitored")} options={keep(YES_NO("Monitored", "Not monitored"))}/>
                <ChoiceRow label="Quality profile" value={v.quality} onChange={set("quality")} options={keep(profiles)}/>
                {svc === "sonarr" ? (
                    <>
                        <ChoiceRow label="Series type" value={v.type} onChange={set("type")} options={keep(opts(SERIES_TYPES))}/>
                        <ChoiceRow label="Season folders" value={v.folders} onChange={set("folders")} options={keep(YES_NO("Use season folders", "Don't use them"))}/>
                        <ChoiceRow label="New seasons" value={v.newSeasons} onChange={set("newSeasons")}
                                   options={keep([{value: "all", label: "Monitor them"}, {value: "none", label: "Don't monitor them"}])}/>
                    </>
                ) : <ChoiceRow label="Minimum availability" value={v.availability} onChange={set("availability")} options={keep(opts(MIN_AVAILABILITY))}/>}
            </Group>
            <Group title="Folder">
                <ChoiceRow label="Root folder" value={v.root} onChange={set("root")} options={keep(roots)}/>
                {v.root ? (
                    <ToggleRow label="Move the files to the new folder" value={moveFiles} onChange={setMoveFiles}
                               detail={moveFiles ? `${name} moves the existing files, which can take a while.` : `Only the path in ${name} changes; move the files yourself.`}/>
                ) : null}
            </Group>
            <Group title="Tags">
                <MultiChoiceRow label="Tags" value={tagIds} onChange={setTagIds} none={applyTags === "replace" ? "No tags" : "No change"}
                                options={tags.map(t => ({value: t.id, label: t.label}))}/>
                <ChoiceRow label="Apply tags" value={applyTags} onChange={setApplyTags}
                           options={[{value: "add" as const, label: "Add to the tags they have"}, {value: "remove" as const, label: "Remove these tags"},
                               {value: "replace" as const, label: "Replace all their tags"}]}/>
            </Group>
            {applyTags === "replace" && !tagIds.length ? <Note tone="warning">Saving now removes every tag from these titles.</Note> : null}
            {confirm.dialog}
            {guard}
        </SectionPage>
    );
}

function DeletePage({svc, media, onClose, onDone}: { svc: ArrService; media: ArrMedia[]; onClose: () => void; onDone: () => void }) {
    const {remove} = useArrBulk(svc);
    const confirm = useConfirm();
    const [deleteFiles, setDeleteFiles] = useState(false);
    const [addExclusion, setAddExclusion] = useState(false);
    const size = media.reduce((n, m) => n + arrSizeOf(m), 0);
    const go = () => confirm.ask({
        title: `Delete ${titleCount(media.length)} from ${ARR_NAME[svc]}?`,
        message: deleteFiles ? `Their folders are deleted with everything in them (${formatBytes(size)}). This can't be undone.` : "The files stay on disk, so Plex keeps showing them.",
        confirmLabel: deleteFiles ? "Delete with files" : "Delete",
        onConfirm: () => remove.mutate({ids: media.map(m => m.id), deleteFiles, addExclusion}, {onSuccess: onDone}),
    });
    return (
        <SectionPage title={`Delete ${titleCount(media.length)}?`} description={`They are removed from ${ARR_NAME[svc]}.`}
                     footer={(
                         <SelectBar count={media.length} label={deleteFiles ? `Deletes ${formatBytes(size)} from disk` : "The files stay on disk"}>
                             <Button variant="flat" onPress={onClose}>Cancel</Button>
                             <Button color="danger" icon="mdi:delete-outline" isLoading={remove.isPending} onPress={go}>{deleteFiles ? "Delete with files" : "Delete"}</Button>
                         </SelectBar>
                     )}>
            <Group>
                <Row label="Titles" value={`${media.length} selected`} chevron={false} hasTVPreferredFocus/>
                <ToggleRow label={`Delete their files from disk (${formatBytes(size)})`} value={deleteFiles} onChange={setDeleteFiles}
                           detail={deleteFiles ? "The folders are deleted with everything in them." : "The files stay on disk, so Plex keeps showing them."}/>
                <ToggleRow label="Don't add them again from import lists" value={addExclusion} onChange={setAddExclusion}/>
            </Group>
            <Group title="Titles">
                {media.slice(0, 50).map(m => <InfoRow key={m.id} label={m.title} value={formatBytes(arrSizeOf(m))}/>)}
            </Group>
            {media.length > 50 ? <Note>{`And ${media.length - 50} more.`}</Note> : null}
            {confirm.dialog}
        </SectionPage>
    );
}

/* The editor ────────────────────────────────────────────────────────────── */

function MassEditor({svc, strip}: { svc: ArrService; strip: ReactNode }) {
    const sonarr = svc === "sonarr";
    const series = useSonarrSeries(sonarr);
    const movies = useRadarrMovies(!sonarr);
    const sonarrProfiles = useSonarrProfiles(sonarr), radarrProfiles = useRadarrProfiles(!sonarr);
    const sonarrRoots = useSonarrRootFolders(sonarr), radarrRoots = useRadarrRootFolders(!sonarr);
    const {data: tags = []} = useArrTags(svc);
    const list = sonarr ? series : movies;
    const data = list.data as ArrMedia[] | undefined;
    const profileData = sonarr ? sonarrProfiles.data : radarrProfiles.data;
    const profiles = useMemo(() => (profileData ?? []).map(p => ({value: String(p.id), label: p.name})), [profileData]);
    const roots = ((sonarr ? sonarrRoots.data : radarrRoots.data) ?? []).map(r => ({value: r.path, label: r.path}));

    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<EditorFilter>({monitored: "", quality: "", tag: ""});
    const [sort, setSort] = useState<EditorSort>("title");
    const select = useSelect(false);
    const page = usePage<"edit" | "delete">();
    // Clear takes the bar (and the focus on it) away: Select all takes focus instead
    const [cleared, markCleared] = useSwitched();
    const rows = useMemo(() => editorRows(data, search, filter, sort, new Map(profiles.map(p => [p.value, p.label]))),
        [data, search, filter, sort, profiles]);
    const {limit, paged} = useChunks(rows.length, rows);

    if (list.isLoading) return <SectionPage>{strip}<Loading/></SectionPage>;
    if (list.isError || !data) {
        return <SectionPage>{strip}<Failed title={`${ARR_NAME[svc]} doesn't answer`} error={list.error} onRetry={() => void list.refetch()}/></SectionPage>;
    }

    // Only what the filters show counts, so nothing unseen is changed
    const chosen = rows.filter(m => select.has(m.id));
    const all = chosen.length === rows.length && rows.length > 0;
    const done = () => {
        page.close();
        select.clear();
    };
    if (page.page === "edit") {
        return <EditPage svc={svc} ids={chosen.map(m => m.id)} profiles={profiles} roots={roots} tags={tags} onClose={page.close} onDone={done}/>;
    }
    if (page.page === "delete") return <DeletePage svc={svc} media={chosen} onClose={page.close} onDone={done}/>;
    const profileName = (id: number) => profiles.find(p => p.value === String(id))?.label ?? "–";
    const setF = (f: Partial<EditorFilter>) => setFilter(cur => ({...cur, ...f}));

    return (
        <SectionPage
            footer={chosen.length ? (
                <SelectBar count={chosen.length}>
                    <Button variant="flat" onPress={() => {
                        select.clear();
                        markCleared();
                    }}>Clear</Button>
                    <Button variant="flat" color="danger" icon="mdi:delete-outline" onPress={() => page.open("delete", "bar")}>Delete</Button>
                    <Button color="primary" icon="mdi:pencil-outline" onPress={() => page.open("edit", "bar")}>Edit</Button>
                </SelectBar>
            ) : undefined}>
            {strip}
            <Group title="Find and sort">
                <TextRow label="Search" value={search} onChange={setSearch} empty="All titles" webPath={false} placeholder="Part of a title"/>
                <ChoiceRow label="Monitored" value={filter.monitored} onChange={monitored => setF({monitored})} options={keep(YES_NO("Monitored", "Not monitored"), "Any")}/>
                <ChoiceRow label="Quality profile" value={filter.quality} onChange={quality => setF({quality})} options={keep(profiles, "Any")}/>
                <ChoiceRow label="Tag" value={filter.tag} onChange={tag => setF({tag})}
                           options={keep([{value: "none", label: "No tags"}, ...tags.map(t => ({value: String(t.id), label: t.label}))], "Any")}/>
                <ChoiceRow label="Sort by" value={sort} onChange={setSort} options={EDITOR_SORTS.map(s => ({value: s.key as EditorSort, label: s.label}))}/>
            </Group>
            {!rows.length ? (
                <Empty icon="mdi:filter-off-outline" title={data.length ? "Nothing matches" : "Nothing here yet"}
                       text={data.length ? "Try other filters or another search." : `${ARR_NAME[svc]} has no titles.`}/>
            ) : (
                <View style={{gap: 6}}>
                    <ListHead title={rows.length === data.length ? titleCount(rows.length) : `${rows.length} of ${titleCount(data.length)}`}>
                        <Button size="sm" variant="flat" icon={all ? "mdi:checkbox-blank-off-outline" : "mdi:checkbox-multiple-marked-outline"}
                                hasTVPreferredFocus={cleared} onPress={() => select.set(new Set(all ? [] : rows.map(m => m.id)))}>
                            {all ? "Clear all" : `Select all ${rows.length}`}
                        </Button>
                    </ListHead>
                    <Group>
                        {rows.slice(0, limit).map((m, i) => {
                            const kind = "seasons" in m ? SERIES_TYPES.find(t => t.key === m.seriesType)?.label : MIN_AVAILABILITY.find(a => a.key === m.minimumAvailability)?.label;
                            const tagNames = m.tags?.map(t => tags.find(x => x.id === t)?.label ?? `#${t}`) ?? [];
                            return (
                                <Line key={m.id} title={`${m.title}${m.year ? ` (${m.year})` : ""}`} check={select.has(m.id)} dim={!m.monitored}
                                      icon={m.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} iconColor={m.monitored ? colors.primary.DEFAULT : undefined}
                                      subtitle={[profileName(m.qualityProfileId), kind, formatBytes(arrSizeOf(m))].filter(Boolean).join("  ·  ")}
                                      meta={[m.path, ...tagNames]} hasTVPreferredFocus={i === 0 && page.focusBack("bar")}
                                      onFocus={() => i >= limit - 5 && paged.hasNextPage && paged.fetchNextPage()}
                                      onPress={() => select.toggle(m.id)}/>
                            );
                        })}
                        <MoreRow q={paged} left={rows.length - limit}/>
                    </Group>
                </View>
            )}
        </SectionPage>
    );
}

/* Season pass ───────────────────────────────────────────────────────────── */

const seasonName = (n: number) => (n === 0 ? "Specials" : `Season ${n}`);

/** One series' monitoring and its seasons; each switch is saved at once, as on the phone. */
function SeriesPanel({series, busy, onClose, onToggle, onSeason}: {
    series: SonarrSeries | null; busy: boolean; onClose: () => void; onToggle: (s: SonarrSeries) => void; onSeason: (s: SonarrSeries, n: number) => void;
}) {
    return (
        <SidePanel isOpen={!!series} onClose={onClose} title={series?.title ?? ""}>
            {series ? (
                <>
                    <Row label="Monitor this series" detail="Off: Sonarr leaves every season alone" hasTVPreferredFocus chevron={false} disabled={busy}
                         right={<SwitchMark on={series.monitored}/>} onPress={() => onToggle(series)}/>
                    {[...series.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber).map(x => {
                        const {episodeFileCount: have = 0, totalEpisodeCount: total = 0} = x.statistics ?? {};
                        return (
                            <Row key={x.seasonNumber} label={seasonName(x.seasonNumber)} detail={`${have} of ${total} episodes`} chevron={false} disabled={busy}
                                 right={<SwitchMark on={x.monitored}/>} onPress={() => onSeason(series, x.seasonNumber)}/>
                        );
                    })}
                    {!series.monitored ? <Note>The series isn't monitored, so its seasons aren't searched for.</Note> : null}
                </>
            ) : null}
        </SidePanel>
    );
}

function SeasonPass({strip}: { strip: ReactNode }) {
    const {data, isLoading, isError, error, refetch} = useSonarrSeries();
    const pass = useSeasonPass();
    const confirm = useConfirm();
    const [search, setSearch] = useState("");
    const [onlyMonitored, setOnlyMonitored] = useState(false);
    const [openId, setOpenId] = useState<number | null>(null);
    const [choosing, setChoosing] = useState(false);
    const select = useSelect();
    // The bar (with focus on Monitor…) goes once it is applied: Select takes focus instead
    const [refocus, markRefocus] = useSwitched();
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (data ?? []).filter(s => (!q || s.title.toLowerCase().includes(q)) && (!onlyMonitored || s.monitored))
            .sort((a, b) => a.title.localeCompare(b.title, undefined, {numeric: true}));
    }, [data, search, onlyMonitored]);
    const {limit, paged} = useChunks(rows.length, rows);

    if (isLoading) return <SectionPage>{strip}<Loading/></SectionPage>;
    if (isError || !data) return <SectionPage>{strip}<Failed title="Sonarr doesn't answer" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const chosen = rows.filter(s => select.has(s.id));
    const all = rows.length > 0 && chosen.length === rows.length;
    const opened = data.find(s => s.id === openId) ?? null;
    const busy = (s: SonarrSeries) => pass.isPending && !!pass.variables?.series.some(x => x.id === s.id);
    const toggleSeason = (s: SonarrSeries, n: number) => pass.mutate({
        series: [{id: s.id, seasons: s.seasons.map(x => ({seasonNumber: x.seasonNumber, monitored: x.seasonNumber === n ? !x.monitored : x.monitored}))}],
    });
    const apply = (monitor: string) => {
        const label = SEASON_PASS_MONITOR.find(m => m.key === monitor)?.label ?? monitor;
        setTimeout(() => confirm.ask({
            title: `Monitor ${label.toLowerCase()} of ${chosen.length} series?`,
            message: "Sonarr changes which episodes it monitors in each of them.",
            confirmLabel: "Apply", danger: false,
            onConfirm: () => pass.mutate({series: chosen.map(s => ({id: s.id})), monitor}, {
                onSuccess: () => {
                    select.exit();
                    markRefocus();
                },
            }),
        }), 200);
    };

    return (
        <SectionPage
            actions={<SelectButton selecting={select.selecting} disabled={!rows.length} onStart={select.start} onDone={select.exit} hasTVPreferredFocus={refocus}/>}
            footer={select.selecting ? (
                <SelectBar count={chosen.length}>
                    <Button variant="flat" onPress={() => select.set(new Set(all ? [] : rows.map(s => s.id)))}>{all ? "Clear" : `Select all ${rows.length}`}</Button>
                    <Button color="primary" icon="mdi:bookmark-multiple-outline" isDisabled={!chosen.length} isLoading={pass.isPending}
                            onPress={() => setChoosing(true)}>Monitor…</Button>
                </SelectBar>
            ) : undefined}>
            {strip}
            <Group>
                <TextRow label="Search" value={search} onChange={setSearch} empty="All series" webPath={false} placeholder="Part of a title"/>
                <ToggleRow label="Monitored only" value={onlyMonitored} onChange={setOnlyMonitored}/>
            </Group>
            {!rows.length ? (
                <Empty icon="mdi:television-off" title="No series" text={data.length ? "Nothing matches." : "Sonarr has no series yet."}/>
            ) : (
                <Group title={`${rows.length} series`}>
                    {rows.slice(0, limit).map((s, i) => {
                        const seasons = [...s.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
                        const on = seasons.filter(x => x.monitored).length;
                        return (
                            <Line key={s.id} title={s.title} dim={!s.monitored} check={select.selecting ? select.has(s.id) : undefined}
                                  icon={s.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} iconColor={s.monitored ? colors.primary.DEFAULT : undefined}
                                  subtitle={s.monitored ? `${on} of ${seasons.length} seasons monitored` : "Not monitored"}
                                  meta={seasons.map(x => {
                                      const {episodeFileCount: have = 0, totalEpisodeCount: total = 0} = x.statistics ?? {};
                                      return `${x.monitored ? "●" : "○"} ${x.seasonNumber === 0 ? "SP" : `S${String(x.seasonNumber).padStart(2, "0")}`} ${have}/${total}`;
                                  })}
                                  onFocus={() => i >= limit - 5 && paged.hasNextPage && paged.fetchNextPage()}
                                  onPress={() => (select.selecting ? select.toggle(s.id) : setOpenId(s.id))}/>
                        );
                    })}
                    <MoreRow q={paged} left={rows.length - limit}/>
                </Group>
            )}
            <SeriesPanel series={opened} busy={!!opened && busy(opened)} onClose={() => setOpenId(null)}
                         onToggle={s => pass.mutate({series: [{id: s.id, monitored: !s.monitored}]})} onSeason={toggleSeason}/>
            {choosing ? (
                <ChoicePanel isOpen title={`Monitor in ${chosen.length} series`} value={""} onClose={() => setChoosing(false)}
                             note="Sonarr picks the episodes to monitor in each ticked series."
                             options={SEASON_PASS_MONITOR.map(m => ({value: m.key, label: m.label}))} onPick={apply}/>
            ) : null}
            {confirm.dialog}
        </SectionPage>
    );
}

/* The section ───────────────────────────────────────────────────────────── */

type Tab = "series" | "movies" | "seasons";
const TABS: { key: Tab; title: string }[] = [{key: "series", title: "Series"}, {key: "movies", title: "Movies"}, {key: "seasons", title: "Season pass"}];

/** Change many series or movies at once, and choose which seasons are monitored. */
export default function LibraryEditor() {
    const [tab, setTab] = useState<Tab>("series");
    const [switched, markSwitched] = useSwitched();
    const strip = (
        <TabStrip inset={12} tabs={TABS} selected={tab} focusSelected={switched} onChange={k => {
            markSwitched();
            setTab(k as Tab);
        }}/>
    );
    if (tab === "seasons") return <SeasonPass strip={strip}/>;
    return <MassEditor key={tab} svc={tab === "movies" ? "radarr" : "sonarr"} strip={strip}/>;
}
