// The Downloads sections for Sonarr and Radarr on the phone, as the web's
// Activity page (apps/web/src/pages/Activity.tsx) and ArrHistory /
// ArrBlocklist show them: the queue of both arrs, their history and
// blocklist, and the Missing and Cutoff unmet lists. Seeing needs
// activity.view; changing anything arr.manage, as on the web.
import {useMemo, useState} from "react";
import {Alert, FlatList, Linking, RefreshControl, Switch, Text, View} from "react-native";
import {
    ARR_NAME, type ArrBlocklistItem, type ArrHistoryRecord, type ArrQueueItem, type ArrService, arrPoster, type HistoryFilter,
    type RadarrWantedMovie, type SonarrWantedEpisode, type WantedList,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Sheet, Tabs} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {useCan} from "../../session";
import {Bar} from "../ui";
import {Action, BySource, Check, day, episodeCode, Loading, Poster, SelectionBar, type Source, Toggle, useArrSources, when} from "./common";
import {
    errText, loaded, useArrBlocklist, useArrHistory, useArrQueue, useMarkFailed, useQueueActions, useUnblock, useWanted, useWantedSearch,
} from "./hooks";
import {ManualImportSheet} from "./manualImport";

type Tone = "primary" | "success" | "danger" | "default" | "warning";

const refresher = (refreshing: boolean, onRefresh: () => void) => (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary.DEFAULT}
                    colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/>
);

/* Queue ─────────────────────────────────────────────────────────────────── */

interface QueueEntry {
    svc: ArrService;
    item: ArrQueueItem;
}

function queueStatus(item: ArrQueueItem): { label: string; color: Tone } {
    const state = item.trackedDownloadState;
    if (item.status === "delay") return {label: "Delayed", color: "default"};
    if (state === "importBlocked") return {label: "Import blocked", color: "danger"};
    if (state === "importPending") return {label: "Waiting to import", color: "warning"};
    if (state === "importing") return {label: "Importing", color: "success"};
    if (state === "failedPending" || state === "failed" || item.status === "failed") return {label: "Failed", color: "danger"};
    if (item.status === "paused") return {label: "Paused", color: "default"};
    if (item.status === "queued") return {label: "Queued", color: "default"};
    if (item.status === "completed") return {label: "Completed", color: "success"};
    if (item.status === "downloadClientUnavailable") return {label: "Client unavailable", color: "danger"};
    if (item.trackedDownloadStatus === "warning") return {label: "Warning", color: "warning"};
    return {label: "Downloading", color: "primary"};
}

function queueTitle({svc, item}: QueueEntry): { title: string; sub: string; poster?: string } {
    if (svc === "sonarr") {
        const ep = item.episode;
        return {
            title: item.series?.title ?? item.title,
            sub: ep ? `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}` : item.title,
            poster: arrPoster(item.series?.images),
        };
    }
    return {title: item.movie?.title ?? item.title, sub: item.movie?.year ? String(item.movie.year) : item.title, poster: arrPoster(item.movie?.images)};
}

/** Sonarr's and Radarr's "1.02:04:10" (days.hours:minutes:seconds) as "1 d 2 h" or "4 min". */
function timeLeft(span: string): string {
    const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)/.exec(span);
    if (!m) return span;
    const [d, h, min] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])];
    if (d) return `${d} d ${h} h`;
    if (h) return `${h} h ${min} min`;
    return `${Math.max(1, min)} min`;
}

const TONE: Record<Tone, string> = {
    primary: colors.primary.DEFAULT, success: colors.success.DEFAULT, warning: colors.warning.DEFAULT, danger: colors.danger.DEFAULT, default: colors.default[400],
};

