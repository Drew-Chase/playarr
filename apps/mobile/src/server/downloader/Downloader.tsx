// Playarr's own Usenet downloader on the phone, as the web's DownloaderPage
// (apps/web/src/components/usenet/DownloaderPage.tsx): speed and what's left,
// the speed limit, news servers with their quotas, then the queue, history
// and statistics. Changes need downloads.manage, as on the web; the web's
// drag to reorder is Move to top / bottom in each job's menu.
import {useEffect, useState} from "react";
import {Alert, Pressable, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {keepPreviousData, useQuery} from "@tanstack/react-query";
import {
    type AddOptions, formatEta, type JobDetail, type JobFile, limitLabel, type LimitStatus, type PostStep, PRIORITIES, type QueueJob,
    scheduleLabel, type ServerDays, type NewsServerStatus, type SpeedLimit, type UsenetHistoryItem, type UsenetPriority, usenetApi,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, LineChart, Sheet, Tabs} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {useCan} from "../../session";
import {ago, Bar, Divided, Line, Section} from "../ui";
import {
    count, errorText, formatSpeed, Loading, Notice, type Option, OptionsSheet, ReleaseTitle, Screen, Tile, Tiles, TONE, toneOf, ToneTile, useUsenetAction,
} from "./shared";


/* Speed limit ───────────────────────────────────────────────────────────── */

function LimitSheet({limit, isOpen, onClose}: { limit: LimitStatus; isOpen: boolean; onClose: () => void }) {
    const [value, setValue] = useState("");
    const [unit, setUnit] = useState<SpeedLimit["unit"]>("mbs");
    const change = useUsenetAction((l: SpeedLimit) => usenetApi.setLimit(l));
    useEffect(() => {
        if (!isOpen) return;
        setValue(limit.bytes && limit.value ? String(limit.value) : "");
        setUnit(limit.unit);
    }, [isOpen, limit.bytes, limit.value, limit.unit]);
    const apply = (l: SpeedLimit) => change.mutate(l, {onSuccess: onClose});
    const custom = Math.max(0, Math.min(Number(value.replace(",", ".")) || 0, unit === "percent" ? 100 : 100_000));
    return (
        <Sheet isOpen={isOpen} onClose={onClose} title="Speed limit">
            <View className="flex-row flex-wrap gap-2">
                <Button size="sm" variant={limit.bytes ? "flat" : "solid"} color={limit.bytes ? "default" : "primary"}
                        onPress={() => apply({value: 0, unit: "mbs"})}>No limit</Button>
                {limit.line_speed > 0 ? [75, 50, 25, 10].map(p => {
                    const on = !!limit.bytes && limit.unit === "percent" && limit.value === p;
                    return <Button key={p} size="sm" variant={on ? "solid" : "flat"} color={on ? "primary" : "default"}
                                   onPress={() => apply({value: p, unit: "percent"})}>{`${p}%`}</Button>;
                }) : null}
            </View>
            <Input label="Custom limit" placeholder="No limit" keyboardType="decimal-pad" value={value} onChangeText={setValue}/>
            <Tabs tabs={[{key: "mbs", title: "MB/s"}, {key: "percent", title: "% of the line"}]} selected={unit}
                  onChange={k => setUnit(k as SpeedLimit["unit"])}/>
            <Button color="primary" isLoading={change.isPending} onPress={() => apply({value: custom, unit})}>Set limit</Button>
            {limit.next ? <Text className="text-default-500 text-xs">The schedule can still change it.</Text> : null}
        </Sheet>
    );
}

function nextChange(limit: LimitStatus): string | null {
    if (!limit.next) return null;
    const d = new Date(limit.next.at * 1000);
    const today = d.toDateString() === new Date().toDateString();
    const time = d.toLocaleTimeString(undefined, {hour: "2-digit", minute: "2-digit"});
    return `${scheduleLabel(limit.next.action, limit.next.limit)} ${today ? "at" : `${d.toLocaleDateString(undefined, {weekday: "short"})} at`} ${time}`;
}

/* News servers ──────────────────────────────────────────────────────────── */

function ServerRow({server, today}: { server: NewsServerStatus; today?: number }) {
    const down = !server.available;
    const quota = server.quota;
    const spent = !!quota && quota.used >= quota.limit;
    const dot = down ? colors.danger.DEFAULT : server.active ? colors.primary.DEFAULT : colors.default[400];
    return (
        <View className="px-4 py-3 gap-1.5">
            <View className="flex-row items-center gap-3">
                <View className="w-2 h-2 rounded-full" style={{backgroundColor: dot}}/>
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium" numberOfLines={1}>
                        {server.name || server.host}{server.priority > 0 ? <Text className="text-default-400 text-[11px] font-normal">{`  fill ${server.priority}`}</Text> : null}
                    </Text>
                    <Text className="text-default-500 text-[11px]" numberOfLines={2}>
                        {down
                            ? `${server.last_error ?? "Unavailable"}${server.retry_in ? ` · retry in ${server.retry_in}s` : ""}`
                            : `${server.active}/${server.connections} connections · ${server.missing} missing · ${server.errors} errors`}
                    </Text>
                </View>
                <Text className="text-default-500 text-xs">{`${formatBytes(today ?? 0)} today`}</Text>
            </View>
            {quota ? (
                <View className="gap-1 pl-5">
                    <Bar value={Math.min(100, quota.used / quota.limit * 100)} color={spent ? colors.danger.DEFAULT : colors.primary.DEFAULT}/>
                    <Text className={`text-[11px] ${spent ? "text-danger" : "text-default-500"}`}>
                        {(spent ? "Quota used up" : `${formatBytes(quota.used)} of ${formatBytes(quota.limit)} used`)
                            + (quota.resets_at ? ` · starts over ${new Date(quota.resets_at * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric"})}` : "")}
                    </Text>
                </View>
            ) : null}
        </View>
    );
}

/* Queue ─────────────────────────────────────────────────────────────────── */

type JobMenu = "actions" | "priority" | "category";

function JobRow({job, canManage, onDetail}: { job: QueueJob; canManage: boolean; onDetail: () => void }) {
    const [menu, setMenu] = useState<JobMenu | null>(null);
    const tone = toneOf(job.status);
    const t = TONE[tone];
    const pct = Math.min(100, Math.max(0, job.progress));
    const eta = formatEta(job.eta);
    const {data: categories} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000, enabled: menu !== null});
    const toggle = useUsenetAction(() => usenetApi.jobAction(job.id, job.status === "paused" ? "resume" : "pause"));
    const update = useUsenetAction((b: { priority?: UsenetPriority; category?: string }) => usenetApi.updateJob(job.id, b));
    const move = useUsenetAction((index: number) => usenetApi.moveJob(job.id, index));
    const remove = useUsenetAction(() => usenetApi.deleteJob(job.id, true), () => `Removed ${job.name}`);

    const actions: Option[] = [
        {key: "detail", label: "Details", icon: "mdi:information-outline"},
        {key: "top", label: "Move to top", icon: "mdi:arrow-collapse-up"},
        {key: "bottom", label: "Move to bottom", icon: "mdi:arrow-collapse-down"},
        {key: "priority", label: "Priority", icon: "mdi:flag-outline", detail: PRIORITIES.find(p => p.key === job.priority)?.label},
        {key: "category", label: "Category", icon: "mdi:tag-outline", detail: job.category || "Default"},
        {key: "delete", label: "Remove and delete files", icon: "mdi:trash-can-outline", danger: true},
    ];
    const pick = (k: string) => {
        if (k === "detail") onDetail();
        else if (k === "top") move.mutate(0);
        else if (k === "bottom") move.mutate(1_000_000);
        else if (k === "priority" || k === "category") setTimeout(() => setMenu(k), 350);
        else if (k === "delete") {
            Alert.alert("Remove this download?", `${job.name}\n\nIts downloaded files are deleted.`, [
                {text: "Cancel", style: "cancel"},
                {text: "Remove", style: "destructive", onPress: () => remove.mutate(undefined)},
            ]);
        }
    };

    return (
        <View className="px-4 py-3 gap-2">
            <View className="flex-row items-start gap-3">
                <ToneTile tone={tone}/>
                <Pressable className="flex-1" onPress={onDetail} accessibilityRole="button" accessibilityLabel={`Details of ${job.name}`}>
                    <ReleaseTitle name={job.name}/>
                </Pressable>
                <Text className="text-sm font-extrabold" style={{color: t.color}}>{`${pct.toFixed(pct === 0 || pct >= 99.95 ? 0 : 1)}%`}</Text>
            </View>
            <Bar value={pct} color={t.color}/>
            <View className="flex-row items-center gap-2">
                <Text className="flex-1 text-default-500 text-xs" numberOfLines={2}>
                    <Text className="font-semibold capitalize" style={{color: t.color}}>{job.status}</Text>
                    {[` · ${formatBytes(job.downloaded)} / ${formatBytes(job.size)}`,
                        job.speed > 0 ? ` · ${formatSpeed(job.speed)}` : "",
                        eta && job.status === "downloading" ? ` · ${eta} left` : "",
                        job.priority !== "normal" ? ` · ${job.priority}` : "",
                        job.category ? ` · ${job.category}` : ""].join("")}
                    {job.waiting && job.status === "queued" ? <Text className="text-warning">{` · ${job.waiting}`}</Text> : null}
                    {job.missing_articles > 0 ? <Text className="text-warning">{` · ${job.missing_articles} missing articles`}</Text> : null}
                </Text>
                {job.has_password ? <Icon icon="mdi:lock-outline" size={14} color={colors.default[500]}/> : null}
                {canManage ? (
                    <>
                        <Button size="sm" variant="light" pill icon={job.status === "paused" ? "mdi:play" : "mdi:pause"} isLoading={toggle.isPending}
                                accessibilityLabel={job.status === "paused" ? `Resume ${job.name}` : `Pause ${job.name}`} onPress={() => toggle.mutate(undefined)}/>
                        <Button size="sm" variant="light" pill icon="mdi:dots-vertical" accessibilityLabel={`More for ${job.name}`} onPress={() => setMenu("actions")}/>
                    </>
                ) : null}
            </View>
            <OptionsSheet isOpen={menu === "actions"} title={job.name} options={actions} onPick={pick} onClose={() => setMenu(null)}/>
            <OptionsSheet isOpen={menu === "priority"} title="Priority" selected={job.priority} onClose={() => setMenu(null)}
                          options={PRIORITIES.map(p => ({key: p.key, label: p.label}))} onPick={p => update.mutate({priority: p})}/>
            <OptionsSheet isOpen={menu === "category"} title="Category" selected={job.category} onClose={() => setMenu(null)}
                          options={(categories ?? []).map(c => ({key: c.name, label: c.name}))} onPick={c => update.mutate({category: c})}/>
        </View>
    );
}

