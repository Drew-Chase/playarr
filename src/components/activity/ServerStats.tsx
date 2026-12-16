import {Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useEffect, useRef, useState} from "react";
import type {PointerEvent as ReactPointerEvent, ReactNode} from "react";
import {useBandwidth, useServerResources} from "../../hooks/useArr.ts";
import type {BandwidthRange, BandwidthShare} from "../../lib/types.ts";
import {formatFileSize} from "../../lib/utils.ts";
import HostStats from "./HostStats.tsx";

/* Two categorical series, validated for colour-blind separation in both
 * themes (dataviz reference palette slots 1 and 2). */
export const SERIES = "[--s1:#257de0] [--s2:#f47230] dark:[--s1:#338ced] dark:[--s2:#e76624]";
export const S1 = "var(--s1)";
export const S2 = "var(--s2)";

export type Series = { name: string; color: string; values: number[] };

export function useWidth<T extends HTMLElement>() {
    const ref = useRef<T>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    return [ref, width] as const;
}

const clock = (at: number, withDate = false) => new Date(at * 1000).toLocaleString(undefined, withDate
    ? {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"}
    : {hour: "numeric", minute: "2-digit", second: "2-digit"});

export function LineKey({color, dashed}: { color: string; dashed?: boolean }) {
    return (
        <svg width="16" height="8" aria-hidden className="shrink-0">
            <line x1="1" y1="4" x2="15" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? "3 3" : undefined}/>
        </svg>
    );
}

export function Tooltip({x, width, children}: { x: number; width: number; children: ReactNode }) {
    const left = Math.min(Math.max(x + 12, 0), Math.max(width - 180, 0));
    return (
        <div className="pointer-events-none absolute top-2 z-10 w-[168px] rounded-medium bg-content2/95 backdrop-blur ring-1 ring-white/10 shadow-lg px-2.5 py-2 text-xs"
             style={{left}}>
            {children}
        </div>
    );
}

const percent = (v: number) => `${v.toFixed(1)}%`;
export const mbps = (v: number) => `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} Mbps`;

/** A line chart with a crosshair readout. Percent by default; give `max`
 *  and `format` for other units (the axis then scales to the data), and
 *  `timeLabel` to label the time axis other than as a clock time. */
export function LineChart({times, series, label, max: fixedMax, format = percent, timeLabel = (t: number) => clock(t)}: {
    times: number[]; series: Series[]; label: string; max?: number; format?: (v: number) => string;
    timeLabel?: (t: number) => string;
}) {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [hover, setHover] = useState<number | null>(null);
    const height = 168;
    const pad = {top: 8, right: 8, bottom: 22, left: 34};
    const plotW = Math.max(width - pad.left - pad.right, 1);
    const plotH = height - pad.top - pad.bottom;
    const n = times.length;
    const x = (i: number) => pad.left + (n <= 1 ? plotW : (i / (n - 1)) * plotW);
    const top = fixedMax ?? Math.max(1, ...series.flatMap(s => s.values)) * 1.15;
    const y = (v: number) => pad.top + plotH - (Math.min(Math.max(v, 0), top) / top) * plotH;
    const ticks = fixedMax ? [0, fixedMax / 2, fixedMax] : [0, top / 2, top];

    const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
        if (n === 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const rel = (e.clientX - rect.left - pad.left) / plotW;
        setHover(Math.round(Math.min(Math.max(rel, 0), 1) * (n - 1)));
    };

    return (
        <div ref={ref} className="relative">
            {width > 0 && (
                <svg width={width} height={height} role="img" aria-label={label}
                     onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block touch-none">
                    {ticks.map(v => (
                        <g key={v}>
                            <line x1={pad.left} x2={pad.left + plotW} y1={y(v)} y2={y(v)} className="stroke-white/[0.06]" strokeWidth="1"/>
                            <text x={pad.left - 6} y={y(v) + 4} textAnchor="end" className="fill-default-500 text-[10px]">
                                {fixedMax === 100 || fixedMax === undefined && format === percent ? `${Math.round(v)}%` : v === 0 ? "0" : format(v).replace(" Mbps", "")}
                            </text>
                        </g>
                    ))}
                    {n > 1 && (
                        <>
                            <text x={pad.left} y={height - 6} className="fill-default-500 text-[10px]">{timeLabel(times[0])}</text>
                            <text x={pad.left + plotW} y={height - 6} textAnchor="end" className="fill-default-500 text-[10px]">{timeLabel(times[n - 1])}</text>
                        </>
                    )}
                    {series.map(s => (
                        <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
                                  points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}/>
                    ))}
                    {hover != null && (
                        <g>
                            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} className="stroke-white/30" strokeWidth="1"/>
                            {series.map(s => (
                                <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r="4" fill={s.color}
                                        className="stroke-content1" strokeWidth="2"/>
                            ))}
                        </g>
                    )}
                </svg>
            )}
            {hover != null && (
                <Tooltip x={x(hover)} width={width}>
                    <p className="text-default-500 mb-1">{timeLabel(times[hover])}</p>
                    {series.map(s => (
                        <p key={s.name} className="flex items-center gap-1.5">
                            <LineKey color={s.color}/>
                            <span className="font-semibold tabular-nums">{format(s.values[hover])}</span>
                            <span className="text-default-500 truncate">{s.name}</span>
                        </p>
                    ))}
                </Tooltip>
            )}
        </div>
    );
}