function RemoveSheet({entry, onClose}: { entry: QueueEntry; onClose: () => void }) {
    const {remove} = useQueueActions(entry.svc);
    const [fromClient, setFromClient] = useState(true);
    const [blocklist, setBlocklist] = useState(false);
    const [replace, setReplace] = useState(true);
    const {title, sub} = queueTitle(entry);
    const name = ARR_NAME[entry.svc];
    const go = () => Alert.alert(`Remove ${title}?`, [
        fromClient ? `The download and its data are deleted from ${entry.item.downloadClient ?? "the client"}.` : "The download stays in the client.",
        blocklist ? `${name} won't grab this release again.` : null,
    ].filter(Boolean).join(" "), [
        {text: "Cancel", style: "cancel"},
        {text: "Remove", style: "destructive", onPress: () => remove.mutate(
                {id: entry.item.id, title, opts: {removeFromClient: fromClient, blocklist, skipRedownload: !blocklist || !replace}}, {onSuccess: onClose})},
    ]);
    return (
        <Sheet isOpen onClose={onClose} title="Remove from queue?"
               actions={<>
                   <Button variant="flat" onPress={onClose}>Cancel</Button>
                   <Button color="danger" isLoading={remove.isPending} onPress={go}>Remove</Button>
               </>}>
            <Text className="text-default-500 text-sm" numberOfLines={2}>{title} · {sub}</Text>
            <Toggle title="Remove from download client" value={fromClient} onChange={setFromClient} danger
                    detail={`Deletes the download and its data from ${entry.item.downloadClient ?? "the client"}.`}/>
            <Toggle title="Blocklist the release" value={blocklist} onChange={setBlocklist} detail={`${name} won't grab this release again.`}/>
            {blocklist ? <Toggle title="Search for a replacement" value={replace} onChange={setReplace} detail={`${name} looks for another release right away.`}/> : null}
        </Sheet>
    );
}

function QueueActions({entry, serviceUrl, onClose, onRemove, onImport}: {
    entry: QueueEntry; serviceUrl?: string; onClose: () => void; onRemove: () => void; onImport: () => void;
}) {
    const {grab} = useQueueActions(entry.svc);
    const {title} = queueTitle(entry);
    const stuck = entry.item.trackedDownloadState === "importBlocked" || entry.item.trackedDownloadState === "importPending";
    return (
        <Sheet isOpen onClose={onClose} title={title}>
            <View>
                {entry.item.status === "delay" ? (
                    <Action icon="mdi:download" title="Grab now" detail="Skip the delay profile and download now"
                            onPress={() => grab.mutate({id: entry.item.id, title}, {onSuccess: onClose})}/>
                ) : null}
                {entry.item.downloadId ? (
                    <Action icon="mdi:file-import-outline" title="Manual import…" detail={stuck ? "Choose what each file is and import it" : "Import finished files by hand"}
                            onPress={onImport}/>
                ) : null}
                {serviceUrl ? (
                    <Action icon="mdi:open-in-new" title={`Open in ${ARR_NAME[entry.svc]}`} onPress={() => {
                        void Linking.openURL(`${serviceUrl}/activity/queue`);
                        onClose();
                    }}/>
                ) : null}
                <Action icon="mdi:close-circle-outline" title="Remove…" danger onPress={onRemove}/>
            </View>
        </Sheet>
    );
}

function QueueRow({entry, canManage, onMenu}: { entry: QueueEntry; canManage: boolean; onMenu: () => void }) {
    const {item} = entry;
    const {title, sub, poster} = queueTitle(entry);
    const status = queueStatus(item);
    const done = item.size > 0 ? Math.max(0, Math.min(100, ((item.size - item.sizeleft) / item.size) * 100)) : 0;
    const messages = [
        ...(item.statusMessages ?? []).flatMap(m => m.messages.length ? m.messages : [m.title]),
        ...(item.errorMessage ? [item.errorMessage] : []),
    ].filter((m, i, all) => m && all.indexOf(m) === i);
    const bar = status.color === "danger" ? colors.danger.DEFAULT : status.color === "warning" ? colors.warning.DEFAULT : colors.primary.DEFAULT;
    return (
        <View className="mx-4 mb-2 rounded-large bg-content1 border border-divider p-3 gap-2">
            <View className="flex-row items-center gap-3">
                <Poster uri={poster}/>
                <View className="flex-1 gap-1">
                    <Text className="text-foreground text-sm font-semibold" numberOfLines={1}>{title}</Text>
                    <Text className="text-default-500 text-xs" numberOfLines={1}>{sub}</Text>
                    <View className="flex-row flex-wrap gap-1.5">
                        <Chip color={status.color}>{status.label}</Chip>
                        {item.quality?.quality?.name ? <Chip>{item.quality.quality.name}</Chip> : null}
                    </View>
                </View>
                {canManage ? <Button size="sm" variant="light" pill icon="mdi:dots-vertical" accessibilityLabel={`Actions for ${title}`} onPress={onMenu}/> : null}
            </View>
            <Bar value={done} color={bar}/>
            <Text className="text-default-500 text-xs">
                {[`${Math.round(done)}%`, item.size > 0 ? `${formatBytes(item.size - item.sizeleft)} of ${formatBytes(item.size)}` : null,
                    item.timeleft && item.timeleft !== "00:00:00" ? `${timeLeft(item.timeleft)} left` : null, item.downloadClient ?? item.protocol]
                    .filter(Boolean).join(" · ")}
            </Text>
            {messages.slice(0, 4).map(m => (
                <View key={m} className="flex-row gap-1.5">
                    <Icon icon="mdi:alert-circle-outline" size={14} color={TONE[status.color === "danger" ? "danger" : "warning"]}/>
                    <Text className={`flex-1 text-xs ${status.color === "danger" ? "text-danger" : "text-warning"}`}>{m}</Text>
                </View>
            ))}
        </View>
    );
}