function PostLog({steps}: { steps: PostStep[] }) {
    return (
        <View className="gap-2">
            {steps.map((s, i) => (
                <View key={i} className="flex-row gap-2">
                    <Icon icon={s.ok ? "mdi:check-circle-outline" : "mdi:close-circle-outline"} size={18} color={s.ok ? colors.success.DEFAULT : colors.danger.DEFAULT}/>
                    <View className="flex-1 gap-0.5">
                        <Text className="text-foreground text-sm font-medium capitalize">{s.stage}</Text>
                        <Text className="text-default-500 text-xs">{s.message}</Text>
                        {s.output ? <Text className="text-default-500 text-[11px] font-mono bg-black/40 rounded-small p-2" numberOfLines={12}>{s.output}</Text> : null}
                    </View>
                </View>
            ))}
        </View>
    );
}

function Facts({facts}: { facts: [string, string][] }) {
    return (
        <View className="flex-row flex-wrap gap-y-3">
            {facts.map(([label, value]) => (
                <View key={label} className="w-1/2 pr-2 gap-0.5">
                    <Text className="text-default-400 text-[11px] font-semibold uppercase">{label}</Text>
                    <Text className="text-foreground text-sm" numberOfLines={2}>{value}</Text>
                </View>
            ))}
        </View>
    );
}

