// Indexer search on the TV, the phone's IndexerSearch
// (apps/mobile/src/server/downloader/IndexerSearch.tsx) and so the web's:
// search every indexer at once (typed with the on-screen keyboard), filter by
// indexer, category, quality, language and size, sort, and send a result to
// Playarr's downloader, Sonarr or Radarr, which asks first. The item menu's
// "Search indexers" opens it for a title through /server's parameters
// (indexerSearchParams), IDs first, as on the web. Needs indexers.search;
// sending needs downloads.manage, and Sonarr or Radarr arr.manage.
import {useState} from "react";
import {useLocalSearchParams} from "expo-router";
import {useMutation, useQuery} from "@tanstack/react-query";
import {categoryLabel, type GrabTarget, indexerApi, type SearchKind, type SearchQuery, usenetApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {
    ago, arrFor, defaultGrabCategory, errorText, formatBytes, GRAB_TARGET_NAME, indexerParamsKey, indexerQueryFromParams, type IndexerResultRow,
    NO_RESULT_FILTERS, RESULT_SIZES, RESULT_SORTS, type ResultFilters, useCan, useIndexerResults,
} from "@playarr/app-native";
import {
    ChoicePanel, ChoiceRow, type ConfirmOptions, DetailsPanel, Empty, Failed, Group, ListRow, Loading, Note, type PanelAction, Row, SectionPage, TextDialog,
    useConfirm,
} from "../kit";
import {afterPanel, LinkQrDialog, LongPanel, PanelLine, useShown} from "../status/ui";

const KINDS: { value: SearchKind; label: string }[] = [{value: "search", label: "Everything"}, {value: "tv", label: "TV"}, {value: "movie", label: "Movies"}];

/** A result's details and where it can be sent; each send asks first. */
function ResultPanel({r, downloader, onClose, ask, onLink}: {
    r: IndexerResultRow | null; downloader: boolean; onClose: () => void; ask: (o: ConfirmOptions) => void; onLink: (url: string) => void;
}) {
    const can = useCan();
    const [picking, setPicking] = useState<IndexerResultRow | null>(null);
    const [sent, setSent] = useState<Record<string, GrabTarget>>({});
    const {data: categories} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000, enabled: downloader});
    const grab = useMutation({
        mutationFn: (b: { r: IndexerResultRow; target: GrabTarget; category?: string }) => indexerApi.grab({id: b.r.id, target: b.target, category: b.category}),
        onSuccess: (res, b) => {
            setSent(s => ({...s, [b.r.id]: b.target}));
            toast.success(res.message);
        },
        onError: e => toast.error(`Couldn't send it: ${errorText(e)}`),
    });
    const send = (x: IndexerResultRow, target: GrabTarget, category?: string) => {
        const cat = target === "playarr" ? category ?? defaultGrabCategory(x, categories) : undefined;
        onClose();
        afterPanel(() => ask({
            title: `Send to ${GRAB_TARGET_NAME[target]}?`, message: `${x.title}${cat ? `\n\nCategory: ${cat}` : ""}`, confirmLabel: "Send", danger: false,
            onConfirm: () => grab.mutate({r: x, target, category: cat}),
        }));
    };
    const canGrab = can("downloads.manage");
    const arr = can("arr.manage");
    const suggested = r ? arrFor(r) : null;
    const wasSent = r ? sent[r.id] : undefined;
    const actions: PanelAction[] = r && canGrab ? [
        ...downloader ? [
            {label: "Download", icon: "mdi:download", detail: wasSent === "playarr" ? "Sent" : `With Playarr's downloader${defaultGrabCategory(r, categories) ? `, to ${defaultGrabCategory(r, categories)}` : ""}`,
                onPress: () => send(r, "playarr")},
            {label: "Download to a category…", icon: "mdi:tray-arrow-down", onPress: () => {
                onClose();
                afterPanel(() => setPicking(r));
            }},
        ] : [],
        ...arr ? (["sonarr", "radarr"] as const).map(t => ({
            label: `Send to ${GRAB_TARGET_NAME[t]}`, icon: t === "sonarr" ? "mdi:television-classic" : "mdi:movie-open-outline",
            detail: wasSent === t ? "Sent" : suggested === t ? "Where it belongs" : undefined, onPress: () => send(r, t),
        })) : [],
    ] : [];
    const tags = r ? [r.parsed.episode ?? r.parsed.year, r.parsed.quality, r.parsed.source, r.language !== "English" ? r.language : null, r.parsed.group].filter(Boolean).join(" · ") : "";
    return (
        <>
            <LongPanel isOpen={!!r} onClose={onClose} title={r?.parsed.title ?? ""}
                       facts={r ? [
                           ...tags ? [{label: "Release", value: tags}] : [],
                           {label: "Size", value: formatBytes(r.size)},
                           {label: "Indexer", value: r.also_on.length ? `${r.indexer}, also on ${r.also_on.join(", ")}` : r.indexer},
                           ...r.categories[0] != null ? [{label: "Category", value: categoryLabel(r.categories[0])}] : [],
                           ...r.published ? [{label: "Posted", value: ago(r.published)}] : [],
                           ...r.grabs != null ? [{label: "Grabs", value: String(r.grabs)}] : [],
                           ...r.files != null ? [{label: "Files", value: String(r.files)}] : [],
                           ...r.password ? [{label: "Password", value: "Needs an archive password"}] : [],
                       ] : []}
                       actions={[...actions, ...r?.info_url ? [{
                           label: "Details on the indexer", icon: "mdi:qrcode", detail: "A QR code for your phone",
                           onPress: () => {
                               const url = r.info_url!;
                               onClose();
                               afterPanel(() => onLink(url));
                           },
                       }] : []]}>
                {r ? <PanelLine title="Name" detail={r.title}/> : null}
                {r && !canGrab ? <PanelLine title="Sending results to a downloader needs permission to manage downloads." icon="mdi:lock-outline"/> : null}
            </LongPanel>
            {picking ? (
                <ChoicePanel isOpen title="Download to" value={null as string | null} onClose={() => setPicking(null)}
                             options={[{value: null as string | null, label: "Default category"}, ...(categories ?? []).map(c => ({value: c.name as string | null, label: c.name}))]}
                             onPick={c => {
                                 const x = picking;
                                 afterPanel(() => send(x, "playarr", c ?? undefined));
                             }}/>
            ) : null}
        </>
    );
}

