// Indexer statistics on the TV, the phone's IndexerStats
// (apps/mobile/src/server/downloader/IndexerStats.tsx): queries, grabs,
// failures and response times per indexer over 7, 30 or 90 days, queries per
// day, today's use against their limits, and the searches sent to them (by
// Playarr, Sonarr and Radarr, or RSS), which settings.manage can clear after
// a confirm. Needs indexers.search.
import {useState} from "react";
import {Text, View} from "react-native";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {indexerApi, type IndexerSearchRecord, type IndexerStats as Stats, type SearchPurpose} from "@playarr/core";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {
    allDays, count, errorText, formatMs, INDEXER_PERIODS, longDay, outcomeText, SEARCH_PAGE, SEARCH_PURPOSE, shortDay, useCan, useIndexerTotals, when,
} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {DetailsPanel, Empty, Failed, Group, ListRow, Loading, Note, Row, SectionPage, StatusChip, useConfirm} from "../kit";
import {Bar, Columns, FocusCard, Pager, Segments, Tile, Tiles, useShown} from "../status/ui";

function Limit({label, used, limit}: { label: string; used: number; limit: number | null }) {
    const share = limit ? used / limit : 0;
    return (
        <View className="flex-1 gap-1">
            <View className="flex-row justify-between">
                <Text className="text-default-500" style={textStyle("meta")}>{`${label} today`}</Text>
                <Text className="text-foreground" style={textStyle("meta")}>{`${count(used)}${limit ? ` of ${count(limit)}` : ""}`}</Text>
            </View>
            {limit ? <Bar value={Math.min(share * 100, 100)} color={share >= 1 ? colors.danger.DEFAULT : share >= 0.8 ? colors.warning.DEFAULT : colors.primary.DEFAULT}/>
                : <Text className="text-default-500" style={textStyle("meta")}>No daily limit</Text>}
        </View>
    );
}

function IndexerCard({ix, days}: { ix: Stats; days: string[] }) {
    const byDay = new Map(ix.days.map(d => [d.day, d]));
    const values = days.map(d => byDay.get(d)?.queries ?? 0);
    const rate = ix.totals.queries ? Math.round(ix.totals.failures / ix.totals.queries * 100) : 0;
    const status = !ix.enabled ? <StatusChip label="Off"/>
        : ix.disabled_until != null
            ? <StatusChip tone="warning" label={`Paused until ${new Date(ix.disabled_until * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"})}`}/>
            : ix.failures_in_row > 0 ? <StatusChip tone="warning" label="Failing"/> : <StatusChip tone="success" label="Working"/>;
    return (
        <FocusCard label={`${ix.name}: ${count(ix.totals.queries)} queries, ${count(ix.totals.grabs)} grabs`}>
            <View className="flex-row items-center gap-3">
                <Text className="flex-1 text-foreground font-semibold" style={textStyle("body")} numberOfLines={1}>{ix.name}</Text>
                {status}
            </View>
            {ix.last_error && (ix.disabled_until != null || ix.failures_in_row > 0)
                ? <Text style={[textStyle("meta"), {color: colors.warning.DEFAULT}]}>{ix.last_error}</Text> : null}
            <View className="flex-row">
                {[["Queries", count(ix.totals.queries)], ["Grabs", count(ix.totals.grabs)],
                    ["Failed", ix.totals.failures ? `${count(ix.totals.failures)} (${rate}%)` : "0"], ["Response", formatMs(ix.totals.avg_ms)]].map(([l, v]) => (
                    <View key={l} className="flex-1 items-center">
                        <Text className="text-default-500" style={textStyle("meta")}>{l}</Text>
                        <Text className="text-foreground font-semibold" style={textStyle("body")} numberOfLines={1}>{v}</Text>
                    </View>
                ))}
            </View>
            <Columns values={values} labels={days.map(shortDay)}
                     caption={i => `${longDay(days[i])}: ${count(values[i] ?? 0)} ${values[i] === 1 ? "query" : "queries"}`}/>
            <View className="flex-row gap-4">
                <Limit label="API hits" used={ix.queries_today} limit={ix.api_limit}/>
                <Limit label="Grabs" used={ix.grabs_today} limit={ix.grab_limit}/>
            </View>
        </FocusCard>
    );
}

