// Search every indexer at once, as the web's IndexerSearch
// (apps/web/src/components/usenet/IndexerSearch.tsx): filters by indexer,
// category, quality, language and size, a sort, and sending a result to
// Playarr's downloader, Sonarr or Radarr. The item menu opens it prefilled
// through the route's parameters (./link.ts), IDs first, as on the web.
import {useMemo, useState} from "react";
import {Alert, FlatList, Linking, Pressable, ScrollView, Text, View} from "react-native";
import {useLocalSearchParams} from "expo-router";
import {useMutation, useQuery} from "@tanstack/react-query";
import {
    categoryLabel, type GrabTarget, indexerApi, type IndexerOutcome, parseReleaseName, type SearchKind, type SearchQuery, type SearchResult,
    usenetApi,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, Tabs, toast} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {useCan} from "../../session";
import {ago} from "../ui";
import {errorText, Loading, type Option, OptionsSheet} from "./shared";

const LANGUAGES: [RegExp, string][] = [
    [/\bmulti\b/i, "Multi"], [/\b(german|deutsch)\b/i, "German"], [/\b(french|vff|vfq|truefrench)\b/i, "French"],
    [/\b(spanish|espanol|castellano)\b/i, "Spanish"], [/\b(ita|italian)\b/i, "Italian"], [/\bdutch\b/i, "Dutch"],
    [/\b(nordic|swedish|danish|norwegian|finnish)\b/i, "Nordic"], [/\b(russian|rus)\b/i, "Russian"], [/\b(japanese|jpn)\b/i, "Japanese"],
    [/\b(korean|kor)\b/i, "Korean"], [/\b(hindi)\b/i, "Hindi"], [/\b(polish|pl)\b/i, "Polish"],
];

function languageOf(title: string): string {
    const spaced = title.replace(/[._]+/g, " ");
    return LANGUAGES.find(([re]) => re.test(spaced))?.[1] ?? "English";
}

type Row = SearchResult & { parsed: ReturnType<typeof parseReleaseName>; language: string; quality: string };
type Sort = "age" | "size" | "grabs" | "title";

const SIZES: { key: string; label: string; test: (b: number) => boolean }[] = [
    {key: "any", label: "Any size", test: () => true},
    {key: "s", label: "Under 1 GB", test: b => b < 1e9},
    {key: "m", label: "1 to 5 GB", test: b => b >= 1e9 && b < 5e9},
    {key: "l", label: "5 to 20 GB", test: b => b >= 5e9 && b < 20e9},
    {key: "xl", label: "20 GB and up", test: b => b >= 20e9},
];
const SORTS: Option<Sort>[] = [{key: "age", label: "Newest"}, {key: "size", label: "Largest"}, {key: "grabs", label: "Most grabbed"}, {key: "title", label: "Title"}];

/** Where a result goes by default: TV to Sonarr, movies to Radarr. */
function arrFor(r: SearchResult): GrabTarget | null {
    if (r.categories.some(c => c >= 5000 && c < 6000)) return "sonarr";
    if (r.categories.some(c => c >= 2000 && c < 3000)) return "radarr";
    return null;
}

const TARGET_NAME: Record<GrabTarget, string> = {playarr: "Playarr's downloader", sonarr: "Sonarr", radarr: "Radarr"};

