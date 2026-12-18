// The downloader's history and statistics on the TV, the phone's History,
// HistorySheet and ServerStats (apps/mobile/src/server/downloader/Downloader.tsx):
// finished and failed downloads with a search and "Failed only"; a finished
// one's details with Download again, Try again with these files or Run the
// script again, and removing it (from the list, or with its files), both
// asked first. Statistics: what each news server sent per day and in total.
import {useState} from "react";
import {keepPreviousData, useQuery} from "@tanstack/react-query";
import {formatEta, type NewsServerStatus, type UsenetHistoryItem, usenetApi} from "@playarr/core";
import {
    ago, articleSuccessRate, count, dayOf, formatBytes, formatSpeed, newsServerColor, toneOf, useDebounced, useUsenetAction,
} from "@playarr/app-native";
import {type ConfirmOptions, Empty, Failed, Group, ListRow, Loading, Note, type PanelAction, TextRow, ToggleRow} from "../kit";
import {afterPanel, Columns, FocusCard, LongPanel, PanelLine, Segments, useShown} from "../status/ui";
import {PostLog} from "./job";
import {CHIP_TONE, releaseParts, ReleaseHead, toneIcon} from "./release";

function HistoryPanel({listed, canManage, servers, onClose, ask}: {
    listed: UsenetHistoryItem | null; canManage: boolean; servers: NewsServerStatus[]; onClose: () => void; ask: (o: ConfirmOptions) => void;
}) {
    const {data} = useQuery({
        queryKey: ["usenet", "history-item", listed?.id ?? null], queryFn: () => usenetApi.historyItem(listed!.id),
        enabled: !!listed, refetchInterval: 3000, retry: false,
    });
    const again = useUsenetAction((i: UsenetHistoryItem) => usenetApi.reprocess(i.id), i => (i.can_run_script ? "Running the script" : `Working on ${i.name} again`));
    const retry = useUsenetAction((i: UsenetHistoryItem) => usenetApi.retry(i.id), i => `Retrying ${i.name}`);
    const remove = useUsenetAction((b: { item: UsenetHistoryItem; files: boolean }) => usenetApi.deleteHistory(b.item.id, b.files));
    const item = listed ? (data?.id === listed.id ? data : listed) : null;
    const received = item ? Object.values(item.servers).reduce((a, b) => a + b, 0) : 0;
    const name = (id: string) => servers.find(s => s.id === id)?.name || "Removed or switched off server";
    const close = (then?: () => void) => {
        onClose();
        if (then) afterPanel(then);
    };
    const actions: PanelAction[] = item && canManage ? [
        ...item.can_retry ? [{label: "Download again", icon: "mdi:refresh", onPress: () => retry.mutate(item, {onSuccess: () => close()})}] : [],
        ...item.can_run_script ? [{label: "Run the script again", icon: "mdi:script-text-play-outline", onPress: () => again.mutate(item)}]
            : item.can_reprocess ? [{label: "Try again with these files", icon: "mdi:cog-refresh-outline", onPress: () => again.mutate(item, {onSuccess: () => close()})}] : [],
        {
            label: "Remove from history", icon: "mdi:playlist-remove", danger: true, onPress: () => close(() => ask({
                title: "Remove from history?", message: item.name, confirmLabel: "Remove", onConfirm: () => remove.mutate({item, files: false}),
            })),
        },
        {
            label: "Remove and delete files", icon: "mdi:trash-can-outline", danger: true, onPress: () => close(() => ask({
                title: "Remove and delete its files?", message: item.name, confirmLabel: "Remove", onConfirm: () => remove.mutate({item, files: true}),
            })),
        },
    ] : [];
    return (
        <LongPanel isOpen={!!item} onClose={() => close()} title="Finished download" head={item ? <ReleaseHead name={item.name}/> : undefined}
                   facts={item ? [
                       ...item.fail_message ? [{label: "Failed", value: item.fail_message}] : [],
                       {label: "Size", value: formatBytes(item.size)},
                       {label: "Download time", value: item.download_secs ? formatEta(item.download_secs) ?? "–" : "–"},
                       {label: "Average speed", value: item.download_secs ? formatSpeed((received || item.downloaded) / item.download_secs) : "–"},
                       {label: "Missing articles", value: count(item.missing_articles)},
                       {label: "Category", value: item.category || "Default"},
                       {label: "Added", value: new Date(item.added_at * 1000).toLocaleString()},
                       {label: item.status === "failed" ? "Failed" : "Finished", value: item.completed_at ? new Date(item.completed_at * 1000).toLocaleString() : "–"},
                   ] : []}
                   actions={actions}>
            {item && received > 0 ? Object.entries(item.servers).sort((a, b) => b[1] - a[1]).map(([id, bytes]) => (
                <PanelLine key={id} title={name(id)} right={formatBytes(bytes)} icon="mdi:server-network"/>
            )) : null}
            {item?.storage ? <PanelLine title="Folder" detail={item.storage} icon="mdi:folder-outline"/> : null}
            {item?.post_log.length ? <PostLog steps={item.post_log}/> : null}
        </LongPanel>
    );
}