function QueueList({sources, source}: { sources: ArrService[]; source: Source }) {
    const can = useCan();
    const canManage = can("arr.manage");
    const {urls} = useArrSources();
    const sonarr = useArrQueue("sonarr", sources.includes("sonarr"));
    const radarr = useArrQueue("radarr", sources.includes("radarr"));
    const [menu, setMenu] = useState<QueueEntry | null>(null);
    const [removing, setRemoving] = useState<QueueEntry | null>(null);
    const [importing, setImporting] = useState<{ svc: ArrService; downloadId?: string; title?: string } | null>(null);
    const [pickImport, setPickImport] = useState(false);

    const entries: QueueEntry[] = useMemo(() => [
        ...(source !== "radarr" ? (sonarr.data?.records ?? []).map(item => ({svc: "sonarr" as const, item})) : []),
        ...(source !== "sonarr" ? (radarr.data?.records ?? []).map(item => ({svc: "radarr" as const, item})) : []),
    ], [sonarr.data, radarr.data, source]);
    const loading = (sources.includes("sonarr") && sonarr.isLoading) || (sources.includes("radarr") && radarr.isLoading);
    const failed = [sonarr.isError && "Sonarr", radarr.isError && "Radarr"].filter(Boolean);
    const importable = source === "all" ? sources : [source];

    return (
        <>
            <FlatList
                data={entries} keyExtractor={e => `${e.svc}-${e.item.id}`} contentContainerClassName="pb-12"
                refreshControl={refresher(sonarr.isRefetching || radarr.isRefetching, () => {
                    // refetch() ignores `enabled`, so only ask the arrs that are set up
                    if (sources.includes("sonarr")) void sonarr.refetch();
                    if (sources.includes("radarr")) void radarr.refetch();
                })}
                ListHeaderComponent={(
                    <View className="px-4 pb-2 gap-2">
                        {canManage ? (
                            <View className="flex-row justify-end">
                                <Button size="sm" variant="flat" icon="mdi:folder-arrow-down-outline" onPress={() => importable.length === 1
                                    ? setImporting({svc: importable[0]}) : setPickImport(true)}>Import from a folder</Button>
                            </View>
                        ) : null}
                        {failed.length ? <Text className="text-danger text-sm">Could not reach {failed.join(" or ")}.</Text> : null}
                    </View>
                )}
                ListEmptyComponent={loading ? <Loading/> : (
                    <Empty icon={<Icon icon="mdi:tray-arrow-down" size={40} color={colors.default[400]}/>} title="Nothing downloading"
                           text="Grabbed releases show up here until they are imported."/>
                )}
                ListFooterComponent={!canManage && entries.length ? (
                    <Text className="text-default-500 text-xs px-5 pt-2">Your role can't remove or grab downloads.</Text>
                ) : undefined}
                renderItem={({item: e}) => <QueueRow entry={e} canManage={canManage} onMenu={() => setMenu(e)}/>}
            />
            {menu ? (
                <QueueActions entry={menu} serviceUrl={urls[menu.svc]} onClose={() => setMenu(null)}
                              onRemove={() => {
                                  setRemoving(menu);
                                  setMenu(null);
                              }}
                              onImport={() => {
                                  setImporting({svc: menu.svc, downloadId: menu.item.downloadId, title: menu.item.title});
                                  setMenu(null);
                              }}/>
            ) : null}
            {removing ? <RemoveSheet entry={removing} onClose={() => setRemoving(null)}/> : null}
            {pickImport ? (
                <Sheet isOpen onClose={() => setPickImport(false)} title="Import with">
                    <View>
                        {sources.map(svc => (
                            <Action key={svc} icon={svc === "sonarr" ? "mdi:television" : "mdi:movie-open"}
                                    title={svc === "sonarr" ? "TV episodes with Sonarr" : "Movies with Radarr"} onPress={() => {
                                setPickImport(false);
                                setImporting({svc});
                            }}/>
                        ))}
                    </View>
                </Sheet>
            ) : null}
            {importing ? <ManualImportSheet svc={importing.svc} downloadId={importing.downloadId} title={importing.title} onClose={() => setImporting(null)}/> : null}
        </>
    );
}