export default function IndexerSearch() {
    const can = useCan();
    const confirm = useConfirm();
    const params = useLocalSearchParams<Record<string, string>>();
    const [query, setQuery] = useState<SearchQuery | null>(() => indexerQueryFromParams(params));
    const [text, setText] = useState(params.q || "");
    const [kind, setKind] = useState<SearchKind>((params.kind as SearchKind) || "search");
    const [typing, setTyping] = useState(false);
    const [outcomes, setOutcomes] = useState(false);
    const [link, setLink] = useState<string | null>(null);
    const panel = useShown<IndexerResultRow>();
    const [filters, setFilters] = useState<ResultFilters>(NO_RESULT_FILTERS);
    const set = <K extends keyof ResultFilters>(k: K) => (v: ResultFilters[K]) => setFilters(f => ({...f, [k]: v}));
    // The item menu opening this again with another title brings new parameters: search for them
    const paramKey = indexerParamsKey(params);
    const [seenKey, setSeenKey] = useState(paramKey);
    if (seenKey !== paramKey) {
        setSeenKey(paramKey);
        const next = indexerQueryFromParams(params);
        if (next) {
            setQuery(next);
            setText(next.q ?? "");
            setKind(next.kind || "search");
            setFilters(NO_RESULT_FILTERS);
        }
    }
    const {data, isFetching, error, refetch} = useQuery({
        queryKey: ["indexers", "search", query], queryFn: () => indexerApi.search(query!), enabled: !!query,
        staleTime: 5 * 60_000, gcTime: 10 * 60_000, refetchOnWindowFocus: false, retry: false,
    });
    const {data: status} = useQuery({queryKey: ["indexers", "status"], queryFn: indexerApi.status, refetchInterval: 30_000});
    const {data: queue} = useQuery({queryKey: ["usenet", "queue"], queryFn: usenetApi.queue, refetchInterval: 5000, enabled: can("activity.view")});
    const {rows, facets, shown} = useIndexerResults(data, filters);

    const search = (q: string, k: SearchKind = kind) => {
        if (!q.trim()) return;
        setFilters(NO_RESULT_FILTERS);
        setQuery({q: q.trim(), ...(k !== "search" ? {kind: k} : {})});
    };
    const idSearch = query && (query.imdbid || query.tvdbid || query.tmdbid);
    const noIndexers = status && status.filter(s => s.enabled).length === 0;
    const downloader = !!queue?.enabled;
    const answered = data?.indexers.filter(o => o.status === "ok").length ?? 0;

    return (
        <SectionPage>
            <Group>
                <Row label="Search for" icon="mdi:magnify" value={text || "Type a search"} onPress={() => setTyping(true)}/>
                <ChoiceRow label="Kind" icon="mdi:shape-outline" value={kind} options={KINDS}
                           onChange={k => {
                               setKind(k);
                               if (text.trim() && !idSearch) search(text, k);
                           }}/>
                {/* Not disabled while searching: the row would drop the focus on it */}
                {query ? <Row label="Search again" icon="mdi:refresh" chevron={false} onPress={() => !isFetching && void refetch()}/> : null}
            </Group>
            {idSearch ? (
                <Note>{[query?.imdbid ? `IMDb ${query.imdbid}` : null, query?.tvdbid ? `TVDB ${query.tvdbid}` : null, query?.tmdbid ? `TMDb ${query.tmdbid}` : null,
                    query?.season != null ? `Season ${query.season}${query.ep != null ? `, episode ${query.ep}` : ""}` : null].filter(Boolean).join(" · ")
                    + ". Searching by ID; indexers without ID search fall back to the title."}</Note>
            ) : null}

            {!isFetching && data ? (
                <Group title="Filters" detail={`${shown.length} of ${rows.length} results`}>
                    <Row label="Indexers asked" icon="mdi:database-search-outline" value={`${answered} of ${data.indexers.length} answered`} onPress={() => setOutcomes(true)}/>
                    <ChoiceRow label="Indexer" value={filters.indexer} onChange={set("indexer")}
                               options={[{value: "all", label: "All indexers"}, ...facets.indexers.map(i => ({value: i, label: i}))]}/>
                    <ChoiceRow label="Category" value={filters.category} onChange={set("category")}
                               options={[{value: "any", label: "Any category"}, ...facets.categories.map(c => ({value: String(c), label: categoryLabel(c)}))]}/>
                    <ChoiceRow label="Quality" value={filters.quality} onChange={set("quality")}
                               options={[{value: "any", label: "Any quality"}, ...facets.qualities.map(q => ({value: q, label: q}))]}/>
                    <ChoiceRow label="Language" value={filters.language} onChange={set("language")}
                               options={[{value: "any", label: "Any language"}, ...facets.languages.map(l => ({value: l, label: l}))]}/>
                    <ChoiceRow label="Size" value={filters.size} onChange={set("size")} options={RESULT_SIZES.map(s => ({value: s.key, label: s.label}))}/>
                    <ChoiceRow label="Sort by" value={filters.sort} onChange={set("sort")} options={RESULT_SORTS.map(s => ({value: s.key, label: s.label}))}/>
                </Group>
            ) : null}

            {noIndexers ? <Empty icon="mdi:database-off-outline" title="No indexers yet" text="Add a Newznab indexer in Settings › Indexers to search here."/>
                : isFetching ? <Loading label="Asking every indexer…"/>
                    : error ? <Failed title="The search failed" error={error} onRetry={() => void refetch()}/>
                        : !data ? <Empty icon="mdi:database-search-outline" title="Search your indexers"
                                         text="Every indexer is searched at once. Results can go to Playarr's downloader, Sonarr or Radarr."/>
                            : !shown.length ? <Empty icon="mdi:magnify-close" title="No results" text="Try fewer words, another kind of search, or other filters."/>
                                : (
                                    <Group title="Results">
                                        {shown.map(r => (
                                            <ListRow key={r.id} title={r.parsed.title} icon={r.password ? "mdi:lock-outline" : "mdi:file-download-outline"}
                                                     iconColor={r.password ? colors.warning.DEFAULT : undefined}
                                                     subtitle={[r.parsed.episode ?? r.parsed.year, r.parsed.quality, r.parsed.source, r.language !== "English" ? r.language : null, r.parsed.group]
                                                         .filter(Boolean).join(" · ") || r.title}
                                                     meta={[formatBytes(r.size), `${r.indexer}${r.also_on.length ? ` +${r.also_on.length}` : ""}`,
                                                         r.categories[0] != null ? categoryLabel(r.categories[0]) : null, r.published ? ago(r.published) : null,
                                                         r.grabs != null ? `${r.grabs} grabs` : null]}
                                                     onPress={() => panel.open(r)}/>
                                        ))}
                                    </Group>
                                )}

            {typing ? (
                <TextDialog title="Search the indexers" value={text} doneLabel="Search" canBeEmpty={false} placeholder="A title, or a release name"
                            onClose={() => setTyping(false)}
                            onDone={t => {
                                setText(t);
                                search(t);
                            }}/>
            ) : null}
            <DetailsPanel isOpen={outcomes} onClose={() => setOutcomes(false)} title="Indexers asked"
                          facts={(data?.indexers ?? []).map(o => ({
                              label: o.name,
                              value: o.status === "ok" ? `${o.count} results in ${(o.elapsed_ms / 1000).toFixed(1)} s` : `${o.status === "error" ? "Failed" : "Skipped"}${o.message ? `: ${o.message}` : ""}`,
                          }))}/>
            <ResultPanel r={panel.shown} downloader={downloader} onClose={panel.close} ask={confirm.ask} onLink={setLink}/>
            <LinkQrDialog url={link} title="Details on the indexer" onClose={() => setLink(null)}/>
            {confirm.dialog}
        </SectionPage>
    );
}