function fileKind(f: JobFile): string | null {
    if (f.kind.kind === "par2_index") return "par2 index";
    if (f.kind.kind === "par2_volume") return `par2 · ${f.kind.blocks} blocks`;
    return null;
}

/** One job: its files and their articles, par2 progress and post-processing log. */
function JobSheet({id, onClose}: { id: string | null; onClose: () => void }) {
    const {height} = useWindowDimensions();
    const {data: job, isLoading, error} = useQuery<JobDetail>({
        queryKey: ["usenet", "job", id], queryFn: () => usenetApi.job(id!), enabled: !!id, refetchInterval: 1500, retry: false,
    });
    const missing = job?.files.reduce((n, f) => n + f.missing, 0) ?? 0;
    return (
        <Sheet isOpen={!!id} onClose={onClose} title="Download">
            <ScrollView style={{maxHeight: height * 0.7}} contentContainerClassName="gap-4">
                {isLoading ? <Loading/> : error ? <Text className="text-default-500 text-sm">{errorText(error)}</Text> : job ? (
                    <>
                        <ReleaseTitle name={job.name}/>
                        <Facts facts={[
                            ["Status", job.status],
                            ["Progress", `${formatBytes(job.downloaded)} / ${formatBytes(job.size)}`],
                            ["Speed", job.speed ? `${formatSpeed(job.speed)} · ${formatEta(job.eta) ?? "–"} left` : "–"],
                            ["Category", job.category || "Default"],
                            ["Priority", job.priority],
                            ["Added", new Date(job.added_at * 1000).toLocaleString()],
                            ["Missing articles", String(missing)],
                            ["Source", job.source],
                        ]}/>
                        {job.fail_message ? <Text className="text-danger text-sm">{job.fail_message}</Text> : null}
                        {job.par2 ? (
                            <View className="bg-content2 rounded-large p-3 gap-2">
                                <View className="flex-row justify-between">
                                    <Text className="text-foreground text-sm font-medium">{`par2 · ${job.par2.stage}`}</Text>
                                    <Text className="text-default-500 text-xs">{`${job.par2.damaged_blocks} damaged / ${job.par2.recovery_blocks} recovery`}</Text>
                                </View>
                                <Bar value={job.par2.progress} color="#7dd3fc"/>
                                {job.par2.message ? <Text className="text-default-500 text-xs">{job.par2.message}</Text> : null}
                            </View>
                        ) : null}
                        {job.post_log.length ? <View className="gap-2"><Text className="text-foreground text-sm font-semibold">Post-processing</Text><PostLog steps={job.post_log}/></View> : null}
                        <Text className="text-foreground text-sm font-semibold">{`Files · ${job.files.length}`}</Text>
                        <View className="bg-content2 rounded-large overflow-hidden">
                            <Divided>{job.files.map(f => {
                                const kind = fileKind(f);
                                return (
                                    <View key={f.index} className="px-3 py-2.5 gap-1.5" style={{opacity: f.deferred ? 0.6 : 1}}>
                                        <View className="flex-row items-center gap-2">
                                            <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>{f.name}</Text>
                                            <Text className="text-default-500 text-xs">{formatBytes(f.size)}</Text>
                                        </View>
                                        <Bar value={f.segments ? f.done / f.segments * 100 : 0}/>
                                        <Text className="text-default-500 text-[11px]">
                                            {[`${f.done}/${f.segments} articles`, kind, f.deferred ? "held back" : null,
                                                f.missing ? `${f.missing} missing` : null, f.crc_errors ? `${f.crc_errors} CRC errors` : null].filter(Boolean).join(" · ")}
                                        </Text>
                                    </View>
                                );
                            })}</Divided>
                        </View>
                        {job.files.some(f => f.kind.kind === "par2_volume")
                            ? <Text className="text-default-500 text-xs">Recovery files are held back and only fetched when par2 needs them.</Text> : null}
                    </>
                ) : null}
            </ScrollView>
        </Sheet>
    );
}

