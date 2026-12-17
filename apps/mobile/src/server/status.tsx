// The Server area's status sections on the phone, as on the web: background
// tasks, optimized versions, watch history, statistics, Sonarr and Radarr,
// updates, backups and logs. Each needs the same permission as on the web
// (see SECTIONS); the server checks it again.
import {type ReactNode, useMemo, useState} from "react";
import {ActivityIndicator, Alert, FlatList, Image, Pressable, RefreshControl, ScrollView, Switch, Text, View} from "react-native";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    ARR_NAME, arrApi, type ArrService, backupsApi, isUpdating, type LogLevel, type LogSource, logsApi, optimizeApi, type Permission,
    type PlexActivity, plexApi, serverApi, tasksApi, type UpdateProgress, updatesApi, type WatchHistoryFilters,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Tabs, toast} from "@playarr/ui-native";
import {art, formatBytes} from "../media";
import {Empty} from "../Page";
import {ago, Bar, Divided, Line, Section} from "./ui";

/** The sections, their titles, icons and who may open them, in the web's order. */
export const SECTIONS: { key: string; title: string; icon: string; permission: Permission }[] = [
    {key: "tasks", title: "Background tasks", icon: "mdi:cog-sync-outline", permission: "libraries.manage"},
    {key: "optimized", title: "Optimized versions", icon: "mdi:movie-cog-outline", permission: "libraries.manage"},
    {key: "watch-history", title: "Watch history", icon: "mdi:play-box-multiple-outline", permission: "dashboard.view"},
    {key: "statistics", title: "Statistics", icon: "mdi:chart-box-outline", permission: "dashboard.view"},
    {key: "arr-system", title: "Sonarr & Radarr", icon: "mdi:heart-pulse", permission: "arr.manage"},
    {key: "updates", title: "Updates", icon: "mdi:update", permission: "settings.manage"},
    {key: "backups", title: "Backups", icon: "mdi:archive-arrow-down-outline", permission: "settings.manage"},
    {key: "logs", title: "Logs", icon: "mdi:text-box-search-outline", permission: "settings.manage"},
];

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

function Screen({children, refreshing, onRefresh}: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
    return (
        <ScrollView contentContainerClassName="gap-5 pt-2 pb-12"
                    refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary.DEFAULT}
                                                                colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/> : undefined}>
            {children}
        </ScrollView>
    );
}

const Loading = () => <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;

/* Background tasks ──────────────────────────────────────────────────────── */

