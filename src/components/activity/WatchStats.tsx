import {Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {Link} from "react-router-dom";
import {useWatchStats} from "../../hooks/useArr.ts";
import type {DayValue, PlayCount, WatchStats as Stats} from "../../lib/types.ts";
import {plexImage} from "../../lib/utils.ts";
import {Card, LineChart, S1, S2, SERIES, type Series, Tooltip, useWidth} from "./ServerStats.tsx";

/** Extra categorical colours for library lines, after S1 and S2. */
const MORE = ["#1ce783", "#a855f7", "#eab308", "#ec4899", "#14b8a6"];

export const PERIODS = [
    {days: 7, label: "7 days"},
    {days: 30, label: "30 days"},
    {days: 90, label: "90 days"},
    {days: 365, label: "Year"},
];

const dayLabel = (day: string, long = false) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined,
    long ? {weekday: "short", month: "short", day: "numeric"} : {month: "short", day: "numeric"});
const plays = (n: number) => `${n.toLocaleString()} ${n === 1 ? "play" : "plays"}`;

/** Single-series bars with a hover readout; `labels` name each bar. */
export function Bars({values, labels, ariaLabel, format = plays, height = 160, axis, axisLabels = labels}: {
    values: number[]; labels: string[]; ariaLabel: string; format?: (n: number) => string; height?: number;
    /** Indexes whose label is drawn under the axis; first and last by default. */
    axis?: number[];
    /** Shorter labels for the axis; `labels` by default. */
    axisLabels?: string[];
}) {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [hover, setHover] = useState<number | null>(null);
    const pad = {top: 8, right: 4, bottom: 22, left: 34};
    const plotW = Math.max(width - pad.left - pad.right, 1);
    const plotH = height - pad.top - pad.bottom;
    const max = Math.max(1, ...values);
    const slot = values.length ? plotW / values.length : plotW;
    const barW = Math.max(1, Math.min(slot - 2, 28));
    const marks = axis ?? (values.length > 1 ? [0, values.length - 1] : [0]);
    return (
        <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
            {width > 0 && (
                <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block">
                    {[0, 0.5, 1].map(f => (
                        <g key={f}>
                            <line x1={pad.left} x2={pad.left + plotW} y1={pad.top + plotH - f * plotH} y2={pad.top + plotH - f * plotH}
                                  className="stroke-white/[0.06]" strokeWidth="1"/>
                            <text x={pad.left - 6} y={pad.top + plotH - f * plotH + 4} textAnchor="end" className="fill-default-500 text-[10px]">
                                {f === 0 ? "0" : Math.round(max * f).toLocaleString()}
                            </text>
                        </g>
                    ))}
                    {marks.map(i => axisLabels[i] != null && (
                        <text key={i} x={pad.left + slot * i + slot / 2} y={height - 6}
                              textAnchor={i === 0 && values.length > 1 ? "start" : i === values.length - 1 && values.length > 1 ? "end" : "middle"}
                              className="fill-default-500 text-[10px]">{axisLabels[i]}</text>
                    ))}
                    {values.map((v, i) => {
                        const h = (v / max) * plotH;
                        return (
                            <g key={i} opacity={hover == null || hover === i ? 1 : 0.55}
                               onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}
                               aria-label={`${labels[i]}: ${format(v)}`}>
                                <rect x={pad.left + slot * i} y={pad.top} width={slot} height={plotH} fill="transparent"/>
                                {h > 0 && <rect x={pad.left + slot * i + (slot - barW) / 2} y={pad.top + plotH - h} width={barW} height={h}
                                                rx={Math.min(2, barW / 2)} fill={S1}/>}
                            </g>
                        );
                    })}
                </svg>
            )}
            {hover != null && labels[hover] != null && (
                <Tooltip x={pad.left + slot * hover} width={width}>
                    <p className="text-default-500 mb-0.5">{labels[hover]}</p>
                    <p className="font-semibold tabular-nums">{format(values[hover])}</p>
                </Tooltip>
            )}
        </div>
    );
}

/** Plays per day for a period, with the axis marked about weekly. */
export function DayBars({days, height}: { days: DayValue[]; height?: number }) {
    const step = Math.max(1, Math.ceil(days.length / 6));
    const axis = days.map((_, i) => i).filter(i => i % step === 0 || i === days.length - 1)
        // Keep the last label clear of the one before it.
        .filter((i, k, all) => k === all.length - 1 || all[all.length - 1] - i >= step);
    return <Bars values={days.map(d => d.value)} labels={days.map(d => dayLabel(d.day, true))} axis={axis} height={height}
                 axisLabels={days.map(d => dayLabel(d.day))}
                 ariaLabel={`Plays per day: ${days.reduce((n, d) => n + d.value, 0)} in ${days.length} days`}/>;
}

