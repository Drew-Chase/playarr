// Server: who is watching, how Playarr, its machine and the services it uses
// are doing, and what is downloading. Now playing and Status need
// dashboard.view, stopping a stream streams.terminate, Downloads activity.view; pausing
// needs downloads.manage. The server checks each of them again.
import {type ReactNode, useState} from "react";
import {RefreshControl, ScrollView, Text, View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {useLocalSearchParams} from "expo-router";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type DownloadItem, hostApi, type HostSample, type QueueItem, serverApi} from "@playarr/core";
import {colors, series} from "@playarr/theme";
import {Button, type ChartSeries, Chip, Icon, LineChart, Readout, Tabs, toast} from "@playarr/ui-native";
import {Header} from "../src/Header";
import {
    arrQueueState, bytesToMbps, chartClock, DOWNLOAD_CLIENT_NAMES, formatBytes, formatMbps, HOST_SPANS, hostRefetch, serviceState, useCan,
} from "@playarr/app-native";
import {Empty} from "../src/Page";
import {NowPlaying} from "../src/NowPlaying";
import {Bar, Divided, Section} from "../src/server/ui";

/* Status ────────────────────────────────────────────────────────────────── */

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
            <LineChart times={times} series={lines} max={max} format={format} tick={tick} timeLabel={chartClock}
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
    return (
        <View className="gap-3">
            <ChartCard title="Processor" times={times} max={100} lines={pair(samples.map(s => s.process_cpu), samples.map(s => s.cpu))}/>
            <ChartCard title="Memory" times={times} max={100} lines={pair(samples.map(s => s.process_memory), samples.map(s => s.memory))}/>
            <ChartCard title="Network" times={times} format={formatMbps} tick={v => String(Math.round(v))}
                       lines={pair(samples.map(s => bytesToMbps(s.received)), samples.map(s => bytesToMbps(s.sent)), ["Received", "Sent"])}/>
        </View>
    );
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
        refetchInterval: hostRefetch(span),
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
                            <ServiceRow key={`dl${c.name}`} icon="mdi:download" name={c.name} detail={DOWNLOAD_CLIENT_NAMES[c.client_type] ?? c.client_type} state={serviceState(c)}/>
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
                    <View className="px-3"><Tabs tabs={HOST_SPANS} selected={span} onChange={setSpan}/></View>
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
                                        <Text className="text-default-500 text-xs">{formatBytes(v.free)} free{v.total ? ` of ${formatBytes(v.total)}` : ""}</Text>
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
        item.size ? `${formatBytes(item.downloaded)} of ${formatBytes(item.size)}` : null,
        paused ? "Paused" : item.speed ? `${formatBytes(item.speed)}/s` : item.status,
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
    const {done, warn, state} = arrQueueState(item);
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
        d.paused ? "Paused" : d.total_speed ? `${formatBytes(d.total_speed)}/s` : null,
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
                                <Text className="text-default-500 text-xs">{[formatBytes(h.size), h.client_name].join(" · ")}</Text>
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
