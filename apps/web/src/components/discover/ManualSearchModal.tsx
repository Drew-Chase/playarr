import {type ReactNode, useEffect, useMemo, useRef, useState} from "react";
import {
    Modal, ModalContent, ModalBody,
    Button, Tooltip, Input, Checkbox, Switch, Select, SelectItem,
    Popover, PopoverTrigger, PopoverContent, Pagination, Skeleton
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "../../lib/api.ts";
import {useSonarrReleases, useRadarrReleases} from "../../hooks/useDiscover.ts";
import type {ReleaseResource} from "../../lib/types.ts";

type SortColumn = "age" | "title" | "indexer" | "size" | "peers" | "quality" | "language" | "score";
type SortDirection = "ascending" | "descending";

function formatSize(bytes: number): string
{
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(i >= 3 ? 2 : 1)} ${units[i]}`;
}

function formatAge(ageMinutes: number): string
{
    if (ageMinutes < 60) return `${Math.round(ageMinutes)}m`;
    const hours = ageMinutes / 60;
    if (hours < 24) return `${Math.round(hours)}h`;
    const days = Math.floor(hours / 24);
    if (days < 365) return `${days}d`;
    return `${(days / 365).toFixed(1)}y`;
}

const sourceOf = (r: ReleaseResource) => (r.protocol === "usenet" ? "Usenet" : "Torrent");
const qualityOf = (r: ReleaseResource) => r.quality?.quality?.name || "Unknown";
const languageOf = (r: ReleaseResource) => r.languages?.[0]?.name || "English";

/** Rough quality rank so "Quality" sorts 2160p above 1080p instead of alphabetically. */
function qualityRank(r: ReleaseResource): number
{
    const q = qualityOf(r).toLowerCase();
    const res = q.includes("2160") ? 4 : q.includes("1080") ? 3 : q.includes("720") ? 2 : q.includes("480") || q.includes("sd") ? 1 : 0;
    const src = q.includes("remux") ? 0.5 : q.includes("bluray") ? 0.4 : q.includes("webdl") || q.includes("web-dl") ? 0.3 : q.includes("webrip") ? 0.2 : q.includes("hdtv") ? 0.1 : 0;
    return res + src;
}

function qualityTone(r: ReleaseResource): string
{
    const q = qualityOf(r).toLowerCase();
    if (q.includes("2160")) return "bg-violet-500/15 text-violet-300 ring-violet-400/30";
    if (q.includes("1080")) return "bg-primary/15 text-primary ring-primary/30";
    if (q.includes("720")) return "bg-sky-500/15 text-sky-300 ring-sky-400/30";
    if (q === "unknown") return "bg-white/5 text-default-500 ring-white/10";
    return "bg-amber-500/15 text-amber-300 ring-amber-400/30";
}

const SORT_OPTIONS: { key: SortColumn; label: string; defaultDir: SortDirection }[] = [
    {key: "age", label: "Newest", defaultDir: "ascending"},
    {key: "quality", label: "Quality", defaultDir: "descending"},
    {key: "size", label: "Size", defaultDir: "descending"},
    {key: "score", label: "Custom score", defaultDir: "descending"},
    {key: "peers", label: "Seeders", defaultDir: "descending"},
    {key: "title", label: "Title", defaultDir: "ascending"},
    {key: "indexer", label: "Indexer", defaultDir: "ascending"},
    {key: "language", label: "Language", defaultDir: "ascending"},
];

const PAGE_SIZES = [25, 50, 100];

// ---------------------------------------------------------------------------
// Remembered preferences. Sort, page size, "hide rejected" and the multi-select
// filters persist across opens (per browser). The free-text filter does not,
// since it's almost always specific to one title.
// ---------------------------------------------------------------------------

const PREFS_KEY = "playarr.manualSearch.prefs.v1";

interface SearchPrefs
{
    sortColumn: SortColumn;
    sortDirection: SortDirection;
    hideRejected: boolean;
    pageSize: number;
    sources: string[];
    qualities: string[];
    languages: string[];
    indexers: string[];
}

const DEFAULT_PREFS: SearchPrefs = {
    sortColumn: "age",
    sortDirection: "ascending",
    hideRejected: false,
    pageSize: 25,
    sources: [],
    qualities: [],
    languages: [],
    indexers: [],
};

function loadPrefs(): SearchPrefs
{
    try
    {
        const raw = localStorage.getItem(PREFS_KEY);
        if (!raw) return DEFAULT_PREFS;
        const parsed = JSON.parse(raw) as Partial<SearchPrefs>;
        return {
            ...DEFAULT_PREFS,
            ...parsed,
            pageSize: PAGE_SIZES.includes(parsed.pageSize ?? 0) ? parsed.pageSize! : DEFAULT_PREFS.pageSize,
        };
    } catch
    {
        return DEFAULT_PREFS;
    }
}

function savePrefs(prefs: SearchPrefs)
{
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
}

/**
 * A remembered filter only applies to values that exist in this result set; if
 * none of them do (e.g. a saved indexer returned nothing this time), the filter
 * is ignored rather than hiding every result.
 */
function effective(selected: Set<string>, available: string[]): Set<string>
{
    return new Set(available.filter(v => selected.has(v)));
}

// Inline SVGs so the grab button never depends on a runtime icon fetch.
const DOWNLOAD_PATH = "M5,20H19V18H5M19,9H15V3H9V9H5L12,16L19,9Z";
const CHECK_PATH = "M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z";

function SvgIcon({path, size = 16, className}: { path: string; size?: number; className?: string })
{
    return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
            <path d={path}/>
        </svg>
    );
}

/** Multi-select filter shown as a pill in the toolbar. */
function FilterPill({label, icon, allValues, selected, onSelectionChange, counts}: {
    label: string;
    icon: string;
    allValues: string[];
    selected: Set<string>;
    onSelectionChange: (v: Set<string>) => void;
    counts: Map<string, number>;
})
{
    const [search, setSearch] = useState("");
    const filtered = allValues.filter(v => v.toLowerCase().includes(search.toLowerCase()));
    const active = effective(selected, allValues);
    const count = active.size;

    return (
        <Popover placement="bottom-start" classNames={{content: "p-0 rounded-2xl ring-1 ring-white/10 bg-content1"}}>
            <PopoverTrigger>
                <button
                    type="button"
                    className={`inline-flex items-center gap-1.5 h-8 pl-3 pr-2.5 rounded-full text-xs font-semibold ring-1 transition ${
                        count > 0
                            ? "bg-primary/15 text-primary ring-primary/40"
                            : "bg-content2 text-default-700 ring-white/10 hover:bg-content3"
                    }`}
                >
                    <Icon icon={icon} width="14"/>
                    {label}
                    {count > 0 && (
                        <span className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-black text-[10px] font-bold inline-flex items-center justify-center">
                            {count}
                        </span>
                    )}
                    <Icon icon="mdi:chevron-down" width="14" className="opacity-70"/>
                </button>
            </PopoverTrigger>
            <PopoverContent className="w-64">
                {allValues.length > 6 && (
                    <div className="p-2 border-b border-divider w-full">
                        <Input
                            size="sm"
                            radius="full"
                            placeholder={`Search ${label.toLowerCase()}…`}
                            value={search}
                            onValueChange={setSearch}
                            startContent={<Icon icon="mdi:magnify" width="16" className="text-default-400"/>}
                            classNames={{inputWrapper: "h-8 bg-content2"}}
                        />
                    </div>
                )}
                <div className="max-h-64 overflow-y-auto p-1.5 flex flex-col w-full">
                    {filtered.length === 0 ? (
                        <p className="text-xs text-default-400 px-2 py-1">No matches</p>
                    ) : filtered.map(value => (
                        <Checkbox
                            key={value}
                            size="sm"
                            radius="sm"
                            isSelected={selected.has(value)}
                            onValueChange={(checked) =>
                            {
                                const next = new Set(selected);
                                if (checked) next.add(value);
                                else next.delete(value);
                                onSelectionChange(next);
                            }}
                            classNames={{
                                base: "max-w-none w-full m-0 px-2 py-1.5 rounded-lg hover:bg-white/5",
                                label: "text-sm w-full flex items-center justify-between gap-2",
                            }}
                        >
                            <span className="truncate">{value}</span>
                            <span className="text-[11px] text-default-400 tabular-nums">{counts.get(value) ?? 0}</span>
                        </Checkbox>
                    ))}
                </div>
                {selected.size > 0 && (
                    <div className="p-1.5 border-t border-divider w-full">
                        <Button size="sm" radius="full" variant="light" className="w-full text-danger" onPress={() => onSelectionChange(new Set())}>
                            Clear {label.toLowerCase()}
                        </Button>
                    </div>
                )}
            </PopoverContent>
        </Popover>
    );
}

/** Fixed-size grab button. Always rendered, so the action column never shifts. */
function GrabButton({release, service}: { release: ReleaseResource; service: "sonarr" | "radarr" })
{
    const [grabbing, setGrabbing] = useState(false);
    const [grabbed, setGrabbed] = useState(false);

    const handleGrab = async () =>
    {
        setGrabbing(true);
        try
        {
            await api.post(`/${service}/release`, {guid: release.guid, indexerId: release.indexerId});
            setGrabbed(true);
            toast.success("Release grabbed", {description: release.title});
        } catch
        {
            toast.error("Failed to grab release");
        } finally
        {
            setGrabbing(false);
        }
    };

    if (grabbed)
    {
        return (
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-success/15 text-success ring-1 ring-success/30" aria-label="Grabbed">
                <SvgIcon path={CHECK_PATH} size={18}/>
            </span>
        );
    }

    return (
        <Tooltip content="Download" delay={400} closeDelay={0}>
            <Button
                onPress={handleGrab}
                isIconOnly
                radius="full"
                color="primary"
                variant={release.rejections?.length ? "flat" : "solid"}
                aria-label="Grab release"
                isLoading={grabbing}
                isDisabled={grabbing}
                className="h-10 w-10 min-w-10 flex-none"
            >
                {!grabbing && <SvgIcon path={DOWNLOAD_PATH} size={18}/>}
            </Button>
        </Tooltip>
    );
}

function MetaItem({icon, children, className = ""}: { icon: string; children: ReactNode; className?: string })
{
    return (
        <span className={`inline-flex items-center gap-1 ${className}`}>
            <Icon icon={icon} width="13" className="opacity-70"/>
            {children}
        </span>
    );
}

/** One release as a card row: quality + title, metadata line, grab action. */
function ReleaseRow({release, service}: { release: ReleaseResource; service: "sonarr" | "radarr" })
{
    const [showReasons, setShowReasons] = useState(false);
    const rejections = release.rejections ?? [];
    const isRejected = rejections.length > 0;
    const isTorrent = release.protocol === "torrent";
    const score = release.customFormatScore ?? 0;

    return (
        <div
            className={`group flex gap-3 md:gap-4 items-start px-3 md:px-4 py-3 rounded-2xl ring-1 transition-colors ${
                isRejected
                    ? "bg-content1/60 ring-white/5 hover:bg-content2/70"
                    : "bg-content1 ring-white/[0.07] hover:bg-content2 hover:ring-white/15"
            }`}
        >
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                    <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-bold ring-1 ${qualityTone(release)}`}>
                        {qualityOf(release)}
                    </span>
                    <span className={`inline-flex items-center h-6 px-2 rounded-full text-[10px] font-bold uppercase tracking-wide ring-1 ${
                        isTorrent ? "bg-orange-500/10 text-orange-300 ring-orange-400/25" : "bg-sky-500/10 text-sky-300 ring-sky-400/25"
                    }`}>
                        {isTorrent ? "Torrent" : "Usenet"}
                    </span>
                    {score !== 0 && (
                        <span className={`inline-flex items-center h-6 px-2 rounded-full text-[11px] font-bold ring-1 ${
                            score > 0 ? "bg-emerald-500/10 text-emerald-300 ring-emerald-400/25" : "bg-rose-500/10 text-rose-300 ring-rose-400/25"
                        }`}>
                            {score > 0 ? "+" : ""}{score}
                        </span>
                    )}
                    {isRejected && (
                        <button
                            type="button"
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-bold bg-rose-500/10 text-rose-300 ring-1 ring-rose-400/25 hover:bg-rose-500/20 transition"
                            onClick={() => setShowReasons(v => !v)}
                            aria-expanded={showReasons}
                        >
                            <Icon icon="mdi:alert-circle-outline" width="13"/>
                            {rejections.length} {rejections.length === 1 ? "rejection" : "rejections"}
                            <Icon icon={showReasons ? "mdi:chevron-up" : "mdi:chevron-down"} width="13"/>
                        </button>
                    )}
                </div>

                <p className={`text-sm font-semibold leading-snug break-all ${isRejected ? "text-default-600" : "text-foreground"}`}>
                    {release.title}
                </p>

                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 mt-1.5 text-xs text-default-500">
                    <MetaItem icon="mdi:server-network">{release.indexer}</MetaItem>
                    <MetaItem icon="mdi:clock-outline">{formatAge(release.ageMinutes)}</MetaItem>
                    <MetaItem icon="mdi:harddisk">{formatSize(release.size)}</MetaItem>
                    {isTorrent && (
                        <MetaItem icon="mdi:account-arrow-up">
                            <span className="text-emerald-300 font-semibold">{release.seeders ?? 0}</span>
                            <span className="text-default-400">/ {release.leechers ?? 0}</span>
                        </MetaItem>
                    )}
                    <MetaItem icon="mdi:translate">{languageOf(release)}</MetaItem>
                    {release.infoUrl && (
                        <a
                            href={release.infoUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 hover:text-primary transition-colors"
                        >
                            <Icon icon="mdi:open-in-new" width="13"/>
                            Info
                        </a>
                    )}
                </div>

                {isRejected && showReasons && (
                    <ul className="mt-2.5 space-y-1 rounded-xl bg-rose-500/[0.06] ring-1 ring-rose-400/15 p-2.5 text-xs text-rose-200/90">
                        {rejections.map((reason, i) => (
                            <li key={i} className="flex gap-2">
                                <Icon icon="mdi:close-circle-outline" width="14" className="text-rose-300 shrink-0 mt-px"/>
                                <span>{reason}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            <div className="pt-1">
                <GrabButton release={release} service={service}/>
            </div>
        </div>
    );
}

function LoadingState()
{
    return (
        <div className="flex flex-col gap-2 py-3">
            <div className="flex items-center gap-2 text-sm text-default-500 px-1 pb-1">
                <Icon icon="mdi:radar" width="18" className="text-primary animate-spin [animation-duration:2s]"/>
                Searching indexers — this can take a moment…
            </div>
            {Array.from({length: 6}).map((_, i) => (
                <div key={i} className="rounded-2xl bg-content1 ring-1 ring-white/5 p-4 flex gap-4">
                    <div className="flex-1 space-y-2.5">
                        <div className="flex gap-2">
                            <Skeleton className="h-6 w-20 rounded-full"/>
                            <Skeleton className="h-6 w-16 rounded-full"/>
                        </div>
                        <Skeleton className="h-4 w-4/5 rounded-full"/>
                        <Skeleton className="h-3 w-2/5 rounded-full"/>
                    </div>
                    <Skeleton className="h-10 w-10 rounded-full"/>
                </div>
            ))}
        </div>
    );
}

interface ManualSearchModalProps
{
    isOpen: boolean;
    onClose: () => void;
    title: string;
    sonarrEpisodeId?: number;
    sonarrSeriesId?: number;
    sonarrSeasonNumber?: number;
    radarrMovieId?: number;
}

export default function ManualSearchModal({
                                              isOpen,
                                              onClose,
                                              title,
                                              sonarrEpisodeId,
                                              sonarrSeriesId,
                                              sonarrSeasonNumber,
                                              radarrMovieId
                                          }: ManualSearchModalProps)
{
    const queryClient = useQueryClient();
    const isSonarr = sonarrEpisodeId !== undefined || sonarrSeriesId !== undefined;
    const isRadarr = radarrMovieId !== undefined;

    const sonarrParams = isSonarr && isOpen ? {
        episodeId: sonarrEpisodeId,
        seriesId: sonarrSeriesId,
        seasonNumber: sonarrSeasonNumber
    } : null;

    const {data: sonarrReleases, isLoading: sonarrLoading} = useSonarrReleases(sonarrParams);
    const {data: radarrReleases, isLoading: radarrLoading} = useRadarrReleases(isRadarr && isOpen ? radarrMovieId! : null);

    const releases = isSonarr ? sonarrReleases : radarrReleases;
    const isLoading = isSonarr ? sonarrLoading : radarrLoading;
    const service = isSonarr ? "sonarr" : "radarr";

    // Remembered preferences, re-read every time the modal opens
    const [prefs, setPrefs] = useState<SearchPrefs>(loadPrefs);
    useEffect(() =>
    {
        if (isOpen) setPrefs(loadPrefs());
    }, [isOpen]);
    const updatePrefs = (patch: Partial<SearchPrefs>) =>
    {
        setPrefs(prev =>
        {
            const next = {...prev, ...patch};
            savePrefs(next);
            return next;
        });
    };

    const [titleSearch, setTitleSearch] = useState("");
    const [page, setPage] = useState(1);
    const listTopRef = useRef<HTMLDivElement>(null);

    const sourceSel = useMemo(() => new Set(prefs.sources), [prefs.sources]);
    const qualitySel = useMemo(() => new Set(prefs.qualities), [prefs.qualities]);
    const languageSel = useMemo(() => new Set(prefs.languages), [prefs.languages]);
    const indexerSel = useMemo(() => new Set(prefs.indexers), [prefs.indexers]);

    const facets = useMemo(() =>
    {
        const count = (fn: (r: ReleaseResource) => string) =>
        {
            const m = new Map<string, number>();
            for (const r of releases ?? []) m.set(fn(r), (m.get(fn(r)) ?? 0) + 1);
            return m;
        };
        const sources = count(sourceOf);
        const qualities = count(qualityOf);
        const languages = count(languageOf);
        const indexers = count(r => r.indexer);
        return {
            sources, qualities, languages, indexers,
            sourceValues: [...sources.keys()].sort(),
            qualityValues: [...qualities.keys()].sort((a, b) =>
            {
                const ra = releases?.find(r => qualityOf(r) === a);
                const rb = releases?.find(r => qualityOf(r) === b);
                return (rb ? qualityRank(rb) : 0) - (ra ? qualityRank(ra) : 0);
            }),
            languageValues: [...languages.keys()].sort(),
            indexerValues: [...indexers.keys()].sort(),
        };
    }, [releases]);

    const processedReleases = useMemo(() =>
    {
        if (!releases) return [];
        let filtered = [...releases];

        const src = effective(sourceSel, facets.sourceValues);
        const qual = effective(qualitySel, facets.qualityValues);
        const lang = effective(languageSel, facets.languageValues);
        const idx = effective(indexerSel, facets.indexerValues);

        if (titleSearch.trim())
        {
            const terms = titleSearch.toLowerCase().split(/\s+/).filter(Boolean);
            filtered = filtered.filter(r =>
            {
                const t = r.title.toLowerCase();
                return terms.every(term => t.includes(term));
            });
        }
        if (src.size > 0) filtered = filtered.filter(r => src.has(sourceOf(r)));
        if (qual.size > 0) filtered = filtered.filter(r => qual.has(qualityOf(r)));
        if (lang.size > 0) filtered = filtered.filter(r => lang.has(languageOf(r)));
        if (idx.size > 0) filtered = filtered.filter(r => idx.has(r.indexer));
        if (prefs.hideRejected) filtered = filtered.filter(r => (r.rejections?.length ?? 0) === 0);

        const dir = prefs.sortDirection === "ascending" ? 1 : -1;
        filtered.sort((a, b) =>
        {
            let cmp = 0;
            switch (prefs.sortColumn)
            {
                case "age": cmp = a.ageMinutes - b.ageMinutes; break;
                case "title": cmp = a.title.localeCompare(b.title); break;
                case "indexer": cmp = a.indexer.localeCompare(b.indexer); break;
                case "size": cmp = a.size - b.size; break;
                case "peers": cmp = (a.seeders ?? 0) - (b.seeders ?? 0); break;
                case "quality": cmp = qualityRank(a) - qualityRank(b); break;
                case "language": cmp = languageOf(a).localeCompare(languageOf(b)); break;
                case "score": cmp = (a.customFormatScore ?? 0) - (b.customFormatScore ?? 0); break;
            }
            return cmp * dir;
        });

        return filtered;
    }, [releases, titleSearch, sourceSel, qualitySel, languageSel, indexerSel, facets, prefs.hideRejected, prefs.sortColumn, prefs.sortDirection]);

    // Client-side paging: Sonarr/Radarr return every release from one indexer sweep,
    // so paging can't shorten the search itself, but rendering 25 rows instead of
    // hundreds keeps the modal snappy once results arrive.
    const pageCount = Math.max(1, Math.ceil(processedReleases.length / prefs.pageSize));
    useEffect(() => setPage(1), [titleSearch, sourceSel, qualitySel, languageSel, indexerSel, prefs.hideRejected, prefs.sortColumn, prefs.sortDirection, prefs.pageSize, releases]);
    const currentPage = Math.min(page, pageCount);
    const pageItems = processedReleases.slice((currentPage - 1) * prefs.pageSize, currentPage * prefs.pageSize);

    const goToPage = (p: number) =>
    {
        setPage(p);
        listTopRef.current?.scrollIntoView({block: "start"});
    };

    const hasTorrents = releases?.some(r => r.protocol === "torrent") ?? false;
    const hasScores = releases?.some(r => (r.customFormatScore ?? 0) !== 0) ?? false;
    const sortOptions = SORT_OPTIONS.filter(o => (o.key !== "peers" || hasTorrents) && (o.key !== "score" || hasScores));
    const rejectedCount = releases?.filter(r => (r.rejections?.length ?? 0) > 0).length ?? 0;
    const hasActiveFilters = prefs.sources.length + prefs.qualities.length + prefs.languages.length + prefs.indexers.length > 0
        || prefs.hideRejected || !!titleSearch;

    const resetFilters = () =>
    {
        setTitleSearch("");
        updatePrefs({sources: [], qualities: [], languages: [], indexers: [], hideRejected: false});
    };

    const handleClose = () =>
    {
        onClose();
        queryClient.removeQueries({queryKey: ["sonarr", "releases"]});
        queryClient.removeQueries({queryKey: ["radarr", "releases"]});
        setTitleSearch("");
        setPage(1);
    };

    const headerTitle = title.replace(/^Search:\s*/, "");

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            size="4xl"
            backdrop="blur"
            radius="lg"
            scrollBehavior="inside"
            hideCloseButton
            classNames={{
                wrapper: "z-[100]",
                backdrop: "z-[100] bg-black/60",
                base: "max-h-[88vh] bg-background ring-1 ring-white/10 shadow-2xl",
            }}
        >
            <ModalContent>
                {/* Header + toolbar (not scrolled) */}
                <div className="px-5 md:px-6 pt-5 pb-4 border-b border-white/[0.06] bg-content1/60">
                    <div className="flex items-start gap-3.5">
                        <div className="w-11 h-11 rounded-2xl bg-primary/15 text-primary ring-1 ring-primary/30 flex items-center justify-center shrink-0">
                            <Icon icon="mdi:text-search" width="22"/>
                        </div>
                        <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-default-500">Manual search · {isSonarr ? "Sonarr" : "Radarr"}</p>
                            <h2 className="text-lg md:text-xl font-extrabold truncate">{headerTitle}</h2>
                            {releases && (
                                <p className="text-xs text-default-500 mt-0.5">
                                    {processedReleases.length === releases.length
                                        ? `${releases.length} releases`
                                        : `${processedReleases.length} of ${releases.length} releases`}
                                    {" · "}{facets.indexerValues.length} {facets.indexerValues.length === 1 ? "indexer" : "indexers"}
                                    {rejectedCount > 0 && ` · ${rejectedCount} rejected`}
                                </p>
                            )}
                        </div>
                        <Button isIconOnly radius="full" variant="light" size="sm" onPress={handleClose} aria-label="Close">
                            <Icon icon="mdi:close" width="20"/>
                        </Button>
                    </div>

                    {releases && releases.length > 0 && (
                        <div className="mt-4 flex flex-col gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <Input
                                    size="sm"
                                    radius="full"
                                    placeholder="Filter by title, group, codec…"
                                    value={titleSearch}
                                    onValueChange={setTitleSearch}
                                    startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}
                                    isClearable
                                    onClear={() => setTitleSearch("")}
                                    classNames={{
                                        base: "min-w-[200px] flex-1",
                                        inputWrapper: "h-10 bg-content2 ring-1 ring-white/10 data-[hover=true]:bg-content3 group-data-[focus=true]:bg-content2 group-data-[focus=true]:ring-primary/50",
                                    }}
                                />
                                <div className="flex items-center gap-2">
                                    <Select
                                        size="sm"
                                        radius="full"
                                        aria-label="Sort by"
                                        selectedKeys={[prefs.sortColumn]}
                                        disallowEmptySelection
                                        onSelectionChange={(keys) =>
                                        {
                                            const key = Array.from(keys)[0] as SortColumn | undefined;
                                            const opt = SORT_OPTIONS.find(o => o.key === key);
                                            if (opt) updatePrefs({sortColumn: opt.key, sortDirection: opt.defaultDir});
                                        }}
                                        className="w-44"
                                        classNames={{trigger: "h-10 min-h-10 bg-content2 ring-1 ring-white/10 data-[hover=true]:bg-content3"}}
                                        startContent={<Icon icon="mdi:sort" width="16" className="text-default-400"/>}
                                    >
                                        {sortOptions.map(o => <SelectItem key={o.key}>{o.label}</SelectItem>)}
                                    </Select>
                                    <Tooltip content={prefs.sortDirection === "ascending" ? "Ascending" : "Descending"} delay={400} closeDelay={0}>
                                        <Button
                                            radius="full"
                                            variant="flat"
                                            isIconOnly
                                            className="h-10 w-10 min-w-10 bg-content2 ring-1 ring-white/10"
                                            aria-label={prefs.sortDirection === "ascending" ? "Sort ascending" : "Sort descending"}
                                            onPress={() => updatePrefs({sortDirection: prefs.sortDirection === "ascending" ? "descending" : "ascending"})}
                                        >
                                            <Icon icon={prefs.sortDirection === "ascending" ? "mdi:sort-ascending" : "mdi:sort-descending"} width="18"/>
                                        </Button>
                                    </Tooltip>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <FilterPill label="Quality" icon="mdi:high-definition" allValues={facets.qualityValues} counts={facets.qualities}
                                            selected={qualitySel} onSelectionChange={(v) => updatePrefs({qualities: [...v]})}/>
                                <FilterPill label="Indexer" icon="mdi:server-network" allValues={facets.indexerValues} counts={facets.indexers}
                                            selected={indexerSel} onSelectionChange={(v) => updatePrefs({indexers: [...v]})}/>
                                <FilterPill label="Language" icon="mdi:translate" allValues={facets.languageValues} counts={facets.languages}
                                            selected={languageSel} onSelectionChange={(v) => updatePrefs({languages: [...v]})}/>
                                {hasTorrents && facets.sourceValues.length > 1 && (
                                    <FilterPill label="Source" icon="mdi:swap-vertical" allValues={facets.sourceValues} counts={facets.sources}
                                                selected={sourceSel} onSelectionChange={(v) => updatePrefs({sources: [...v]})}/>
                                )}
                                {hasActiveFilters && (
                                    <button
                                        type="button"
                                        onClick={resetFilters}
                                        className="h-8 px-3 rounded-full text-xs font-semibold text-default-500 hover:text-danger hover:bg-danger/10 transition"
                                    >
                                        Clear all
                                    </button>
                                )}
                                <div className="ml-auto">
                                    <Switch
                                        size="sm"
                                        isSelected={prefs.hideRejected}
                                        onValueChange={(v) => updatePrefs({hideRejected: v})}
                                        classNames={{label: "text-xs font-semibold text-default-600"}}
                                    >
                                        Hide rejected
                                    </Switch>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <ModalBody className="px-3 md:px-4 py-0 gap-0">
                    <div ref={listTopRef}/>
                    {isLoading ? (
                        <LoadingState/>
                    ) : !releases || releases.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
                            <div className="w-14 h-14 rounded-2xl bg-content2 flex items-center justify-center">
                                <Icon icon="mdi:magnify-close" width="28" className="text-default-400"/>
                            </div>
                            <p className="font-semibold">No releases found</p>
                            <p className="text-sm text-default-500">None of your indexers returned anything for this title.</p>
                        </div>
                    ) : processedReleases.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
                            <p className="font-semibold">No releases match these filters</p>
                            <Button size="sm" radius="full" variant="flat" onPress={resetFilters}>Clear filters</Button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2 py-3">
                            {pageItems.map(release => (
                                <ReleaseRow key={release.guid} release={release} service={service}/>
                            ))}
                        </div>
                    )}
                </ModalBody>

                {processedReleases.length > 0 && !isLoading && (
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 md:px-6 py-3 border-t border-white/[0.06] bg-content1/60">
                        <p className="text-xs text-default-500 tabular-nums">
                            {(currentPage - 1) * prefs.pageSize + 1}–{Math.min(currentPage * prefs.pageSize, processedReleases.length)} of {processedReleases.length}
                        </p>
                        {pageCount > 1 && (
                            <Pagination
                                size="sm"
                                radius="full"
                                total={pageCount}
                                page={currentPage}
                                onChange={goToPage}
                                showControls
                                isCompact
                                classNames={{cursor: "font-bold"}}
                            />
                        )}
                        <div className="flex items-center gap-1 text-xs text-default-500">
                            <span className="mr-1">Per page</span>
                            {PAGE_SIZES.map(n => (
                                <button
                                    key={n}
                                    type="button"
                                    onClick={() => updatePrefs({pageSize: n})}
                                    className={`h-7 min-w-9 px-2 rounded-full font-semibold transition ${
                                        prefs.pageSize === n ? "bg-content3 text-foreground" : "hover:bg-content2"
                                    }`}
                                >
                                    {n}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </ModalContent>
        </Modal>
    );
}
