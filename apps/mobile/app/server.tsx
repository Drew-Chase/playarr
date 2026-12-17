// Server: who is watching, how Playarr, its machine and the services it uses
// are doing, and what is downloading. Now playing and Status need
// dashboard.view, stopping a stream streams.terminate, Downloads activity.view; pausing
// needs downloads.manage. The server checks each of them again.
import {type ReactNode, useState} from "react";
import {RefreshControl, ScrollView, Text, View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {useLocalSearchParams} from "expo-router";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type DownloadItem, hostApi, type HostSample, type QueueItem, serverApi, type ServiceHealth} from "@playarr/core";
import {colors, series} from "@playarr/theme";
import {Button, type ChartSeries, Chip, Icon, LineChart, Readout, Tabs, toast} from "@playarr/ui-native";
import {Header} from "../src/Header";
import {Empty} from "../src/Page";
import {NowPlaying} from "../src/NowPlaying";
import {useCan} from "../src/session";

function bytes(n: number): string {
    if (!n || n < 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    const v = n / 1024 ** i;
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

const CLIENTS: Record<string, string> = {sabnzbd: "SABnzbd", nzbget: "NZBGet", qbittorrent: "qBittorrent", transmission: "Transmission"};

/** Sonarr's and Radarr's "1.02:04:10" (days.hours:minutes:seconds) as "1 d 2 h" or "4 min". */
function timeLeft(span: string): string {
    const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)/.exec(span);
    if (!m) return span;
    const [d, h, min] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])];
    if (d) return `${d} d ${h} h`;
    if (h) return `${h} h ${min} min`;
    return `${Math.max(1, min)} min`;
}

function Section({title, right, children}: { title: string; right?: ReactNode; children: ReactNode }) {
    return (
        <View className="gap-2">
            <View className="flex-row items-center justify-between px-5 min-h-8">
                <Text className="text-default-500 text-xs font-semibold uppercase">{title}</Text>
                {right}
            </View>
            <View className="bg-content1 rounded-large overflow-hidden mx-4 border border-divider">{children}</View>
        </View>
    );
}

function Bar({value, color = colors.primary.DEFAULT}: { value: number; color?: string }) {
    return (
        <View className="h-1.5 rounded-full bg-default-200 overflow-hidden">
            <View className="h-full rounded-full" style={{width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: color}}/>
        </View>
    );
}

function Divided({children}: { children: ReactNode[] }) {
    return <>{children.map((c, i) => <View key={i} className={i ? "border-t border-divider" : ""}>{c}</View>)}</>;
}

/* Status ────────────────────────────────────────────────────────────────── */

const SPANS = [{key: "10", title: "10 min"}, {key: "60", title: "1 hour"}];
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
const mbps = (v: number) => `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} Mbps`;

function ChartCard({title, times, lines, max, format, tick}: {
    title: string;
    times: number[];
    lines: ChartSeries[];
    max?: number;
    format?: (v: number) => string;
    tick?: (v: number) => string;
}) {
    return (
        <View className="bg-content1 rounded-large mx-4 border border-divider p-4 gap-3">
            <Text className="text-foreground text-base font-semibold">{title}</Text>
            <Readout series={lines} format={format}/>
            <LineChart times={times} series={lines} max={max} format={format} tick={tick} timeLabel={clock}
                       label={`${title}: ${lines.map(l => l.name).join(" and ")}`}/>
        </View>
    );
}

/** Processor, memory and network over the chosen span, like the web's "Playarr's machine". */
function MachineCharts({samples}: { samples: HostSample[] }) {
    const times = samples.map(s => s.at);
    const pair = (a: number[], b: number[], names = ["Playarr", "Whole machine"]): ChartSeries[] => [
        {name: names[0], color: series[0], values: a},
        {name: names[1], color: series[1], values: b},
    ];
    const toMbps = (b: number) => (b * 8) / 1e6;
    return (
        <View className="gap-3">
            <ChartCard title="Processor" times={times} max={100} lines={pair(samples.map(s => s.process_cpu), samples.map(s => s.cpu))}/>
            <ChartCard title="Memory" times={times} max={100} lines={pair(samples.map(s => s.process_memory), samples.map(s => s.memory))}/>
            <ChartCard title="Network" times={times} format={mbps} tick={v => String(Math.round(v))}
                       lines={pair(samples.map(s => toMbps(s.received)), samples.map(s => toMbps(s.sent)), ["Received", "Sent"])}/>
        </View>
    );
}

