// How the indexers are used, as the web's IndexerStatsPage
// (apps/web/src/components/usenet/IndexerStatsPage.tsx): queries, grabs,
// failures and response times per indexer, today's use against their limits,
// and the searches sent to them.
import {useMemo, useState} from "react";
import {Alert, Pressable, Text, View} from "react-native";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {indexerApi, type IndexerOutcome, type IndexerSearchRecord, type IndexerStats as Stats, type SearchPurpose} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Tabs, toast} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {count, errorText, useCan, when} from "@playarr/app-native";
import {Bar, Divided, Line, Section} from "../ui";
import {Loading, Screen, Tile, Tiles} from "./shared";

const PERIODS = [{days: 7, label: "7 days"}, {days: 30, label: "30 days"}, {days: 90, label: "90 days"}];
const PURPOSE: Record<SearchPurpose, { label: string; icon: string }> = {
    interactive: {label: "Playarr", icon: "mdi:magnify"},
    automatic: {label: "Sonarr & Radarr", icon: "mdi:robot-outline"},
    rss: {label: "RSS", icon: "mdi:rss"},
};
const PAGE = 25;

const ms = (n: number | null | undefined) => n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`;
const dayLabel = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {weekday: "short", month: "short", day: "numeric"});
const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {month: "short", day: "numeric"});

/** Every day from `from` to `to` (UTC dates), so days without use show as zero. */
function allDays(from: string, to: string): string[] {
    const out: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
        out.push(d.toISOString().slice(0, 10));
    }
    return out;
}

/** Queries per day as bars; touching one shows its day. */
function Bars({values, days}: { values: number[]; days: string[] }) {
    const [at, setAt] = useState<number | null>(null);
    const top = Math.max(1, ...values);
    const shown = at ?? days.length - 1;
    return (
        <View className="gap-1.5">
            <Text className="text-default-500 text-xs">
                {`${dayLabel(days[shown])}: `}<Text className="text-foreground font-semibold">{`${count(values[shown] ?? 0)} ${values[shown] === 1 ? "query" : "queries"}`}</Text>
            </Text>
            <View className="flex-row items-end h-24 gap-px">
                {values.map((v, i) => (
                    <Pressable key={days[i]} className="flex-1 h-full justify-end" onPressIn={() => setAt(i)}>
                        <View className="rounded-t-sm" style={{height: `${v / top * 100}%`, minHeight: v ? 2 : 0, backgroundColor: colors.primary.DEFAULT,
                            opacity: at == null || at === i ? 1 : 0.45}}/>
                    </Pressable>
                ))}
            </View>
            <View className="flex-row justify-between">
                <Text className="text-default-500 text-[11px]">{shortDay(days[0])}</Text>
                <Text className="text-default-500 text-[11px]">{shortDay(days[days.length - 1])}</Text>
            </View>
        </View>
    );
}

function Limit({label, used, limit}: { label: string; used: number; limit: number | null }) {
    const share = limit ? used / limit : 0;
    return (
        <View className="flex-1 gap-1">
            <View className="flex-row justify-between">
                <Text className="text-default-500 text-xs">{`${label} today`}</Text>
                <Text className="text-foreground text-xs">{`${count(used)}${limit ? ` of ${count(limit)}` : ""}`}</Text>
            </View>
            {limit ? <Bar value={Math.min(share * 100, 100)} color={share >= 1 ? colors.danger.DEFAULT : share >= 0.8 ? colors.warning.DEFAULT : colors.primary.DEFAULT}/>
                : <Text className="text-default-400 text-[11px]">No daily limit</Text>}
        </View>
    );
}

function IndexerCard({ix, days}: { ix: Stats; days: string[] }) {
    const byDay = new Map(ix.days.map(d => [d.day, d]));
    const values = days.map(d => byDay.get(d)?.queries ?? 0);
    const rate = ix.totals.queries ? Math.round(ix.totals.failures / ix.totals.queries * 100) : 0;
    const status = !ix.enabled ? <Chip>Off</Chip>
        : ix.disabled_until != null
            ? <Chip color="warning" icon="mdi:pause-circle-outline">
                {`Paused until ${new Date(ix.disabled_until * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"})}`}
            </Chip>
            : ix.failures_in_row > 0 ? <Chip color="warning" icon="mdi:alert-outline">Failing</Chip>
                : <Chip color="success" icon="mdi:check-circle-outline">Working</Chip>;
    return (
        <Section title={ix.name} right={status}>
            <View className="p-4 gap-4">
                {ix.last_error && (ix.disabled_until != null || ix.failures_in_row > 0) ? <Text className="text-warning text-xs">{ix.last_error}</Text> : null}
                <View className="flex-row">
                    {[["Queries", count(ix.totals.queries)], ["Grabs", count(ix.totals.grabs)],
                        ["Failed", ix.totals.failures ? `${count(ix.totals.failures)} (${rate}%)` : "0"], ["Response", ms(ix.totals.avg_ms)]].map(([l, v]) => (
                        <View key={l} className="flex-1 items-center">
                            <Text className="text-default-500 text-[11px]">{l}</Text>
                            <Text className="text-foreground text-sm font-semibold" numberOfLines={1}>{v}</Text>
                        </View>
                    ))}
                </View>
                <Bars values={values} days={days}/>
                <View className="flex-row gap-4">
                    <Limit label="API hits" used={ix.queries_today} limit={ix.api_limit}/>
                    <Limit label="Grabs" used={ix.grabs_today} limit={ix.grab_limit}/>
                </View>
            </View>
        </Section>
    );
}

function outcomeText(list: IndexerOutcome[] | null): string | null {
    if (!list?.length) return null;
    return list.map(o => `${o.status === "ok" ? "✓" : o.status === "error" ? "✕" : "–"} ${o.name}${o.status === "ok" ? ` ${o.count}` : ""}`).join("  ");
}

function SearchRow({r}: { r: IndexerSearchRecord }) {
    const p = PURPOSE[r.purpose];
    return (
        <Line title={r.query || "(no words)"}
              detail={[when(r.at), r.kind !== "search" ? (r.kind === "tv" ? "TV" : "Movie") : null, `${count(r.results)} results`, ms(r.elapsed_ms)]
                  .filter(Boolean).join(" · ") + (outcomeText(r.indexers) ? `\n${outcomeText(r.indexers)}` : "")}
              right={<View className="flex-row items-center gap-1"><Icon icon={p.icon} size={14} color={colors.default[500]}/>
                  <Text className="text-default-500 text-xs">{p.label}</Text></View>}/>
    );
}

function SearchHistory() {
    const can = useCan();
    const qc = useQueryClient();
    const [purpose, setPurpose] = useState<SearchPurpose | "all">("all");
    const [page, setPage] = useState(1);
    const p = purpose === "all" ? undefined : purpose;
    const {data, isLoading, error, isPlaceholderData} = useQuery({
        queryKey: ["indexers", "searches", page, PAGE, p], queryFn: () => indexerApi.searches(page, PAGE, p),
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
    const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
    return (
        <View className="gap-2">
            <View className="px-3">
                <Tabs tabs={[{key: "all", title: "All"}, ...(Object.keys(PURPOSE) as SearchPurpose[]).map(k => ({key: k, title: PURPOSE[k].label}))]}
                      selected={purpose} onChange={k => {
                    setPurpose(k as SearchPurpose | "all");
                    setPage(1);
                }}/>
            </View>
            <Section title="Recent searches" right={can("settings.manage") && !!data?.total ? (
                <Button size="sm" variant="light" icon="mdi:delete-sweep-outline" isLoading={clear.isPending} onPress={() => Alert.alert(
                    "Clear the search history?", "Every search kept is forgotten. The statistics stay.",
                    [{text: "Cancel", style: "cancel"}, {text: "Clear", style: "destructive", onPress: () => clear.mutate()}])}>Clear</Button>
            ) : undefined}>
                {isLoading ? <Loading/> : !data ? <Line title="Couldn't read the searches" detail={errorText(error)}/>
                    : !data.records.length ? <Line title="No searches yet" detail="Searches from Playarr, Sonarr and Radarr, and the RSS feed reads, show up here."/>
                        : <View style={{opacity: isPlaceholderData ? 0.6 : 1}}><Divided>{data.records.map(r => <SearchRow key={r.id} r={r}/>)}</Divided></View>}
            </Section>
            {pages > 1 ? (
                <View className="flex-row items-center justify-center gap-3">
                    <Button size="sm" variant="flat" pill icon="mdi:chevron-left" accessibilityLabel="Newer" isDisabled={page <= 1} onPress={() => setPage(page - 1)}/>
                    <Text className="text-default-500 text-xs">{`Page ${page} of ${pages}`}</Text>
                    <Button size="sm" variant="flat" pill icon="mdi:chevron-right" accessibilityLabel="Older" isDisabled={page >= pages} onPress={() => setPage(page + 1)}/>
                </View>
            ) : null}
        </View>
    );
}

export function IndexerStats() {
    const [days, setDays] = useState(30);
    const {data, isLoading, error, refetch, isRefetching} = useQuery({
        queryKey: ["indexers", "stats", days], queryFn: () => indexerApi.stats(days), refetchInterval: 60_000, placeholderData: keepPreviousData,
    });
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
    if (isLoading) return <Loading/>;
    if (!data) return <Empty title="Couldn't read the indexer statistics" text={errorText(error)}/>;
    const range = allDays(data.from, data.to);
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <View className="px-3">
                <Tabs tabs={PERIODS.map(p => ({key: String(p.days), title: p.label}))} selected={String(days)} onChange={k => setDays(Number(k))}/>
            </View>
            {data.indexers.length === 0 ? <Empty title="No indexers yet" text="Add Newznab indexers in Settings › Indexers to see how they're used."/> : (
                <>
                    <Tiles>
                        <Tile icon="mdi:magnify" label="Queries" value={count(totals.queries)}/>
                        <Tile icon="mdi:download-outline" label="Grabs" value={count(totals.grabs)}/>
                        <Tile icon="mdi:alert-circle-outline" label="Failures" value={count(totals.failures)}
                              hint={totals.queries ? `${Math.round(totals.failures / totals.queries * 100)}% of queries` : undefined}/>
                        <Tile icon="mdi:timer-outline" label="Average response" value={ms(totals.answered ? Math.round(totals.ms / totals.answered) : null)}/>
                    </Tiles>
                    {data.indexers.map(ix => <IndexerCard key={ix.id} ix={ix} days={range}/>)}
                </>
            )}
            <SearchHistory/>
        </Screen>
    );
}
