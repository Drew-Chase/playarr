import {Button, Chip, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Input, Switch, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format, formatDistanceToNowStrict} from "date-fns";
import {Reorder, useDragControls} from "framer-motion";
import {useEffect, useMemo, useRef, useState} from "react";
import {useNavigate} from "react-router-dom";
import {useDebounce} from "../../hooks/useDebounce.ts";
import {useUsenetAction, useUsenetCategories, useUsenetHistory, useUsenetQueue, useUsenetStats} from "../../hooks/useUsenet.ts";
import {formatEta, PRIORITIES, type QueueJob, type ServerStatus, type UsenetHistoryItem, type UsenetPriority, type UsenetStats, usenetApi} from "../../lib/usenet.ts";
import {formatFileSize, formatSpeed} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {EmptyState, ReleaseTitle, Stat, TONE_STYLE, toneOf} from "../downloads/DownloadsModal.tsx";
import AddNzbModal from "./AddNzbModal.tsx";
import JobDetailModal from "./JobDetailModal.tsx";
import HistoryDetailModal from "./HistoryDetailModal.tsx";
import LimitControl from "./LimitControl.tsx";
import ServerStats from "./ServerStats.tsx";

/* Speed graph ───────────────────────────────────────────────────────────── */

/** The last two minutes of download speed as an area chart. */
function SpeedGraph({history}: { history: UsenetStats["history"] }) {
    const samples = history.slice(-120);
    const W = 600, H = 120;
    const max = Math.max(1, ...samples.map(s => s.bytes));
    const step = W / Math.max(1, 119);
    const offset = (120 - samples.length) * step;
    const points = samples.map((s, i) => [offset + i * step, H - (s.bytes / max) * (H - 8)] as const);
    const line = points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const area = points.length ? `${line} L${points[points.length - 1][0].toFixed(1)},${H} L${offset.toFixed(1)},${H} Z` : "";
    const peak = Math.max(0, ...samples.map(s => s.bytes));
    return (
        <div className="relative rounded-2xl bg-content1 ring-1 ring-white/[0.07] p-4 flex flex-col gap-2 min-w-0">
            <div className="flex items-center justify-between text-xs text-default-500">
                <span className="font-semibold uppercase tracking-wider">Speed, last 2 minutes</span>
                <span className="tabular-nums">peak {formatSpeed(peak)}</span>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-28" role="img"
                 aria-label={`Download speed over the last two minutes, peak ${formatSpeed(peak)}`}>
                <defs>
                    <linearGradient id="speed-fill" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor="#1ce783" stopOpacity="0.35"/>
                        <stop offset="100%" stopColor="#1ce783" stopOpacity="0"/>
                    </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75].map(f => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="rgba(255,255,255,0.05)"/>)}
                {area && <path d={area} fill="url(#speed-fill)"/>}
                {line && <path d={line} fill="none" stroke="#1ce783" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
            </svg>
        </div>
    );
}

function ServerRow({server, today}: { server: ServerStatus; today?: number }) {
    const backing = !server.available;
    const quota = server.quota;
    const spent = !!quota && quota.used >= quota.limit;
    return (
        <div className="flex items-center gap-3 py-2.5">
            <Tooltip content={server.last_error ?? (backing ? "Unavailable" : "Connected")} delay={300}>
                <span className={`w-2 h-2 rounded-full shrink-0 ${backing ? "bg-danger" : server.active ? "bg-primary" : "bg-default-400"}`}/>
            </Tooltip>
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">
                    {server.name || server.host}
                    {server.priority > 0 && <span className="ml-1.5 text-[11px] text-default-400 font-normal">fill {server.priority}</span>}
                </p>
                <p className="text-[11px] text-default-500 truncate">
                    {backing
                        ? `${server.last_error ?? "Unavailable"}${server.retry_in ? ` · retry in ${server.retry_in}s` : ""}`
                        : `${server.active}/${server.connections} connections · ${server.missing} missing · ${server.errors} errors`}
                </p>
                {quota && (
                    <div className="mt-1.5">
                        <div className="h-1 rounded-full bg-white/[0.07] overflow-hidden">
                            <div className={`h-full rounded-full ${spent ? "bg-danger" : "bg-primary"}`} style={{width: `${Math.min(100, quota.used / quota.limit * 100)}%`}}/>
                        </div>
                        <p className={`text-[11px] mt-1 tabular-nums ${spent ? "text-danger" : "text-default-500"}`}>
                            {spent ? "Quota used up" : `${formatFileSize(quota.used)} of ${formatFileSize(quota.limit)} used`}
                            {quota.resets_at ? ` · starts over ${format(new Date(quota.resets_at * 1000), "MMM d")}` : ""}
                        </p>
                    </div>
                )}
            </div>
            <span className="text-xs text-default-500 tabular-nums shrink-0">{formatFileSize(today ?? 0)} today</span>
        </div>
    );
}