function Tile({label, value, icon, hint}: { label: string; value: string; icon: string; hint?: string }) {
    return (
        <div className="rounded-large bg-content1/60 ring-1 ring-white/5 p-4 min-w-0" title={hint}>
            <p className="flex items-center gap-1.5 text-xs text-default-500"><Icon icon={icon} width="14"/>{label}</p>
            <p className="text-2xl font-bold tabular-nums leading-tight mt-1">{value}</p>
        </div>
    );
}

/** A ranked list with a bar under each row, like the bandwidth shares. */
function Ranking({rows, empty}: { rows: PlayCount[]; empty: string }) {
    const max = Math.max(1, ...rows.map(r => r.plays));
    if (rows.length === 0) return <p className="text-sm text-default-500">{empty}</p>;
    return (
        <ul className="flex flex-col gap-2">
            {rows.map(r => (
                <li key={r.key} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="truncate">{r.label}</span>
                        <span className="tabular-nums text-default-500 shrink-0">{r.plays.toLocaleString()}</span>
                    </div>
                    <div className="h-1.5 mt-1 rounded-full bg-white/5" aria-hidden>
                        <div className="h-full rounded-full" style={{width: `${(r.plays / max) * 100}%`, background: S1}}/>
                    </div>
                </li>
            ))}
        </ul>
    );
}

function TopTitles({rows}: { rows: Stats["top_titles"] }) {
    if (rows.length === 0) return <p className="text-sm text-default-500">Nothing was watched in this period.</p>;
    return (
        <ol className="flex flex-col gap-2.5">
            {rows.map((t, i) => {
                const body = (
                    <>
                        <span className="w-5 text-right text-xs text-default-500 tabular-nums shrink-0">{i + 1}</span>
                        <span className="w-8 h-12 rounded-md overflow-hidden bg-content2 shrink-0">
                            {t.thumb && <img src={plexImage(t.thumb, 64, 96)} alt="" loading="lazy" className="w-full h-full object-cover"/>}
                        </span>
                        <span className="flex-1 min-w-0">
                            <span className="block text-sm font-medium truncate">{t.title}</span>
                            <span className="block text-xs text-default-500">
                                {plays(t.plays)} · {t.users} {t.users === 1 ? "viewer" : "viewers"}
                            </span>
                        </span>
                    </>
                );
                return (
                    <li key={t.key ?? t.title}>
                        {t.key
                            ? <Link to={`/detail/${t.key}`} className="flex items-center gap-3 rounded-medium -mx-1 px-1 hover:bg-white/5">{body}</Link>
                            : <div className="flex items-center gap-3">{body}</div>}
                    </li>
                );
            })}
        </ol>
    );
}

const HOURS = Array.from({length: 24}, (_, h) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, {hour: "numeric"}));
const WEEKDAYS = Array.from({length: 7}, (_, d) => new Date(2024, 0, 1 + d).toLocaleDateString(undefined, {weekday: "short"}));

