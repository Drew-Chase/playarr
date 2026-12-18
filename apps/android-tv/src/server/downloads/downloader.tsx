// Playarr's own Usenet downloader on the TV, the phone's Downloader
// (apps/mobile/src/server/downloader/Downloader.tsx) and so the web's
// DownloaderPage: Add NZB, Pause or Resume all and the speed limit (with the
// schedule's next change), speed and what's left, the last two minutes'
// speed, the news servers with their quotas, then the queue, history and
// statistics. Changes need downloads.manage; removing anything asks first.
// The web's drag to reorder is Move to top / bottom in a job's panel.
import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {formatEta, limitLabel, type NewsServerStatus, usenetApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {formatBytes, formatSpeed, nextLimitChange, toneOf, useCan, useUsenetAction} from "@playarr/app-native";
import {Empty, Failed, Group, ListRow, Loading, Note, Row, SectionPage, useConfirm} from "../kit";
import {ChartCard, Notice, Segments, Tile, Tiles, useOpenSection} from "../status/ui";
import {AddPanel, LimitPanel} from "./add";
import {JobPanel} from "./job";
import {CHIP_TONE, jobLine, releaseParts, toneIcon} from "./release";
import {ServerStats, UsenetHistory} from "./usenetHistory";

function ServerRow({server, today}: { server: NewsServerStatus; today?: number }) {
    const down = !server.available;
    const quota = server.quota;
    const spent = !!quota && quota.used >= quota.limit;
    return (
        <ListRow title={`${server.name || server.host}${server.priority > 0 ? ` (fill ${server.priority})` : ""}`}
                 icon={down ? "mdi:server-off" : "mdi:server-network"}
                 iconColor={down ? colors.danger.DEFAULT : server.active ? colors.primary.DEFAULT : undefined}
                 subtitle={down
                     ? `${server.last_error ?? "Unavailable"}${server.retry_in ? ` · retry in ${server.retry_in}s` : ""}`
                     : `${server.active}/${server.connections} connections · ${server.missing} missing · ${server.errors} errors`}
                 meta={[`${formatBytes(today ?? 0)} today`, quota ? (spent ? "Quota used up" : `${formatBytes(quota.used)} of ${formatBytes(quota.limit)} used`)
                     + (quota.resets_at ? ` · starts over ${new Date(quota.resets_at * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric"})}` : "") : null]}
                 status={down ? {label: "Down", tone: "danger"} : spent ? {label: "Quota used up", tone: "danger"} : undefined}
                 progress={quota ? Math.min(1, quota.used / quota.limit) : undefined}/>
    );
}

type Tab = "queue" | "history" | "stats";

export default function Downloader() {
    const can = useCan();
    const confirm = useConfirm();
    const openSection = useOpenSection();
    const canManage = can("downloads.manage");
    const {data: queue, isLoading, error, refetch} = useQuery({queryKey: ["usenet", "queue"], queryFn: usenetApi.queue, refetchInterval: 1000});
    const {data: stats} = useQuery({queryKey: ["usenet", "stats"], queryFn: usenetApi.stats, refetchInterval: 2000, enabled: !!queue?.enabled});
    const [tab, setTab] = useState<Tab>("queue");
    const [adding, setAdding] = useState(false);
    const [limiting, setLimiting] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const pause = useUsenetAction((p: boolean) => usenetApi.setPaused(p));

    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!queue) return <SectionPage><Failed title="Couldn't read the downloader" error={error} onRetry={() => void refetch()}/></SectionPage>;
    if (!queue.enabled) {
        return (
            <SectionPage>
                <Empty icon="mdi:newspaper-variant-outline" title="The downloader is off"
                       text="Playarr can download from Usenet itself. Add a news server and turn it on in the downloader's settings."/>
                {can("settings.manage") ? (
                    <Group>
                        <Row label="Set up the downloader" icon="mdi:cog-outline" detail="Settings › Downloader" onPress={() => openSection("downloader-settings")}/>
                    </Group>
                ) : null}
            </SectionPage>
        );
    }

    const left = queue.jobs.reduce((n, j) => n + Math.max(0, j.size - j.downloaded), 0);
    const today = stats?.totals.reduce((n, t) => n + t.today, 0) ?? 0;
    const todayOf = new Map(stats?.totals.map(t => [t.server_id, t.today]));
    const history = stats?.history.slice(-120) ?? [];
    const next = nextLimitChange(queue.limit);
    const limitText = queue.limit.bytes ? limitLabel(queue.limit) : "No limit";
    const job = open ? queue.jobs.find(j => j.id === open) ?? null : null;

    return (
        <SectionPage>
            {queue.hold ? <Notice icon="mdi:harddisk" text={`${queue.hold}.`}/> : null}
            <Group>
                {canManage ? (
                    <>
                        <Row label="Add NZB" icon="mdi:plus" detail="By its address" onPress={() => setAdding(true)}/>
                        <Row label={queue.paused ? "Resume all" : "Pause all"} icon={queue.paused ? "mdi:play" : "mdi:pause"} chevron={false}
                             value={queue.paused ? "Paused" : undefined} onPress={() => !pause.isPending && pause.mutate(!queue.paused)}/>
                        <Row label="Speed limit" icon="mdi:speedometer" value={limitText} detail={next ?? undefined} onPress={() => setLimiting(true)}/>
                    </>
                ) : (
                    <Row label="Speed limit" icon="mdi:speedometer" value={limitText} detail={[queue.paused ? "Paused" : null, next].filter(Boolean).join(" · ") || undefined}
                         chevron={false}/>
                )}
            </Group>

            <Tiles>
                <Tile icon="mdi:speedometer" label="Speed" value={formatSpeed(queue.speed)} accent={queue.speed > 0}/>
                <Tile icon="mdi:tray-arrow-down" label="Left" value={formatBytes(left)}/>
                <Tile icon="mdi:timer-sand" label="Time left" value={queue.speed > 0 && left ? formatEta(left / queue.speed) ?? "–" : "–"}/>
                <Tile icon="mdi:calendar-today" label="Today" value={formatBytes(today)}/>
            </Tiles>

            {stats ? (
                <>
                    <ChartCard title={`Speed · peak ${formatSpeed(Math.max(0, ...history.map(h => h.bytes)))}`} since="2 min ago" format={formatSpeed} height={100}
                               lines={[{name: "Speed", color: colors.primary.DEFAULT, values: history.map(h => h.bytes)}]}/>
                    <Group title="News servers">
                        {stats.servers.length ? stats.servers.map(s => <ServerRow key={s.id} server={s} today={todayOf.get(s.id)}/>)
                            : <ListRow title="No servers are turned on." icon="mdi:server-off"/>}
                    </Group>
                </>
            ) : null}

            <Segments options={[{key: "queue" as Tab, title: `Queue (${queue.jobs.length})`}, {key: "history" as Tab, title: "History"}, {key: "stats" as Tab, title: "Statistics"}]}
                      value={tab} onChange={setTab}/>
            {tab === "queue" ? (
                queue.jobs.length ? (
                    <Group>
                        {queue.jobs.map(j => {
                            const tone = toneOf(j.status);
                            const r = releaseParts(j.name);
                            const pct = Math.min(100, Math.max(0, j.progress));
                            return (
                                <ListRow key={j.id} title={r.title} subtitle={r.tags || undefined} {...toneIcon(tone)}
                                         meta={[`${pct.toFixed(pct === 0 || pct >= 99.95 ? 0 : 1)}%`, `${formatBytes(j.downloaded)} / ${formatBytes(j.size)}`,
                                             ...jobLine(j, formatEta(j.eta)), j.has_password ? "Password" : null]}
                                         status={{label: j.status, tone: CHIP_TONE[tone]}} progress={pct / 100} onPress={() => setOpen(j.id)}/>
                            );
                        })}
                    </Group>
                ) : <Empty icon="mdi:tray" title="The queue is empty" text="Add an NZB, grab a result from the indexer search, or let Sonarr and Radarr send downloads here."/>
            ) : tab === "history" ? <UsenetHistory canManage={canManage} servers={stats?.servers ?? []} ask={confirm.ask}/> : <ServerStats/>}
            {tab === "queue" && canManage && queue.jobs.length ? <Note>OK on a download to pause it, move it, change its priority or category, or remove it.</Note> : null}

            {adding ? <AddPanel onClose={() => setAdding(false)}/> : null}
            {limiting ? <LimitPanel limit={queue.limit} onClose={() => setLimiting(false)}/> : null}
            <JobPanel job={job} canManage={canManage} onClose={() => setOpen(null)} ask={confirm.ask}/>
            {confirm.dialog}
        </SectionPage>
    );
}