/* Queue ─────────────────────────────────────────────────────────────────── */

function JobMenu({job, onDetail}: { job: QueueJob; onDetail: () => void }) {
    const {data: categories} = useUsenetCategories();
    const update = useUsenetAction((b: { priority?: UsenetPriority; category?: string }) => usenetApi.updateJob(job.id, b));
    const move = useUsenetAction((index: number) => usenetApi.moveJob(job.id, index));
    const remove = useUsenetAction((files: boolean) => usenetApi.deleteJob(job.id, files), () => `Removed ${job.name}`);
    return (
        <Dropdown placement="bottom-end">
            <DropdownTrigger>
                <Button isIconOnly size="sm" variant="light" aria-label={`More for ${job.name}`}>
                    <Icon icon="mdi:dots-vertical" width="18"/>
                </Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="Job actions" onAction={key => {
                const k = String(key);
                if (k === "detail") onDetail();
                else if (k === "top") move.mutate(0);
                else if (k === "bottom") move.mutate(1_000_000);
                else if (k.startsWith("p:")) update.mutate({priority: k.slice(2) as UsenetPriority});
                else if (k.startsWith("c:")) update.mutate({category: k.slice(2)});
                else if (k === "delete") remove.mutate(true);
            }}>
                <DropdownSection showDivider>
                    <DropdownItem key="detail" startContent={<Icon icon="mdi:information-outline" width="18"/>}>Details</DropdownItem>
                    <DropdownItem key="top" startContent={<Icon icon="mdi:arrow-collapse-up" width="18"/>}>Move to top</DropdownItem>
                    <DropdownItem key="bottom" startContent={<Icon icon="mdi:arrow-collapse-down" width="18"/>}>Move to bottom</DropdownItem>
                </DropdownSection>
                <DropdownSection title="Priority" showDivider>
                    {PRIORITIES.map(p => (
                        <DropdownItem key={`p:${p.key}`} endContent={job.priority === p.key ? <Icon icon="mdi:check" width="16"/> : null}>
                            {p.label}
                        </DropdownItem>
                    ))}
                </DropdownSection>
                <DropdownSection title="Category" showDivider>
                    {(categories ?? []).map(c => (
                        <DropdownItem key={`c:${c.name}`} endContent={job.category === c.name ? <Icon icon="mdi:check" width="16"/> : null}>
                            {c.name}
                        </DropdownItem>
                    ))}
                </DropdownSection>
                <DropdownSection>
                    <DropdownItem key="delete" color="danger" className="text-danger"
                                  startContent={<Icon icon="mdi:trash-can-outline" width="18"/>}>
                        Remove and delete files
                    </DropdownItem>
                </DropdownSection>
            </DropdownMenu>
        </Dropdown>
    );
}