/* History ───────────────────────────────────────────────────────────────── */

function HistoryRow({item, canManage, onDetail}: { item: UsenetHistoryItem; canManage: boolean; onDetail: () => void }) {
    const [menu, setMenu] = useState(false);
    const tone = toneOf(item.status);
    const retry = useUsenetAction(() => usenetApi.retry(item.id), () => `Retrying ${item.name}`);
    const remove = useUsenetAction((files: boolean) => usenetApi.deleteHistory(item.id, files));
    const pick = (k: string) => {
        const files = k === "files";
        Alert.alert(files ? "Remove and delete its files?" : "Remove from history?", item.name, [
            {text: "Cancel", style: "cancel"},
            {text: "Remove", style: "destructive", onPress: () => remove.mutate(files)},
        ]);
    };
    return (
        <View className="px-4 py-3 flex-row gap-3 items-start">
            <ToneTile tone={tone} size={32}/>
            <Pressable className="flex-1 gap-1" onPress={onDetail} accessibilityRole="button" accessibilityLabel={`Details of ${item.name}`}>
                <ReleaseTitle name={item.name}/>
                {item.fail_message ? <Text className="text-danger text-xs">{item.fail_message}</Text>
                    : item.storage ? <Text className="text-default-500 text-[11px]" numberOfLines={1}>{item.storage}</Text> : null}
                <Text className="text-default-500 text-xs">
                    {[formatBytes(item.size), item.download_secs > 0 ? formatSpeed(item.downloaded / item.download_secs) : null,
                        item.completed_at ? ago(item.completed_at) : null].filter(Boolean).join(" · ")}
                </Text>
            </Pressable>
            {canManage ? (
                <View className="flex-row">
                    {item.can_retry ? <Button size="sm" variant="light" pill icon="mdi:refresh" isLoading={retry.isPending}
                                              accessibilityLabel={`Retry ${item.name}`} onPress={() => retry.mutate(undefined)}/> : null}
                    <Button size="sm" variant="light" pill icon="mdi:trash-can-outline" accessibilityLabel={`Remove ${item.name}`} onPress={() => setMenu(true)}/>
                </View>
            ) : null}
            <OptionsSheet isOpen={menu} title="Remove" onClose={() => setMenu(false)} onPick={pick} options={[
                {key: "entry", label: "Remove from history", icon: "mdi:playlist-remove"},
                {key: "files", label: "Remove and delete files", icon: "mdi:trash-can-outline", danger: true},
            ]}/>
        </View>
    );
}