export function UsenetHistory({canManage, servers, ask}: { canManage: boolean; servers: NewsServerStatus[]; ask: (o: ConfirmOptions) => void }) {
    const [search, setSearch] = useState("");
    const q = useDebounced(search, 300);
    const [failed, setFailed] = useState(false);
    const panel = useShown<UsenetHistoryItem>();
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["usenet", "history", q, failed], queryFn: () => usenetApi.history({search: q, failed, limit: 100}), refetchInterval: 5000,
    });
    return (
        <>
            <Group detail={data ? `${data.total} total` : undefined}>
                <TextRow label="Search history" icon="mdi:magnify" value={search} onChange={setSearch} empty="Everything" webPath={false}/>
                <ToggleRow label="Failed only" value={failed} onChange={setFailed}/>
            </Group>
            {isLoading ? <Loading/> : error && !data ? <Failed error={error} onRetry={() => void refetch()}/> : !data?.items.length ? (
                <Empty icon="mdi:history" title="Nothing here yet" text="Finished and failed downloads show up here."/>
            ) : (
                <Group>
                    {data.items.map(i => {
                        const tone = toneOf(i.status);
                        const r = releaseParts(i.name);
                        return (
                            <ListRow key={i.id} title={r.title} subtitle={i.fail_message ?? (r.tags || i.name)} {...toneIcon(tone)}
                                     meta={[formatBytes(i.size), i.download_secs > 0 ? formatSpeed(i.downloaded / i.download_secs) : null,
                                         i.completed_at ? ago(i.completed_at) : null]}
                                     status={{label: i.status, tone: CHIP_TONE[tone]}} onPress={() => panel.open(i)}/>
                        );
                    })}
                </Group>
            )}
            <HistoryPanel listed={panel.shown} canManage={canManage} servers={servers} onClose={panel.close} ask={ask}/>
        </>
    );
}

/** What each news server sent: per day, and in total. */
export function ServerStats() {
    const [days, setDays] = useState("30");
    const {data, isLoading, error, refetch, isPlaceholderData} = useQuery({
        queryKey: ["usenet", "server-history", Number(days)], queryFn: () => usenetApi.serverHistory(Number(days)),
        refetchInterval: 60_000, placeholderData: keepPreviousData,
    });
    const picker = <Segments label="Over the last" options={[7, 30, 90].map(r => ({key: String(r), title: `${r} days`}))} value={days} onChange={setDays}/>;
    if (isLoading) return <Loading/>;
    if (!data) return <Failed title="Couldn't read the statistics" error={error} onRetry={() => void refetch()}/>;
    if (!data.servers.some(s => s.total > 0)) return <Empty icon="mdi:chart-bar" title="Nothing downloaded yet" text="What each news server sends is counted here, day by day."/>;
    const inRange = data.servers.reduce((n, s) => n + s.daily.reduce((a, b) => a + b, 0), 0);
    const sums = data.days.map((_, i) => data.servers.reduce((n, s) => n + (s.daily[i] ?? 0), 0));
    const short = (d: string) => dayOf(d, {month: "short", day: "numeric"});
    return (
        <>
            {picker}
            <FocusCard label={`Downloaded per day: ${formatBytes(inRange)} in ${days} days`}>
                <Columns values={sums} labels={data.days.map(short)}
                         caption={i => `Downloaded per day · ${formatBytes(inRange)} in all · ${dayOf(data.days[i], {weekday: "short", month: "short", day: "numeric"})}: ${formatBytes(sums[i] ?? 0)}`}
                         colorsOf={i => data.servers.map((s, j) => ({value: s.daily[i] ?? 0, color: newsServerColor(j)}))}/>
            </FocusCard>
            <Group title="Servers" detail={`Articles found and failed connections cover the last ${days} days. A fill server finding few is normal: it is asked for what the others miss.`}>
                {data.servers.map((s, i) => (
                    <ListRow key={s.server_id} title={s.name ?? "Removed server"} icon="mdi:square-rounded" iconColor={newsServerColor(i)}
                             subtitle={`Today ${formatBytes(s.today)} · 7 days ${formatBytes(s.week)} · 30 days ${formatBytes(s.month)} · all time ${formatBytes(s.total)}`}
                             meta={[`Articles found ${articleSuccessRate(s)}`, `${count(s.errors)} failed connections`]}/>
                ))}
            </Group>
            {isPlaceholderData ? <Note>Loading…</Note> : null}
        </>
    );
}