function JobRow({job, canManage, onDetail, onDragEnd}: { job: QueueJob; canManage: boolean; onDetail: () => void; onDragEnd: () => void }) {
    const controls = useDragControls();
    const tone = toneOf(job.status === "queued" ? "queued" : job.status);
    const s = TONE_STYLE[tone];
    const pct = Math.min(100, Math.max(0, job.progress));
    const toggle = useUsenetAction(() => usenetApi.jobAction(job.id, job.status === "paused" ? "resume" : "pause"));
    const eta = formatEta(job.eta);
    return (
        <Reorder.Item value={job.id} dragListener={false} dragControls={controls} onDragEnd={onDragEnd} className="list-none rounded-2xl relative"
                      whileDrag={{scale: 1.02, zIndex: 20, boxShadow: "0 24px 48px -16px rgba(0,0,0,0.8), 0 0 0 1px rgba(28,231,131,0.45)"}}>
            <div className={`flex gap-3 items-start p-3.5 ${canManage ? "pl-1.5" : ""} rounded-2xl bg-content1 ring-1 ring-white/[0.07] hover:bg-content2 transition-colors`}>
                {canManage && (
                    <button type="button" aria-label={`Drag to reorder ${job.name}`} onPointerDown={e => controls.start(e)}
                            className="self-stretch -my-1 w-6 shrink-0 flex items-center justify-center rounded-lg text-default-400 hover:text-foreground hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none">
                        <Icon icon="mdi:drag-vertical" width="20"/>
                    </button>
                )}
                <div className={`w-10 h-10 shrink-0 rounded-xl ring-1 flex items-center justify-center ${s.tile}`}>
                    <Icon icon={s.icon} width="20"/>
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex items-start gap-3">
                        <button type="button" className="flex-1 min-w-0 text-left" onClick={onDetail}><ReleaseTitle name={job.name}/></button>
                        <span className={`shrink-0 text-sm font-extrabold tabular-nums ${s.text}`}>{pct.toFixed(pct === 0 || pct >= 99.95 ? 0 : 1)}%</span>
                        {canManage && (
                            <div className="flex -mr-1.5 -mt-1">
                                <Tooltip content={job.status === "paused" ? "Resume" : "Pause"} delay={400}>
                                    <Button isIconOnly size="sm" variant="light" isLoading={toggle.isPending} onPress={() => toggle.mutate(undefined)}
                                            aria-label={job.status === "paused" ? `Resume ${job.name}` : `Pause ${job.name}`}>
                                        <Icon icon={job.status === "paused" ? "mdi:play" : "mdi:pause"} width="18"/>
                                    </Button>
                                </Tooltip>
                                <JobMenu job={job} onDetail={onDetail}/>
                            </div>
                        )}
                    </div>
                    <div className="mt-2.5 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                        <div className={`h-full rounded-full transition-[width] duration-700 ease-out ${s.bar}`} style={{width: `${pct}%`}}/>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-default-500">
                        <span className={`font-semibold capitalize ${s.text}`}>{job.status}</span>
                        <span className="tabular-nums">{formatFileSize(job.downloaded)} / {formatFileSize(job.size)}</span>
                        {job.speed > 0 && <span className="tabular-nums text-foreground/80">{formatSpeed(job.speed)}</span>}
                        {eta && job.status === "downloading" && <span className="tabular-nums">{eta} left</span>}
                        {job.waiting && job.status === "queued" && <span className="text-warning">{job.waiting}</span>}
                        {job.missing_articles > 0 && <span className="text-warning">{job.missing_articles} missing articles</span>}
                        <span className="ml-auto flex items-center gap-1.5">
                            {job.priority !== "normal" && (
                                <Chip size="sm" variant="flat" color={job.priority === "low" ? "default" : "warning"} className="capitalize h-5">
                                    {job.priority}
                                </Chip>
                            )}
                            {job.category && <Chip size="sm" variant="flat" className="h-5">{job.category}</Chip>}
                            {job.has_password && <Icon icon="mdi:lock-outline" width="14" aria-label="Password protected"/>}
                        </span>
                    </div>
                </div>
            </div>
        </Reorder.Item>
    );
}

/**
 * The queue, drag-reorderable. A dragged order stays on screen until the
 * server reports it (the 1 s poll would otherwise snap it back).
 */
function Queue({jobs, canManage, onDetail}: { jobs: QueueJob[]; canManage: boolean; onDetail: (id: string) => void }) {
    const serverIds = useMemo(() => jobs.map(j => j.id), [jobs]);
    const byId = useMemo(() => new Map(jobs.map(j => [j.id, j])), [jobs]);
    const [local, setLocal] = useState<string[] | null>(null);
    const localRef = useRef<string[] | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const move = useUsenetAction(({id, index}: { id: string; index: number }) => usenetApi.moveJob(id, index));
    const set = (o: string[] | null) => {
        localRef.current = o;
        setLocal(o);
    };
    const serverKey = serverIds.join("|");
    useEffect(() => {
        if (localRef.current && localRef.current.filter(id => byId.has(id)).join("|") === serverKey) set(null);
    }, [serverKey, byId]);
    useEffect(() => () => clearTimeout(timer.current), []);
    const order = local ? [...local.filter(id => byId.has(id)), ...serverIds.filter(id => !local.includes(id))] : serverIds;

    const dragEnd = (id: string) => {
        const next = localRef.current ?? serverIds;
        const from = serverIds.indexOf(id), to = next.indexOf(id);
        if (from < 0 || to < 0 || from === to) return set(null);
        move.mutate({id, index: to}, {
            onSuccess: () => {
                clearTimeout(timer.current);
                timer.current = setTimeout(() => set(null), 5000);
            },
            onError: () => set(null),
        });
    };

    return (
        <Reorder.Group axis="y" values={order} onReorder={set} className="flex flex-col gap-2 m-0 p-0">
            {order.map(id => {
                const job = byId.get(id);
                return job ? <JobRow key={id} job={job} canManage={canManage} onDetail={() => onDetail(id)} onDragEnd={() => dragEnd(id)}/> : null;
            })}
        </Reorder.Group>
    );
}