/** A finished job: how its download went, what was done to it, and ways to have another go. */
function HistorySheet({item: listed, canManage, servers, onClose}: {
    item: UsenetHistoryItem | null; canManage: boolean; servers: NewsServerStatus[]; onClose: () => void;
}) {
    const {height} = useWindowDimensions();
    const {data} = useQuery({
        queryKey: ["usenet", "history-item", listed?.id ?? null], queryFn: () => usenetApi.historyItem(listed!.id),
        enabled: !!listed, refetchInterval: 3000, retry: false,
    });
    const again = useUsenetAction((i: UsenetHistoryItem) => usenetApi.reprocess(i.id), i => (i.can_run_script ? "Running the script" : `Working on ${i.name} again`));
    const retry = useUsenetAction((i: UsenetHistoryItem) => usenetApi.retry(i.id), i => `Retrying ${i.name}`);
    const item = data ?? listed;
    if (!item) return null;
    const received = Object.values(item.servers).reduce((a, b) => a + b, 0);
    const name = (id: string) => servers.find(s => s.id === id)?.name || "Removed or switched off server";
    const actions = canManage && (item.can_retry || item.can_reprocess || item.can_run_script) ? (
        <>
            {item.can_retry ? <Button variant="light" isLoading={retry.isPending} onPress={() => retry.mutate(item, {onSuccess: onClose})}>Download again</Button> : null}
            {item.can_run_script
                ? <Button variant="flat" isLoading={again.isPending} onPress={() => again.mutate(item)}>Run the script again</Button>
                : item.can_reprocess ? <Button color="primary" isLoading={again.isPending} onPress={() => again.mutate(item, {onSuccess: onClose})}>Try again with these files</Button> : null}
        </>
    ) : undefined;
    return (
        <Sheet isOpen onClose={onClose} title="Finished download" actions={actions}>
            <ScrollView style={{maxHeight: height * 0.6}} contentContainerClassName="gap-4">
                <ReleaseTitle name={item.name}/>
                {item.fail_message ? <Text className="text-danger text-sm">{item.fail_message}</Text> : null}
                <Facts facts={[
                    ["Size", formatBytes(item.size)],
                    ["Download time", item.download_secs ? formatEta(item.download_secs) ?? "–" : "–"],
                    ["Average speed", item.download_secs ? formatSpeed((received || item.downloaded) / item.download_secs) : "–"],
                    ["Missing articles", count(item.missing_articles)],
                    ["Category", item.category || "Default"],
                    ["Added", new Date(item.added_at * 1000).toLocaleString()],
                    [item.status === "failed" ? "Failed" : "Finished", item.completed_at ? new Date(item.completed_at * 1000).toLocaleString() : "–"],
                ]}/>
                {received > 0 ? (
                    <View className="gap-1">
                        <Text className="text-default-400 text-[11px] font-semibold uppercase">{Object.keys(item.servers).length > 1 ? "News servers" : "News server"}</Text>
                        {Object.entries(item.servers).sort((a, b) => b[1] - a[1]).map(([id, bytes]) => (
                            <View key={id} className="flex-row gap-3">
                                <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>{name(id)}</Text>
                                <Text className="text-default-500 text-sm">{formatBytes(bytes)}</Text>
                            </View>
                        ))}
                    </View>
                ) : null}
                {item.storage ? (
                    <View className="gap-1">
                        <Text className="text-default-400 text-[11px] font-semibold uppercase">Folder</Text>
                        <Text className="text-foreground text-xs font-mono">{item.storage}</Text>
                    </View>
                ) : null}
                {item.post_log.length ? <View className="gap-2"><Text className="text-foreground text-sm font-semibold">Log</Text><PostLog steps={item.post_log}/></View> : null}
            </ScrollView>
        </Sheet>
    );
}

function History({canManage, servers}: { canManage: boolean; servers: NewsServerStatus[] }) {
    const [search, setSearch] = useState("");
    const [q, setQ] = useState("");
    const [failed, setFailed] = useState(false);
    const [detail, setDetail] = useState<UsenetHistoryItem | null>(null);
    useEffect(() => {
        const t = setTimeout(() => setQ(search), 300);
        return () => clearTimeout(t);
    }, [search]);
    const {data, isLoading} = useQuery({
        queryKey: ["usenet", "history", q, failed], queryFn: () => usenetApi.history({search: q, failed, limit: 100}), refetchInterval: 5000,
    });
    return (
        <View className="gap-3">
            <View className="px-4 gap-2">
                <Input placeholder="Search history" value={search} onChangeText={setSearch} autoCapitalize="none" autoCorrect={false}/>
                <View className="flex-row items-center gap-2">
                    <Switch value={failed} onValueChange={setFailed} trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}}
                            accessibilityLabel="Failed only"/>
                    <Text className="flex-1 text-foreground text-sm">Failed only</Text>
                    {data ? <Text className="text-default-500 text-xs">{`${data.total} total`}</Text> : null}
                </View>
            </View>
            {isLoading ? <Loading/> : !data?.items.length ? <Empty title="Nothing here yet" text="Finished and failed downloads show up here."/> : (
                <View className="bg-content1 rounded-large overflow-hidden mx-4 border border-divider">
                    <Divided>{data.items.map(i => <HistoryRow key={i.id} item={i} canManage={canManage} onDetail={() => setDetail(i)}/>)}</Divided>
                </View>
            )}
            {detail ? <HistorySheet item={detail} canManage={canManage} servers={servers} onClose={() => setDetail(null)}/> : null}
        </View>
    );
}