/** A filter as a chip; tapping it opens its choices. */
function FilterChip({label, value, options, onChange}: { label: string; value: string; options: Option[]; onChange: (k: string) => void }) {
    const [open, setOpen] = useState(false);
    const active = value !== options[0]?.key;
    const current = options.find(o => o.key === value)?.label ?? label;
    return (
        <>
            <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${current}`}
                       className={`flex-row items-center gap-1 h-8 px-3 rounded-full border ${active ? "bg-primary/15 border-primary/40" : "border-default-300"}`}>
                <Text className={`text-xs ${active ? "text-primary font-semibold" : "text-foreground"}`}>{active ? current : label}</Text>
                <Icon icon="mdi:chevron-down" size={14} color={active ? colors.primary.DEFAULT : colors.default[500]}/>
            </Pressable>
            <OptionsSheet isOpen={open} title={label} options={options} selected={value} onPick={onChange} onClose={() => setOpen(false)}/>
        </>
    );
}

function Outcomes({list}: { list: IndexerOutcome[] }) {
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5 px-4">
            {list.map(o => (
                <Pressable key={o.id} onPress={() => toast(o.message ?? `${o.name}: ${o.count} results in ${(o.elapsed_ms / 1000).toFixed(1)} s`)}>
                    <Chip color={o.status === "ok" ? "default" : o.status === "error" ? "danger" : "warning"}
                          icon={o.status === "ok" ? "mdi:check" : o.status === "error" ? "mdi:alert-circle-outline" : "mdi:pause-circle-outline"}>
                        {`${o.name}${o.status === "ok" ? ` · ${o.count}` : ""}`}
                    </Chip>
                </Pressable>
            ))}
        </ScrollView>
    );
}

/** Send a result: a button for where it goes by default, and a sheet of the other places. */
function Grab({r, downloader}: { r: SearchResult; downloader: boolean }) {
    const can = useCan();
    const [more, setMore] = useState(false);
    const [sent, setSent] = useState<GrabTarget | null>(null);
    const {data: categories} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000, enabled: downloader});
    const grab = useMutation({
        mutationFn: (b: { target: GrabTarget; category?: string }) => indexerApi.grab({id: r.id, ...b}),
        onSuccess: (res, b) => {
            setSent(b.target);
            toast.success(res.message);
        },
        onError: e => toast.error(`Couldn't send it: ${errorText(e)}`),
    });
    const arr = can("arr.manage");
    const suggested = arrFor(r);
    const primary: GrabTarget | null = downloader ? "playarr" : arr ? suggested : null;
    const defaultCat = suggested === "sonarr" ? "tv" : suggested === "radarr" ? "movies" : undefined;
    const send = (target: GrabTarget, category?: string) => {
        const cat = target === "playarr" ? category ?? (categories?.some(c => c.name === defaultCat) ? defaultCat : undefined) : undefined;
        Alert.alert(`Send to ${TARGET_NAME[target]}?`, `${r.title}${cat ? `\n\nCategory: ${cat}` : ""}`, [
            {text: "Cancel", style: "cancel"},
            {text: "Send", onPress: () => grab.mutate({target, category: cat})},
        ]);
    };
    if (!primary && !arr) return null;
    const label = {playarr: "Download", sonarr: "Sonarr", radarr: "Radarr"};
    const options: Option[] = [
        ...(downloader ? [{name: "", label: "Default category"}, ...(categories ?? []).map(c => ({name: c.name, label: c.name}))]
            .map(c => ({key: `cat:${c.name}`, label: c.label, icon: "mdi:tray-arrow-down", detail: "Playarr's downloader"})) : []),
        ...(arr ? [{key: "sonarr", label: "Sonarr", icon: "mdi:television-classic"}, {key: "radarr", label: "Radarr", icon: "mdi:movie-open-outline"}] : []),
    ];
    return (
        <View className="flex-row gap-1">
            <Button size="sm" variant="flat" color="primary" icon={sent ? "mdi:check" : "mdi:download"} isLoading={grab.isPending} isDisabled={!primary}
                    accessibilityLabel={`${sent ? "Sent" : primary ? label[primary] : "Send"}: ${r.title}`}
                    onPress={() => primary && send(primary)}>{sent ? "Sent" : primary ? label[primary] : "Send"}</Button>
            <Button size="sm" variant="flat" color="primary" icon="mdi:chevron-down" accessibilityLabel="More places to send it" onPress={() => setMore(true)}/>
            <OptionsSheet isOpen={more} title="Send to" options={options} onClose={() => setMore(false)}
                          onPick={k => setTimeout(() => k.startsWith("cat:") ? send("playarr", k.slice(4)) : send(k as GrabTarget), 300)}/>
        </View>
    );
}

function ResultRow({r, canGrab, downloader}: { r: Row; canGrab: boolean; downloader: boolean }) {
    const tags = [r.parsed.episode ?? r.parsed.year, r.parsed.quality, r.parsed.source, r.language !== "English" ? r.language : null, r.parsed.group].filter(Boolean);
    return (
        <View className="px-4 py-3 gap-1.5 border-t border-divider">
            <View className="flex-row items-start gap-3">
                <View className="flex-1 gap-0.5">
                    <View className="flex-row items-center gap-1.5">
                        <Text className="text-foreground text-sm font-semibold shrink" numberOfLines={2}>{r.parsed.title}</Text>
                        {r.password ? <Icon icon="mdi:lock-outline" size={14} color={colors.warning.DEFAULT}/> : null}
                    </View>
                    {tags.length ? <Text className="text-default-600 text-xs font-medium">{tags.join(" · ")}</Text> : null}
                    <Text className="text-default-400 text-[11px]" numberOfLines={2}>{r.title}</Text>
                </View>
                <Text className="text-foreground text-sm font-semibold">{formatBytes(r.size)}</Text>
            </View>
            <View className="flex-row items-center gap-2">
                <Text className="flex-1 text-default-500 text-xs" numberOfLines={2}>
                    <Text className="text-default-600 font-medium">{r.indexer}{r.also_on.length ? ` +${r.also_on.length}` : ""}</Text>
                    {[r.categories[0] != null ? categoryLabel(r.categories[0]) : null, r.published ? ago(r.published) : null,
                        r.grabs != null ? `${r.grabs} grabs` : null, r.files != null ? `${r.files} ${r.files === 1 ? "file" : "files"}` : null]
                        .filter(Boolean).map(s => ` · ${s}`).join("")}
                </Text>
                {r.info_url ? <Button size="sm" variant="light" pill icon="mdi:open-in-new" accessibilityLabel="Details on the indexer"
                                      onPress={() => void Linking.openURL(r.info_url!)}/> : null}
                {canGrab ? <Grab r={r} downloader={downloader}/> : null}
            </View>
        </View>
    );
}

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const num = (v: string | string[] | undefined) => (str(v) ? Number(str(v)) : undefined);