/* History ───────────────────────────────────────────────────────────────── */

function HistoryRow({item, canManage, onDetail}: { item: UsenetHistoryItem; canManage: boolean; onDetail: () => void }) {
    const tone = toneOf(item.status);
    const s = TONE_STYLE[tone];
    const retry = useUsenetAction(() => usenetApi.retry(item.id), () => `Retrying ${item.name}`);
    const remove = useUsenetAction((files: boolean) => usenetApi.deleteHistory(item.id, files));
    return (
        <div className="flex gap-3.5 items-start px-3.5 py-3 rounded-2xl hover:bg-content1 transition-colors">
            <div className={`w-8 h-8 shrink-0 rounded-lg ring-1 flex items-center justify-center ${s.tile}`}><Icon icon={s.icon} width="16"/></div>
            <button type="button" className="flex-1 min-w-0 text-left" onClick={onDetail}>
                <ReleaseTitle name={item.name}/>
                {item.fail_message && <p className="text-xs text-danger mt-1">{item.fail_message}</p>}
                {!item.fail_message && item.storage && <p className="text-[11px] text-default-500 mt-1 truncate" title={item.storage}>{item.storage}</p>}
            </button>
            <div className="shrink-0 text-right text-xs text-default-500 space-y-0.5">
                <p className="tabular-nums">{formatFileSize(item.size)}{item.download_secs > 0 && ` · ${formatSpeed(item.downloaded / item.download_secs)}`}</p>
                <p>{item.completed_at ? `${formatDistanceToNowStrict(new Date(item.completed_at * 1000))} ago` : "–"}</p>
            </div>
            {canManage && (
                <div className="flex shrink-0">
                    {item.can_retry && (
                        <Tooltip content="Retry" delay={400}>
                            <Button isIconOnly size="sm" variant="light" aria-label={`Retry ${item.name}`} isLoading={retry.isPending}
                                    onPress={() => retry.mutate(undefined)}>
                                <Icon icon="mdi:refresh" width="18"/>
                            </Button>
                        </Tooltip>
                    )}
                    <Dropdown placement="bottom-end">
                        <DropdownTrigger>
                            <Button isIconOnly size="sm" variant="light" aria-label={`Remove ${item.name}`}>
                                <Icon icon="mdi:trash-can-outline" width="18"/>
                            </Button>
                        </DropdownTrigger>
                        <DropdownMenu aria-label="Remove" onAction={k => remove.mutate(k === "files")}>
                            <DropdownItem key="entry">Remove from history</DropdownItem>
                            <DropdownItem key="files" color="danger" className="text-danger">Remove and delete files</DropdownItem>
                        </DropdownMenu>
                    </Dropdown>
                </div>
            )}
        </div>
    );
}

function History({canManage}: { canManage: boolean }) {
    const [search, setSearch] = useState("");
    const [failed, setFailed] = useState(false);
    const [detail, setDetail] = useState<UsenetHistoryItem | null>(null);
    const q = useDebounce(search, 300);
    const {data, isLoading} = useUsenetHistory(q, failed);
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
                <Input size="sm" className="max-w-xs" placeholder="Search history" value={search} onValueChange={setSearch} isClearable
                       onClear={() => setSearch("")} startContent={<Icon icon="mdi:magnify" width="16"/>}/>
                <Switch size="sm" isSelected={failed} onValueChange={setFailed}>Failed only</Switch>
                {data && <span className="ml-auto text-xs text-default-500">{data.total} total</span>}
            </div>
            {!isLoading && !data?.items.length && <EmptyState icon="mdi:history" title="Nothing here yet" body="Finished and failed downloads show up here."/>}
            <div className="flex flex-col">
                {data?.items.map(i => <HistoryRow key={i.id} item={i} canManage={canManage} onDetail={() => setDetail(i)}/>)}
            </div>
            <HistoryDetailModal item={detail} canManage={canManage} onClose={() => setDetail(null)}/>
        </div>
    );
}

/* Page ──────────────────────────────────────────────────────────────────── */

