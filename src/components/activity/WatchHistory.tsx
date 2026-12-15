import {Button, Select, SelectItem, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMemo, useState} from "react";
import {Link} from "react-router-dom";
import {usePlexAccounts, useWatchHistory, useWatchStats} from "../../hooks/useArr.ts";
import {useLibraries} from "../../hooks/usePlex.ts";
import type {WatchHistoryEntry, WatchHistoryFilters} from "../../lib/types.ts";
import {plexImage} from "../../lib/utils.ts";
import {SERIES} from "./ServerStats.tsx";
import {DayBars, PERIODS} from "./WatchStats.tsx";

const ALL = "all";

const KIND_ICON: Record<string, string> = {
    movie: "mdi:movie-open-outline",
    episode: "mdi:television-classic",
    track: "mdi:music-note",
};

/** "Today", "Yesterday" or a date, for the group headings. */
function dayHeading(at: number): string {
    const d = new Date(at * 1000);
    const today = new Date();
    const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(today) - start(d)) / 86_400_000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return d.toLocaleDateString(undefined, {weekday: "long", month: "long", day: "numeric",
        year: d.getFullYear() === today.getFullYear() ? undefined : "numeric"});
}

function Row({e}: { e: WatchHistoryEntry }) {
    const grouped = e.group_title !== e.title;
    const body = (
        <>
            <span className="w-10 h-14 rounded-md overflow-hidden bg-content2 shrink-0 flex items-center justify-center text-default-400">
                {e.thumb
                    ? <img src={plexImage(e.thumb, 80, 120)} alt="" loading="lazy" className="w-full h-full object-cover"/>
                    : <Icon icon={KIND_ICON[e.kind] ?? "mdi:play"} width="18"/>}
            </span>
            <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium truncate">{e.group_title}</span>
                <span className="block text-xs text-default-500 truncate">
                    {[e.subtitle, grouped ? e.title : null].filter(Boolean).join(" · ") || " "}
                </span>
            </span>
            <span className="hidden sm:flex w-40 min-w-0 items-center gap-2 text-sm">
                <Icon icon="mdi:account-circle-outline" width="18" className="text-default-400 shrink-0"/>
                <span className="truncate">{e.user}</span>
            </span>
            <span className="hidden md:block w-44 min-w-0 text-xs text-default-500">
                <span className="block truncate text-default-600">{e.device ?? "Unknown device"}</span>
                {e.platform && <span className="block truncate">{e.platform}</span>}
            </span>
            <time dateTime={new Date(e.viewed_at * 1000).toISOString()} className="w-16 text-right text-xs text-default-500 tabular-nums shrink-0">
                {new Date(e.viewed_at * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"})}
            </time>
        </>
    );
    const cls = "flex items-center gap-3 px-3 py-2";
    return (
        <li>
            {e.rating_key
                ? <Link to={`/detail/${e.rating_key}`} className={`${cls} hover:bg-white/5 transition-colors`}>{body}</Link>
                : <div className={cls}>{body}</div>}
        </li>
    );
}

/**
 * The Watch history section: every play on the Plex server, newest first,
 * filtered by viewer, library and period, with plays per day above it.
 */
export default function WatchHistory() {
    const [account, setAccount] = useState(ALL);
    const [library, setLibrary] = useState(ALL);
    const [days, setDays] = useState<number | null>(30);
    const filters: WatchHistoryFilters = useMemo(() => ({
        account: account === ALL ? undefined : Number(account),
        library: library === ALL ? undefined : library,
        days: days ?? undefined,
    }), [account, library, days]);

    const {data: accounts = []} = usePlexAccounts();
    const {data: libraries = []} = useLibraries();
    const history = useWatchHistory(filters);
    const stats = useWatchStats(filters, days != null);
    const entries = history.data?.pages.flatMap(p => p.items) ?? [];
    const total = history.data?.pages[0]?.total ?? 0;

    const groups = useMemo(() => {
        const out: { heading: string; items: WatchHistoryEntry[] }[] = [];
        for (const e of entries) {
            const heading = dayHeading(e.viewed_at);
            if (out[out.length - 1]?.heading !== heading) out.push({heading, items: []});
            out[out.length - 1].items.push(e);
        }
        return out;
    }, [entries]);

    return (
        <div className={`flex flex-col gap-3 ${SERIES}`}>
            <div className="flex flex-wrap items-center gap-2">
                <Select aria-label="Viewer" size="sm" className="w-48" selectedKeys={[account]} disallowEmptySelection
                        startContent={<Icon icon="mdi:account-outline" width="16"/>}
                        onSelectionChange={k => setAccount(String(Array.from(k)[0] ?? ALL))}
                        items={[{id: ALL, name: "All viewers"}, ...accounts.map(a => ({id: String(a.id), name: a.name}))]}>
                    {a => <SelectItem key={a.id}>{a.name}</SelectItem>}
                </Select>
                <Select aria-label="Library" size="sm" className="w-48" selectedKeys={[library]} disallowEmptySelection
                        startContent={<Icon icon="mdi:bookshelf" width="16"/>}
                        onSelectionChange={k => setLibrary(String(Array.from(k)[0] ?? ALL))}
                        items={[{key: ALL, title: "All libraries"}, ...libraries.map(l => ({key: l.key, title: l.title}))]}>
                    {l => <SelectItem key={l.key}>{l.title}</SelectItem>}
                </Select>
                <div className="flex-1"/>
                <Tabs aria-label="Period" size="sm" radius="full" selectedKey={days == null ? ALL : String(days)}
                      onSelectionChange={k => setDays(k === ALL ? null : Number(k))}>
                    {[...PERIODS.map(p => <Tab key={String(p.days)} title={p.label}/>), <Tab key={ALL} title="All time"/>]}
                </Tabs>
            </div>

            {days != null && stats.data && stats.data.plays > 0 && (
                <section className="rounded-large bg-content1/60 ring-1 ring-white/5 px-4 pt-3 pb-1">
                    <p className="text-xs text-default-500 mb-1">
                        <span className="text-foreground font-semibold tabular-nums">{stats.data.plays.toLocaleString()}</span> plays
                        by {stats.data.users} {stats.data.users === 1 ? "viewer" : "viewers"}
                    </p>
                    <DayBars days={stats.data.by_day} height={96}/>
                </section>
            )}

            <section className="rounded-large bg-content1/60 ring-1 ring-white/5 overflow-hidden">
                <div className="hidden sm:flex items-center gap-3 px-3 py-2 text-xs text-default-500 border-b border-white/5">
                    <span className="w-10 shrink-0"/>
                    <span className="flex-1">Title</span>
                    <span className="w-40">Viewer</span>
                    <span className="hidden md:block w-44">Device</span>
                    <span className="w-16 text-right">Time</span>
                </div>
                {history.isLoading ? (
                    <div className="flex justify-center py-12"><Spinner/></div>
                ) : history.isError ? (
                    <p className="text-sm text-default-500 py-10 text-center">
                        Plex didn't return its watch history{history.error instanceof Error ? `: ${history.error.message}` : "."}
                    </p>
                ) : entries.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 py-12 text-default-500">
                        <Icon icon="mdi:history" width="32"/>
                        <p className="text-sm">Nothing was watched {days != null ? "in this period" : "yet"}.</p>
                    </div>
                ) : (
                    groups.map(g => (
                        <div key={g.heading}>
                            <h3 className="sticky top-0 z-[1] px-3 py-1.5 text-xs font-semibold text-default-500 bg-content1/95 backdrop-blur border-b border-white/5">
                                {g.heading}
                            </h3>
                            <ul className="divide-y divide-white/5">
                                {g.items.map(e => <Row key={e.id} e={e}/>)}
                            </ul>
                        </div>
                    ))
                )}
            </section>
            {entries.length > 0 && (
                <div className="flex items-center justify-between text-xs text-default-500">
                    <span className="tabular-nums">{entries.length.toLocaleString()} of {total.toLocaleString()}</span>
                    {history.hasNextPage && (
                        <Button size="sm" variant="flat" isLoading={history.isFetchingNextPage} onPress={() => history.fetchNextPage()}>
                            Show more
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}