export function Queue() {
    return <BySource all>{(source, sources) => <QueueList key={source} sources={sources} source={source}/>}</BySource>;
}

/* Wanted ────────────────────────────────────────────────────────────────── */

interface WantedRow {
    id: number;
    title: string;
    sub: string;
    date?: string | null;
    poster?: string;
    quality?: string;
}

function wantedRow(svc: ArrService, record: SonarrWantedEpisode | RadarrWantedMovie): WantedRow {
    if (svc === "sonarr") {
        const ep = record as SonarrWantedEpisode;
        return {
            id: ep.id, title: ep.series?.title ?? "", sub: `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}`,
            date: ep.airDateUtc, poster: arrPoster(ep.series?.images), quality: ep.episodeFile?.quality?.quality?.name,
        };
    }
    const movie = record as RadarrWantedMovie;
    return {id: movie.id, title: movie.title, sub: movie.year ? String(movie.year) : "", poster: arrPoster(movie.images), quality: movie.movieFile?.quality?.quality?.name};
}

function WantedList_({svc, list}: { svc: ArrService; list: WantedList }) {
    const can = useCan();
    const canSearch = can("arr.manage");
    const [monitored, setMonitored] = useState(true);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const q = useWanted(svc, list, monitored);
    const search = useWantedSearch(svc);
    const rows = loaded(q.data?.pages).map(r => wantedRow(svc, r));
    const total = q.data?.pages[0]?.totalRecords ?? 0;
    const noun = svc === "sonarr" ? "episodes" : "movies";
    const allLoaded = rows.length > 0 && rows.every(r => selected.has(r.id));
    const toggle = (id: number) => setSelected(s => {
        const next = new Set(s);
        if (!next.delete(id)) next.add(id);
        return next;
    });
    const searchAll = () => Alert.alert(`Search all ${total.toLocaleString()} ${noun}?`,
        `${ARR_NAME[svc]} searches your indexers for every ${list === "missing" ? "missing" : "below-cutoff"} ${noun.slice(0, -1)}. On a long list this can take a while and use a lot of indexer API calls.`,
        [{text: "Cancel", style: "cancel"}, {text: "Search all", onPress: () => search.all.mutate(list)}]);

    return (
        <View className="flex-1">
            <FlatList
                data={rows} keyExtractor={r => String(r.id)} contentContainerClassName="pb-28"
                refreshControl={refresher(q.isRefetching && !q.isFetchingNextPage, () => void q.refetch())}
                onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()} onEndReachedThreshold={0.5}
                ListHeaderComponent={(
                    <View className="px-4 pb-2 gap-2">
                        <View className="flex-row items-center gap-3">
                            {canSearch && rows.length ? (
                                <Check on={allLoaded} partial={selected.size > 0} label="Select everything loaded"
                                       onPress={() => setSelected(allLoaded ? new Set() : new Set(rows.map(r => r.id)))}/>
                            ) : null}
                            <Text className="text-default-500 text-sm flex-1">{q.isLoading ? "Loading…" : `${total.toLocaleString()} ${noun}`}</Text>
                            {canSearch ? <Button size="sm" variant="flat" icon="mdi:magnify-expand" isDisabled={total === 0} isLoading={search.all.isPending}
                                                 onPress={searchAll}>Search all</Button> : null}
                        </View>
                        <View className="flex-row items-center justify-between">
                            <Text className="text-foreground text-sm">Monitored only</Text>
                            <Switch value={monitored} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel="Monitored only"
                                    onValueChange={v => {
                                        setMonitored(v);
                                        setSelected(new Set());
                                    }}/>
                        </View>
                    </View>
                )}
                ListEmptyComponent={q.isLoading ? <Loading/> : q.isError ? (
                    <Empty title={`Could not load the list from ${ARR_NAME[svc]}`}
                           text={svc === "radarr" && /not found/i.test(errText(q.error)) ? "Wanted lists need Radarr 5 or later." : errText(q.error)}/>
                ) : (
                    <Empty icon={<Icon icon={list === "missing" ? "mdi:check-all" : "mdi:star-check-outline"} size={40} color={colors.default[400]}/>}
                           title={list === "missing" ? `No missing ${noun}` : `Every ${noun.slice(0, -1)} meets its cutoff`}
                           text={monitored ? `Only monitored ${noun} are counted.` : undefined}/>
                )}
                ListFooterComponent={q.isFetchingNextPage ? <Loading/> : undefined}
                renderItem={({item: row}) => (
                    <View className={`flex-row items-center gap-3 px-4 py-2 ${selected.has(row.id) ? "bg-primary/10" : ""}`}>
                        {canSearch ? <Check on={selected.has(row.id)} label={`Select ${row.title} ${row.sub}`} onPress={() => toggle(row.id)}/> : null}
                        <Poster uri={row.poster}/>
                        <View className="flex-1 gap-0.5">
                            <Text className="text-foreground text-sm font-semibold" numberOfLines={1}>{row.title}</Text>
                            <Text className="text-default-500 text-xs" numberOfLines={1}>{row.sub}</Text>
                            <Text className="text-default-400 text-xs" numberOfLines={1}>{[row.quality, day(row.date)].filter(Boolean).join(" · ")}</Text>
                        </View>
                        {canSearch ? <Button size="sm" variant="light" pill icon="mdi:magnify" accessibilityLabel={`Search for ${row.title} ${row.sub}`}
                                             onPress={() => search.items.mutate([row.id])}/> : null}
                    </View>
                )}
            />
            <SelectionBar count={selected.size}>
                <Button size="sm" variant="light" onPress={() => setSelected(new Set())}>Clear</Button>
                <Button size="sm" color="primary" icon="mdi:magnify" isLoading={search.items.isPending}
                        onPress={() => search.items.mutate([...selected], {onSuccess: () => setSelected(new Set())})}>Search</Button>
            </SelectionBar>
        </View>
    );
}

