import {Button, Checkbox, Input, Pagination, Select, SelectItem, Spinner, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence, motion} from "framer-motion";
import {useMemo, useState} from "react";
import {useSeasonPass} from "../../hooks/useArr.ts";
import {useSonarrSeries} from "../../hooks/useDiscover.ts";
import type {SonarrSeason, SonarrSeries} from "../../lib/types.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

const PAGE = 40;

/** Sonarr's ways to pick episodes to monitor. */
const MONITOR: [string, string][] = [
    ["all", "All episodes"], ["future", "Future episodes"], ["missing", "Missing episodes"], ["existing", "Existing episodes"],
    ["recent", "Recent episodes"], ["pilot", "Only the pilot"], ["firstSeason", "First season"], ["lastSeason", "Last season"],
    ["monitorSpecials", "Add specials"], ["unmonitorSpecials", "Leave out specials"], ["none", "Nothing"],
];

/** A season as a button: how much of it is there, and whether it's monitored. */
function SeasonButton({season, title, isDisabled, onPress}: { season: SonarrSeason; title: string; isDisabled: boolean; onPress: () => void }) {
    const name = season.seasonNumber === 0 ? "Specials" : `Season ${season.seasonNumber}`;
    const {episodeFileCount: have = 0, totalEpisodeCount: total = 0} = season.statistics ?? {};
    const state = `${name}: ${have} of ${total} episodes, ${season.monitored ? "monitored" : "not monitored"}`;
    return (
        <Tooltip content={state} delay={400}>
            <button type="button" aria-pressed={season.monitored} aria-label={`${title}, ${state}`} disabled={isDisabled} onClick={onPress}
                    className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs transition-colors disabled:opacity-60 ${season.monitored
                        ? "bg-primary/15 text-foreground hover:bg-primary/25" : "bg-white/[0.04] text-default-500 hover:bg-white/10"}`}>
                <Icon icon={season.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} width="14" className={season.monitored ? "text-primary" : ""}/>
                <span className="font-medium">{season.seasonNumber === 0 ? "SP" : `S${String(season.seasonNumber).padStart(2, "0")}`}</span>
                <span className={`tabular-nums ${total > 0 && have >= total ? "text-success" : "text-default-500"}`}>{have}/{total}</span>
            </button>
        </Tooltip>
    );
}

/** Every series with its seasons, to switch monitoring on and off. */
export default function SeasonPass() {
    const {data, isLoading, isError, error} = useSonarrSeries();
    const pass = useSeasonPass();
    const [search, setSearch] = useState("");
    const [onlyMonitored, setOnlyMonitored] = useState(false);
    const [page, setPage] = useState(1);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [monitor, setMonitor] = useState("all");
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (data ?? []).filter(s => (!q || s.title.toLowerCase().includes(q)) && (!onlyMonitored || s.monitored))
            .sort((a, b) => a.title.localeCompare(b.title, undefined, {numeric: true}));
    }, [data, search, onlyMonitored]);

    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (isError || !data) return <Problem text={(error as Error | null)?.message ?? "Sonarr doesn't answer"}/>;
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    const current = Math.min(page, pages);
    const chosen = rows.filter(s => picked.has(s.id));
    const all = rows.length > 0 && chosen.length === rows.length;
    const busy = (s: SonarrSeries) => pass.isPending && !!pass.variables?.series.some(x => x.id === s.id);
    const toggleSeason = (s: SonarrSeries, n: number) => pass.mutate({
        series: [{id: s.id, seasons: s.seasons.map(x => ({seasonNumber: x.seasonNumber, monitored: x.seasonNumber === n ? !x.monitored : x.monitored}))}],
    });
    return (
        <div className="flex flex-col gap-4 pb-20">
            <div className="flex flex-wrap items-center gap-4">
                <Input size="sm" className="w-full sm:w-72" aria-label="Search series" placeholder="Search series" isClearable value={search}
                       startContent={<Icon icon="mdi:magnify" width="18"/>} onValueChange={v => {
                    setSearch(v);
                    setPage(1);
                }}/>
                <Switch size="sm" isSelected={onlyMonitored} onValueChange={v => {
                    setOnlyMonitored(v);
                    setPage(1);
                }}>Monitored only</Switch>
                <Checkbox className="sm:ml-auto" isSelected={all} isIndeterminate={chosen.length > 0 && !all} isDisabled={!rows.length}
                          onValueChange={on => setPicked(new Set(on ? rows.map(s => s.id) : []))}>
                    <span className="text-sm">Select all {rows.length}</span>
                </Checkbox>
            </div>
            {rows.length === 0 ? <EmptyState icon="mdi:television-off" title="No series" body={data.length ? "Nothing matches." : "Sonarr has no series yet."}/> : (
                <ul className="rounded-2xl bg-content1 ring-1 ring-white/[0.07] divide-y divide-white/[0.04]">
                    {rows.slice((current - 1) * PAGE, current * PAGE).map(s => (
                        <li key={s.id} className={`flex flex-col lg:flex-row lg:items-center gap-x-4 gap-y-2 px-4 py-3 ${picked.has(s.id) ? "bg-primary/10" : ""}`}>
                            <div className="flex items-center gap-1 lg:w-80 shrink-0 min-w-0">
                                <Checkbox aria-label={`Select ${s.title}`} isSelected={picked.has(s.id)} onValueChange={() => setPicked(p => {
                                    const next = new Set(p);
                                    if (!next.delete(s.id)) next.add(s.id);
                                    return next;
                                })}/>
                                <Button isIconOnly size="sm" variant="light" aria-pressed={s.monitored} isDisabled={busy(s)}
                                        aria-label={s.monitored ? `Stop monitoring ${s.title}` : `Monitor ${s.title}`}
                                        onPress={() => pass.mutate({series: [{id: s.id, monitored: !s.monitored}]})}>
                                    <Icon icon={s.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} width="20" className={s.monitored ? "text-primary" : "text-default-400"}/>
                                </Button>
                                <p className={`truncate text-sm font-medium ${s.monitored ? "" : "text-default-500"}`} title={s.title}>{s.title}</p>
                            </div>
                            <div className={`flex flex-wrap gap-1.5 min-w-0 ${s.monitored ? "" : "opacity-60"}`}>
                                {[...s.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber).map(x =>
                                    <SeasonButton key={x.seasonNumber} season={x} title={s.title} isDisabled={busy(s)} onPress={() => toggleSeason(s, x.seasonNumber)}/>)}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {pages > 1 && <Pagination className="self-center" showControls page={current} total={pages} onChange={setPage}/>}
            <AnimatePresence>
                {chosen.length > 0 && (
                    <motion.div initial={{y: 40, opacity: 0}} animate={{y: 0, opacity: 1}} exit={{y: 40, opacity: 0}}
                                className="fixed bottom-[calc(1.5rem+var(--music-bar))] inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
                        <div role="toolbar" aria-label="Selection" className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl bg-content2 ring-1 ring-white/10 shadow-2xl pl-5 pr-2 py-2">
                            <span className="text-sm font-medium whitespace-nowrap">{chosen.length} selected: monitor</span>
                            <Select size="sm" aria-label="What to monitor" className="w-48" selectedKeys={[monitor]} onSelectionChange={k => setMonitor(String(Array.from(k)[0] ?? "all"))}>
                                {MONITOR.map(([k, l]) => <SelectItem key={k}>{l}</SelectItem>)}
                            </Select>
                            <Button size="sm" variant="light" onPress={() => setPicked(new Set())}>Clear</Button>
                            <Button size="sm" color="primary" isLoading={pass.isPending}
                                    onPress={() => pass.mutate({series: chosen.map(s => ({id: s.id})), monitor}, {onSuccess: () => setPicked(new Set())})}>Apply</Button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
