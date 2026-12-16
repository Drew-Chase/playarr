import {Button, Chip, Pagination, Progress, Spinner, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMemo, useState} from "react";
import {useClearIndexerSearches, useIndexerSearches, useIndexerStats} from "../../hooks/useUsenet.ts";
import type {IndexerOutcome, IndexerSearchRecord, IndexerStats, SearchPurpose} from "../../lib/usenet.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {Bars} from "../activity/WatchStats.tsx";
import {Card, SERIES} from "../activity/ServerStats.tsx";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

const PERIODS = [{days: 7, label: "7 days"}, {days: 30, label: "30 days"}, {days: 90, label: "90 days"}];
const PURPOSE: Record<SearchPurpose, { label: string; icon: string }> = {
    interactive: {label: "Playarr", icon: "mdi:magnify"},
    automatic: {label: "Sonarr & Radarr", icon: "mdi:robot-outline"},
    rss: {label: "RSS", icon: "mdi:rss"},
};
const PAGE = 25;

const ms = (n: number | null | undefined) => n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`;
const count = (n: number) => n.toLocaleString();
const dayLabel = (day: string, long = false) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined,
    long ? {weekday: "short", month: "short", day: "numeric"} : {month: "short", day: "numeric"});

/** Every day from `from` to `to` (UTC dates), so days without use show as zero. */
function allDays(from: string, to: string): string[] {
    const out: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
        out.push(d.toISOString().slice(0, 10));
    }
    return out;
}

function when(at: number): string {
    const d = new Date(at * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString(undefined, today ? {hour: "numeric", minute: "2-digit"} : {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
}

/**
 * How the indexers are used: queries, grabs, failures and response times
 * per indexer, today's use against their limits, and the searches sent to
 * them.
 */
export default function IndexerStatsPage() {
    const [days, setDays] = useState(30);
    const {data, isLoading, error} = useIndexerStats(days);
    const totals = useMemo(() => {
        const t = {queries: 0, grabs: 0, failures: 0, ms: 0, answered: 0};
        for (const ix of data?.indexers ?? []) {
            t.queries += ix.totals.queries;
            t.grabs += ix.totals.grabs;
            t.failures += ix.totals.failures;
            // Weight each indexer's average by its answered queries.
            t.ms += (ix.totals.avg_ms ?? 0) * ix.totals.answered;
            t.answered += ix.totals.answered;
        }
        return t;
    }, [data]);

    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (!data) return <Problem text={(error as Error | null)?.message ?? "Couldn't read the indexer statistics"}/>;

    return (
        <div className={`flex flex-col gap-4 ${SERIES}`}>
            <Tabs size="sm" selectedKey={String(days)} onSelectionChange={k => setDays(Number(k))} aria-label="Period">
                {PERIODS.map(p => <Tab key={String(p.days)} title={p.label}/>)}
            </Tabs>

            {data.indexers.length === 0 ? (
                <EmptyState icon="mdi:database-off-outline" title="No indexers yet" body="Add Newznab indexers in Settings › Indexers to see how they're used."/>
            ) : (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <Tile label="Queries" icon="mdi:magnify" value={count(totals.queries)}/>
                        <Tile label="Grabs" icon="mdi:download-outline" value={count(totals.grabs)}/>
                        <Tile label="Failures" icon="mdi:alert-circle-outline" value={count(totals.failures)}
                              hint={totals.queries ? `${Math.round(totals.failures / totals.queries * 100)}% of queries` : undefined}/>
                        <Tile label="Average response" icon="mdi:timer-outline" value={ms(totals.answered ? Math.round(totals.ms / totals.answered) : null)}/>
                    </div>
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        {data.indexers.map(ix => <IndexerCard key={ix.id} ix={ix} days={allDays(data.from, data.to)}/>)}
                    </div>
                </>
            )}

            <SearchHistory/>
        </div>
    );
}

function Tile({label, value, icon, hint}: { label: string; value: string; icon: string; hint?: string }) {
    return (
        <div className="rounded-large bg-content1/60 ring-1 ring-white/5 p-4 min-w-0">
            <p className="flex items-center gap-1.5 text-xs text-default-500"><Icon icon={icon} width="14"/>{label}</p>
            <p className="text-2xl font-bold tabular-nums leading-tight mt-1">{value}</p>
            {hint && <p className="text-xs text-default-500 mt-0.5">{hint}</p>}
        </div>
    );
}

function Limit({label, used, limit}: { label: string; used: number; limit: number | null }) {
    const share = limit ? used / limit : 0;
    return (
        <div className="flex flex-col gap-1 min-w-0">
            <div className="flex justify-between text-xs">
                <span className="text-default-500">{label} today</span>
                <span className="tabular-nums">{count(used)}{limit ? ` of ${count(limit)}` : ""}</span>
            </div>
            {limit
                ? <Progress size="sm" aria-label={`${label} today`} value={Math.min(share * 100, 100)}
                            color={share >= 1 ? "danger" : share >= 0.8 ? "warning" : "primary"}/>
                : <p className="text-[11px] text-default-400">No daily limit</p>}
        </div>
    );
}

function IndexerCard({ix, days}: { ix: IndexerStats; days: string[] }) {
    const byDay = new Map(ix.days.map(d => [d.day, d]));
    const values = days.map(d => byDay.get(d)?.queries ?? 0);
    const step = Math.max(1, Math.ceil(days.length / 6));
    const axis = days.map((_, i) => i).filter(i => i % step === 0 || i === days.length - 1)
        .filter((i, k, all) => k === all.length - 1 || all[all.length - 1] - i >= step);
    const paused = ix.disabled_until != null;
    const status = !ix.enabled
        ? <Chip size="sm" variant="flat">Off</Chip>
        : paused
            ? <Tooltip content={ix.last_error ?? "Failed too often"}>
                <Chip size="sm" color="warning" variant="flat" startContent={<Icon icon="mdi:pause-circle-outline" width="14"/>}>
                    Paused until {new Date(ix.disabled_until! * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"})}
                </Chip>
            </Tooltip>
            : ix.failures_in_row > 0
                ? <Tooltip content={ix.last_error ?? "Failed"}><Chip size="sm" color="warning" variant="flat" startContent={<Icon icon="mdi:alert-outline" width="14"/>}>Failing</Chip></Tooltip>
                : <Chip size="sm" color="success" variant="flat" startContent={<Icon icon="mdi:check-circle-outline" width="14"/>}>Working</Chip>;
    const rate = ix.totals.queries ? Math.round(ix.totals.failures / ix.totals.queries * 100) : 0;
    return (
        <Card title={ix.name} aside={status}>
            <div className="flex flex-col gap-4">
                <div className="grid grid-cols-4 gap-2 text-center">
                    {[["Queries", count(ix.totals.queries)], ["Grabs", count(ix.totals.grabs)],
                        ["Failed", ix.totals.failures ? `${count(ix.totals.failures)} (${rate}%)` : "0"], ["Response", ms(ix.totals.avg_ms)]].map(([l, v]) => (
                        <div key={l} className="min-w-0">
                            <p className="text-[11px] text-default-500">{l}</p>
                            <p className="font-semibold tabular-nums truncate">{v}</p>
                        </div>
                    ))}
                </div>
                <Bars values={values} labels={days.map(d => dayLabel(d, true))} axisLabels={days.map(d => dayLabel(d))} axis={axis} height={120}
                      format={n => `${count(n)} ${n === 1 ? "query" : "queries"}`}
                      ariaLabel={`${ix.name}: ${ix.totals.queries} queries in ${days.length} days`}/>
                <div className="grid grid-cols-2 gap-4">
                    <Limit label="API hits" used={ix.queries_today} limit={ix.api_limit}/>
                    <Limit label="Grabs" used={ix.grabs_today} limit={ix.grab_limit}/>
                </div>
            </div>
        </Card>
    );
}

function Outcomes({list}: { list: IndexerOutcome[] | null }) {
    if (!list?.length) return <span className="text-default-400">–</span>;
    return (
        <div className="flex flex-wrap gap-1">
            {list.map(o => (
                <Tooltip key={o.id} content={o.message ?? `${o.count} results in ${ms(o.elapsed_ms)}`}>
                    <Chip size="sm" variant="flat" color={o.status === "ok" ? "success" : o.status === "error" ? "danger" : "default"}
                          startContent={<Icon width="12" icon={o.status === "ok" ? "mdi:check" : o.status === "error" ? "mdi:close" : "mdi:debug-step-over"}/>}>
                        {o.name}{o.status === "ok" ? ` · ${o.count}` : ""}
                    </Chip>
                </Tooltip>
            ))}
        </div>
    );
}

function SearchHistory() {
    const {can} = useAuth();
    const [purpose, setPurpose] = useState<SearchPurpose | "all">("all");
    const [page, setPage] = useState(1);
    const {data, isLoading, error, isPlaceholderData} = useIndexerSearches(page, PAGE, purpose === "all" ? undefined : purpose);
    const clear = useClearIndexerSearches();
    const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
    return (
        <Card title="Recent searches" aside={
            <div className="flex items-center gap-2">
                <Tabs size="sm" selectedKey={purpose} onSelectionChange={k => { setPurpose(k as SearchPurpose | "all"); setPage(1); }} aria-label="Searched by">
                    <Tab key="all" title="All"/>
                    {(Object.keys(PURPOSE) as SearchPurpose[]).map(p => <Tab key={p} title={PURPOSE[p].label}/>)}
                </Tabs>
                {can("settings.manage") && !!data?.total && (
                    <Tooltip content="Forget every search kept">
                        <Button isIconOnly size="sm" variant="light" aria-label="Clear search history" isLoading={clear.isPending} onPress={() => clear.mutate()}>
                            <Icon icon="mdi:delete-sweep-outline" width="18"/>
                        </Button>
                    </Tooltip>
                )}
            </div>
        }>
            {isLoading ? <div className="flex justify-center py-8"><Spinner/></div>
                : !data ? <Problem text={(error as Error | null)?.message ?? "Couldn't read the searches"}/>
                    : data.records.length === 0 ? (
                        <p className="text-sm text-default-500 py-4">No searches yet. Searches from Playarr, Sonarr and Radarr, and the RSS feed reads, show up here.</p>
                    ) : (
                        <div className={`flex flex-col gap-3 ${isPlaceholderData ? "opacity-60" : ""}`}>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                    <tr className="text-left text-xs text-default-500">
                                        <th className="font-normal py-2 pr-3">When</th>
                                        <th className="font-normal py-2 pr-3">Looked for</th>
                                        <th className="font-normal py-2 pr-3">By</th>
                                        <th className="font-normal py-2 pr-3 text-right">Results</th>
                                        <th className="font-normal py-2 pr-3 text-right">Took</th>
                                        <th className="font-normal py-2">Indexers</th>
                                    </tr>
                                    </thead>
                                    <tbody>
                                    {data.records.map(r => <SearchRow key={r.id} r={r}/>)}
                                    </tbody>
                                </table>
                            </div>
                            {pages > 1 && <Pagination size="sm" className="self-center" total={pages} page={page} onChange={setPage} showControls/>}
                        </div>
                    )}
        </Card>
    );
}

function SearchRow({r}: { r: IndexerSearchRecord }) {
    const p = PURPOSE[r.purpose];
    return (
        <tr className="border-t border-white/5 align-top">
            <td className="py-2 pr-3 whitespace-nowrap text-default-500 tabular-nums">{when(r.at)}</td>
            <td className="py-2 pr-3 min-w-[12rem]">
                <span className="break-words">{r.query}</span>
                {r.kind !== "search" && <Chip size="sm" variant="bordered" className="ml-2 h-5 text-[10px]">{r.kind === "tv" ? "TV" : "Movie"}</Chip>}
            </td>
            <td className="py-2 pr-3 whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5 text-default-600"><Icon icon={p.icon} width="14"/>{p.label}</span>
            </td>
            <td className="py-2 pr-3 text-right tabular-nums">{count(r.results)}</td>
            <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">{ms(r.elapsed_ms)}</td>
            <td className="py-2"><Outcomes list={r.indexers}/></td>
        </tr>
    );
}
