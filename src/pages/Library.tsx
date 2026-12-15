import {useParams, useSearchParams} from "react-router-dom";
import {
    Button,
    Dropdown,
    DropdownTrigger,
    DropdownMenu,
    DropdownItem,
    Tab,
    Tabs,
    Tooltip,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useQuery, keepPreviousData} from "@tanstack/react-query";
import {plexApi} from "../lib/plex.ts";
import {useLibraries, useLibraryPlaylists} from "../hooks/usePlex.ts";
import MediaCard from "../components/media/MediaCard.tsx";
import {useLibraryMaintenance, usePlexActivities} from "../hooks/useArr.ts";
import {useAuth} from "../providers/AuthProvider.tsx";
import CollectionsGrid from "../components/media/CollectionsGrid.tsx";
import SmartListModal from "../components/media/SmartListModal.tsx";
import SelectionBar, {SelectOverlay, useSelection} from "../components/media/SelectionBar.tsx";
import PlaylistsGrid from "../components/media/PlaylistsGrid.tsx";

/** Scan, refresh and analyze a whole library (owner only). */
function LibraryManageMenu({sectionKey, title}: { sectionKey: string; title: string }) {
    const {refresh, analyze, emptyTrash} = useLibraryMaintenance(sectionKey, title);
    const {data: activities} = usePlexActivities();
    const running = activities?.find(a => a.library_key === sectionKey);
    return (
        <Dropdown placement="bottom-end">
            <DropdownTrigger>
                <Button size="sm" radius="full" variant="flat" className="h-9 px-4 bg-content2/80 ring-1 ring-white/5 font-semibold"
                        startContent={<Icon icon="mdi:cog-outline" width="16" className="text-default-500"/>}
                        isLoading={refresh.isPending || analyze.isPending || emptyTrash.isPending}>
                    {running ? <span className="tabular-nums" title={running.title}>{running.progress >= 0 ? `${running.progress}%` : "Working…"}</span> : "Manage"}
                </Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="Manage library" onAction={(k) => {
                if (k === "scan") refresh.mutate(false);
                if (k === "refresh") refresh.mutate(true);
                if (k === "analyze") analyze.mutate();
                if (k === "trash") emptyTrash.mutate();
            }}>
                <DropdownItem key="scan" startContent={<Icon icon="mdi:folder-search-outline" width="18"/>}
                              description="Find new and removed files">
                    Scan Library Files
                </DropdownItem>
                <DropdownItem key="refresh" startContent={<Icon icon="mdi:database-refresh-outline" width="18"/>}
                              description="Replace details that aren't locked; slow on big libraries">
                    Refresh All Metadata
                </DropdownItem>
                <DropdownItem key="analyze" startContent={<Icon icon="mdi:chart-timeline-variant" width="18"/>}
                              description="Read every file's streams and bitrate">
                    Analyze Library
                </DropdownItem>
                <DropdownItem key="trash" startContent={<Icon icon="mdi:trash-can-outline" width="18"/>}
                              description="Remove items whose files are gone">
                    Empty Trash
                </DropdownItem>
            </DropdownMenu>
        </Dropdown>
    );
}

const SORT_OPTIONS = [
    {key: "titleSort", label: "Title", defaultDir: "asc" as const},
    {key: "year", label: "Year", defaultDir: "desc" as const},
    {key: "originallyAvailableAt", label: "Release Date", defaultDir: "desc" as const},
    {key: "rating", label: "Critic Rating", defaultDir: "desc" as const},
    {key: "audienceRating", label: "Audience Rating", defaultDir: "desc" as const},
    {key: "contentRating", label: "Content Rating", defaultDir: "asc" as const},
    {key: "duration", label: "Duration", defaultDir: "desc" as const},
    {key: "addedAt", label: "Date Added", defaultDir: "desc" as const},
    {key: "lastViewedAt", label: "Date Viewed", defaultDir: "desc" as const},
    {key: "mediaHeight", label: "Resolution", defaultDir: "desc" as const},
    {key: "mediaBitrate", label: "Bitrate", defaultDir: "desc" as const},
    {key: "random", label: "Randomly", defaultDir: "asc" as const},
];

const FILTER_OPTIONS = [
    {key: "all", label: "All"},
    {key: "unwatched", label: "Unwatched"},
    {key: "in_progress", label: "In Progress"},
];

const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")];