export function Wanted({list}: { list: WantedList }) {
    return <BySource>{source => source === "all" ? null : <WantedList_ key={`${source}-${list}`} svc={source} list={list}/>}</BySource>;
}

/* History ───────────────────────────────────────────────────────────────── */

const EVENTS: Record<string, { label: string; icon: string; color: Tone }> = {
    grabbed: {label: "Grabbed", icon: "mdi:download", color: "primary"},
    downloadFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    seriesFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    movieFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    downloadFailed: {label: "Failed", icon: "mdi:alert-circle-outline", color: "danger"},
    episodeFileDeleted: {label: "Deleted", icon: "mdi:trash-can-outline", color: "default"},
    movieFileDeleted: {label: "Deleted", icon: "mdi:trash-can-outline", color: "default"},
    episodeFileRenamed: {label: "Renamed", icon: "mdi:rename-outline", color: "default"},
    movieFileRenamed: {label: "Renamed", icon: "mdi:rename-outline", color: "default"},
    downloadIgnored: {label: "Ignored", icon: "mdi:eye-off-outline", color: "warning"},
};

const FILTERS: { key: HistoryFilter; title: string }[] = [
    {key: "all", title: "All events"}, {key: "grabbed", title: "Grabbed"}, {key: "imported", title: "Imported"}, {key: "failed", title: "Failed"},
];

function describe(svc: ArrService, r: ArrHistoryRecord | ArrBlocklistItem): { title: string; sub?: string; poster?: string } {
    if (svc === "sonarr") {
        const ep = "episode" in r ? r.episode : undefined;
        return {
            title: r.series?.title ?? ("eventType" in r ? r.sourceTitle : "Unknown series"),
            sub: ep ? `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}` : undefined,
            poster: arrPoster(r.series?.images),
        };
    }
    return {
        title: r.movie ? `${r.movie.title}${r.movie.year ? ` (${r.movie.year})` : ""}` : "eventType" in r ? r.sourceTitle : "Unknown movie",
        poster: arrPoster(r.movie?.images),
    };
}