/** Playarr's own Usenet downloader: speed, servers, queue and history. */
export default function DownloaderPage() {
    const {can} = useAuth();
    const navigate = useNavigate();
    const canManage = can("downloads.manage");
    const {data: queue, isLoading} = useUsenetQueue();
    const {data: stats} = useUsenetStats(!!queue?.enabled);
    const [tab, setTab] = useState<"queue" | "history" | "stats">("queue");
    const [adding, setAdding] = useState(false);
    const [detail, setDetail] = useState<string | null>(null);
    const pause = useUsenetAction((p: boolean) => usenetApi.setPaused(p));

    if (isLoading) return null;
    if (!queue?.enabled) {
        return (
            <div className="flex flex-col items-center">
                <EmptyState icon="mdi:newspaper-variant-outline" title="The downloader is off"
                            body="Playarr can download from Usenet itself. Add a news server and turn it on in the downloader's settings."/>
                {can("settings.manage") && (
                    <Button color="primary" onPress={() => navigate("/server/downloader-settings")}
                            startContent={<Icon icon="mdi:cog-outline" width="18"/>}>
                        Set up the downloader
                    </Button>
                )}
            </div>
        );
    }

    const left = queue.jobs.reduce((n, j) => n + Math.max(0, j.size - j.downloaded), 0);
    const today = stats?.totals.reduce((n, t) => n + t.today, 0) ?? 0;
    const totalsById = new Map(stats?.totals.map(t => [t.server_id, t.today]));
    return (
        <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
                {canManage && (
                    <>
                        <Button color="primary" startContent={<Icon icon="mdi:plus" width="18"/>} onPress={() => setAdding(true)}>Add NZB</Button>
                        <Button variant="flat" isLoading={pause.isPending} onPress={() => pause.mutate(!queue.paused)}
                                startContent={!pause.isPending && <Icon icon={queue.paused ? "mdi:play" : "mdi:pause"} width="18"/>}>
                            {queue.paused ? "Resume all" : "Pause all"}
                        </Button>
                    </>
                )}
                <LimitControl limit={queue.limit} canManage={canManage}/>
                {queue.paused && <Chip color="warning" variant="flat" size="sm">Paused</Chip>}
            </div>

            {queue.hold && (
                <div role="status" className="flex items-start gap-2.5 rounded-2xl bg-warning/10 ring-1 ring-warning/25 px-4 py-3 text-sm">
                    <Icon icon="mdi:harddisk" width="18" className="text-warning mt-0.5 shrink-0"/>
                    <span className="break-words min-w-0">{queue.hold}.</span>
                </div>
            )}

            <div className="flex flex-wrap gap-3">
                <Stat icon="mdi:speedometer" label="Speed" value={formatSpeed(queue.speed)} accent={queue.speed > 0}/>
                <Stat icon="mdi:tray-arrow-down" label="Left" value={formatFileSize(left)}/>
                <Stat icon="mdi:timer-sand" label="Time left" value={queue.speed > 0 && left ? formatEta(left / queue.speed) ?? "–" : "–"}/>
                <Stat icon="mdi:calendar-today" label="Today" value={formatFileSize(today)}/>
            </div>

            {stats && (
                <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
                    <SpeedGraph history={stats.history}/>
                    <div className="rounded-2xl bg-content1 ring-1 ring-white/[0.07] px-4 py-3">
                        <p className="text-xs font-semibold uppercase tracking-wider text-default-500 mb-1">News servers</p>
                        <div className="divide-y divide-white/[0.06]">
                            {stats.servers.length
                                ? stats.servers.map(s => <ServerRow key={s.id} server={s} today={totalsById.get(s.id)}/>)
                                : <p className="text-sm text-default-500 py-3">No servers are turned on.</p>}
                        </div>
                    </div>
                </div>
            )}

            <Tabs aria-label="Downloader" selectedKey={tab} onSelectionChange={k => setTab(k as typeof tab)} variant="underlined">
                <Tab key="queue" title={`Queue (${queue.jobs.length})`}/>
                <Tab key="history" title="History"/>
                <Tab key="stats" title="Statistics"/>
            </Tabs>
            {tab === "queue" ? (
                queue.jobs.length
                    ? <Queue jobs={queue.jobs} canManage={canManage} onDetail={setDetail}/>
                    : <EmptyState icon="mdi:tray" title="The queue is empty"
                                  body="Add an NZB, grab a result from the indexer search, or let Sonarr and Radarr send downloads here."/>
            ) : tab === "history" ? <History canManage={canManage}/> : <ServerStats/>}

            <AddNzbModal isOpen={adding} onClose={() => setAdding(false)}/>
            <JobDetailModal id={detail} onClose={() => setDetail(null)}/>
        </div>
    );
}