export default function Library() {
    const {key} = useParams<{ key: string }>();
    const {can, isGuest} = useAuth();
    const {data: libraries} = useLibraries();
    const library = libraries?.find(l => l.key === key);
    const [params, setParams] = useSearchParams();
    const hasCollections = library?.type === "movie" || library?.type === "show";
    const hasPlaylists = hasCollections || library?.type === "artist";
    const tab = params.get("tab");
    const view = tab === "collections" && hasCollections ? "collections" : tab === "playlists" && hasPlaylists ? "playlists" : "library";
    const [newSmart, setNewSmart] = useState<"collection" | "playlist" | null>(null);
    const playlists = useLibraryPlaylists(view === "playlists" ? key ?? "" : "", library?.type === "artist" ? "audio" : "video");

    const [sort, setSort] = useState("titleSort");
    const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
    const [filter, setFilter] = useState("all");
    const [activeLetter, setActiveLetter] = useState<string | null>(null);

    // Reset state when switching libraries
    useEffect(() => {
        setSort("titleSort");
        setSortDir("asc");
        setFilter("all");
    }, [key]);

    const sortParam = sort === "random" ? "" : `${sort}:${sortDir}`;

    // Fetch all items at once for client-side filtering and alphabet navigation.
    // keepPreviousData prevents flicker on sort changes, but we don't want stale
    // items from a different library showing while the new one loads.
    // Track which library key the current data belongs to so we can show a spinner
    // when switching libraries instead of displaying stale items.
    const dataKeyRef = useRef<string | undefined>(undefined);

    const {data, isLoading, isPlaceholderData} = useQuery({
        queryKey: ["plex", "library", key, "all", sortParam],
        queryFn: () => plexApi.getLibraryItems(key!, 0, 100000, sortParam || undefined),
        enabled: !!key,
        placeholderData: keepPreviousData,
    });

    // When fresh (non-placeholder) data arrives, record which library it's for
    if (data && !isPlaceholderData) dataKeyRef.current = key;

    const showSpinner = isLoading || (isPlaceholderData && dataKeyRef.current !== key);

    // Client-side filtering
    const filteredItems = useMemo(() => {
        if (!data?.items) return [];
        switch (filter) {
            case "unwatched":
                return data.items.filter(i => !i.viewCount || i.viewCount === 0);
            case "in_progress":
                return data.items.filter(i => i.viewOffset && i.viewOffset > 0);
            default:
                return data.items;
        }
    }, [data?.items, filter]);

    const selection = useSelection(filteredItems);
    const {exit: exitSelection} = selection;
    useEffect(() => exitSelection(), [key, view, exitSelection]);

    // Build letter → first item ratingKey map for alphabet sidebar
    const letterMap = useMemo(() => {
        if (sort !== "titleSort") return null;
        const map = new Map<string, string>();
        for (const item of filteredItems) {
            const ch = (item.titleSort || item.title).charAt(0).toUpperCase();
            const letter = /[A-Z]/.test(ch) ? ch : "#";
            if (!map.has(letter)) map.set(letter, item.ratingKey);
        }
        return map;
    }, [filteredItems, sort]);

    // Track which letter is currently in view
    const observerRef = useRef<IntersectionObserver | null>(null);
    const letterAnchorsRef = useRef<Map<string, HTMLElement>>(new Map());

    useEffect(() => {
        if (!letterMap) return;

        observerRef.current = new IntersectionObserver(
            (entries) => {
                // Find the topmost visible anchor
                const visible = entries
                    .filter(e => e.isIntersecting)
                    .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
                if (visible.length > 0) {
                    const letter = visible[0].target.getAttribute("data-letter");
                    if (letter) setActiveLetter(letter);
                }
            },
            {rootMargin: "-80px 0px -80% 0px"},
        );

        for (const el of letterAnchorsRef.current.values()) {
            observerRef.current.observe(el);
        }

        return () => {
            observerRef.current?.disconnect();
        };
    }, [letterMap, filteredItems]);

    const registerAnchor = useCallback((letter: string, el: HTMLElement | null) => {
        if (el) {
            letterAnchorsRef.current.set(letter, el);
            observerRef.current?.observe(el);
        } else {
            const prev = letterAnchorsRef.current.get(letter);
            if (prev) observerRef.current?.unobserve(prev);
            letterAnchorsRef.current.delete(letter);
        }
    }, []);

    const scrollToLetter = useCallback((letter: string) => {
        const el = letterAnchorsRef.current.get(letter);
        if (el) {
            const y = el.getBoundingClientRect().top + window.scrollY - 80;
            window.scrollTo({top: y, behavior: "smooth"});
        }
    }, []);

    const handleSortChange = (newSort: string) => {
        if (newSort === sort) return;
        const option = SORT_OPTIONS.find(o => o.key === newSort);
        setSort(newSort);
        if (option) setSortDir(option.defaultDir);
        window.scrollTo({top: 0});
    };

    const sortLabel = SORT_OPTIONS.find(o => o.key === sort)?.label || "Title";

    const libIcon = library?.type === "movie" ? "mdi:movie-open" : library?.type === "show" ? "mdi:television-classic" : "mdi:folder-play";

    return (
        <div className="relative">
            <div className={`px-4 md:px-12 lg:px-16 pt-6 pb-12 ${letterMap ? "md:mr-8" : ""}`}>
                {/* Library header */}
                <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
                    <div className="flex items-center gap-4 min-w-0">
                        <div className="hidden sm:flex w-12 h-12 rounded-2xl bg-primary/15 text-primary items-center justify-center ring-1 ring-primary/25 shrink-0">
                            <Icon icon={libIcon} width="26"/>
                        </div>
                        <div className="min-w-0">
                            <h1 className="text-2xl md:text-3xl font-extrabold truncate">{library?.title || "Library"}</h1>
                            <p className="text-sm text-default-500 mt-0.5">
                                {showSpinner ? "Loading…" : `${filteredItems.length.toLocaleString()} ${filteredItems.length === 1 ? "title" : "titles"}`}
                                {!showSpinner && filter !== "all" && data?.items ? ` of ${data.items.length.toLocaleString()}` : ""}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {view === "collections" && can("collections.manage") && (
                            <Button size="sm" radius="full" color="primary" variant="flat" className="h-9 px-4 font-semibold"
                                    startContent={<Icon icon="mdi:auto-fix" width="16"/>} onPress={() => setNewSmart("collection")}>
                                New smart collection
                            </Button>
                        )}
                        {view === "playlists" && !isGuest && (
                            <Button size="sm" radius="full" color="primary" variant="flat" className="h-9 px-4 font-semibold"
                                    startContent={<Icon icon="mdi:auto-fix" width="16"/>} onPress={() => setNewSmart("playlist")}>
                                New smart playlist
                            </Button>
                        )}
                        {can("libraries.manage") && key && <LibraryManageMenu sectionKey={key} title={library?.title ?? "the library"}/>}
                    </div>
                </div>

                {hasPlaylists && (
                    <Tabs aria-label="Library view" variant="underlined" color="primary" selectedKey={view} className="mb-2 -mt-2"
                          classNames={{tab: "px-0 mr-6 h-10", tabContent: "font-semibold", cursor: "w-full"}}
                          onSelectionChange={(k) => setParams(k === "library" ? {} : {tab: String(k)}, {replace: true})}>
                        <Tab key="library" title="Library"/>
                        {hasCollections ? <Tab key="collections" title="Collections"/> : null}
                        <Tab key="playlists" title="Playlists"/>
                    </Tabs>
                )}

                {view === "collections" && key ? <CollectionsGrid sectionId={key}/> : view === "playlists" ? (
                    <PlaylistsGrid playlists={playlists.data ?? []} isLoading={playlists.isLoading}
                                   emptyHint={`Choose Select to pick titles and add them to a new playlist, or make a smart playlist that fills itself from rules.`}/>
                ) : <>

                {/* Toolbar — sticks under the navbar */}
                <div className="sticky top-16 z-[15] -mx-4 md:-mx-12 lg:-mx-16 px-4 md:px-12 lg:px-16 py-3 mb-6 glass border-y border-white/5">
                    <div className="flex flex-wrap items-center gap-3">
                        <Tabs
                            aria-label="Filter"
                            radius="full"
                            size="sm"
                            color="primary"
                            selectedKey={filter}
                            onSelectionChange={(k) => {
                                setFilter(String(k));
                                window.scrollTo({top: 0});
                            }}
                            classNames={{
                                tabList: "bg-content2/80 ring-1 ring-white/5 p-1",
                                cursor: "shadow-glow",
                                tab: "px-4 h-8",
                                tabContent: "font-semibold text-default-600",
                            }}
                        >
                            {FILTER_OPTIONS.map(opt => <Tab key={opt.key} title={opt.label}/>)}
                        </Tabs>

                        <div className="ml-auto flex items-center gap-2">
                            {!isGuest && !selection.active && filteredItems.length > 0 && (
                                <Button size="sm" radius="full" variant="flat"
                                        startContent={<Icon icon="mdi:checkbox-multiple-marked-outline" width="16" className="text-default-500"/>}
                                        className="h-9 px-4 bg-content2/80 ring-1 ring-white/5 font-semibold"
                                        onPress={selection.start}>
                                    Select
                                </Button>
                            )}
                            <Dropdown>
                                <DropdownTrigger>
                                    <Button
                                        size="sm"
                                        radius="full"
                                        variant="flat"
                                        startContent={<Icon icon="mdi:sort" width="16" className="text-default-500"/>}
                                        endContent={<Icon icon="mdi:chevron-down" width="16" className="text-default-500"/>}
                                        className="h-9 px-4 bg-content2/80 ring-1 ring-white/5 font-semibold"
                                    >
                                        <span className="text-default-500 font-medium">Sort:</span> {sortLabel}
                                    </Button>
                                </DropdownTrigger>
                                <DropdownMenu
                                    aria-label="Sort by"
                                    selectionMode="single"
                                    selectedKeys={new Set([sort])}
                                    onSelectionChange={(keys) => {
                                        const selected = [...keys][0] as string;
                                        if (selected) handleSortChange(selected);
                                    }}
                                >
                                    {SORT_OPTIONS.map(opt => (
                                        <DropdownItem key={opt.key}>{opt.label}</DropdownItem>
                                    ))}
                                </DropdownMenu>
                            </Dropdown>

                            {sort !== "random" && (
                                <Tooltip content={sortDir === "asc" ? "Ascending" : "Descending"} delay={600} closeDelay={0}>
                                    <Button
                                        isIconOnly
                                        size="sm"
                                        radius="full"
                                        variant="flat"
                                        aria-label={sortDir === "asc" ? "Sort ascending" : "Sort descending"}
                                        onPress={() => setSortDir(d => d === "asc" ? "desc" : "asc")}
                                        className="h-9 w-9 bg-content2/80 ring-1 ring-white/5"
                                    >
                                        <Icon icon={sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"} width="18"/>
                                    </Button>
                                </Tooltip>
                            )}
                        </div>
                    </div>
                </div>

                {/* Content */}
                {showSpinner ? (
                    <div className="grid-posters">
                        {Array.from({length: 18}).map((_, i) => (
                            <div key={i}>
                                <div className="aspect-[2/3] rounded-xl bg-content2 animate-pulse"/>
                                <div className="mt-2 h-3 w-3/4 rounded-full bg-content2 animate-pulse"/>
                            </div>
                        ))}
                    </div>
                ) : filteredItems.length > 0 ? (
                    <div className="grid-posters">
                        {filteredItems.map((item, index) => {
                            let anchor: string | undefined;
                            if (letterMap) {
                                const ch = (item.titleSort || item.title).charAt(0).toUpperCase();
                                const letter = /[A-Z]/.test(ch) ? ch : "#";
                                if (letterMap.get(letter) === item.ratingKey) {
                                    anchor = letter;
                                }
                            }
                            return (
                                <div
                                    key={item.ratingKey}
                                    ref={anchor ? (el) => registerAnchor(anchor, el) : undefined}
                                    data-letter={anchor || undefined}
                                    className="pb-8 relative"
                                >
                                    <MediaCard item={item} variant={"portrait"} showProgress lazy/>
                                    <SelectOverlay selection={selection} index={index} item={item}/>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="flex flex-col items-center text-center py-20 gap-3">
                        <div className="w-16 h-16 rounded-2xl bg-content2 flex items-center justify-center">
                            <Icon icon="mdi:movie-open-outline" width="32" className="text-default-400"/>
                        </div>
                        <p className="font-semibold">Nothing here yet</p>
                        <p className="text-sm text-default-500">
                            {filter === "all" ? "This library is empty." : "No titles match this filter."}
                        </p>
                        {filter !== "all" && (
                            <Button size="sm" radius="full" variant="flat" onPress={() => setFilter("all")}>Show all</Button>
                        )}
                    </div>
                )}
                </>}
            </div>

            {view === "library" && <SelectionBar selection={selection} total={filteredItems.length}/>}
            {newSmart && key && <SmartListModal kind={newSmart} sectionId={key} onClose={() => setNewSmart(null)}/>}

            {/* Alphabet sidebar */}
            {view === "library" && letterMap && (
                <div className="hidden md:flex fixed right-2 top-1/2 -translate-y-1/2 flex-col items-center z-30 select-none py-2 px-0.5 rounded-full glass ring-1 ring-white/5">
                    {ALPHABET.map(letter => {
                        const hasItems = letterMap.has(letter);
                        const isActive = activeLetter === letter;
                        return (
                            <button
                                key={letter}
                                disabled={!hasItems}
                                onClick={() => scrollToLetter(letter)}
                                className={`text-[10px] font-semibold w-5 h-[18px] rounded-full flex items-center justify-center transition-colors ${
                                    isActive
                                        ? "bg-primary text-black"
                                        : hasItems
                                            ? "text-default-600 hover:text-primary"
                                            : "text-default-300 cursor-default"
                                }`}
                            >
                                {letter}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