export function IndexerSearch() {
    const can = useCan();
    const params = useLocalSearchParams<Record<string, string>>();
    const fromParams = (): SearchQuery | null => {
        const q: SearchQuery = {
            q: str(params.q), kind: str(params.kind) as SearchKind | undefined, imdbid: str(params.imdbid),
            tvdbid: num(params.tvdbid), tmdbid: num(params.tmdbid), season: num(params.season), ep: num(params.ep),
        };
        return q.q || q.imdbid || q.tvdbid || q.tmdbid ? q : null;
    };
    const [query, setQuery] = useState<SearchQuery | null>(fromParams);
    const [text, setText] = useState(str(params.q) ?? "");
    const [kind, setKind] = useState<SearchKind>((str(params.kind) as SearchKind) || "search");
    // A link that lands on this screen while it is open (a deep link, the item
    // menu) brings new parameters: search for them, as the web follows its URL.
    const paramKey = ["q", "kind", "imdbid", "tvdbid", "tmdbid", "season", "ep"].map(k => str(params[k]) ?? "").join("|");
    const [seenKey, setSeenKey] = useState(paramKey);
    if (seenKey !== paramKey) {
        setSeenKey(paramKey);
        const next = fromParams();
        if (next) {
            setQuery(next);
            setText(next.q ?? "");
            setKind(next.kind || "search");
        }
    }
    const {data, isFetching, error, refetch} = useQuery({
        queryKey: ["indexers", "search", query], queryFn: () => indexerApi.search(query!), enabled: !!query,
        staleTime: 5 * 60_000, gcTime: 10 * 60_000, refetchOnWindowFocus: false, retry: false,
    });
    const {data: status} = useQuery({queryKey: ["indexers", "status"], queryFn: indexerApi.status, refetchInterval: 30_000});
    const {data: queue} = useQuery({queryKey: ["usenet", "queue"], queryFn: usenetApi.queue, refetchInterval: 1000, enabled: can("activity.view")});
    const canGrab = can("downloads.manage");

    const [indexer, setIndexer] = useState("all");
    const [quality, setQuality] = useState("any");
    const [language, setLanguage] = useState("any");
    const [size, setSize] = useState("any");
    const [category, setCategory] = useState("any");
    const [sort, setSort] = useState<Sort>("age");

    const rows: Row[] = useMemo(() => (data?.results ?? []).map(r => {
        const parsed = parseReleaseName(r.title);
        return {...r, parsed, language: languageOf(r.title), quality: parsed.quality ?? "Other"};
    }), [data]);
    const facets = useMemo(() => ({
        indexers: [...new Set(rows.map(r => r.indexer))],
        qualities: [...new Set(rows.map(r => r.quality))],
        languages: [...new Set(rows.map(r => r.language))].sort(),
        categories: [...new Set(rows.flatMap(r => r.categories.map(c => Math.floor(c / 1000) * 1000)))],
    }), [rows]);
    const shown = useMemo(() => {
        const sizeTest = SIZES.find(s => s.key === size)!.test;
        const list = rows.filter(r =>
            (indexer === "all" || r.indexer === indexer || r.also_on.includes(indexer))
            && (quality === "any" || r.quality === quality)
            && (language === "any" || r.language === language)
            && (category === "any" || r.categories.some(c => Math.floor(c / 1000) * 1000 === Number(category)))
            && sizeTest(r.size));
        const by: Record<Sort, (a: Row, b: Row) => number> = {
            age: (a, b) => (b.published ?? 0) - (a.published ?? 0),
            size: (a, b) => b.size - a.size,
            grabs: (a, b) => (b.grabs ?? -1) - (a.grabs ?? -1),
            title: (a, b) => a.title.localeCompare(b.title),
        };
        return [...list].sort(by[sort]);
    }, [rows, indexer, quality, language, category, size, sort]);

    const submit = () => {
        if (!text.trim()) return;
        setQuery({q: text.trim(), ...(kind !== "search" ? {kind} : {})});
    };
    const idSearch = query && (query.imdbid || query.tvdbid || query.tmdbid);
    const noIndexers = status && status.filter(s => s.enabled).length === 0;
    const downloader = !!queue?.enabled;

    const header = (
        <View className="gap-3 pt-2 pb-3">
            <View className="px-4 gap-2">
                <Input placeholder="Search for a release" value={text} onChangeText={setText} returnKeyType="search" onSubmitEditing={submit}
                       autoCorrect={false} accessibilityLabel="Search"/>
                <View className="flex-row items-center gap-2">
                    <View className="flex-1">
                        <Tabs tabs={[{key: "search", title: "All"}, {key: "tv", title: "TV"}, {key: "movie", title: "Movies"}]} selected={kind}
                              onChange={k => setKind(k as SearchKind)}/>
                    </View>
                    <Button color="primary" icon="mdi:magnify" isDisabled={!text.trim()} onPress={submit}>Search</Button>
                </View>
            </View>
            {idSearch ? (
                <View className="px-4 gap-1.5">
                    <View className="flex-row flex-wrap gap-1.5">
                        {query?.imdbid ? <Chip icon="mdi:identifier">{`IMDb ${query.imdbid}`}</Chip> : null}
                        {query?.tvdbid ? <Chip icon="mdi:identifier">{`TVDB ${query.tvdbid}`}</Chip> : null}
                        {query?.tmdbid ? <Chip icon="mdi:identifier">{`TMDb ${query.tmdbid}`}</Chip> : null}
                        {query?.season != null ? <Chip>{`Season ${query.season}${query.ep != null ? `, episode ${query.ep}` : ""}`}</Chip> : null}
                    </View>
                    <Text className="text-default-500 text-xs">Searching by ID. Indexers without ID search fall back to the title.</Text>
                </View>
            ) : null}
            {!isFetching && data ? (
                <>
                    <Outcomes list={data.indexers}/>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-4">
                        <FilterChip label="Indexer" value={indexer} onChange={setIndexer}
                                    options={[{key: "all", label: "All indexers"}, ...facets.indexers.map(i => ({key: i, label: i}))]}/>
                        <FilterChip label="Category" value={category} onChange={setCategory}
                                    options={[{key: "any", label: "Any category"}, ...facets.categories.map(c => ({key: String(c), label: categoryLabel(c)}))]}/>
                        <FilterChip label="Quality" value={quality} onChange={setQuality}
                                    options={[{key: "any", label: "Any quality"}, ...facets.qualities.map(q => ({key: q, label: q}))]}/>
                        <FilterChip label="Language" value={language} onChange={setLanguage}
                                    options={[{key: "any", label: "Any language"}, ...facets.languages.map(l => ({key: l, label: l}))]}/>
                        <FilterChip label="Size" value={size} onChange={setSize} options={SIZES}/>
                        <FilterChip label="Sort" value={sort} onChange={k => setSort(k as Sort)} options={SORTS}/>
                    </ScrollView>
                    <Text className="text-default-500 text-xs px-4">{`${shown.length} of ${rows.length}`}</Text>
                </>
            ) : null}
        </View>
    );

    const empty = noIndexers ? <Empty title="No indexers yet" text="Add a Newznab indexer in Settings › Indexers to search here."/>
        : isFetching ? <View className="items-center gap-2 py-12"><Loading/><Text className="text-default-500 text-sm">Asking every indexer…</Text></View>
            : error ? <Empty title="The search failed" text={errorText(error)}/>
                : data ? <Empty title="No results" text="Try fewer words, another kind of search, or clear the filters."/>
                    : <Empty title="Search your indexers" text="Every indexer is searched at once. Results can go to Playarr's downloader, Sonarr or Radarr."/>;

    return (
        <FlatList data={isFetching ? [] : shown} keyExtractor={r => r.id} ListHeaderComponent={header} ListEmptyComponent={empty}
                  keyboardShouldPersistTaps="handled" contentContainerClassName="pb-12" initialNumToRender={12} windowSize={7}
                  onRefresh={query ? () => void refetch() : undefined} refreshing={false}
                  renderItem={({item}) => <ResultRow r={item} canGrab={canGrab} downloader={downloader}/>}/>
    );
}