function SearchHistory() {
    const can = useCan();
    const qc = useQueryClient();
    const confirm = useConfirm();
    const panel = useShown<IndexerSearchRecord>();
    const [purpose, setPurpose] = useState<SearchPurpose | "all">("all");
    const [page, setPage] = useState(1);
    const p = purpose === "all" ? undefined : purpose;
    const {data, isLoading, error, refetch, isPlaceholderData} = useQuery({
        queryKey: ["indexers", "searches", page, SEARCH_PAGE, p], queryFn: () => indexerApi.searches(page, SEARCH_PAGE, p),
        refetchInterval: 30_000, placeholderData: keepPreviousData,
    });
    const clear = useMutation({
        mutationFn: indexerApi.clearSearches,
        onSuccess: () => {
            toast.success("Search history cleared");
            void qc.invalidateQueries({queryKey: ["indexers", "searches"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    const pages = Math.max(1, Math.ceil((data?.total ?? 0) / SEARCH_PAGE));
    const r = panel.shown;
    return (
        <>
            <Segments label="Searches by" value={purpose} onChange={k => {
                setPurpose(k);
                setPage(1);
            }} options={[{key: "all" as SearchPurpose | "all", title: "All"}, ...(Object.keys(SEARCH_PURPOSE) as SearchPurpose[]).map(k => ({key: k, title: SEARCH_PURPOSE[k].label}))]}/>
            <Group title="Recent searches">
                {isLoading ? <Loading/> : !data ? <Failed title="Couldn't read the searches" error={error} onRetry={() => void refetch()}/>
                    : !data.records.length ? (
                        <ListRow title="No searches yet" subtitle="Searches from Playarr, Sonarr and Radarr, and the RSS feed reads, show up here." icon="mdi:magnify"/>
                    ) : data.records.map(s => (
                        <ListRow key={s.id} title={s.query || "(no words)"} icon={SEARCH_PURPOSE[s.purpose].icon}
                                 meta={[when(s.at), s.kind !== "search" ? (s.kind === "tv" ? "TV" : "Movie") : null, `${count(s.results)} results`, formatMs(s.elapsed_ms),
                                     isPlaceholderData ? "…" : null]}
                                 status={{label: SEARCH_PURPOSE[s.purpose].label}} onPress={() => panel.open(s)}/>
                    ))}
                {/* Kept (not disabled) once cleared, so the focus that comes back to it from the confirm stays */}
                {can("settings.manage") && data ? (
                    <Row label="Clear the search history" icon="mdi:delete-sweep-outline" danger chevron={false}
                         detail={data.total ? undefined : "Nothing kept"}
                         onPress={() => !clear.isPending && !!data.total && confirm.ask({
                             title: "Clear the search history?", message: "Every search kept is forgotten. The statistics stay.", confirmLabel: "Clear",
                             onConfirm: () => clear.mutate(),
                         })}/>
                ) : null}
            </Group>
            <Pager page={page} pages={pages} onChange={setPage}/>
            <DetailsPanel isOpen={!!r} onClose={panel.close} title={r?.query || "(no words)"}
                          facts={r ? [
                              {label: "When", value: new Date(r.at * 1000).toLocaleString()},
                              {label: "By", value: SEARCH_PURPOSE[r.purpose].label},
                              {label: "Kind", value: r.kind === "tv" ? "TV" : r.kind === "movie" ? "Movie" : "Everything"},
                              {label: "Results", value: count(r.results)},
                              {label: "Took", value: formatMs(r.elapsed_ms)},
                              ...outcomeText(r.indexers) ? [{label: "Indexers", value: outcomeText(r.indexers)!}] : [],
                          ] : []}/>
            {confirm.dialog}
        </>
    );
}

export default function IndexerStats() {
    const [days, setDays] = useState("30");
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["indexers", "stats", Number(days)], queryFn: () => indexerApi.stats(Number(days)), refetchInterval: 60_000, placeholderData: keepPreviousData,
    });
    const totals = useIndexerTotals(data);
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Couldn't read the indexer statistics" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const range = allDays(data.from, data.to);
    return (
        <SectionPage>
            <Segments label="Over" options={INDEXER_PERIODS.map(p => ({key: String(p.days), title: p.label}))} value={days} onChange={setDays}/>
            {data.indexers.length === 0 ? (
                <Empty icon="mdi:database-off-outline" title="No indexers yet" text="Add Newznab indexers in Settings › Indexers to see how they're used."/>
            ) : (
                <>
                    <Tiles>
                        <Tile icon="mdi:magnify" label="Queries" value={count(totals.queries)}/>
                        <Tile icon="mdi:download-outline" label="Grabs" value={count(totals.grabs)}/>
                        <Tile icon="mdi:alert-circle-outline" label="Failures" value={count(totals.failures)}
                              hint={totals.queries ? `${Math.round(totals.failures / totals.queries * 100)}% of queries` : undefined}/>
                        <Tile icon="mdi:timer-outline" label="Response" value={formatMs(totals.avgMs)}/>
                    </Tiles>
                    {data.indexers.map(ix => <IndexerCard key={ix.id} ix={ix} days={range}/>)}
                </>
            )}
            <SearchHistory/>
            <Note>Response times are averages of the answered queries.</Note>
        </SectionPage>
    );
}