function serviceState(s: ServiceHealth | { enabled: boolean; reachable: boolean | null }): { text: string; color: "success" | "danger" | "default" | "warning" } {
    if ("configured" in s && !s.configured) return {text: "Not set up", color: "default"};
    if ("enabled" in s && !s.enabled) return {text: "Off", color: "default"};
    if (s.reachable === null || s.reachable === undefined) return {text: "Checking", color: "default"};
    if (!s.reachable) return {text: "Can't reach", color: "danger"};
    if ("issues" in s && s.issues) return {text: `${s.issues} ${s.issues === 1 ? "issue" : "issues"}`, color: "warning"};
    return {text: "Working", color: "success"};
}

function ServiceRow({icon, name, detail, state}: { icon: string; name: string; detail?: string | null; state: ReturnType<typeof serviceState> }) {
    return (
        <View className="flex-row items-center gap-3 px-4 py-3">
            <Icon icon={icon} size={22} color={colors.default[500]}/>
            <View className="flex-1">
                <Text className="text-foreground text-base">{name}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
            <Chip color={state.color}>{state.text}</Chip>
        </View>
    );
}

function StatusTab() {
    const status = useQuery({queryKey: ["server", "status"], queryFn: serverApi.status, refetchInterval: 15_000});
    const [span, setSpan] = useState("10");
    const host = useQuery({
        queryKey: ["server", "host", span],
        queryFn: () => hostApi.get(Number(span)),
        refetchInterval: span === "10" ? 5000 : 20_000,
        placeholderData: keepPreviousData,
    });
    const s = status.data?.services;
    const alerts = host.data?.alerts ?? [];
    return (
        <View className="gap-5">
            {alerts.length ? (
                <View className="gap-2 px-4">
                    {alerts.map(a => (
                        <View key={a.key} className="flex-row gap-3 rounded-large p-3 bg-warning/15">
                            <Icon icon="mdi:alert" size={22} color={colors.warning.DEFAULT}/>
                            <View className="flex-1">
                                <Text className="text-foreground text-sm font-semibold">{a.title}</Text>
                                <Text className="text-default-600 text-xs">{a.message}</Text>
                            </View>
                        </View>
                    ))}
                </View>
            ) : null}

            {s ? (
                <Section title="Services">
                    <Divided>{[
                        <ServiceRow key="plex" icon="mdi:plex" name="Plex" detail={s.plex.version} state={serviceState(s.plex)}/>,
                        <ServiceRow key="sonarr" icon="mdi:television-classic" name="Sonarr" detail={s.sonarr.version} state={serviceState(s.sonarr)}/>,
                        <ServiceRow key="radarr" icon="mdi:movie-open" name="Radarr" detail={s.radarr.version} state={serviceState(s.radarr)}/>,
                        ...s.download_clients.map(c => (
                            <ServiceRow key={`dl${c.name}`} icon="mdi:download" name={c.name} detail={CLIENTS[c.client_type] ?? c.client_type} state={serviceState(c)}/>
                        )),
                    ]}</Divided>
                </Section>
            ) : null}

            {host.data ? (
                <View className="gap-3">
                    <View className="px-5 gap-1">
                        <Text className="text-default-500 text-xs font-semibold uppercase">This machine</Text>
                        <Text className="text-default-500 text-xs">
                            {[host.data.machine.name, host.data.machine.os, `${host.data.machine.cores} threads`,
                                status.data ? `Playarr ${status.data.version}` : null].filter(Boolean).join(" · ")}
                        </Text>
                    </View>
                    <View className="px-3"><Tabs tabs={SPANS} selected={span} onChange={setSpan}/></View>
                    <MachineCharts samples={host.data.samples}/>
                </View>
            ) : null}

            {host.data?.volumes.length ? (
                <Section title="Disks">
                    <View className="px-4 py-3 gap-3">
                        {host.data.volumes.map((v, i) => {
                            const used = v.total ? 100 - (v.free / v.total) * 100 : 0;
                            return (
                                <View key={i} className="gap-1">
                                    <View className="flex-row justify-between gap-2">
                                        <Text className="text-foreground text-sm flex-1" numberOfLines={1}>{v.folders.map(f => f.label).join(", ") || "Disk"}</Text>
                                        <Text className="text-default-500 text-xs">{bytes(v.free)} free{v.total ? ` of ${bytes(v.total)}` : ""}</Text>
                                    </View>
                                    {v.total ? <Bar value={used} color={used > 90 ? colors.danger.DEFAULT : colors.primary.DEFAULT}/> : null}
                                </View>
                            );
                        })}
                    </View>
                </Section>
            ) : null}

            {status.isError && host.isError ? <Empty title="Couldn't get the server's status" text={(status.error as Error).message}/> : null}
        </View>
    );
}