export function Card({title, children, aside}: { title: string; children: ReactNode; aside?: ReactNode }) {
    return (
        <section className="rounded-large bg-content1/60 ring-1 ring-white/5 p-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="font-semibold">{title}</h2>
                {aside}
            </div>
            {children}
        </section>
    );
}

/** Current value of each series, set large, keyed like the chart's lines. */
export function Readout({series, format = (v: number) => `${v.toFixed(0)}%`}: { series: Series[]; format?: (v: number) => string }) {
    return (
        <div className="flex flex-wrap gap-x-6 gap-y-1 mb-2">
            {series.map(s => {
                const last = s.values[s.values.length - 1];
                return (
                    <div key={s.name} className="min-w-0">
                        <p className="text-2xl font-bold tabular-nums leading-tight">{last != null ? format(last) : "–"}</p>
                        <p className="flex items-center gap-1.5 text-xs text-default-500"><LineKey color={s.color}/>{s.name}</p>
                    </div>
                );
            })}
        </div>
    );
}

/** Seconds of history the live charts show. */
const LIVE_WINDOW = 300;

/** Live throughput from Plex's per-sample byte counts: buckets the last few
 *  minutes at Plex's sample interval, with empty samples as zero. */
function LiveBandwidth() {
    const {data, isLoading, isError} = useBandwidth("live", 6000);
    if (isLoading) return <div className="flex justify-center py-12"><Spinner/></div>;
    if (isError || !data) return <p className="text-sm text-default-500 py-8 text-center">Plex didn't return its bandwidth statistics.</p>;
    const points = data.points;
    const steps = points.slice(1).map((p, i) => p.at - points[i].at).filter(d => d > 0);
    const interval = steps.length ? Math.min(...steps) : 6;
    const end = points.length ? Math.max(points[points.length - 1].at, Math.floor(Date.now() / 1000) - interval) : Math.floor(Date.now() / 1000);
    const start = end - LIVE_WINDOW;
    const byTime = new Map(points.map(p => [Math.round((p.at - start) / interval), p]));
    const times: number[] = [];
    const local: number[] = [];
    const remote: number[] = [];
    for (let i = 0; i <= Math.floor(LIVE_WINDOW / interval); i++) {
        const p = byTime.get(i);
        times.push(start + i * interval);
        local.push(p ? (p.local * 8) / interval / 1e6 : 0);
        remote.push(p ? (p.remote * 8) / interval / 1e6 : 0);
    }
    const series: Series[] = [
        {name: "Local", color: S1, values: local},
        {name: "Remote", color: S2, values: remote},
    ];
    return (
        <>
            <Readout series={series} format={mbps}/>
            <LineChart times={times} series={series} format={mbps} label="Data the Plex server is sending now, local and remote, in megabits per second"/>
        </>
    );
}