/** The useful detail an event carries: where it came from or why it failed. */
function detail(r: ArrHistoryRecord): string | undefined {
    const d = r.data ?? {};
    if (r.eventType === "grabbed") return [d.indexer, d.downloadClientName ?? d.downloadClient].filter(Boolean).join(" → ") || undefined;
    if (r.eventType.endsWith("Imported")) return d.importedPath ? `→ ${d.importedPath}` : undefined;
    if (r.eventType === "downloadFailed" || r.eventType === "downloadIgnored") return d.message;
    if (r.eventType.endsWith("Deleted")) return d.reason ? `Reason: ${d.reason}` : undefined;
    return undefined;
}

function HistoryList({svc}: { svc: ArrService }) {
    const can = useCan();
    const canManage = can("arr.manage");
    const [filter, setFilter] = useState<HistoryFilter>("all");
    const q = useArrHistory(svc, filter);
    const markFailed = useMarkFailed(svc);
    const records = loaded(q.data?.pages);
    const fail = (r: ArrHistoryRecord, title: string) => Alert.alert("Mark as failed?",
        `${ARR_NAME[svc]} blocklists ${r.sourceTitle}, so it is never grabbed again, and searches for another release of ${title}.`,
        [{text: "Cancel", style: "cancel"}, {text: "Mark as failed", style: "destructive", onPress: () => markFailed.mutate({id: r.id, title})}]);

    return (
        <FlatList
            data={records} keyExtractor={r => String(r.id)} contentContainerClassName="pb-12"
            refreshControl={refresher(q.isRefetching && !q.isFetchingNextPage, () => void q.refetch())}
            onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()} onEndReachedThreshold={0.5}
            ListHeaderComponent={(
                <View className="gap-2 pb-2">
                    <View className="px-3"><Tabs tabs={FILTERS} selected={filter} onChange={k => setFilter(k as HistoryFilter)}/></View>
                    {q.data ? <Text className="text-default-500 text-xs px-5">{(q.data.pages[0]?.totalRecords ?? 0).toLocaleString()} events</Text> : null}
                </View>
            )}
            ListEmptyComponent={q.isLoading ? <Loading/> : q.isError ? <Empty title={`Could not load ${ARR_NAME[svc]} history`} text={errText(q.error)}/> : (
                <Empty icon={<Icon icon="mdi:history" size={40} color={colors.default[400]}/>}
                       title={`No ${filter === "all" ? "" : `${FILTERS.find(f => f.key === filter)?.title.toLowerCase()} `}events yet`}/>
            )}
            ListFooterComponent={q.isFetchingNextPage ? <Loading/> : undefined}
            renderItem={({item: r}) => {
                const ev = EVENTS[r.eventType] ?? {label: r.eventType, icon: "mdi:information-outline", color: "default" as Tone};
                const {title, sub, poster} = describe(svc, r);
                const info = detail(r);
                return (
                    <View className="flex-row items-start gap-3 px-4 py-2.5 border-b border-divider">
                        <Poster uri={poster} width={36}/>
                        <View className="flex-1 gap-1">
                            <View className="flex-row flex-wrap items-center gap-1.5">
                                <Chip color={ev.color} icon={ev.icon}>{ev.label}</Chip>
                                {r.quality?.quality?.name ? <Chip>{r.quality.quality.name}</Chip> : null}
                            </View>
                            <Text className="text-foreground text-sm font-semibold" numberOfLines={2}>{title}{sub ? <Text className="font-normal text-default-500"> · {sub}</Text> : null}</Text>
                            <Text className="text-default-500 text-xs" numberOfLines={2}>{r.sourceTitle}</Text>
                            {info ? <Text className={`text-xs ${r.eventType === "downloadFailed" ? "text-danger" : "text-default-400"}`} numberOfLines={3}>{info}</Text> : null}
                            <Text className="text-default-400 text-xs">{when(r.date)}</Text>
                        </View>
                        {canManage && r.eventType === "grabbed" ? (
                            <Button size="sm" variant="light" pill icon="mdi:close-octagon-outline" color="danger"
                                    accessibilityLabel={`Mark ${title} as failed`} onPress={() => fail(r, title)}/>
                        ) : null}
                    </View>
                );
            }}
        />
    );
}

export function History() {
    return <BySource>{source => source === "all" ? null : <HistoryList key={source} svc={source}/>}</BySource>;
}

/* Blocklist ─────────────────────────────────────────────────────────────── */