/* Downloads ─────────────────────────────────────────────────────────────── */

function DownloadRow({item}: { item: DownloadItem }) {
    const paused = item.status === "paused";
    const parts = [
        `${Math.round(item.progress)}%`,
        item.size ? `${bytes(item.downloaded)} of ${bytes(item.size)}` : null,
        paused ? "Paused" : item.speed ? `${bytes(item.speed)}/s` : item.status,
        !paused && item.eta ? `${item.eta} left` : null,
    ].filter(Boolean);
    return (
        <View className="px-4 py-3 gap-1.5">
            <Text className="text-foreground text-sm" numberOfLines={2}>{item.name}</Text>
            <Bar value={item.progress} color={paused ? colors.default[400] : colors.primary.DEFAULT}/>
            <Text className="text-default-500 text-xs">{parts.join(" · ")} · {item.client_name}</Text>
        </View>
    );
}

function QueueRow({item, svc}: { item: QueueItem; svc: string }) {
    const done = item.size ? ((item.size - item.sizeleft) / item.size) * 100 : 0;
    const waiting = item.trackedDownloadState && item.trackedDownloadState !== "downloading";
    const warn = item.trackedDownloadStatus === "warning" || item.trackedDownloadStatus === "error";
    const state = warn ? "Needs attention" : waiting ? (item.trackedDownloadState === "importPending" ? "Waiting to import" : item.trackedDownloadState)
        : item.status === "queued" ? "Queued" : item.timeleft ? `${timeLeft(item.timeleft)} left` : item.status;
    return (
        <View className="px-4 py-3 gap-1.5">
            <Text className="text-foreground text-sm" numberOfLines={2}>{item.title}</Text>
            <Bar value={done} color={warn ? colors.warning.DEFAULT : colors.primary.DEFAULT}/>
            <Text className="text-xs" style={{color: warn ? colors.warning.DEFAULT : colors.default[500]}}>
                {Math.round(done)}% · {state} · {item.quality?.quality?.name ?? svc}
            </Text>
        </View>
    );
}