function Resources() {
    const {data: points = [], isLoading, isError} = useServerResources();
    if (isLoading) return <div className="flex justify-center py-12"><Spinner/></div>;
    if (isError) return <p className="text-sm text-default-500 py-8 text-center">Plex didn't return its resource statistics.</p>;
    const times = points.map(p => p.at);
    const cpu: Series[] = [
        {name: "Plex Media Server", color: S1, values: points.map(p => p.processCpu)},
        {name: "Whole host", color: S2, values: points.map(p => p.hostCpu)},
    ];
    const memory: Series[] = [
        {name: "Plex Media Server", color: S1, values: points.map(p => p.processMemory)},
        {name: "Whole host", color: S2, values: points.map(p => p.hostMemory)},
    ];
    return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="lg:col-span-2">
                <Card title="Bandwidth now" aside={<span className="text-xs text-default-500">Last 5 minutes</span>}>
                    <LiveBandwidth/>
                </Card>
            </div>
            <Card title="CPU" aside={<span className="text-xs text-default-500">Last few minutes · every 6 s</span>}>
                <Readout series={cpu}/>
                <LineChart max={100} times={times} series={cpu} label="CPU use of Plex Media Server and the whole host, in percent"/>
            </Card>
            <Card title="Memory" aside={<span className="text-xs text-default-500">Share of the host's memory</span>}>
                <Readout series={memory}/>
                <LineChart max={100} times={times} series={memory} label="Memory use of Plex Media Server and the whole host, in percent"/>
            </Card>
        </div>
    );
}

const RANGES: { key: BandwidthRange; label: string }[] = [
    {key: "day", label: "24 h"},
    {key: "month", label: "30 days"},
    {key: "quarter", label: "3 months"},
    {key: "year", label: "Year"},
];

/** Local and remote data sent per sample, as stacked bars. */
function BandwidthBars({points, range}: { points: { at: number; local: number; remote: number }[]; range: BandwidthRange }) {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [hover, setHover] = useState<number | null>(null);
    const height = 180;
    const pad = {top: 8, right: 4, bottom: 22, left: 56};
    const plotW = Math.max(width - pad.left - pad.right, 1);
    const plotH = height - pad.top - pad.bottom;
    const max = Math.max(1, ...points.map(p => p.local + p.remote));
    const slot = points.length ? plotW / points.length : plotW;
    const barW = Math.max(1, Math.min(slot - 2, 28));
    const h = (v: number) => (v / max) * plotH;
    const withDate = range !== "live";

    return (
        <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
            {width > 0 && (
                <svg width={width} height={height} role="img" className="block"
                     aria-label={`Data sent per sample: ${points.length} samples, up to ${formatFileSize(max)}`}>
                    {[0, 0.5, 1].map(f => (
                        <g key={f}>
                            <line x1={pad.left} x2={pad.left + plotW} y1={pad.top + plotH - f * plotH} y2={pad.top + plotH - f * plotH}
                                  className="stroke-white/[0.06]" strokeWidth="1"/>
                            <text x={pad.left - 6} y={pad.top + plotH - f * plotH + 4} textAnchor="end" className="fill-default-500 text-[10px]">
                                {f === 0 ? "0" : formatFileSize(max * f)}
                            </text>
                        </g>
                    ))}
                    {points.length > 1 && (
                        <>
                            <text x={pad.left} y={height - 6} className="fill-default-500 text-[10px]">{clock(points[0].at, withDate)}</text>
                            <text x={pad.left + plotW} y={height - 6} textAnchor="end" className="fill-default-500 text-[10px]">
                                {clock(points[points.length - 1].at, withDate)}
                            </text>
                        </>
                    )}
                    {points.map((p, i) => {
                        const cx = pad.left + slot * i + (slot - barW) / 2;
                        const base = pad.top + plotH;
                        const lh = h(p.local);
                        const rh = h(p.remote);
                        // 2px surface gap between the stacked segments.
                        const gap = lh > 0 && rh > 0 ? 2 : 0;
                        return (
                            <g key={p.at} opacity={hover == null || hover === i ? 1 : 0.55}
                               onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}
                               aria-label={`${clock(p.at, withDate)}: ${formatFileSize(p.local)} local, ${formatFileSize(p.remote)} remote`}>
                                <rect x={pad.left + slot * i} y={pad.top} width={slot} height={plotH} fill="transparent"/>
                                {lh > 0 && <rect x={cx} y={base - lh} width={barW} height={lh} rx={Math.min(2, barW / 2)} fill={S1}/>}
                                {rh > 0 && <rect x={cx} y={base - lh - gap - rh} width={barW} height={rh} rx={Math.min(2, barW / 2)} fill={S2}/>}
                            </g>
                        );
                    })}
                </svg>
            )}
            {hover != null && points[hover] && (
                <Tooltip x={pad.left + slot * hover} width={width}>
                    <p className="text-default-500 mb-1">{clock(points[hover].at, withDate)}</p>
                    <p className="flex items-center gap-1.5"><LineKey color={S1}/><span className="font-semibold tabular-nums">{formatFileSize(points[hover].local)}</span><span className="text-default-500">Local</span></p>
                    <p className="flex items-center gap-1.5"><LineKey color={S2}/><span className="font-semibold tabular-nums">{formatFileSize(points[hover].remote)}</span><span className="text-default-500">Remote</span></p>
                </Tooltip>
            )}
        </div>
    );
}