function Tasks() {
    const qc = useQueryClient();
    const playarr = useQuery({queryKey: ["playarr", "tasks"], queryFn: tasksApi.list, refetchInterval: 5000});
    const activities = useQuery({
        queryKey: ["plex", "activities"], queryFn: plexApi.activities, retry: false,
        refetchInterval: q => (q.state.data?.length ? 2000 : 10_000),
    });
    const butler = useQuery({queryKey: ["plex", "butler"], queryFn: plexApi.butler, retry: false});
    const run = useMutation({
        mutationFn: (t: { run: () => Promise<unknown>; name: string }) => t.run(),
        onSuccess: (_, t) => {
            toast.success(`Started ${t.name}`);
            setTimeout(() => void qc.invalidateQueries({queryKey: ["playarr", "tasks"]}), 800);
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    const cancel = useMutation({
        mutationFn: (a: PlexActivity) => plexApi.cancelActivity(a.uuid),
        onSuccess: (_, a) => {
            toast.success(`Cancelled ${a.title}`);
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        },
        onError: e => toast.error(errorText(e)),
    });

    return (
        <Screen>
            <Section title="Plex is working on">
                {activities.isLoading ? <Loading/> : activities.data?.length ? (
                    <Divided>{activities.data.map(a => (
                        <Line key={a.uuid} title={a.title} detail={a.subtitle}
                              right={a.cancellable ? <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel={`Cancel ${a.title}`}
                                                             onPress={() => cancel.mutate(a)}/> : undefined}>
                            {a.progress >= 0 ? <Bar value={a.progress}/> : null}
                        </Line>
                    ))}</Divided>
                ) : <Line title="Nothing right now" detail="Scans, analysis and downloads Plex runs show here."/>}
            </Section>
            <Section title="Playarr">
                {playarr.isLoading ? <Loading/> : (
                    <Divided>{(playarr.data ?? []).map(t => (
                        <Line key={t.key} title={t.name}
                              detail={[t.description, t.running_since ? "Running now" : `Last ran ${ago(t.last_finished ?? t.last_started)}`,
                                  t.next_at && !t.off ? `next ${ago(t.next_at)}` : t.off ? "Turned off" : null, t.last_error ? `Failed: ${t.last_error}` : null]
                                  .filter(Boolean).join(" · ")}
                              right={t.runnable ? <Button size="sm" variant="flat" isDisabled={!!t.running_since}
                                                          onPress={() => run.mutate({name: t.name, run: () => tasksApi.run(t.key)})}>Run</Button> : undefined}/>
                    ))}</Divided>
                )}
            </Section>
            <Section title={butler.data?.start_hour != null ? `Plex's schedule · ${butler.data.start_hour}:00 to ${butler.data.end_hour}:00` : "Plex's schedule"}>
                {butler.isLoading ? <Loading/> : butler.error ? <Line title="Can't read Plex's tasks" detail={errorText(butler.error)}/> : (
                    <Divided>{(butler.data?.tasks ?? []).map(t => (
                        <Line key={t.name} title={t.title} detail={[t.description, t.enabled ? null : "Turned off"].filter(Boolean).join(" · ")}
                              right={<Button size="sm" variant="flat" onPress={() => run.mutate({name: t.title, run: () => plexApi.runButlerTask(t.name)})}>Run</Button>}/>
                    ))}</Divided>
                )}
            </Section>
        </Screen>
    );
}

/* Optimized versions ────────────────────────────────────────────────────── */

function Optimized() {
    const qc = useQueryClient();
    const {data, isLoading, refetch, isRefetching} = useQuery({queryKey: ["plex", "optimize"], queryFn: optimizeApi.get, refetchInterval: 5000});
    const act = useMutation({
        mutationFn: (job: () => Promise<unknown>) => job(),
        onSuccess: () => void qc.invalidateQueries({queryKey: ["plex", "optimize"]}),
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading) return <Loading/>;
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <Section title={`Converting · ${data?.queue.length ?? 0}`}
                     right={<Button size="sm" variant="light" icon={data?.paused ? "mdi:play" : "mdi:pause"}
                                    onPress={() => act.mutate(() => optimizeApi.pause(!data?.paused))}>{data?.paused ? "Resume" : "Pause"}</Button>}>
                {data?.queue.length ? (
                    <Divided>{data.queue.map((q, i) => (
                        <Line key={q.id} title={q.title} detail={[q.subtitle, q.target].filter(Boolean).join(" · ")}
                              right={<View className="flex-row">
                                  {i > 0 ? <Button size="sm" variant="light" pill icon="mdi:arrow-collapse-up" accessibilityLabel="Convert first"
                                                   onPress={() => act.mutate(() => optimizeApi.first(q))}/> : null}
                                  <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel="Cancel"
                                          onPress={() => act.mutate(() => optimizeApi.cancel(q))}/>
                              </View>}>
                            {q.progress != null ? <Bar value={q.progress}/> : null}
                        </Line>
                    ))}</Divided>
                ) : <Line title={data?.paused ? "Paused" : "Nothing waiting"} detail="Make versions from a title's menu → Optimize."/>}
            </Section>
            <Section title="Versions">
                {data?.items.length ? (
                    <Divided>{data.items.map(v => (
                        <Line key={v.id} title={v.title} detail={[v.target, `${v.done} of ${v.total}`, v.error].filter(Boolean).join(" · ")}
                              right={<Button size="sm" variant="light" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${v.title}`}
                                             onPress={() => Alert.alert(`Delete ${v.title}?`, "Its converted files are deleted. The originals stay.", [
                                                 {text: "Cancel", style: "cancel"},
                                                 {text: "Delete", style: "destructive", onPress: () => act.mutate(() => optimizeApi.remove(v.id))},
                                             ])}/>}>
                            {v.total ? <Bar value={(v.done / v.total) * 100}/> : null}
                        </Line>
                    ))}</Divided>
                ) : <Line title="No optimized versions"/>}
            </Section>
        </Screen>
    );
}

/* Watch history and statistics ─────────────────────────────────────────── */

const PERIODS = [{key: "7", title: "7 days"}, {key: "30", title: "30 days"}, {key: "90", title: "90 days"}, {key: "0", title: "All"}];

function useFilters() {
    const [days, setDays] = useState("30");
    const filters = useMemo<WatchHistoryFilters>(() => (days === "0" ? {} : {days: Number(days)}), [days]);
    const picker = <View className="px-4"><Tabs tabs={PERIODS} selected={days} onChange={setDays}/></View>;
    return {filters, picker};
}

function WatchHistory() {
    const {filters, picker} = useFilters();
    const q = useInfiniteQuery({
        queryKey: ["plex", "history", filters],
        queryFn: ({pageParam}) => plexApi.watchHistory(filters, pageParam, 50),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length > 0 && loaded < last.total ? loaded : undefined;
        },
        retry: false,
    });
    const items = q.data?.pages.flatMap(p => p.items) ?? [];
    return (
        <FlatList
            data={items} keyExtractor={e => e.id} contentContainerClassName="pb-12"
            ListHeaderComponent={<View className="gap-2 pt-2 pb-3">{picker}
                {q.data ? <Text className="text-default-500 text-xs px-5">{q.data.pages[0].total.toLocaleString()} plays</Text> : null}</View>}
            onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
            onEndReachedThreshold={0.5}
            ListEmptyComponent={q.isLoading ? <Loading/> : q.error ? <Empty title="Can't read the history" text={errorText(q.error)}/> : <Empty title="Nothing watched"/>}
            ListFooterComponent={q.isFetchingNextPage ? <Loading/> : undefined}
            renderItem={({item: e}) => (
                <View className="flex-row items-center gap-3 px-4 py-2">
                    <View className="w-10 aspect-[2/3] rounded-small overflow-hidden bg-content2">
                        {e.thumb ? <Image source={art(e.thumb, 80, 120)} className="w-full h-full"/> : null}
                    </View>
                    <View className="flex-1 gap-0.5">
                        <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{e.group_title}</Text>
                        {e.group_title !== e.title || e.subtitle ? <Text className="text-default-500 text-xs" numberOfLines={1}>
                            {[e.subtitle, e.group_title !== e.title ? e.title : null].filter(Boolean).join(" · ")}</Text> : null}
                        <Text className="text-default-400 text-xs" numberOfLines={1}>{[e.user, e.device ?? e.platform, ago(e.viewed_at)].filter(Boolean).join(" · ")}</Text>
                    </View>
                </View>
            )}/>
    );
}

function Counts({rows}: { rows: { key: string; label: string; plays: number }[] }) {
    const top = Math.max(1, ...rows.map(r => r.plays));
    return (
        <Divided>{rows.map(r => (
            <Line key={r.key} title={r.label} right={<Text className="text-default-500 text-xs">{r.plays.toLocaleString()}</Text>}>
                <Bar value={(r.plays / top) * 100}/>
            </Line>
        ))}</Divided>
    );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Statistics() {
    const {filters, picker} = useFilters();
    const {data, isLoading, error} = useQuery({queryKey: ["plex", "history", "stats", filters], queryFn: () => plexApi.watchStats(filters), staleTime: 60_000, retry: false});
    return (
        <Screen>
            {picker}
            {isLoading ? <Loading/> : error ? <Empty title="Can't read the statistics" text={errorText(error)}/> : data ? (
                <>
                    <View className="flex-row gap-3 px-4">
                        {[["Plays", data.plays], ["Titles", data.titles], ["People", data.users]].map(([label, n]) => (
                            <View key={label} className="flex-1 bg-content1 rounded-large border border-divider p-3 gap-0.5">
                                <Text className="text-default-500 text-xs">{label}</Text>
                                <Text className="text-foreground text-2xl font-bold">{Number(n).toLocaleString()}</Text>
                            </View>
                        ))}
                    </View>
                    {data.truncated ? <Text className="text-default-500 text-xs px-5">There were more plays than Playarr reads; counts are of the newest.</Text> : null}
                    <Section title="Most watched">
                        <Divided>{data.top_titles.slice(0, 10).map((t, i) => (
                            <Line key={`${t.key}-${i}`} title={t.title} detail={`${t.users} ${t.users === 1 ? "person" : "people"}`}
                                  right={<Text className="text-default-500 text-xs">{t.plays} plays</Text>}/>
                        ))}</Divided>
                    </Section>
                    {data.top_users.length ? <Section title="Who watches most"><Counts rows={data.top_users.slice(0, 10)}/></Section> : null}
                    {data.by_platform.length ? <Section title="Platforms"><Counts rows={data.by_platform.slice(0, 8)}/></Section> : null}
                    <Section title="Day of the week">
                        <Counts rows={data.by_weekday.map((plays, i) => ({key: String(i), label: WEEKDAYS[i], plays}))}/>
                    </Section>
                </>
            ) : null}
        </Screen>
    );
}

/* Sonarr & Radarr ───────────────────────────────────────────────────────── */

const HEALTH_COLOR = {ok: "success", notice: "default", warning: "warning", error: "danger"} as const;

function ArrService({svc}: { svc: ArrService }) {
    const qc = useQueryClient();
    const status = useQuery({queryKey: [svc, "system", "status"], queryFn: () => arrApi.system.status(svc), retry: false});
    const health = useQuery({queryKey: [svc, "system", "health"], queryFn: () => arrApi.system.health(svc), retry: false, refetchInterval: 60_000});
    const disks = useQuery({queryKey: [svc, "system", "disks"], queryFn: () => arrApi.system.disks(svc), retry: false});
    const tasks = useQuery({queryKey: [svc, "system", "tasks"], queryFn: () => arrApi.system.tasks(svc), retry: false, refetchInterval: 15_000});
    const command = useMutation({
        mutationFn: (c: { run: () => Promise<unknown>; label: string }) => c.run(),
        onSuccess: (_, c) => {
            toast.success(`${c.label}: ${ARR_NAME[svc]} is working on it`);
            const again = () => void qc.invalidateQueries({queryKey: [svc, "system"]});
            again();
            setTimeout(again, 4000);
        },
        onError: e => toast.error(errorText(e)),
    });
    const name = ARR_NAME[svc];
    if (status.error) return <Section title={name}><Line title={`Can't reach ${name}`} detail={errorText(status.error)}/></Section>;
    return (
        <>
            <Section title={status.data ? `${name} ${status.data.version}` : name}
                     right={<Button size="sm" variant="light" icon="mdi:refresh"
                                    onPress={() => command.mutate({label: "Health check", run: () => arrApi.system.checkHealth(svc)})}>Check</Button>}>
                {health.isLoading ? <Loading/> : health.data?.length ? (
                    <Divided>{health.data.map((h, i) => (
                        <Line key={i} title={h.message} detail={h.source} right={<Chip color={HEALTH_COLOR[h.type]}>{h.type}</Chip>}/>
                    ))}</Divided>
                ) : <Line title="No problems" right={<Icon icon="mdi:check-circle" size={20} color={colors.primary.DEFAULT}/>}/>}
            </Section>
            {disks.data?.length ? (
                <Section title={`${name} disks`}>
                    <Divided>{disks.data.map(d => (
                        <Line key={d.path} title={d.label || d.path} detail={`${formatBytes(d.freeSpace)} free of ${formatBytes(d.totalSpace)}`}>
                            <Bar value={d.totalSpace ? (1 - d.freeSpace / d.totalSpace) * 100 : 0}
                                 color={d.totalSpace && d.freeSpace / d.totalSpace < 0.1 ? colors.danger.DEFAULT : colors.primary.DEFAULT}/>
                        </Line>
                    ))}</Divided>
                </Section>
            ) : null}
            {tasks.data?.length ? (
                <Section title={`${name} tasks`}>
                    <Divided>{tasks.data.map(t => (
                        <Line key={t.id} title={t.name} detail={`Last ran ${ago(t.lastExecution ?? null)} · next ${ago(t.nextExecution ?? null)}`}
                              right={<Button size="sm" variant="flat" onPress={() => command.mutate({label: t.name, run: () => arrApi.system.runTask(svc, t.taskName)})}>Run</Button>}/>
                    ))}</Divided>
                </Section>
            ) : null}
        </>
    );
}

function ArrSystem() {
    const {data, isLoading} = useQuery({queryKey: ["status"], queryFn: serverApi.status, staleTime: 60_000});
    if (isLoading) return <Loading/>;
    const services = (["sonarr", "radarr"] as const).filter(s => data?.services[s].configured);
    if (!services.length) return <Empty title="Sonarr and Radarr aren't set up" text="Add them in the web's Server → Settings."/>;
    return <Screen>{services.map(s => <ArrService key={s} svc={s}/>)}</Screen>;
}

/* Updates ───────────────────────────────────────────────────────────────── */

function progressText(p: UpdateProgress): string | null {
    switch (p.step) {
        case "downloading":
            return `Downloading ${p.total ? Math.round((p.received / p.total) * 100) : 0}%`;
        case "installing":
            return "Installing";
        case "restarting":
            return "Restarting";
        case "failed":
            return `Failed: ${p.error}`;
        default:
            return null;
    }
}

function Updates() {
    const qc = useQueryClient();
    const playarr = useQuery({queryKey: ["updates"], queryFn: updatesApi.get, refetchInterval: q => (isUpdating(q.state.data?.progress) ? 1500 : false)});
    const plex = useQuery({queryKey: ["updates", "plex"], queryFn: updatesApi.plex, retry: false,
        refetchInterval: q => (isUpdating(q.state.data?.progress) ? 2000 : false)});
    const act = useMutation({
        mutationFn: (job: () => Promise<unknown>) => job(),
        onSuccess: () => void qc.invalidateQueries({queryKey: ["updates"]}),
        onError: e => toast.error(errorText(e)),
    });
    const p = playarr.data;
    const newest = p?.releases[0];
    const x = plex.data;
    return (
        <Screen>
            <Section title="Playarr" right={<Button size="sm" variant="light" icon="mdi:refresh" isLoading={act.isPending}
                                                     onPress={() => act.mutate(updatesApi.check)}>Check</Button>}>
                {playarr.isLoading ? <Loading/> : p ? (
                    <Divided>
                        <Line title={newest ? `Version ${newest.version} is out` : "Up to date"}
                              detail={[`This is ${p.current}`, p.checked_at ? `checked ${ago(p.checked_at)}` : null, p.error].filter(Boolean).join(" · ")}
                              right={newest && !p.blocked ? (
                                  <Button size="sm" color="primary" isDisabled={isUpdating(p.progress)}
                                          onPress={() => Alert.alert(`Install Playarr ${newest.version}?`, "Playarr restarts when it's done; everyone watching is interrupted.", [
                                              {text: "Cancel", style: "cancel"},
                                              {text: "Install", onPress: () => act.mutate(updatesApi.install)},
                                          ])}>Install</Button>
                              ) : undefined}>
                            {progressText(p.progress) ? <Text className="text-primary text-xs">{progressText(p.progress)}</Text> : null}
                            {newest && p.blocked ? <Text className="text-default-500 text-xs">{p.blocked.message}</Text> : null}
                        </Line>
                        {newest?.notes ? <Line title="What's new" detail={newest.notes.replace(/[#*`]/g, "").trim().slice(0, 600)}/> : null}
                        <Line title="Look for updates by itself"
                              right={<Switch value={p.check} trackColor={{true: colors.primary.DEFAULT}} onValueChange={v => act.mutate(() => updatesApi.setCheck(v))}/>}/>
                    </Divided>
                ) : null}
            </Section>
            <Section title="Plex" right={<Button size="sm" variant="light" icon="mdi:refresh" onPress={() => act.mutate(updatesApi.checkPlex)}>Check</Button>}>
                {plex.isLoading ? <Loading/> : plex.error ? <Line title="Can't ask Plex" detail={errorText(plex.error)}/> : x ? (
                    <Line title={x.release ? `Version ${x.release.version} is out` : "Up to date"}
                          detail={[`This is ${x.version}`, x.checked_at ? `checked ${ago(x.checked_at)}` : null, x.release && !x.can_install ? "Install it on Plex's machine" : null]
                              .filter(Boolean).join(" · ")}
                          right={x.release && x.can_install ? (
                              <Button size="sm" color="primary" isDisabled={isUpdating(x.progress)}
                                      onPress={() => Alert.alert(`Install Plex ${x.release!.version}?`, "Plex restarts; everyone watching is interrupted.", [
                                          {text: "Cancel", style: "cancel"},
                                          {text: "Install", onPress: () => act.mutate(updatesApi.installPlex)},
                                      ])}>Install</Button>
                          ) : undefined}>
                        {progressText(x.progress) ? <Text className="text-primary text-xs">{progressText(x.progress)}</Text> : null}
                    </Line>
                ) : null}
            </Section>
        </Screen>
    );
}

/* Backups ───────────────────────────────────────────────────────────────── */

const KIND = {manual: "Made by hand", scheduled: "On schedule", uploaded: "Uploaded", "pre-restore": "Before a restore"} as const;

function Backups() {
    const qc = useQueryClient();
    const {data, isLoading, refetch, isRefetching} = useQuery({queryKey: ["backups"], queryFn: backupsApi.overview});
    const act = useMutation({
        mutationFn: (c: { run: () => Promise<unknown>; done?: string }) => c.run(),
        onSuccess: (_, c) => {
            if (c.done) toast.success(c.done);
            void qc.invalidateQueries({queryKey: ["backups"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading || !data) return <Loading/>;
    const s = data.settings;
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <Section title="Schedule">
                <Divided>
                    <Line title="Back up on a schedule" detail={s.scheduled ? `Every ${s.every_days} day${s.every_days === 1 ? "" : "s"}, keeping ${s.keep}` : "Off"}
                          right={<Switch value={s.scheduled} trackColor={{true: colors.primary.DEFAULT}}
                                         onValueChange={v => act.mutate({run: () => backupsApi.saveSettings({...s, scheduled: v}), done: "Backup schedule saved"})}/>}/>
                    <Line title="Kept in" detail={data.folder}/>
                </Divided>
            </Section>
            <Section title={`Backups · ${data.backups.length}`}
                     right={<Button size="sm" variant="light" icon="mdi:plus" isLoading={act.isPending}
                                    onPress={() => act.mutate({run: backupsApi.create, done: "Backed up"})}>Back up now</Button>}>
                {data.backups.length ? (
                    <Divided>{data.backups.map(b => (
                        <Line key={b.name} title={new Date(b.created_at * 1000).toLocaleString()} detail={`${KIND[b.kind]} · ${formatBytes(b.size)}`}
                              right={<View className="flex-row">
                                  {data.can_restore ? <Button size="sm" variant="light" pill icon="mdi:backup-restore" accessibilityLabel="Restore"
                                                              onPress={() => Alert.alert("Restore this backup?", "Playarr backs up what it has now, puts this one back and restarts.", [
                                                                  {text: "Cancel", style: "cancel"},
                                                                  {text: "Restore", style: "destructive", onPress: () => act.mutate({run: () => backupsApi.restore(b.name), done: "Restoring; Playarr restarts"})},
                                                              ])}/> : null}
                                  <Button size="sm" variant="light" pill icon="mdi:trash-can-outline" accessibilityLabel="Delete"
                                          onPress={() => Alert.alert("Delete this backup?", "It can't be brought back.", [
                                              {text: "Cancel", style: "cancel"},
                                              {text: "Delete", style: "destructive", onPress: () => act.mutate({run: () => backupsApi.remove(b.name)})},
                                          ])}/>
                              </View>}/>
                    ))}</Divided>
                ) : <Line title="No backups yet"/>}
            </Section>
        </Screen>
    );
}

/* Logs ──────────────────────────────────────────────────────────────────── */

const LEVELS: { key: string; title: string }[] = [{key: "all", title: "All"}, {key: "info", title: "Info"}, {key: "warn", title: "Warnings"}, {key: "error", title: "Errors"}];
const LEVEL_COLOR: Record<LogLevel, string> = {error: colors.danger.DEFAULT, warn: colors.warning.DEFAULT, info: colors.default[500], debug: colors.default[400], trace: colors.default[400]};

function Logs() {
    const [source, setSource] = useState<LogSource>("playarr");
    const [level, setLevel] = useState("all");
    const files = useQuery({queryKey: ["logs", source, "files"], queryFn: () => logsApi.files(source)});
    const [chosen, setChosen] = useState<string | null>(null);
    const file = chosen && files.data?.some(f => f.name === chosen) ? chosen : files.data?.[0]?.name;
    const entries = useQuery({
        queryKey: ["logs", source, file, level],
        queryFn: () => logsApi.entries(source, {file: file!, level: level === "all" ? null : level as LogLevel, q: "", limit: 300}),
        enabled: !!file,
    });
    const lines = [...entries.data?.lines ?? []].reverse();
    return (
        <FlatList
            data={lines} keyExtractor={(_, i) => String(i)} contentContainerClassName="pb-12"
            ListHeaderComponent={
                <View className="gap-3 px-4 pt-2 pb-3">
                    <Tabs tabs={[{key: "playarr", title: "Playarr"}, {key: "plex", title: "Plex"}]} selected={source}
                          onChange={k => {
                              setSource(k as LogSource);
                              setChosen(null);
                          }}/>
                    {files.data && files.data.length > 1 ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
                            {files.data.map(f => (
                                <Pressable key={f.name} onPress={() => setChosen(f.name)}
                                           className={`px-3 h-8 rounded-full justify-center ${f.name === file ? "bg-primary/20" : "bg-default-100"}`}>
                                    <Text className={f.name === file ? "text-primary text-xs font-semibold" : "text-foreground text-xs"}>{f.name}</Text>
                                </Pressable>
                            ))}
                        </ScrollView>
                    ) : null}
                    <Tabs tabs={LEVELS} selected={level} onChange={setLevel}/>
                    {entries.data ? <Text className="text-default-500 text-xs">Newest first · {lines.length} of {entries.data.total.toLocaleString()} lines</Text> : null}
                </View>
            }
            ListEmptyComponent={files.isLoading || entries.isLoading ? <Loading/> : files.error ? <Empty title="Can't read the logs" text={errorText(files.error)}/>
                : <Empty title="Nothing logged"/>}
            renderItem={({item: l}) => (
                <View className="px-4 py-1.5 border-b border-divider gap-0.5">
                    <View className="flex-row gap-2">
                        {l.level ? <Text className="text-[11px] font-semibold uppercase" style={{color: LEVEL_COLOR[l.level]}}>{l.level}</Text> : null}
                        {l.time ? <Text className="text-default-400 text-[11px]">{l.time}</Text> : null}
                    </View>
                    <Text selectable className="text-foreground text-xs" style={{fontFamily: "monospace"}}>{l.text}</Text>
                </View>
            )}/>
    );
}

export function StatusSection({section}: { section: string }) {
    switch (section) {
        case "tasks":
            return <Tasks/>;
        case "optimized":
            return <Optimized/>;
        case "watch-history":
            return <WatchHistory/>;
        case "statistics":
            return <Statistics/>;
        case "arr-system":
            return <ArrSystem/>;
        case "updates":
            return <Updates/>;
        case "backups":
            return <Backups/>;
        case "logs":
            return <Logs/>;
        default:
            return <Empty title="Not found"/>;
    }
}