/* Statistics ────────────────────────────────────────────────────────────── */

/** One colour per server in the order of the settings, as on the web. */
const SERVER_COLORS = ["#1fa866", "#3b82f6", "#d97706", "#a855f7"];
const colorOf = (i: number) => SERVER_COLORS[i] ?? "#71717a";

function successRate(s: ServerDays): string {
    const asked = s.articles + s.missing;
    if (!asked) return "–";
    const pct = s.articles / asked * 100;
    return `${pct === 100 ? "100" : (Math.floor(pct * 10) / 10).toFixed(1)}%`;
}

const dayOf = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, opts);

/** Bytes per day, stacked by server; touching a day shows its figures. */
function DailyBars({days, servers}: { days: string[]; servers: ServerDays[] }) {
    const [at, setAt] = useState<number | null>(null);
    const sums = days.map((_, i) => servers.reduce((n, s) => n + (s.daily[i] ?? 0), 0));
    const top = Math.max(1, ...sums);
    const shown = at ?? days.length - 1;
    return (
        <View className="gap-2">
            <Text className="text-default-500 text-xs">
                {`${dayOf(days[shown], {weekday: "short", month: "short", day: "numeric"})}: `}
                <Text className="text-foreground font-semibold">{formatBytes(sums[shown] ?? 0)}</Text>
            </Text>
            <View className="flex-row items-end h-36 gap-px">
                {days.map((d, i) => (
                    <Pressable key={d} className="flex-1 h-full justify-end" onPressIn={() => setAt(i)} accessibilityLabel={`${dayOf(d, {month: "short", day: "numeric"})}: ${formatBytes(sums[i])}`}>
                        <View className="rounded-t-sm overflow-hidden" style={{height: `${sums[i] / top * 100}%`, opacity: at == null || at === i ? 1 : 0.5, flexDirection: "column-reverse"}}>
                            {servers.map((s, j) => (s.daily[i] ?? 0) > 0
                                ? <View key={s.server_id} style={{flexGrow: s.daily[i], flexBasis: 0, minHeight: 1, backgroundColor: colorOf(j)}}/> : null)}
                        </View>
                    </Pressable>
                ))}
            </View>
            <View className="flex-row justify-between">
                <Text className="text-default-500 text-[11px]">{dayOf(days[0], {month: "short", day: "numeric"})}</Text>
                <Text className="text-default-500 text-[11px]">{dayOf(days[days.length - 1], {month: "short", day: "numeric"})}</Text>
            </View>
            {servers.length > 1 ? (
                <View className="flex-row flex-wrap gap-x-4 gap-y-1">
                    {servers.map((s, i) => (
                        <View key={s.server_id} className="flex-row items-center gap-1.5">
                            <View className="w-2.5 h-2.5 rounded-sm" style={{backgroundColor: colorOf(i)}}/>
                            <Text className="text-default-500 text-xs">{`${s.name ?? "Removed server"}${at != null ? ` ${formatBytes(s.daily[at] ?? 0)}` : ""}`}</Text>
                        </View>
                    ))}
                </View>
            ) : null}
        </View>
    );
}

/** What each news server sent: per day, and in total. */
function ServerStats() {
    const [days, setDays] = useState(30);
    const {data, isLoading, error, isPlaceholderData} = useQuery({
        queryKey: ["usenet", "server-history", days], queryFn: () => usenetApi.serverHistory(days), refetchInterval: 60_000, placeholderData: keepPreviousData,
    });
    if (isLoading) return <Loading/>;
    if (!data) return <Empty title="Couldn't read the statistics" text={errorText(error)}/>;
    if (!data.servers.some(s => s.total > 0)) return <Empty title="Nothing downloaded yet" text="What each news server sends is counted here, day by day."/>;
    const inRange = data.servers.reduce((n, s) => n + s.daily.reduce((a, b) => a + b, 0), 0);
    return (
        <View className="gap-4" style={{opacity: isPlaceholderData ? 0.6 : 1}}>
            <View className="px-3">
                <Tabs tabs={[7, 30, 90].map(r => ({key: String(r), title: `Last ${r} days`}))} selected={String(days)} onChange={k => setDays(Number(k))}/>
            </View>
            <Section title={`Downloaded per day · ${formatBytes(inRange)}`}>
                <View className="p-4"><DailyBars days={data.days} servers={data.servers}/></View>
            </Section>
            <Section title="Servers">
                <Divided>{data.servers.map((s, i) => (
                    <Line key={s.server_id} title={s.name ?? "Removed server"}
                          detail={`Today ${formatBytes(s.today)} · 7 days ${formatBytes(s.week)} · 30 days ${formatBytes(s.month)} · all time ${formatBytes(s.total)}`
                              + `\nArticles found ${successRate(s)} · ${count(s.errors)} failed connections`}
                          right={<View className="w-2.5 h-2.5 rounded-sm" style={{backgroundColor: colorOf(i)}}/>}/>
                ))}</Divided>
            </Section>
            <Text className="text-default-500 text-xs px-5">
                {`Articles found and failed connections cover the last ${days} days. A fill server finding few is normal: it is asked for what the others miss.`}
            </Text>
        </View>
    );
}