/** Who or what used the most bandwidth, as stacked local/remote bars. */
function ShareList({title, icon, rows}: { title: string; icon: string; rows: BandwidthShare[] }) {
    const top = rows.slice(0, 8);
    const max = Math.max(1, ...top.map(r => r.local + r.remote));
    return (
        <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-default-500 mb-2"><Icon icon={icon} width="16"/>{title}</h3>
            {top.length === 0 ? (
                <p className="text-sm text-default-500">Nothing in this period.</p>
            ) : (
                <ul className="flex flex-col gap-2">
                    {top.map(r => (
                        <li key={`${r.name}-${r.platform ?? ""}`} className="min-w-0">
                            <div className="flex items-baseline justify-between gap-2 text-sm">
                                <span className="truncate">{r.name}{r.platform && <span className="text-default-500"> · {r.platform}</span>}</span>
                                <span className="tabular-nums text-default-500 shrink-0">{formatFileSize(r.local + r.remote)}</span>
                            </div>
                            <div className="flex h-1.5 mt-1 gap-0.5" aria-hidden>
                                {r.local > 0 && <span className="h-full rounded-full" style={{width: `${(r.local / max) * 100}%`, background: S1}}/>}
                                {r.remote > 0 && <span className="h-full rounded-full" style={{width: `${(r.remote / max) * 100}%`, background: S2}}/>}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function Bandwidth() {
    const [range, setRange] = useState<BandwidthRange>("day");
    const {data, isLoading, isError, isFetching} = useBandwidth(range);
    return (
        <Card title="Bandwidth" aside={
            <Tabs aria-label="Bandwidth period" size="sm" radius="full" selectedKey={range} onSelectionChange={k => setRange(k as BandwidthRange)}>
                {RANGES.map(r => <Tab key={r.key} title={r.label}/>)}
            </Tabs>
        }>
            {isLoading ? (
                <div className="flex justify-center py-12"><Spinner/></div>
            ) : isError || !data ? (
                <p className="text-sm text-default-500 py-8 text-center">Plex didn't return its bandwidth statistics.</p>
            ) : (
                <div className={`flex flex-col gap-5 transition-opacity ${isFetching ? "opacity-70" : ""}`}>
                    <div className="flex flex-wrap gap-x-8 gap-y-1">
                        {[{label: "Local", value: data.totalLocal, color: S1}, {label: "Remote", value: data.totalRemote, color: S2}].map(t => (
                            <div key={t.label}>
                                <p className="text-2xl font-bold tabular-nums leading-tight">{formatFileSize(t.value)}</p>
                                <p className="flex items-center gap-1.5 text-xs text-default-500"><LineKey color={t.color}/>{t.label}</p>
                            </div>
                        ))}
                    </div>
                    {data.points.length === 0
                        ? <p className="text-sm text-default-500">Plex sent nothing in this period.</p>
                        : <BandwidthBars points={data.points} range={range}/>}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <ShareList title="By user" icon="mdi:account" rows={data.byUser}/>
                        <ShareList title="By device" icon="mdi:devices" rows={data.byDevice}/>
                    </div>
                </div>
            )}
        </Card>
    );
}

/** The Resources section: the machines Playarr and Plex run on. */
export default function ServerStats() {
    return (
        <div className={`flex flex-col gap-8 ${SERIES}`}>
            <HostStats/>
            <section className="flex flex-col gap-3">
                <h2 className="text-lg font-semibold">Plex server</h2>
                <Resources/>
                <Bandwidth/>
            </section>
        </div>
    );
}
