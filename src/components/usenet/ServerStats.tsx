import {Button, ButtonGroup, Select, SelectItem, Spinner} from "@heroui/react";
import {format, parseISO} from "date-fns";
import {useState} from "react";
import {useServerHistory} from "../../hooks/useUsenet.ts";
import type {ServerDays} from "../../lib/usenet.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

/** One colour per server in the order of the settings, checked for colour blindness on the card's surface. */
const COLORS = ["#1fa866", "#3b82f6", "#d97706", "#a855f7"];
const OTHER = "#71717a";
const colorOf = (i: number) => COLORS[i] ?? OTHER;
const RANGES = [7, 30, 90];

/** A round number of GB (or MB) at or above `max`, so the axis reads well. */
function ceiling(max: number): number {
    if (max <= 0) return 1024 ** 3;
    const unit = 1024 ** Math.floor(Math.log(max) / Math.log(1024));
    const n = max / unit;
    return (([1, 2, 4, 5, 10, 20, 40, 50, 100, 200, 400, 500, 1024].find(s => s >= n)) ?? 1024) * unit;
}

const short = (bytes: number) => (bytes ? formatFileSize(bytes).replace(".0 ", " ") : "0");

/** Bytes per day, stacked by server. */
function DailyChart({days, servers}: { days: string[]; servers: ServerDays[] }) {
    const [at, setAt] = useState<number | null>(null);
    const sums = days.map((_, i) => servers.reduce((n, s) => n + s.daily[i], 0));
    const top = ceiling(Math.max(...sums));
    const day = (i: number) => format(parseISO(days[i]), "EEE, MMM d");
    const labels = days.length <= 7 ? days.map((_, i) => i) : [0, Math.floor((days.length - 1) / 2), days.length - 1];
    return (
        <div className="flex gap-3">
            <div className="relative w-14 h-48 shrink-0 text-right text-[11px] text-default-500 tabular-nums" aria-hidden="true">
                {[1, 0.5, 0].map(f => <span key={f} className="absolute right-0 -translate-y-1/2" style={{top: `${(1 - f) * 100}%`}}>{short(top * f)}</span>)}
            </div>
            <div className="flex-1 min-w-0">
                <div className="relative h-48" onPointerLeave={() => setAt(null)}>
                    {[0, 0.5, 1].map(f => <div key={f} className={`absolute inset-x-0 h-px ${f === 1 ? "bg-white/20" : "bg-white/[0.07]"}`} style={{top: `${f * 100}%`}}/>)}
                    <div className="absolute inset-0 flex">
                        {days.map((d, i) => (
                            <div key={d} tabIndex={0} role="img" aria-label={`${day(i)}: ${formatFileSize(sums[i])}`}
                                 onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}
                                 className="flex-1 min-w-0 flex flex-col justify-end items-center outline-none focus-visible:bg-white/[0.06]">
                                <div className={`w-[70%] max-w-6 flex flex-col-reverse gap-0.5 rounded-t overflow-hidden transition-[filter] ${at === i ? "brightness-125" : ""}`}
                                     style={{height: `${sums[i] / top * 100}%`}}>
                                    {servers.map((s, j) => s.daily[i] > 0 && (
                                        <div key={s.server_id} style={{flexGrow: s.daily[i], flexBasis: 0, minHeight: 1, backgroundColor: colorOf(j)}}/>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                    {at !== null && (
                        <div className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-xl bg-content3 ring-1 ring-white/10 shadow-xl px-3 py-2 text-xs"
                             style={at < days.length / 2 ? {left: `calc(${(at + 1) / days.length * 100}% + 8px)`} : {right: `calc(${(1 - at / days.length) * 100}% + 8px)`}}>
                            <p className="text-default-500">{day(at)}</p>
                            <p className="text-sm font-semibold">{formatFileSize(sums[at])}</p>
                            {servers.length > 1 && servers.map((s, j) => s.daily[at] > 0 && (
                                <p key={s.server_id} className="flex items-center gap-2 mt-0.5">
                                    <span className="w-3 h-0.5 rounded-full" style={{backgroundColor: colorOf(j)}}/>
                                    <span className="font-medium tabular-nums">{formatFileSize(s.daily[at])}</span>
                                    <span className="text-default-500 truncate">{s.name ?? "Removed server"}</span>
                                </p>
                            ))}
                        </div>
                    )}
                </div>
                <div className="relative h-5 mt-1.5 text-[11px] text-default-500" aria-hidden="true">
                    {labels.map(i => (
                        <span key={i} className={`absolute whitespace-nowrap ${days.length <= 7 ? "-translate-x-1/2" : i === 0 ? "" : i === days.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`}
                              style={{left: `${days.length <= 7 ? (i + 0.5) / days.length * 100 : i === 0 ? 0 : i === days.length - 1 ? 100 : (i + 0.5) / days.length * 100}%`}}>
                            {format(parseISO(days[i]), days.length <= 7 ? "EEE" : "MMM d")}
                        </span>
                    ))}
                </div>
            </div>
        </div>
    );
}

/** Share of the asked articles a server had, to tenths but never rounded up to 100%. */
function successRate(s: ServerDays): string {
    const asked = s.articles + s.missing;
    if (!asked) return "–";
    const pct = s.articles / asked * 100;
    return `${pct === 100 ? "100" : (Math.floor(pct * 10) / 10).toFixed(1)}%`;
}

/** What each news server sent: per day, and in total. */
export default function ServerStats() {
    const [days, setDays] = useState(30);
    const {data, isLoading, isError, error, isPlaceholderData} = useServerHistory(days);
    if (isLoading) return <div className="flex justify-center py-10"><Spinner/></div>;
    if (isError || !data) return <Problem text={(error as Error | null)?.message ?? "Couldn't read the statistics"}/>;
    if (!data.servers.some(s => s.total > 0)) {
        return <EmptyState icon="mdi:chart-bar" title="Nothing downloaded yet" body="What each news server sends is counted here, day by day."/>;
    }
    const inRange = data.servers.reduce((n, s) => n + s.daily.reduce((a, b) => a + b, 0), 0);
    return (
        <div className={`flex flex-col gap-4 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
            <ButtonGroup size="sm" variant="flat" className="hidden sm:flex self-start" aria-label="Time range">
                {RANGES.map(r => <Button key={r} aria-pressed={days === r} className={days === r ? "bg-primary/20 text-primary" : ""} onPress={() => setDays(r)}>Last {r} days</Button>)}
            </ButtonGroup>
            <Select size="sm" className="sm:hidden max-w-48" aria-label="Time range" selectedKeys={[String(days)]}
                    onSelectionChange={k => setDays(Number(Array.from(k)[0] ?? days))}>
                {RANGES.map(r => <SelectItem key={String(r)}>{`Last ${r} days`}</SelectItem>)}
            </Select>
            <section className="rounded-2xl bg-content1 ring-1 ring-white/[0.07] p-4 sm:p-5 flex flex-col gap-5">
                <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                    <h3 className="text-sm font-semibold">Downloaded per day</h3>
                    <span className="text-xs text-default-500">{formatFileSize(inRange)} in {days} days</span>
                    {data.servers.length > 1 && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1 sm:ml-auto text-xs text-default-500">
                            {data.servers.map((s, i) => s.daily.some(b => b > 0) && (
                                <span key={s.server_id} className="flex items-center gap-1.5">
                                    <span className="w-2.5 h-2.5 rounded-sm" style={{backgroundColor: colorOf(i)}}/>{s.name ?? "Removed server"}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
                <DailyChart days={data.days} servers={data.servers}/>
            </section>
            <div className="rounded-2xl bg-content1 ring-1 ring-white/[0.07] overflow-x-auto">
                <table className="w-full text-sm whitespace-nowrap">
                    <thead>
                        <tr className="text-xs text-default-500 text-right [&>th]:font-medium [&>th]:px-4 [&>th]:py-3">
                            <th className="!text-left">Server</th><th>Today</th><th>7 days</th><th>30 days</th><th>All time</th>
                            <th>Articles found</th><th>Failed connections</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                        {data.servers.map(s => (
                            <tr key={s.server_id} className="text-right tabular-nums [&>td]:px-4 [&>td]:py-3">
                                <td className={`!text-left font-medium ${s.name ? "" : "text-default-500"}`}>{s.name ?? "Removed server"}</td>
                                <td>{formatFileSize(s.today)}</td><td>{formatFileSize(s.week)}</td><td>{formatFileSize(s.month)}</td>
                                <td>{formatFileSize(s.total)}</td>
                                <td title={`${s.missing.toLocaleString()} of ${(s.articles + s.missing).toLocaleString()} missing`}>{successRate(s)}</td>
                                <td>{s.errors.toLocaleString()}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="text-xs text-default-500">Articles found and failed connections cover the last {days} days. A fill server finding few is normal: it is asked for what the others miss.</p>
        </div>
    );
}