/* Add NZB ───────────────────────────────────────────────────────────────── */

/** Add an NZB by its URL; the phone has no file to upload, the web takes those. */
function AddSheet({isOpen, onClose}: { isOpen: boolean; onClose: () => void }) {
    const [url, setUrl] = useState("");
    const [name, setName] = useState("");
    const [category, setCategory] = useState("");
    const [priority, setPriority] = useState<UsenetPriority | "">("");
    const [password, setPassword] = useState("");
    const [paused, setPaused] = useState(false);
    const [pickCategory, setPickCategory] = useState(false);
    const [pickPriority, setPickPriority] = useState(false);
    const {data: categories} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000, enabled: isOpen});
    const add = useUsenetAction(() => {
        const opts: AddOptions = {
            name: name.trim() || undefined, category: category || undefined, priority: priority || undefined, password: password || undefined, paused,
        };
        return usenetApi.addUrl(url.trim(), opts);
    }, () => "Added to the queue");
    const ready = /^https?:\/\/\S+$/i.test(url.trim());
    const close = () => {
        setUrl("");
        setName("");
        setPassword("");
        setPaused(false);
        onClose();
    };
    return (
        <>
            <Sheet isOpen={isOpen && !pickCategory && !pickPriority} onClose={close} title="Add NZB" actions={
                <>
                    <Button variant="light" onPress={close}>Cancel</Button>
                    <Button color="primary" icon="mdi:plus" isDisabled={!ready} isLoading={add.isPending} onPress={() => add.mutate(undefined, {onSuccess: close})}>Add</Button>
                </>
            }>
                <Input label="NZB URL" placeholder="https://…" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url"
                       description="Playarr downloads the NZB itself."/>
                <View className="bg-content2 rounded-large overflow-hidden">
                    <Pressable className="flex-row items-center px-4 py-3 active:bg-default-200" onPress={() => setPickCategory(true)} accessibilityRole="button">
                        <Text className="flex-1 text-foreground text-sm">Category</Text>
                        <Text className="text-default-500 text-sm">{category || "Default"}</Text>
                    </Pressable>
                    <Pressable className="flex-row items-center px-4 py-3 border-t border-divider active:bg-default-200" onPress={() => setPickPriority(true)} accessibilityRole="button">
                        <Text className="flex-1 text-foreground text-sm">Priority</Text>
                        <Text className="text-default-500 text-sm">{PRIORITIES.find(p => p.key === priority)?.label ?? "From the category"}</Text>
                    </Pressable>
                </View>
                <Input label="Name" placeholder="From the NZB" value={name} onChangeText={setName}/>
                <Input label="Archive password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="off"/>
                <View className="flex-row items-center gap-2">
                    <Switch value={paused} onValueChange={setPaused} trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}} accessibilityLabel="Add paused"/>
                    <Text className="text-foreground text-sm">Add paused</Text>
                </View>
            </Sheet>
            <OptionsSheet isOpen={isOpen && pickCategory} title="Category" selected={category} onClose={() => setPickCategory(false)} onPick={setCategory}
                          options={[{key: "", label: "Default"}, ...(categories ?? []).map(c => ({key: c.name, label: c.name}))]}/>
            <OptionsSheet isOpen={isOpen && pickPriority} title="Priority" selected={priority} onClose={() => setPickPriority(false)} onPick={setPriority}
                          options={[{key: "" as const, label: "From the category"}, ...PRIORITIES.map(p => ({key: p.key, label: p.label}))]}/>
        </>
    );
}

/* Page ──────────────────────────────────────────────────────────────────── */