/** Each library's item count over time, one line per library. */
function LibrarySizes({libraries}: { libraries: Stats["library_sizes"] }) {
    const days = [...new Set(libraries.flatMap(l => l.points.map(p => p.day)))].sort();
    if (days.length === 0) {
        return <p className="text-sm text-default-500">Playarr notes each library's size once a day. Check back tomorrow.</p>;
    }
    const colors = [S1, S2, ...MORE];
    const series: Series[] = libraries.map((l, i) => {
        const byDay = new Map(l.points.map(p => [p.day, p.value]));
        let last = 0;
        // Carry the last known size over days Playarr missed.
        return {name: l.title, color: colors[i % colors.length], values: days.map(d => (last = byDay.get(d) ?? last))};
    });
    const times = days.map(d => Date.parse(`${d}T00:00:00`) / 1000);
    const latest = series.map(s => ({...s, now: s.values[s.values.length - 1]}));
    return (
        <>
            <div className="flex flex-wrap gap-x-6 gap-y-1 mb-2">
                {latest.map(s => (
                    <div key={s.name}>
                        <p className="text-xl font-bold tabular-nums leading-tight">{s.now.toLocaleString()}</p>
                        <p className="flex items-center gap-1.5 text-xs text-default-500">
                            <span className="w-2.5 h-2.5 rounded-full" style={{background: s.color}}/>{s.name}
                        </p>
                    </div>
                ))}
            </div>
            {days.length > 1
                ? <LineChart times={times} series={series} label="Items in each library over time"
                             format={n => Math.round(n).toLocaleString()}
                             timeLabel={t => new Date(t * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric"})}/>
                : <p className="text-xs text-default-500">One day recorded so far; the chart starts tomorrow.</p>}
        </>
    );
}

/** The Statistics section: plays, viewers, titles and the server's peaks. */
export default function WatchStats() {
    const [days, setDays] = useState(30);
    const {data, isLoading, isError, error, isFetching} = useWatchStats({days});

    const period = (
        <Tabs aria-label="Period" size="sm" radius="full" selectedKey={String(days)} onSelectionChange={k => setDays(Number(k))}>
            {PERIODS.map(p => <Tab key={String(p.days)} title={p.label}/>)}
        </Tabs>
    );
    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (isError || !data) {
        return <p className="text-sm text-default-500 py-12 text-center">Plex didn't return its watch history{error instanceof Error ? `: ${error.message}` : "."}</p>;
    }
    const peak = Math.max(0, ...data.peak_streams.map(p => p.value));
    // Pad the recorded peaks to the whole period so gaps read as "not recorded".
    const peakByDay = new Map(data.peak_streams.map(p => [p.day, p.value]));
    return (
        <div className={`flex flex-col gap-3 transition-opacity ${isFetching ? "opacity-70" : ""} ${SERIES}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                {data.truncated
                    ? <p className="text-xs text-warning">Only the latest 20,000 plays in this period are counted.</p>
                    : <span/>}
                {period}
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Tile label="Plays" icon="mdi:play-outline" value={data.plays.toLocaleString()}/>
                <Tile label="Viewers" icon="mdi:account-multiple-outline" value={data.users.toLocaleString()}/>
                <Tile label="Titles" icon="mdi:filmstrip-box-multiple" value={data.titles.toLocaleString()}
                      hint="Movies, shows and artists watched; a show's episodes count once"/>
                <Tile label="Peak streams" icon="mdi:access-point" value={data.peak_streams.length ? peak.toLocaleString() : "–"}
                      hint="Most streams playing at once, as Playarr recorded it (sampled every minute)"/>
            </div>
            <Card title="Plays per day">
                <DayBars days={data.by_day}/>
            </Card>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <Card title="Most watched"><TopTitles rows={data.top_titles}/></Card>
                <div className="flex flex-col gap-3 min-w-0">
                    <Card title="Most active viewers"><Ranking rows={data.top_users} empty="No one watched anything in this period."/></Card>
                    <Card title="Platforms"><Ranking rows={data.by_platform} empty="No plays in this period."/></Card>
                </div>
                <Card title="Time of day">
                    <Bars values={data.by_hour} labels={HOURS} axis={[0, 6, 12, 18, 23]} height={140}
                          ariaLabel="Plays in each hour of the day"/>
                </Card>
                <Card title="Day of week">
                    <Bars values={data.by_weekday} labels={WEEKDAYS} axis={[0, 1, 2, 3, 4, 5, 6]} height={140}
                          ariaLabel="Plays on each day of the week"/>
                </Card>
            </div>
            <Card title="Peak concurrent streams" aside={<span className="text-xs text-default-500">Recorded by Playarr every minute</span>}>
                {data.peak_streams.length === 0
                    ? <p className="text-sm text-default-500">Nothing recorded in this period yet. Playarr checks what's playing every minute while it runs.</p>
                    : <Bars values={data.by_day.map(d => peakByDay.get(d.day) ?? 0)} labels={data.by_day.map(d => dayLabel(d.day, true))}
                            axisLabels={data.by_day.map(d => dayLabel(d.day))}
                            axis={data.by_day.map((_, i) => i).filter(i => i % Math.max(1, Math.ceil(data.by_day.length / 6)) === 0)}
                            format={n => `${n} at once`} height={140} ariaLabel={`Most streams at once per day, up to ${peak}`}/>}
            </Card>
            <Card title="Library sizes" aside={<span className="text-xs text-default-500">Items per library, noted daily</span>}>
                <LibrarySizes libraries={data.library_sizes}/>
            </Card>
        </div>
    );
}
