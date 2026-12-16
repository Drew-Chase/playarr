import {type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useMemo, useRef, useState} from "react";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {motion, MotionConfig, Reorder, useDragControls} from "framer-motion";
import {Button, Input, Modal, ModalBody, ModalContent, Skeleton, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {toast} from "sonner";
import {api} from "@playarr/core";
import {useDownloads} from "../../hooks/useDownloads.ts";
import {useEdgeAutoScroll} from "../../hooks/useEdgeAutoScroll.ts";
import {formatFileSize, formatSpeed} from "../../lib/utils.ts";
import {parseReleaseName} from "../../lib/releaseName.ts";
import type {DownloadHistoryItem, DownloadItem} from "@playarr/core";

interface DownloadsModalProps
{
    isOpen: boolean;
    onClose: () => void;
}

// ---------------------------------------------------------------------------
// Status styling. Clients report free-form statuses (SABnzbd, NZBGet,
// qBittorrent, Transmission), so map them onto a few visual groups.
// ---------------------------------------------------------------------------

type Tone = "active" | "paused" | "waiting" | "processing" | "seeding" | "done" | "failed";

export const TONE_STYLE: Record<Tone, { icon: string; tile: string; bar: string; text: string; label?: string }> = {
    active: {icon: "mdi:arrow-down-bold", tile: "bg-primary/15 text-primary ring-primary/30", bar: "bg-primary", text: "text-primary"},
    paused: {icon: "mdi:pause", tile: "bg-amber-500/15 text-amber-300 ring-amber-400/30", bar: "bg-amber-400", text: "text-amber-300"},
    waiting: {icon: "mdi:clock-outline", tile: "bg-white/5 text-default-500 ring-white/10", bar: "bg-default-400", text: "text-default-500"},
    processing: {icon: "mdi:cog-sync-outline", tile: "bg-sky-500/15 text-sky-300 ring-sky-400/30", bar: "bg-sky-400", text: "text-sky-300"},
    seeding: {icon: "mdi:arrow-up-bold", tile: "bg-violet-500/15 text-violet-300 ring-violet-400/30", bar: "bg-violet-400", text: "text-violet-300"},
    done: {icon: "mdi:check-bold", tile: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30", bar: "bg-emerald-400", text: "text-emerald-300"},
    failed: {icon: "mdi:close-thick", tile: "bg-rose-500/15 text-rose-300 ring-rose-400/30", bar: "bg-rose-400", text: "text-rose-300"},
};

export function toneOf(status: string): Tone
{
    const s = status.toLowerCase();
    if (/(fail|error|missing)/.test(s)) return "failed";
    if (/(complete|success|finished)/.test(s)) return "done";
    if (/seed|upload/.test(s)) return "seeding";
    if (/pause|stopped/.test(s)) return "paused";
    if (/(extract|verif|repair|check|mov|unpack|post|script|rename)/.test(s)) return "processing";
    if (/(queue|stalled|wait|idle|grabbing|fetch)/.test(s)) return /grabbing|fetch/.test(s) ? "active" : "waiting";
    return "active";
}

function capitalize(s: string)
{
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Backend formats history timestamps as "YYYY-MM-DD HH:MM" in UTC. */
function relativeTime(stamp: string | null): string | null
{
    if (!stamp) return null;
    const d = new Date(stamp.replace(" ", "T") + "Z");
    if (isNaN(d.getTime())) return stamp;
    return `${formatDistanceToNowStrict(d)} ago`;
}

function ClientBadge({type, name}: { type: string; name: string })
{
    const usenet = type === "sabnzbd" || type === "nzbget" || type === "playarr";
    return (
        <span className="inline-flex items-center gap-1">
            <Icon noobserver icon={usenet ? "mdi:newspaper-variant-outline" : "mdi:magnet"} width="13" className="opacity-70"/>
            {name || capitalize(type)}
        </span>
    );
}

export function ReleaseTitle({name}: { name: string })
{
    const r = parseReleaseName(name);
    return (
        <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
                <p className="text-sm font-bold truncate">{r.title}</p>
                {(r.episode || r.year) && (
                    <span className="shrink-0 text-xs font-semibold text-default-500">{r.episode ?? r.year}</span>
                )}
                {r.quality && (
                    <span className="shrink-0 h-5 px-1.5 inline-flex items-center rounded-md text-[10px] font-bold bg-white/5 text-default-600 ring-1 ring-white/10">
                        {r.quality}
                    </span>
                )}
            </div>
            <Tooltip content={name} delay={600} closeDelay={0} placement="top-start" classNames={{content: "max-w-md break-all text-xs"}}>
                <p className="text-[11px] text-default-400 truncate mt-0.5">{name}</p>
            </Tooltip>
        </div>
    );
}

function QueueRow({item, handle}: { item: DownloadItem; handle?: ReactNode })
{
    const tone = toneOf(item.status);
    const s = TONE_STYLE[tone];
    const pct = Math.min(100, Math.max(0, item.progress));

    return (
        <div className={`flex gap-3.5 items-start p-3.5 rounded-2xl bg-content1 ring-1 ring-white/[0.07] transition-colors hover:bg-content2 ${handle ? "pl-1.5" : ""} ${tone === "paused" || tone === "waiting" ? "opacity-80" : ""}`}>
            {handle}
            <div className={`relative w-10 h-10 shrink-0 rounded-xl ring-1 flex items-center justify-center ${s.tile}`}>
                <Icon noobserver icon={s.icon} width="20" className={tone === "active" ? "animate-[download-bob_1.6s_ease-in-out_infinite]" : tone === "processing" ? "animate-spin [animation-duration:3s]" : ""}/>
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0"><ReleaseTitle name={item.name}/></div>
                    <span className={`shrink-0 text-sm font-extrabold tabular-nums ${s.text}`}>{pct.toFixed(pct >= 99.95 || pct === 0 ? 0 : 1)}%</span>
                </div>

                <div className="mt-2.5 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                    <div className={`h-full rounded-full transition-[width] duration-700 ease-out ${s.bar}`} style={{width: `${pct}%`}}/>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-default-500">
                    <span className={`font-semibold ${s.text}`}>{capitalize(item.status)}</span>
                    <span className="tabular-nums">{formatFileSize(item.downloaded)} / {formatFileSize(item.size)}</span>
                    {item.speed > 0 && (
                        <span className="inline-flex items-center gap-1 tabular-nums text-foreground/80">
                            <Icon noobserver icon="mdi:speedometer" width="13" className="opacity-70"/>
                            {formatSpeed(item.speed)}
                        </span>
                    )}
                    {item.eta && tone === "active" && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                            <Icon noobserver icon="mdi:timer-sand" width="13" className="opacity-70"/>
                            {item.eta} left
                        </span>
                    )}
                    <span className="ml-auto"><ClientBadge type={item.client_type} name={item.client_name}/></span>
                </div>
            </div>
        </div>
    );
}

interface MoveRequest
{
    id: string;
    from: number;
    to: number;
    order: string[];
}

// Icons in draggable rows use `noobserver`: iconify-icon's lazy rendering can
// leave an icon blank after it scrolls away and back during a drag.
function DraggableQueueRow({item, onDragEnd, onGrab}: { item: DownloadItem; onDragEnd: () => void; onGrab: (e: ReactPointerEvent) => void })
{
    const controls = useDragControls();
    return (
        <Reorder.Item
            value={item.id}
            dragListener={false}
            dragControls={controls}
            onDragEnd={onDragEnd}
            className="relative list-none rounded-2xl"
            whileDrag={{scale: 1.02, zIndex: 20, boxShadow: "0 24px 48px -16px rgba(0,0,0,0.8), 0 0 0 1px rgba(28,231,131,0.45)"}}
        >
            <QueueRow
                item={item}
                handle={
                    <button
                        type="button"
                        aria-label={`Drag to reorder ${item.name}`}
                        onPointerDown={(e) =>
                        {
                            controls.start(e);
                            onGrab(e);
                        }}
                        className="self-stretch -my-1 w-6 shrink-0 flex items-center justify-center rounded-lg text-default-400 hover:text-foreground hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none"
                    >
                        <Icon noobserver icon="mdi:drag-vertical" width="20"/>
                    </button>
                }
            />
        </Reorder.Item>
    );
}

/**
 * One client's queue, drag-reorderable. While a move is in flight the local
 * order is kept on screen (the 2s poll would otherwise snap it back) until the
 * client reports the same order, the move fails, or a timeout passes.
 */
function ClientQueue({items, onMove, onGrab}: { items: DownloadItem[]; onMove: (req: MoveRequest) => Promise<void>; onGrab: (e: ReactPointerEvent) => void })
{
    const serverIds = useMemo(() => items.map(i => i.id), [items]);
    const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
    const [localOrder, setLocalOrder] = useState<string[] | null>(null);
    const localRef = useRef<string[] | null>(null);
    const clearTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    const setOrder = (order: string[] | null) =>
    {
        localRef.current = order;
        setLocalOrder(order);
    };

    // Server caught up with the move: drop the local override
    const serverKey = serverIds.join("|");
    useEffect(() =>
    {
        const local = localRef.current;
        if (local && local.filter(id => byId.has(id)).join("|") === serverKey) setOrder(null);
    }, [serverKey, byId]);
    useEffect(() => () => clearTimeout(clearTimer.current), []);

    const order = localOrder
        ? [...localOrder.filter(id => byId.has(id)), ...serverIds.filter(id => !localOrder.includes(id))]
        : serverIds;

    const handleDragEnd = (id: string) =>
    {
        const next = localRef.current ?? serverIds;
        const from = serverIds.indexOf(id);
        const to = next.indexOf(id);
        if (from < 0 || to < 0 || from === to)
        {
            setOrder(null);
            return;
        }
        onMove({id, from, to, order: next})
            .then(() =>
            {
                // If the client never reflects the change, fall back to its order
                clearTimeout(clearTimer.current);
                clearTimer.current = setTimeout(() => setOrder(null), 10_000);
            })
            .catch(() => setOrder(null));
    };

    return (
        <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-2 m-0 p-0">
            {order.map(id =>
            {
                const item = byId.get(id);
                return item ? <DraggableQueueRow key={id} item={item} onDragEnd={() => handleDragEnd(id)} onGrab={onGrab}/> : null;
            })}
        </Reorder.Group>
    );
}

function HistoryRow({item}: { item: DownloadHistoryItem })
{
    const tone = toneOf(item.status);
    const s = TONE_STYLE[tone];
    const when = relativeTime(item.completed_at);
    return (
        <div className="flex gap-3.5 items-center px-3.5 py-3 rounded-2xl hover:bg-content1 transition-colors">
            <div className={`w-8 h-8 shrink-0 rounded-lg ring-1 flex items-center justify-center ${s.tile}`}>
                <Icon noobserver icon={s.icon} width="16"/>
            </div>
            <div className="flex-1 min-w-0"><ReleaseTitle name={item.name}/></div>
            <div className="shrink-0 text-right text-xs text-default-500 space-y-0.5">
                <p className="tabular-nums">{formatFileSize(item.size)}</p>
                <p title={item.completed_at ?? undefined}>{when ?? <span className={s.text}>{capitalize(item.status)}</span>}</p>
            </div>
        </div>
    );
}

export function Stat({icon, label, value, accent}: { icon: string; label: string; value: string; accent?: boolean })
{
    return (
        <div className="flex-1 min-w-[120px] rounded-2xl bg-content1 ring-1 ring-white/[0.07] px-4 py-3">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-default-500">
                <Icon noobserver icon={icon} width="13"/>
                {label}
            </p>
            <p className={`mt-1 text-lg font-extrabold tabular-nums truncate ${accent ? "text-primary" : ""}`}>{value}</p>
        </div>
    );
}

export function EmptyState({icon, title, body}: { icon: string; title: string; body: string })
{
    return (
        <div className="flex flex-col items-center text-center py-14 gap-2.5">
            <div className="w-14 h-14 rounded-2xl bg-content1 ring-1 ring-white/5 flex items-center justify-center">
                <Icon noobserver icon={icon} width="28" className="text-default-400"/>
            </div>
            <p className="font-semibold">{title}</p>
            <p className="text-sm text-default-500 max-w-xs">{body}</p>
        </div>
    );
}

export default function DownloadsModal({isOpen, onClose}: DownloadsModalProps)
{
    const {data, isLoading} = useDownloads(isOpen);
    const queryClient = useQueryClient();
    const canManage = useAuth().can("downloads.manage");
    const [pauseLoading, setPauseLoading] = useState(false);
    const [tab, setTab] = useState<"queue" | "history">("queue");
    const [search, setSearch] = useState("");
    // The list scrolls inside the modal: scroll it while a dragged row sits near its top or bottom
    const scrollRef = useRef<HTMLDivElement>(null);
    const autoScroll = useEdgeAutoScroll({container: scrollRef, zone: 72, maxSpeed: 16});

    const queue = useMemo(() =>
    {
        const q = search.trim().toLowerCase();
        // Keep each client's own queue order — that's what dragging rearranges
        return (data?.queue ?? []).filter(i => !q || i.name.toLowerCase().includes(q));
    }, [data?.queue, search]);

    // Group by client so each queue can be reordered on its own
    const queueByClient = useMemo(() =>
    {
        const groups = new Map<string, DownloadItem[]>();
        for (const item of queue)
        {
            const list = groups.get(item.client_name) ?? [];
            list.push(item);
            groups.set(item.client_name, list);
        }
        return [...groups.entries()];
    }, [queue]);

    const moveItem = async (clientName: string, req: MoveRequest) =>
    {
        try
        {
            await api.post("/downloads/reorder", {client_name: clientName, ...req});
            await queryClient.invalidateQueries({queryKey: ["downloads"]});
        } catch (e)
        {
            toast.error("Couldn't reorder the queue", {description: e instanceof Error ? e.message : undefined});
            throw e;
        }
    };

    const history = useMemo(() =>
    {
        const q = search.trim().toLowerCase();
        return [...(data?.history ?? [])]
            .filter(i => !q || i.name.toLowerCase().includes(q))
            .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
    }, [data?.history, search]);

    // Aggregate progress over everything still downloading (seeding items are already complete)
    const summary = useMemo(() =>
    {
        const pending = (data?.queue ?? []).filter(i => toneOf(i.status) !== "seeding");
        const size = pending.reduce((n, i) => n + i.size, 0);
        const done = pending.reduce((n, i) => n + Math.min(i.downloaded, i.size), 0);
        return {
            // Actually transferring, unlike the navbar badge which counts everything not paused
            active: (data?.queue ?? []).filter(i => toneOf(i.status) === "active").length,
            remaining: Math.max(0, size - done),
            progress: size > 0 ? (done / size) * 100 : 0,
            failed: (data?.history ?? []).filter(i => toneOf(i.status) === "failed").length,
        };
    }, [data]);

    const handlePauseResume = async () =>
    {
        if (!data) return;
        setPauseLoading(true);
        try
        {
            await api.post("/downloads/pause", {action: data.paused ? "resume" : "pause"});
            await queryClient.invalidateQueries({queryKey: ["downloads"]});
            toast.success(data.paused ? "Downloads resumed" : "Downloads paused");
        } catch
        {
            toast.error("Failed to update the download queue");
        } finally
        {
            setPauseLoading(false);
        }
    };

    const queueCount = data?.queue.length ?? 0;
    const historyCount = data?.history.length ?? 0;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            size="3xl"
            backdrop="blur"
            radius="lg"
            scrollBehavior="inside"
            hideCloseButton
            classNames={{
                wrapper: "z-[100]",
                backdrop: "z-[100] bg-black/60",
                // Steady height so switching Queue/History doesn't make the modal jump
                base: "max-h-[86vh] min-h-[min(560px,80vh)] bg-background ring-1 ring-white/10 shadow-2xl",
            }}
        >
            <ModalContent>
                {/* Header + summary */}
                <div className="px-5 md:px-6 pt-5 pb-4 border-b border-white/[0.06] bg-content1/60">
                    <div className="flex items-start gap-3.5">
                        <div className="w-11 h-11 rounded-2xl bg-primary/15 text-primary ring-1 ring-primary/30 flex items-center justify-center shrink-0">
                            <Icon noobserver icon="mdi:tray-arrow-down" width="22"/>
                        </div>
                        <div className="min-w-0 flex-1">
                            <h2 className="text-lg md:text-xl font-extrabold">Downloads</h2>
                            <p className="text-xs text-default-500 mt-0.5">
                                {isLoading ? "Checking download clients…"
                                    : data?.paused ? "Paused"
                                        : summary.active > 0 ? `${summary.active} downloading${data && data.total_speed > 0 ? ` · ${formatSpeed(data.total_speed)}` : ""}`
                                            : queueCount > 0 ? "Nothing transferring right now" : "All caught up"}
                            </p>
                        </div>
                        {canManage && queueCount > 0 && data && (
                            <Button
                                size="sm"
                                radius="full"
                                variant="flat"
                                onPress={handlePauseResume}
                                isLoading={pauseLoading}
                                startContent={!pauseLoading && <Icon noobserver icon={data.paused ? "mdi:play" : "mdi:pause"} width="16"/>}
                                className={`h-9 px-4 font-semibold ${data.paused ? "bg-primary text-black" : "bg-content2 ring-1 ring-white/10"}`}
                            >
                                {data.paused ? "Resume all" : "Pause all"}
                            </Button>
                        )}
                        <Button isIconOnly radius="full" variant="light" size="sm" onPress={onClose} aria-label="Close">
                            <Icon noobserver icon="mdi:close" width="20"/>
                        </Button>
                    </div>

                    {isLoading ? (
                        <div className="mt-4 flex gap-2.5">
                            {Array.from({length: 3}).map((_, i) => <Skeleton key={i} className="h-[68px] flex-1 rounded-2xl"/>)}
                        </div>
                    ) : queueCount > 0 && (
                        <>
                            <div className="mt-4 flex flex-wrap gap-2.5">
                                <Stat icon="mdi:speedometer" label="Speed" value={formatSpeed(data?.total_speed ?? 0)} accent={(data?.total_speed ?? 0) > 0}/>
                                <Stat icon="mdi:download-multiple" label="In queue" value={`${queueCount}`}/>
                                <Stat icon="mdi:database-arrow-down-outline" label="Remaining" value={formatFileSize(summary.remaining)}/>
                            </div>
                            <div className="mt-3.5">
                                <div className="flex items-center justify-between text-xs text-default-500 mb-1.5">
                                    <span>Overall progress</span>
                                    <span className="tabular-nums font-semibold text-foreground/80">{summary.progress.toFixed(1)}%</span>
                                </div>
                                <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
                                    <div
                                        className={`h-full rounded-full transition-[width] duration-700 ease-out ${data?.paused ? "bg-amber-400" : "bg-gradient-to-r from-[#0aa56b] via-primary to-[#7df5bd]"}`}
                                        style={{width: `${summary.progress}%`}}
                                    />
                                </div>
                            </div>
                        </>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Tabs
                            aria-label="Downloads view"
                            radius="full"
                            size="sm"
                            color="primary"
                            selectedKey={tab}
                            onSelectionChange={(k) => setTab(k as "queue" | "history")}
                            classNames={{
                                tabList: "bg-content2/80 ring-1 ring-white/5 p-1",
                                cursor: "shadow-glow",
                                tab: "px-4 h-8",
                                tabContent: "font-semibold text-default-600",
                            }}
                        >
                            <Tab key="queue" title={`Queue${queueCount ? ` · ${queueCount}` : ""}`}/>
                            <Tab key="history" title={`History${historyCount ? ` · ${historyCount}` : ""}${summary.failed ? ` (${summary.failed} failed)` : ""}`}/>
                        </Tabs>
                        <Input
                            size="sm"
                            radius="full"
                            placeholder="Search downloads…"
                            value={search}
                            onValueChange={setSearch}
                            isClearable
                            onClear={() => setSearch("")}
                            startContent={<Icon noobserver icon="mdi:magnify" width="17" className="text-default-400"/>}
                            classNames={{
                                base: "flex-1 min-w-[180px]",
                                inputWrapper: "h-10 bg-content2 ring-1 ring-white/10 data-[hover=true]:bg-content3 group-data-[focus=true]:bg-content2",
                            }}
                        />
                    </div>
                </div>

                <ModalBody className="p-0 gap-0 overflow-hidden min-h-0">
                    <MotionConfig transformPagePoint={autoScroll.transformPagePoint}>
                    <motion.div ref={scrollRef} layoutScroll className="flex-1 min-h-0 overflow-y-auto px-3 md:px-4 py-3 flex flex-col gap-2">
                    {isLoading ? (
                        Array.from({length: 4}).map((_, i) => <Skeleton key={i} className="h-[92px] rounded-2xl"/>)
                    ) : tab === "queue" ? (
                        queue.length > 0
                            ? search
                                // Filtered: plain list, no reordering
                                ? queue.map((item, i) => <QueueRow key={`${item.client_name}-${item.id || item.name}-${i}`} item={item}/>)
                                : queueByClient.map(([clientName, items]) => (
                                    <section key={clientName} className="flex flex-col gap-2">
                                        {queueByClient.length > 1 && (
                                            <h3 className="flex items-center gap-2 px-1 pt-1 text-[11px] font-bold uppercase tracking-wider text-default-500">
                                                <ClientBadge type={items[0].client_type} name={clientName}/>
                                                <span className="text-default-400 font-semibold normal-case tracking-normal">· {items.length}</span>
                                            </h3>
                                        )}
                                        {canManage && items.length > 1 && items.every(i => i.id)
                                            ? <ClientQueue items={items} onMove={(req) => moveItem(clientName, req)} onGrab={autoScroll.start}/>
                                            : items.map((item, i) => <QueueRow key={`${item.id || item.name}-${i}`} item={item}/>)}
                                    </section>
                                ))
                            : search
                                ? <EmptyState icon="mdi:magnify-close" title="No matches" body="Nothing in the queue matches your search."/>
                                : <EmptyState icon="mdi:tray-arrow-down" title="Nothing downloading" body="Grabbed releases from Sonarr, Radarr or a manual search will show up here."/>
                    ) : (
                        history.length > 0
                            ? <div className="flex flex-col">{history.map((item, i) => <HistoryRow key={`${item.client_name}-${item.name}-${i}`} item={item}/>)}</div>
                            : search
                                ? <EmptyState icon="mdi:magnify-close" title="No matches" body="No finished downloads match your search."/>
                                : <EmptyState icon="mdi:history" title="No history yet" body="Completed and failed downloads will be listed here."/>
                    )}
                    </motion.div>
                    </MotionConfig>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