function DownloadsTab() {
    const can = useCan();
    const qc = useQueryClient();
    const downloads = useQuery({queryKey: ["downloads"], queryFn: serverApi.downloads, refetchInterval: 3000});
    const status = useQuery({queryKey: ["server", "status"], queryFn: serverApi.status, staleTime: 60_000});
    const sonarrOn = !!status.data?.services.sonarr.configured;
    const radarrOn = !!status.data?.services.radarr.configured;
    const sonarr = useQuery({queryKey: ["sonarr", "queue", "app"], queryFn: () => serverApi.arrQueue("sonarr"), refetchInterval: 10_000, enabled: sonarrOn});
    const radarr = useQuery({queryKey: ["radarr", "queue", "app"], queryFn: () => serverApi.arrQueue("radarr"), refetchInterval: 10_000, enabled: radarrOn});
    const pause = useMutation({
        mutationFn: (p: boolean) => serverApi.pauseDownloads(p),
        onSuccess: (_d, p) => {
            toast.success(p ? "Paused every download" : "Resumed downloading");
            return qc.invalidateQueries({queryKey: ["downloads"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });

    const d = downloads.data;
    const arr = [
        ...(sonarr.data?.records ?? []).map(item => ({item, svc: "Sonarr"})),
        ...(radarr.data?.records ?? []).map(item => ({item, svc: "Radarr"})),
    ];
    const summary = d ? [
        `${d.queue.length} ${d.queue.length === 1 ? "download" : "downloads"}`,
        d.paused ? "Paused" : d.total_speed ? `${bytes(d.total_speed)}/s` : null,
    ].filter(Boolean).join(" · ") : null;

    return (
        <View className="gap-5">
            {d ? (
                <View className="flex-row items-center gap-3 px-5">
                    <Text className="flex-1 text-default-500 text-sm">{summary}</Text>
                    {can("downloads.manage") ? (
                        <Button size="sm" variant="flat" icon={d.paused ? "mdi:play" : "mdi:pause"} isLoading={pause.isPending}
                                onPress={() => pause.mutate(!d.paused)}>{d.paused ? "Resume all" : "Pause all"}</Button>
                    ) : null}
                </View>
            ) : null}

            {d?.queue.length ? (
                <Section title="Downloading">
                    <Divided>{d.queue.map(item => <DownloadRow key={`${item.client_name}${item.id}`} item={item}/>)}</Divided>
                </Section>
            ) : d ? <Empty icon={<Icon icon="mdi:download-off" size={40} color={colors.default[400]}/>} title="Nothing downloading"/> : null}

            {arr.length ? (
                <Section title="Sonarr and Radarr">
                    <Divided>{arr.map(({item, svc}) => <QueueRow key={`${svc}${item.id}`} item={item} svc={svc}/>)}</Divided>
                </Section>
            ) : null}

            {d?.history.length ? (
                <Section title="Finished">
                    <Divided>{d.history.slice(0, 15).map((h, i) => (
                        <View key={i} className="flex-row items-center gap-3 px-4 py-3">
                            <Icon icon={/fail/i.test(h.status) ? "mdi:alert-circle" : "mdi:check-circle"} size={18}
                                  color={/fail/i.test(h.status) ? colors.danger.DEFAULT : colors.success.DEFAULT}/>
                            <View className="flex-1">
                                <Text className="text-foreground text-sm" numberOfLines={1}>{h.name}</Text>
                                <Text className="text-default-500 text-xs">{[bytes(h.size), h.client_name].join(" · ")}</Text>
                            </View>
                        </View>
                    ))}</Divided>
                </Section>
            ) : null}

            {downloads.isError ? <Empty title="Couldn't get the downloads" text={(downloads.error as Error).message}/> : null}
        </View>
    );
}

export default function Server() {
    const can = useCan();
    const qc = useQueryClient();
    const tabs = [
        ...(can("dashboard.view") ? [{key: "playing", title: "Now playing"}, {key: "status", title: "Status"}] : []),
        ...(can("activity.view") ? [{key: "downloads", title: "Downloads"}] : []),
    ];
    const {tab: asked} = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState(tabs.find(t => t.key === asked)?.key ?? tabs[0]?.key ?? "status");
    const [refreshing, setRefreshing] = useState(false);
    const refresh = async () => {
        setRefreshing(true);
        await Promise.all([
            qc.invalidateQueries({queryKey: ["server"]}),
            qc.invalidateQueries({queryKey: ["plex", "sessions"]}),
            qc.invalidateQueries({queryKey: ["downloads"]}),
            qc.invalidateQueries({queryKey: ["sonarr", "queue"]}),
            qc.invalidateQueries({queryKey: ["radarr", "queue"]}),
        ]);
        setRefreshing(false);
    };
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title="Server"/>
            {tabs.length > 1 ? (
                <View className="px-4 pb-3">
                    <Tabs tabs={tabs} selected={tab} onChange={setTab}/>
                </View>
            ) : null}
            <ScrollView contentContainerClassName="pb-10 pt-1"
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary.DEFAULT}
                                                        colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/>}>
                {!tabs.length ? <Empty title="Nothing to show" text="You don't have access to the server's status."/>
                    : tab === "downloads" ? <DownloadsTab/> : tab === "playing" ? <NowPlaying/> : <StatusTab/>}
            </ScrollView>
        </SafeAreaView>
    );
}