function BlocklistList({svc}: { svc: ArrService }) {
    const can = useCan();
    const canManage = can("arr.manage");
    const q = useArrBlocklist(svc);
    const unblock = useUnblock(svc);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const records = loaded(q.data?.pages);
    const total = q.data?.pages[0]?.totalRecords ?? 0;
    const allLoaded = records.length > 0 && records.every(r => selected.has(r.id));
    const toggle = (id: number) => setSelected(prev => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
    });
    const remove = (ids: number[]) => Alert.alert(`Remove ${ids.length === 1 ? "this release" : `${ids.length} releases`} from the blocklist?`,
        `${ARR_NAME[svc]} may grab ${ids.length === 1 ? "it" : "them"} again the next time it searches.`, [
            {text: "Cancel", style: "cancel"},
            {text: "Remove", style: "destructive", onPress: () => unblock.mutate(ids, {
                    onSuccess: () => setSelected(prev => new Set([...prev].filter(id => !ids.includes(id)))),
                })},
        ]);

    return (
        <View className="flex-1">
            <FlatList
                data={records} keyExtractor={r => String(r.id)} contentContainerClassName="pb-28"
                refreshControl={refresher(q.isRefetching && !q.isFetchingNextPage, () => void q.refetch())}
                onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()} onEndReachedThreshold={0.5}
                ListHeaderComponent={q.data ? (
                    <View className="flex-row items-center gap-3 px-4 pb-2">
                        {canManage && records.length ? (
                            <Check on={allLoaded} partial={selected.size > 0} label="Select every release loaded"
                                   onPress={() => setSelected(allLoaded ? new Set() : new Set(records.map(r => r.id)))}/>
                        ) : null}
                        <Text className="text-default-500 text-sm">{total.toLocaleString()} blocked {total === 1 ? "release" : "releases"}</Text>
                    </View>
                ) : undefined}
                ListEmptyComponent={q.isLoading ? <Loading/> : q.isError ? <Empty title={`Could not load the ${ARR_NAME[svc]} blocklist`} text={errText(q.error)}/> : (
                    <Empty icon={<Icon icon="mdi:cancel" size={40} color={colors.default[400]}/>} title="Nothing is blocklisted"
                           text={`Releases that fail, or that someone marks as failed, land here so ${ARR_NAME[svc]} doesn't grab them again.`}/>
                )}
                ListFooterComponent={q.isFetchingNextPage ? <Loading/> : undefined}
                renderItem={({item: b}) => {
                    const {title, poster} = describe(svc, b);
                    const on = selected.has(b.id);
                    return (
                        <View className={`flex-row items-start gap-3 px-4 py-2.5 border-b border-divider ${on ? "bg-primary/10" : ""}`}>
                            {canManage ? <Check on={on} label={`Select ${b.sourceTitle}`} onPress={() => toggle(b.id)}/> : null}
                            <Poster uri={poster} width={36}/>
                            <View className="flex-1 gap-0.5">
                                <Text className="text-foreground text-sm font-semibold" numberOfLines={1}>{title}</Text>
                                <Text className="text-default-500 text-xs" numberOfLines={2}>{b.sourceTitle}</Text>
                                {b.message || b.indexer ? <Text className="text-default-400 text-xs" numberOfLines={2}>{[b.message, b.indexer].filter(Boolean).join(" · ")}</Text> : null}
                                <Text className="text-default-400 text-xs">{[b.quality?.quality?.name, when(b.date)].filter(Boolean).join(" · ")}</Text>
                            </View>
                            {canManage ? <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel={`Remove ${b.sourceTitle} from the blocklist`}
                                                 onPress={() => remove([b.id])}/> : null}
                        </View>
                    );
                }}
            />
            <SelectionBar count={selected.size}>
                <Button size="sm" variant="light" onPress={() => setSelected(new Set())}>Clear</Button>
                <Button size="sm" color="danger" icon="mdi:playlist-remove" isLoading={unblock.isPending} onPress={() => remove([...selected])}>Remove</Button>
            </SelectionBar>
        </View>
    );
}

export function Blocklist() {
    return <BySource>{source => source === "all" ? null : <BlocklistList key={source} svc={source}/>}</BySource>;
}

export const Missing = () => <Wanted list="missing"/>;
export const Cutoff = () => <Wanted list="cutoff"/>;
