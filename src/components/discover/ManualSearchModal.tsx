import {useMemo, useState} from "react";
import {
    Modal, ModalContent, ModalHeader, ModalBody,
    Spinner, Button, Chip, Tooltip, Input, Checkbox, Switch, Select, SelectItem,
    Popover, PopoverTrigger, PopoverContent
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "../../lib/api.ts";
import {useSonarrReleases, useRadarrReleases} from "../../hooks/useDiscover.ts";
import type {ReleaseResource} from "../../lib/types.ts";

type SortColumn = "age" | "title" | "indexer" | "size" | "peers" | "quality" | "language";

interface SortDescriptor {
    column: SortColumn;
    direction: "ascending" | "descending";
}

function formatSize(bytes: number): string {
    if (bytes === 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function formatAge(ageMinutes: number): string {
    if (ageMinutes < 60) return `${Math.round(ageMinutes)}m`;
    const hours = ageMinutes / 60;
    if (hours < 24) return `${hours.toFixed(1)}h`;
    const days = Math.floor(hours / 24);
    return `${days}d`;
}

const sourceOf = (r: ReleaseResource) => (r.protocol === "usenet" ? "Usenet" : "Torrent");
const qualityOf = (r: ReleaseResource) => r.quality?.quality?.name || "Unknown";
const languageOf = (r: ReleaseResource) => r.languages?.[0]?.name || "English";

const SORT_OPTIONS: { key: SortColumn; label: string }[] = [
    {key: "age", label: "Age"},
    {key: "size", label: "Size"},
    {key: "quality", label: "Quality"},
    {key: "peers", label: "Seeders"},
    {key: "title", label: "Title"},
    {key: "indexer", label: "Indexer"},
    {key: "language", label: "Language"},
];

// Inline SVGs so the grab button never depends on a runtime icon fetch.
const DOWNLOAD_PATH = "M5,20H19V18H5M19,9H15V3H9V9H5L12,16L19,9Z";
const CHECK_PATH = "M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z";

function SvgIcon({path, size = 16, className}: { path: string; size?: number; className?: string }) {
    return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
            <path d={path}/>
        </svg>
    );
}

/** Multi-select filter shown as a toolbar chip. */
function FilterChipButton({label, allValues, selected, onSelectionChange}: {
    label: string;
    allValues: string[];
    selected: Set<string>;
    onSelectionChange: (v: Set<string>) => void;
}) {
    const [search, setSearch] = useState("");
    const filtered = allValues.filter(v => v.toLowerCase().includes(search.toLowerCase()));
    const count = selected.size;

    return (
        <Popover placement="bottom-start">
            <PopoverTrigger>
                <Button
                    size="sm"
                    variant={count > 0 ? "flat" : "bordered"}
                    color={count > 0 ? "primary" : "default"}
                    className="h-8"
                    endContent={<Icon icon="mdi:chevron-down" width="14"/>}
                >
                    {label}{count > 0 ? ` · ${count}` : ""}
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-0">
                <div className="p-2 border-b border-divider">
                    <Input
                        size="sm"
                        placeholder={`Search ${label.toLowerCase()}…`}
                        value={search}
                        onValueChange={setSearch}
                        startContent={<Icon icon="mdi:magnify" width="16" className="text-default-400"/>}
                        classNames={{inputWrapper: "h-8"}}
                    />
                </div>
                <div className="max-h-60 overflow-y-auto p-2 flex flex-col gap-1">
                    {filtered.length === 0 ? (
                        <p className="text-xs text-default-400 px-2 py-1">No matches</p>
                    ) : filtered.map(value => (
                        <Checkbox
                            key={value}
                            size="sm"
                            isSelected={selected.has(value)}
                            onValueChange={(checked) => {
                                const next = new Set(selected);
                                if (checked) next.add(value);
                                else next.delete(value);
                                onSelectionChange(next);
                            }}
                            classNames={{label: "text-sm"}}
                        >
                            {value}
                        </Checkbox>
                    ))}
                </div>
                {count > 0 && (
                    <div className="p-2 border-t border-divider">
                        <Button size="sm" variant="light" className="w-full text-danger" onPress={() => onSelectionChange(new Set())}>
                            Clear
                        </Button>
                    </div>
                )}
            </PopoverContent>
        </Popover>
    );
}

/** Fixed-size grab button. Always rendered, so the action column never shifts. */
function GrabButton({release, service}: { release: ReleaseResource; service: "sonarr" | "radarr" }) {
    const [grabbing, setGrabbing] = useState(false);
    const [grabbed, setGrabbed] = useState(false);

    const handleGrab = async () => {
        setGrabbing(true);
        try {
            await api.post(`/${service}/release`, {guid: release.guid, indexerId: release.indexerId});
            setGrabbed(true);
            toast.success("Release grabbed");
        } catch {
            toast.error("Failed to grab release");
        } finally {
            setGrabbing(false);
        }
    };

    if (grabbed) {
        return (
            <span className="flex h-8 w-8 flex-none items-center justify-center text-success" aria-label="Grabbed">
                <SvgIcon path={CHECK_PATH} size={18}/>
            </span>
        );
    }

    return (
        <Button
            onPress={handleGrab}
            isIconOnly
            size="sm"
            variant="flat"
            color="primary"
            aria-label="Grab release"
            isLoading={grabbing}
            isDisabled={grabbing}
            className="h-8 w-8 min-w-8 flex-none"
        >
            {!grabbing && <SvgIcon path={DOWNLOAD_PATH} size={16}/>}
        </Button>
    );
}

/** One release, as a two-line row: title on top, muted metadata beneath, actions on the right. */
function ReleaseRow({release, service}: { release: ReleaseResource; service: "sonarr" | "radarr" }) {
    const [showReasons, setShowReasons] = useState(false);
    const rejections = release.rejections ?? [];
    const isRejected = rejections.length > 0;
    const language = languageOf(release);
    const isTorrent = release.protocol === "torrent";

    return (
        <div className={`flex flex-col gap-1 px-3 py-2.5 rounded-lg hover:bg-content2 transition-colors ${isRejected ? "opacity-60" : ""}`}>
            <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                    <Tooltip content={release.title} delay={500} placement="top-start">
                        <p className="truncate text-sm text-foreground">{release.title}</p>
                    </Tooltip>
                </div>
                <Chip size="sm" variant="flat" className="flex-none text-[11px] bg-primary/20 text-primary">
                    {qualityOf(release)}
                </Chip>
                <GrabButton release={release} service={service}/>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-default-400">
                <Chip
                    size="sm"
                    variant="flat"
                    className={`h-5 text-[10px] ${isTorrent ? "bg-green-500/20 text-green-400" : "bg-blue-500/20 text-blue-400"}`}
                >
                    {isTorrent ? "tor" : "nzb"}
                </Chip>
                <span>{release.indexer}</span>
                <span aria-hidden="true">·</span>
                <span>{formatAge(release.ageMinutes)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatSize(release.size)}</span>
                {isTorrent && (
                    <>
                        <span aria-hidden="true">·</span>
                        <span>
                            <span className="text-green-400">{release.seeders ?? 0}</span>
                            <span>/{release.leechers ?? 0}</span>
                        </span>
                    </>
                )}
                <span aria-hidden="true">·</span>
                <span>{language}</span>

                {isRejected && (
                    <button
                        type="button"
                        className="ml-auto inline-flex items-center gap-1 text-danger hover:underline"
                        onClick={() => setShowReasons(v => !v)}
                        aria-expanded={showReasons}
                    >
                        <Icon icon="mdi:alert" width="14"/>
                        {rejections.length} rejection{rejections.length !== 1 ? "s" : ""}
                        <Icon icon={showReasons ? "mdi:chevron-up" : "mdi:chevron-down"} width="14"/>
                    </button>
                )}
            </div>

            {isRejected && showReasons && (
                <ul className="mt-1 list-disc pl-5 text-xs text-danger whitespace-normal">
                    {rejections.map((reason, i) => <li key={i}>{reason}</li>)}
                </ul>
            )}
        </div>
    );
}

interface ManualSearchModalProps {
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
                                          }: ManualSearchModalProps) {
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

    const [sort, setSort] = useState<SortDescriptor>({column: "age", direction: "ascending"});
    const [titleSearch, setTitleSearch] = useState("");
    const [sourceFilter, setSourceFilter] = useState<Set<string>>(new Set());
    const [qualityFilter, setQualityFilter] = useState<Set<string>>(new Set());
    const [languageFilter, setLanguageFilter] = useState<Set<string>>(new Set());
    const [indexerFilter, setIndexerFilter] = useState<Set<string>>(new Set());
    const [hideRejected, setHideRejected] = useState(false);

    const uniqueValues = useMemo(() => {
        if (!releases) return {sources: [], qualities: [], languages: [], indexers: []};
        return {
            sources: [...new Set(releases.map(sourceOf))].sort(),
            qualities: [...new Set(releases.map(qualityOf))].sort(),
            languages: [...new Set(releases.map(languageOf))].sort(),
            indexers: [...new Set(releases.map(r => r.indexer))].sort(),
        };
    }, [releases]);

    const processedReleases = useMemo(() => {
        if (!releases) return [];
        let filtered = [...releases];

        if (titleSearch.trim()) {
            const q = titleSearch.toLowerCase();
            filtered = filtered.filter(r => r.title.toLowerCase().includes(q));
        }
        if (sourceFilter.size > 0) filtered = filtered.filter(r => sourceFilter.has(sourceOf(r)));
        if (qualityFilter.size > 0) filtered = filtered.filter(r => qualityFilter.has(qualityOf(r)));
        if (languageFilter.size > 0) filtered = filtered.filter(r => languageFilter.has(languageOf(r)));
        if (indexerFilter.size > 0) filtered = filtered.filter(r => indexerFilter.has(r.indexer));
        if (hideRejected) filtered = filtered.filter(r => (r.rejections?.length ?? 0) === 0);

        const dir = sort.direction === "ascending" ? 1 : -1;
        filtered.sort((a, b) => {
            let cmp = 0;
            switch (sort.column) {
                case "age": cmp = a.ageMinutes - b.ageMinutes; break;
                case "title": cmp = a.title.localeCompare(b.title); break;
                case "indexer": cmp = a.indexer.localeCompare(b.indexer); break;
                case "size": cmp = a.size - b.size; break;
                case "peers": cmp = (a.seeders ?? 0) - (b.seeders ?? 0); break;
                case "quality": cmp = qualityOf(a).localeCompare(qualityOf(b)); break;
                case "language": cmp = languageOf(a).localeCompare(languageOf(b)); break;
            }
            return cmp * dir;
        });

        return filtered;
    }, [releases, titleSearch, sourceFilter, qualityFilter, languageFilter, indexerFilter, hideRejected, sort]);

    const hasTorrents = releases?.some(r => r.protocol === "torrent") ?? false;
    const sortOptions = SORT_OPTIONS.filter(o => o.key !== "peers" || hasTorrents);
    const activeFilterCount = [sourceFilter, qualityFilter, languageFilter, indexerFilter].filter(s => s.size > 0).length;

    const resetFilters = () => {
        setTitleSearch("");
        setSourceFilter(new Set());
        setQualityFilter(new Set());
        setLanguageFilter(new Set());
        setIndexerFilter(new Set());
        setHideRejected(false);
    };

    const handleClose = () => {
        onClose();
        queryClient.removeQueries({queryKey: ["sonarr", "releases"]});
        queryClient.removeQueries({queryKey: ["radarr", "releases"]});
        resetFilters();
        setSort({column: "age", direction: "ascending"});
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            size="4xl"
            backdrop="blur"
            scrollBehavior="inside"
            classNames={{wrapper: "z-[100]", backdrop: "z-[100]", base: "max-h-[85vh]"}}
        >
            <ModalContent>
                <ModalHeader className="flex items-center gap-3 pb-2">
                    <Icon icon="mdi:magnify" width="20"/>
                    <span className="truncate">{title}</span>
                    {releases && (
                        <Chip size="sm" variant="flat" className="ml-1 flex-none">
                            {processedReleases.length === releases.length
                                ? `${releases.length} results`
                                : `${processedReleases.length} of ${releases.length}`}
                        </Chip>
                    )}
                </ModalHeader>
                <ModalBody className="px-4 pt-0 gap-0">
                    {isLoading ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-3">
                            <Spinner size="lg"/>
                            <p className="text-sm text-default-400">Searching indexers...</p>
                        </div>
                    ) : !releases || releases.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-3">
                            <Icon icon="mdi:magnify-close" width="48" className="text-default-300"/>
                            <p className="text-sm text-default-400">No releases found</p>
                        </div>
                    ) : (
                        <>
                            {/* Toolbar */}
                            <div className="sticky top-0 z-20 -mx-4 flex flex-col gap-2 border-b border-divider bg-content1 px-4 pb-3 pt-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Input
                                        size="sm"
                                        placeholder="Filter releases…"
                                        value={titleSearch}
                                        onValueChange={setTitleSearch}
                                        startContent={<Icon icon="mdi:magnify" width="16" className="text-default-400"/>}
                                        isClearable
                                        onClear={() => setTitleSearch("")}
                                        classNames={{base: "min-w-[200px] flex-1", inputWrapper: "h-8"}}
                                    />
                                    <Select
                                        size="sm"
                                        aria-label="Sort by"
                                        selectedKeys={[sort.column]}
                                        disallowEmptySelection
                                        onSelectionChange={(keys) => {
                                            const key = Array.from(keys)[0] as SortColumn | undefined;
                                            if (key) setSort(prev => ({column: key, direction: prev.direction}));
                                        }}
                                        className="w-40"
                                        classNames={{trigger: "h-8 min-h-8"}}
                                        startContent={<Icon icon="mdi:sort" width="14" className="text-default-400"/>}
                                    >
                                        {sortOptions.map(o => <SelectItem key={o.key}>{o.label}</SelectItem>)}
                                    </Select>
                                    <Button
                                        size="sm"
                                        variant="bordered"
                                        isIconOnly
                                        className="h-8 w-8 min-w-8"
                                        aria-label={sort.direction === "ascending" ? "Sort ascending" : "Sort descending"}
                                        onPress={() => setSort(prev => ({
                                            ...prev,
                                            direction: prev.direction === "ascending" ? "descending" : "ascending"
                                        }))}
                                    >
                                        <Icon icon={sort.direction === "ascending" ? "mdi:sort-ascending" : "mdi:sort-descending"} width="16"/>
                                    </Button>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    {hasTorrents && (
                                        <FilterChipButton label="Source" allValues={uniqueValues.sources} selected={sourceFilter} onSelectionChange={setSourceFilter}/>
                                    )}
                                    <FilterChipButton label="Quality" allValues={uniqueValues.qualities} selected={qualityFilter} onSelectionChange={setQualityFilter}/>
                                    <FilterChipButton label="Indexer" allValues={uniqueValues.indexers} selected={indexerFilter} onSelectionChange={setIndexerFilter}/>
                                    <FilterChipButton label="Language" allValues={uniqueValues.languages} selected={languageFilter} onSelectionChange={setLanguageFilter}/>
                                    <div className="ml-auto flex items-center gap-3">
                                        <Switch size="sm" isSelected={hideRejected} onValueChange={setHideRejected}>
                                            <span className="text-xs text-default-400">Hide rejected</span>
                                        </Switch>
                                        {(activeFilterCount > 0 || hideRejected || titleSearch) && (
                                            <Button size="sm" variant="light" className="text-danger" onPress={resetFilters}>
                                                Reset
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Results */}
                            {processedReleases.length === 0 ? (
                                <div className="flex flex-col items-center justify-center py-12 gap-2">
                                    <p className="text-sm text-default-400">No releases match these filters</p>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-1 py-2">
                                    {processedReleases.map(release => (
                                        <ReleaseRow key={release.guid} release={release} service={service}/>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
