import {Button, ButtonGroup, Chip, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Input, Spinner, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {type FormEvent, useMemo, useState} from "react";
import {useSearchParams} from "react-router-dom";
import {toast} from "sonner";
import {useIndexerSearch, useIndexerStatus, useUsenetCategories, useUsenetQueue} from "../../hooks/useUsenet.ts";
import {parseReleaseName} from "../../lib/releaseName.ts";
import {categoryLabel, type GrabTarget, indexerApi, type IndexerOutcome, type SearchKind, type SearchQuery, type SearchResult} from "../../lib/usenet.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {EmptyState} from "../downloads/DownloadsModal.tsx";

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

/** A filter chip with a single-choice menu. */
function FilterChip({label, value, options, onChange}: {
    label: string; value: string; options: { key: string; label: string }[]; onChange: (k: string) => void;
}) {
    const active = value !== options[0]?.key;
    const current = options.find(o => o.key === value)?.label ?? label;
    return (
        <Dropdown>
            <DropdownTrigger>
                <Button size="sm" variant={active ? "flat" : "bordered"} color={active ? "primary" : "default"} className="h-8"
                        endContent={<Icon icon="mdi:chevron-down" width="16"/>}>
                    {active ? current : label}
                </Button>
            </DropdownTrigger>
            <DropdownMenu aria-label={label} selectionMode="single" selectedKeys={[value]} disallowEmptySelection
                          onAction={k => onChange(String(k))}>
                {options.map(o => <DropdownItem key={o.key}>{o.label}</DropdownItem>)}
            </DropdownMenu>
        </Dropdown>
    );
}

function Outcomes({list}: { list: IndexerOutcome[] }) {
    return (
        <div className="flex flex-wrap gap-1.5">
            {list.map(o => (
                <Tooltip key={o.id} content={o.message ?? `${o.count} results in ${(o.elapsed_ms / 1000).toFixed(1)} s`} delay={200}>
                    <Chip size="sm" variant="flat" color={o.status === "ok" ? "default" : o.status === "error" ? "danger" : "warning"}
                          startContent={<Icon icon={o.status === "ok" ? "mdi:check" : o.status === "error" ? "mdi:alert-circle-outline" : "mdi:pause-circle-outline"} width="14"/>}>
                        {o.name}{o.status === "ok" ? ` · ${o.count}` : ""}
                    </Chip>
                </Tooltip>
            ))}
        </div>
    );
}

/** Where a result goes by default: TV to Sonarr, movies to Radarr. */
function arrFor(r: SearchResult): GrabTarget | null {
    if (r.categories.some(c => c >= 5000 && c < 6000)) return "sonarr";
    if (r.categories.some(c => c >= 2000 && c < 3000)) return "radarr";
    return null;
}

function GrabButton({r, downloader}: { r: SearchResult; downloader: boolean }) {
    const {can} = useAuth();
    const {data: categories} = useUsenetCategories(downloader);
    const [sent, setSent] = useState<GrabTarget | null>(null);
    const grab = useMutation({
        mutationFn: (b: { target: GrabTarget; category?: string }) => indexerApi.grab({id: r.id, ...b}),
        onSuccess: (res, b) => {
            setSent(b.target);
            toast.success(res.message);
        },
        onError: (e: Error) => toast.error("Couldn't send it", {description: e.message}),
    });
    const arr = can("arr.manage");
    const suggested = arrFor(r);
    const primary: GrabTarget | null = downloader ? "playarr" : arr ? suggested : null;
    const defaultCat = suggested === "sonarr" ? "tv" : suggested === "radarr" ? "movies" : undefined;
    const send = (target: GrabTarget, category?: string) =>
        grab.mutate({target, category: target === "playarr" ? category ?? (categories?.some(c => c.name === defaultCat) ? defaultCat : undefined) : undefined});
    const label = {playarr: "Download", sonarr: "Sonarr", radarr: "Radarr"};
    if (!primary && !arr) return null;
    return (
        <ButtonGroup size="sm" variant="flat">
            <Button color={sent ? "success" : "primary"} isLoading={grab.isPending} isDisabled={!primary}
                    startContent={!grab.isPending && <Icon icon={sent ? "mdi:check" : "mdi:download"} width="16"/>}
                    onPress={() => primary && send(primary)}>
                {sent ? "Sent" : primary ? label[primary] : "Send"}
            </Button>
            <Dropdown placement="bottom-end">
                <DropdownTrigger>
                    <Button isIconOnly color={sent ? "success" : "primary"} aria-label="More places to send it">
                        <Icon icon="mdi:chevron-down" width="16"/>
                    </Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="Send to" onAction={k => {
                    const key = String(k);
                    if (key.startsWith("cat:")) send("playarr", key.slice(4));
                    else send(key as GrabTarget);
                }}>
                    <DropdownSection title="Playarr's downloader" showDivider={arr} hidden={!downloader}>
                        {[{name: "", label: "Default category"}, ...(categories ?? []).map(c => ({name: c.name, label: c.name}))].map(c => (
                            <DropdownItem key={`cat:${c.name}`} startContent={<Icon icon="mdi:tray-arrow-down" width="16"/>}>{c.label}</DropdownItem>
                        ))}
                    </DropdownSection>
                    <DropdownSection title="Hand to" hidden={!arr}>
                        <DropdownItem key="sonarr" startContent={<Icon icon="mdi:television-classic" width="16"/>}>Sonarr</DropdownItem>
                        <DropdownItem key="radarr" startContent={<Icon icon="mdi:movie-open-outline" width="16"/>}>Radarr</DropdownItem>
                    </DropdownSection>
                </DropdownMenu>
            </Dropdown>
        </ButtonGroup>
    );
}

function ResultRow({r, canGrab, downloader}: { r: Row; canGrab: boolean; downloader: boolean }) {
    const age = r.published ? formatDistanceToNowStrict(new Date(r.published * 1000)) : null;
    return (
        <div className="flex gap-4 items-center px-4 py-3 hover:bg-white/[0.03] transition-colors">
            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <p className="text-sm font-semibold truncate max-w-full">{r.parsed.title}</p>
                    {(r.parsed.episode || r.parsed.year) && <span className="text-xs font-semibold text-default-500">{r.parsed.episode ?? r.parsed.year}</span>}
                    {r.parsed.quality && <Chip size="sm" variant="flat" className="h-5 text-[10px] font-bold">{r.parsed.quality}</Chip>}
                    {r.parsed.source && <Chip size="sm" variant="flat" className="h-5 text-[10px]">{r.parsed.source}</Chip>}
                    {r.language !== "English" && <Chip size="sm" variant="flat" color="secondary" className="h-5 text-[10px]">{r.language}</Chip>}
                    {r.parsed.group && <span className="text-[11px] text-default-400">{r.parsed.group}</span>}
                    {r.password && <Tooltip content="Password protected"><Icon icon="mdi:lock-outline" width="14" className="text-warning"/></Tooltip>}
                </div>
                <Tooltip content={r.title} delay={600} closeDelay={0} placement="top-start" classNames={{content: "max-w-md break-all text-xs"}}>
                    <p className="text-[11px] text-default-400 truncate mt-0.5">{r.title}</p>
                </Tooltip>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-default-500">
                    <span className="font-medium text-default-600">{r.indexer}{r.also_on.length > 0 && <span className="font-normal text-default-400"> +{r.also_on.length}</span>}</span>
                    {r.categories[0] != null && <span>{categoryLabel(r.categories[0])}</span>}
                    {age && <span title={new Date(r.published! * 1000).toLocaleString()}>{age}</span>}
                    {r.grabs != null && <span>{r.grabs} grabs</span>}
                    {r.files != null && <span>{r.files} {r.files === 1 ? "file" : "files"}</span>}
                    {r.info_url && <a className="text-primary hover:underline" href={r.info_url} target="_blank" rel="noreferrer noopener">Details</a>}
                </div>
            </div>
            <span className="text-sm font-semibold tabular-nums shrink-0 w-20 text-right">{formatFileSize(r.size)}</span>
            {canGrab && <div className="shrink-0"><GrabButton r={r} downloader={downloader}/></div>}
        </div>
    );
}

function queryFrom(params: URLSearchParams): SearchQuery | null {
    const num = (k: string) => (params.get(k) ? Number(params.get(k)) : undefined);
    const q: SearchQuery = {
        q: params.get("q") ?? undefined,
        kind: (params.get("kind") as SearchKind) ?? undefined,
        imdbid: params.get("imdbid") ?? undefined,
        tvdbid: num("tvdbid"),
        tmdbid: num("tmdbid"),
        season: num("season"),
        ep: num("ep"),
    };
    return q.q || q.imdbid || q.tvdbid || q.tmdbid ? q : null;
}

/**
 * Search every indexer at once. The query lives in the URL, so detail pages
 * can link here with an ID search (`?kind=movie&imdbid=…&q=Title`).
 */
export default function IndexerSearch() {
    const {can} = useAuth();
    const [params, setParams] = useSearchParams();
    const query = useMemo(() => queryFrom(params), [params]);
    const [text, setText] = useState(params.get("q") ?? "");
    const [kind, setKind] = useState<SearchKind>((params.get("kind") as SearchKind) || "search");
    const {data, isFetching, error} = useIndexerSearch(query);
    const {data: status} = useIndexerStatus();
    const {data: queue} = useUsenetQueue(can("activity.view"));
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

    const submit = (e: FormEvent) => {
        e.preventDefault();
        const next = new URLSearchParams();
        if (text.trim()) next.set("q", text.trim());
        if (kind !== "search") next.set("kind", kind);
        setParams(next);
    };
    const idSearch = query && (query.imdbid || query.tvdbid || query.tmdbid);
    const noIndexers = status && status.filter(s => s.enabled).length === 0;

    return (
        <div className="flex flex-col gap-4">
            <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2">
                <Input size="lg" autoFocus aria-label="Search" placeholder="Search for a release" value={text} onValueChange={setText}
                       startContent={<Icon icon="mdi:magnify" width="20" className="text-default-400"/>} className="flex-1"/>
                <Tabs aria-label="What to search" selectedKey={kind} onSelectionChange={k => setKind(k as SearchKind)} size="lg"
                      classNames={{tabList: "h-12"}}>
                    <Tab key="search" title="All"/>
                    <Tab key="tv" title="TV"/>
                    <Tab key="movie" title="Movies"/>
                </Tabs>
                <Button type="submit" size="lg" color="primary" isDisabled={!text.trim()}>Search</Button>
            </form>

            {idSearch && (
                <div className="flex items-center gap-2 text-xs text-default-500">
                    <Icon icon="mdi:identifier" width="16"/>
                    Searching by ID
                    {query?.imdbid && <Chip size="sm" variant="flat">IMDb {query.imdbid}</Chip>}
                    {query?.tvdbid && <Chip size="sm" variant="flat">TVDB {query.tvdbid}</Chip>}
                    {query?.tmdbid && <Chip size="sm" variant="flat">TMDb {query.tmdbid}</Chip>}
                    {query?.season != null && <Chip size="sm" variant="flat">Season {query.season}{query.ep != null ? `, episode ${query.ep}` : ""}</Chip>}
                    <span>Indexers without ID search fall back to the title.</span>
                </div>
            )}

            {noIndexers && (
                <EmptyState icon="mdi:database-search-outline" title="No indexers yet" body="Add a Newznab indexer in Settings → Indexers to search here."/>
            )}

            {isFetching && (
                <div className="flex items-center justify-center gap-3 py-16 text-sm text-default-500"><Spinner size="sm"/>Asking every indexer…</div>
            )}
            {!isFetching && error && <EmptyState icon="mdi:alert-circle-outline" title="The search failed" body={(error as Error).message}/>}

            {!isFetching && data && (
                <>
                    <Outcomes list={data.indexers}/>
                    <div className="flex flex-wrap items-center gap-2">
                        <FilterChip label="Indexer" value={indexer} onChange={setIndexer}
                                    options={[{key: "all", label: "All indexers"}, ...facets.indexers.map(i => ({key: i, label: i}))]}/>
                        <FilterChip label="Category" value={category} onChange={setCategory}
                                    options={[{key: "any", label: "Any category"}, ...facets.categories.map(c => ({key: String(c), label: categoryLabel(c)}))]}/>
                        <FilterChip label="Quality" value={quality} onChange={setQuality}
                                    options={[{key: "any", label: "Any quality"}, ...facets.qualities.map(q => ({key: q, label: q}))]}/>
                        <FilterChip label="Language" value={language} onChange={setLanguage}
                                    options={[{key: "any", label: "Any language"}, ...facets.languages.map(l => ({key: l, label: l}))]}/>
                        <FilterChip label="Size" value={size} onChange={setSize} options={SIZES}/>
                        <span className="ml-auto text-xs text-default-500">{shown.length} of {rows.length}</span>
                        <FilterChip label="Sort" value={sort} onChange={k => setSort(k as Sort)}
                                    options={[{key: "age", label: "Newest"}, {key: "size", label: "Largest"}, {key: "grabs", label: "Most grabbed"}, {key: "title", label: "Title"}]}/>
                    </div>
                    {shown.length ? (
                        <div className="rounded-2xl bg-content1/60 ring-1 ring-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
                            {shown.map(r => <ResultRow key={r.id} r={r} canGrab={canGrab} downloader={!!queue?.enabled}/>)}
                        </div>
                    ) : <EmptyState icon="mdi:magnify-close" title="No results" body="Try fewer words, another kind of search, or clear the filters."/>}
                </>
            )}

            {!query && !noIndexers && (
                <EmptyState icon="mdi:database-search-outline" title="Search your indexers"
                            body="Every indexer is searched at once. Results can go to Playarr's downloader, Sonarr or Radarr."/>
            )}
        </div>
    );
}