export function Downloader() {
    const can = useCan();
    const router = useRouter();
    const canManage = can("downloads.manage");
    const {data: queue, isLoading, refetch, isRefetching} = useQuery({queryKey: ["usenet", "queue"], queryFn: usenetApi.queue, refetchInterval: 1000});
    const {data: stats} = useQuery({queryKey: ["usenet", "stats"], queryFn: usenetApi.stats, refetchInterval: 2000, enabled: !!queue?.enabled});
    const [tab, setTab] = useState("queue");
    const [adding, setAdding] = useState(false);
    const [limiting, setLimiting] = useState(false);
    const [detail, setDetail] = useState<string | null>(null);
    const pause = useUsenetAction((p: boolean) => usenetApi.setPaused(p));

    if (isLoading) return <Loading/>;
    if (!queue?.enabled) {
        return (
            <View className="items-center">
                <Empty icon={<Icon icon="mdi:newspaper-variant-outline" size={40} color={colors.default[400]}/>} title="The downloader is off"
                       text="Playarr can download from Usenet itself. Add a news server and turn it on in the downloader's settings."/>
                {can("settings.manage") ? (
                    <Button color="primary" icon="mdi:cog-outline"
                            onPress={() => router.push({pathname: "/settings/[section]", params: {section: "downloader-settings"}})}>Set up the downloader</Button>
                ) : null}
            </View>
        );
    }

    const left = queue.jobs.reduce((n, j) => n + Math.max(0, j.size - j.downloaded), 0);
    const today = stats?.totals.reduce((n, t) => n + t.today, 0) ?? 0;
    const todayOf = new Map(stats?.totals.map(t => [t.server_id, t.today]));
    const history = stats?.history.slice(-120) ?? [];
    const next = nextChange(queue.limit);
    const limitText = queue.limit.bytes ? limitLabel(queue.limit) : "No limit";

    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <View className="px-4 flex-row flex-wrap items-center gap-2">
                {canManage ? (
                    <>
                        <Button color="primary" size="sm" icon="mdi:plus" onPress={() => setAdding(true)}>Add NZB</Button>
                        <Button variant="flat" size="sm" icon={queue.paused ? "mdi:play" : "mdi:pause"} isLoading={pause.isPending}
                                onPress={() => pause.mutate(!queue.paused)}>{queue.paused ? "Resume all" : "Pause all"}</Button>
                        <Button variant="flat" size="sm" icon="mdi:speedometer" onPress={() => setLimiting(true)}>{limitText}</Button>
                    </>
                ) : <Text className="text-default-500 text-sm">{limitText}</Text>}
                {queue.paused ? <Chip color="warning">Paused</Chip> : null}
            </View>
            {next ? <Text className="text-default-500 text-xs px-4 -mt-3">{next}</Text> : null}
            {queue.hold ? <Notice icon="mdi:harddisk" text={`${queue.hold}.`}/> : null}

            <Tiles>
                <Tile icon="mdi:speedometer" label="Speed" value={formatSpeed(queue.speed)} accent={queue.speed > 0}/>
                <Tile icon="mdi:tray-arrow-down" label="Left" value={formatBytes(left)}/>
                <Tile icon="mdi:timer-sand" label="Time left" value={queue.speed > 0 && left ? formatEta(left / queue.speed) ?? "–" : "–"}/>
                <Tile icon="mdi:calendar-today" label="Today" value={formatBytes(today)}/>
            </Tiles>

            {stats ? (
                <>
                    <Section title={`Speed, last 2 minutes · peak ${formatSpeed(Math.max(0, ...history.map(h => h.bytes)))}`}>
                        <View className="p-3">
                            <LineChart times={history.map(h => h.at)} series={[{name: "Speed", color: colors.primary.DEFAULT, values: history.map(h => h.bytes)}]}
                                       format={formatSpeed} tick={b => formatBytes(b).replace(".0 ", " ")} timeLabel={() => "2 min ago"} height={120}
                                       label="Download speed over the last two minutes"/>
                        </View>
                    </Section>
                    <Section title="News servers">
                        {stats.servers.length
                            ? <Divided>{stats.servers.map(s => <ServerRow key={s.id} server={s} today={todayOf.get(s.id)}/>)}</Divided>
                            : <Line title="No servers are turned on."/>}
                    </Section>
                </>
            ) : null}

            <View className="px-3">
                <Tabs tabs={[{key: "queue", title: `Queue (${queue.jobs.length})`}, {key: "history", title: "History"}, {key: "stats", title: "Statistics"}]}
                      selected={tab} onChange={setTab}/>
            </View>
            {tab === "queue" ? (
                queue.jobs.length ? (
                    <View className="bg-content1 rounded-large overflow-hidden mx-4 border border-divider">
                        <Divided>{queue.jobs.map(j => <JobRow key={j.id} job={j} canManage={canManage} onDetail={() => setDetail(j.id)}/>)}</Divided>
                    </View>
                ) : <Empty title="The queue is empty" text="Add an NZB, grab a result from the indexer search, or let Sonarr and Radarr send downloads here."/>
            ) : tab === "history" ? <History canManage={canManage} servers={stats?.servers ?? []}/> : <ServerStats/>}

            <AddSheet isOpen={adding} onClose={() => setAdding(false)}/>
            <LimitSheet limit={queue.limit} isOpen={limiting} onClose={() => setLimiting(false)}/>
            <JobSheet id={detail} onClose={() => setDetail(null)}/>
        </Screen>
    );
}

