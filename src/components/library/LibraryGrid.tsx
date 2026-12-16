import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useSearchParams} from "react-router-dom";
import {Button, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {toast} from "sonner";
import {useLibraryBrowse} from "../../hooks/useLibraryBrowse.ts";
import {DEFAULT_SORT, readView, viewQuery, type LibraryView, type Watch} from "../../lib/browse.ts";
import {music} from "../../lib/music.ts";
import {itemTypesFor, type SmartItemType} from "../../lib/smart.ts";
import type {PlexLibrary} from "../../lib/types.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {TRACK_ROW, TrackRow} from "../music/TrackRow.tsx";
import MediaCard from "../media/MediaCard.tsx";
import SelectionBar, {SelectOverlay, useSelection} from "../media/SelectionBar.tsx";
import {ActiveFilters, FiltersModal, SavedViews, TOOL_BUTTON, useFilterCatalog} from "./LibraryFilters.tsx";
import PagedGrid, {type PagedGridHandle} from "./PagedGrid.tsx";

const SORTS: { key: string; title: string; defaultDirection?: string }[] = [
    {key: "titleSort", title: "Title"},
    {key: "year", title: "Year", defaultDirection: "desc"},
    {key: "originallyAvailableAt", title: "Release Date", defaultDirection: "desc"},
    {key: "rating", title: "Critic Rating", defaultDirection: "desc"},
    {key: "audienceRating", title: "Audience Rating", defaultDirection: "desc"},
    {key: "contentRating", title: "Content Rating"},
    {key: "duration", title: "Duration", defaultDirection: "desc"},
    {key: "addedAt", title: "Date Added", defaultDirection: "desc"},
    {key: "lastViewedAt", title: "Date Viewed", defaultDirection: "desc"},
    {key: "mediaHeight", title: "Resolution", defaultDirection: "desc"},
    {key: "mediaBitrate", title: "Bitrate", defaultDirection: "desc"},
    {key: "random", title: "Randomly"},
];

const MAX_QUEUED = 300;

const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

function SkeletonCard({type}: { type?: string }) {
    if (type === "track") return <div className="h-12 my-1 rounded-lg bg-content2/60 animate-pulse"/>;
    return (
        <div>
            <div className={`${type === "artist" ? "aspect-square rounded-full" : type === "album" ? "aspect-square rounded-xl" : "aspect-[2/3] rounded-xl"} bg-content2 animate-pulse`}/>
            <div className="mt-2 h-3 w-3/4 rounded-full bg-content2 animate-pulse"/>
        </div>
    );
}

/** Everything in a library: filters, sort, saved views and the A–Z bar over a paged poster grid. */
export default function LibraryGrid({library, onCount}: { library: PlexLibrary; onCount: (text: string) => void }) {
    const {isGuest} = useAuth();
    const sectionId = library.key;
    const filterable = ["movie", "show", "artist"].includes(library.type);
    const watchable = library.type === "movie" || library.type === "show";
    const musical = library.type === "artist";
    const types = itemTypesFor(library.type);
    const defaultType = types[0].key;
    const [params, setParams] = useSearchParams();
    const view = useMemo(() => readView(params, defaultType, types.map(t => t.key)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [params, defaultType]);
    const query = viewQuery(view, defaultType);
    const {data: catalog} = useFilterCatalog(sectionId, view.itemType, filterable);
    const {source, letters, setRange, isLoading, error, refetch} = useLibraryBrowse(sectionId, view, filterable, true);
    const [editing, setEditing] = useState(false);
    const [top, setTop] = useState(0);
    const grid = useRef<PagedGridHandle>(null);

    const open = useCallback((next: string) => {
        setParams(next, {replace: true});
        window.scrollTo({top: 0});
    }, [setParams]);
    const change = (next: Partial<LibraryView>) => open(viewQuery({
        ...view, ...next, sort: "sort" in next ? next.sort ?? DEFAULT_SORT : view.sort,
    }, defaultType));

    const selection = useSelection(source);
    const {exit: exitSelection} = selection;
    useEffect(() => exitSelection(), [sectionId, query, exitSelection]);

    const onRange = useCallback((first: number, last: number, visible: number) => {
        setRange(first, last);
        setTop(visible);
    }, [setRange]);

    const total = source.total;
    const narrowed = view.rules.length > 0 || !!view.watch;
    const noun = view.itemType === defaultType && !musical ? "title" : view.itemType;
    const count = isLoading ? "Loading…" : error ? "" : `${total.toLocaleString()} ${total === 1 ? noun : `${noun}s`}${narrowed ? " match" + (total === 1 ? "es" : "") : ""}`;
    useEffect(() => onCount(count), [count, onCount]);

    const [sortKey, sortDir = "asc"] = view.sort.split(":");
    const sorts = view.itemType === "movie" || view.itemType === "show" || !catalog?.sorts.length ? SORTS : catalog.sorts;
    const activeLetter = letters?.reduce<string | null>((at, l) => l.index <= top ? l.letter : at, null);
    // Plex groups everything outside A–Z under "#" or its own character
    const letterIndex = new Map<string, number>();
    for (const l of letters ?? []) {
        const key = /^[A-Z]$/.test(l.letter) ? l.letter : "#";
        if (!letterIndex.has(key)) letterIndex.set(key, l.index);
    }
    const active = activeLetter && (/^[A-Z]$/.test(activeLetter) ? activeLetter : "#");
    const tracks = view.itemType === "track";
    /** Play the list from one track on; the first few hundred are plenty to go on with. */
    const playFrom = async (index: number) => {
        try {
            music.play(await source.load(index, Math.min(total - 1, index + MAX_QUEUED - 1)));
        } catch {
            toast.error("The tracks didn't load");
        }
    };
    const episodes = view.itemType === "episode";

    return (
        <div className={letters ? "md:mr-8" : undefined}>
            {/* Toolbar — sticks under the navbar */}
            <div className={`sticky top-16 z-[15] -mx-4 md:-mx-12 lg:-mx-16 px-4 md:px-12 lg:px-16 py-3 mb-6 glass border-y border-white/5 ${letters ? "md:-mr-20 md:pr-20 lg:-mr-24 lg:pr-24" : ""}`}>
                <div className="flex flex-wrap items-center gap-3">
                    {watchable && (
                        <Tabs aria-label="Watched state" radius="full" size="sm" color="primary" selectedKey={view.watch ?? "all"}
                              onSelectionChange={k => {
                                  const watch = k === "all" ? undefined : k as Watch;
                                  if (watch !== view.watch) change({watch});
                              }}
                              classNames={{
                                  tabList: "bg-content2/80 ring-1 ring-white/5 p-1",
                                  cursor: "shadow-glow",
                                  tab: "px-4 h-8",
                                  tabContent: "font-semibold text-default-600",
                              }}>
                            <Tab key="all" title="All"/>
                            <Tab key="unwatched" title="Unwatched"/>
                            <Tab key="inProgress" title="In Progress"/>
                        </Tabs>
                    )}
                    {musical && (
                        <Tabs aria-label="What to show" radius="full" size="sm" color="primary" selectedKey={view.itemType}
                              // Filters and sorts belong to one kind of item
                              onSelectionChange={k => k !== view.itemType && change({itemType: k as SmartItemType, rules: [], matchAny: false, sort: DEFAULT_SORT})}
                              classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", cursor: "shadow-glow", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                            {types.map(t => <Tab key={t.key} title={t.label}/>)}
                        </Tabs>
                    )}
                    {filterable && (
                        <Button size="sm" radius="full" variant="flat" className={TOOL_BUTTON} onPress={() => setEditing(true)}
                                startContent={<Icon icon="mdi:filter-variant" width="16" className={view.rules.length ? "text-primary" : "text-default-500"}/>}>
                            Filters{view.rules.length ? ` (${view.rules.length})` : ""}
                        </Button>
                    )}
                    {filterable && !isGuest && <SavedViews sectionId={sectionId} query={query} onOpen={open}/>}

                    <div className="ml-auto flex items-center gap-2">
                        {!isGuest && !selection.active && total > 0 && (
                            <Button size="sm" radius="full" variant="flat" className={TOOL_BUTTON} onPress={selection.start}
                                    startContent={<Icon icon="mdi:checkbox-multiple-marked-outline" width="16" className="text-default-500"/>}>
                                Select
                            </Button>
                        )}
                        <Dropdown>
                            <DropdownTrigger>
                                <Button size="sm" radius="full" variant="flat" className={TOOL_BUTTON}
                                        startContent={<Icon icon="mdi:sort" width="16" className="text-default-500"/>}
                                        endContent={<Icon icon="mdi:chevron-down" width="16" className="text-default-500"/>}>
                                    <span className="text-default-500 font-medium">Sort:</span> {sorts.find(s => s.key === sortKey)?.title ?? "Title"}
                                </Button>
                            </DropdownTrigger>
                            <DropdownMenu aria-label="Sort by" selectionMode="single" selectedKeys={new Set([sortKey])}
                                          onSelectionChange={keys => {
                                              const key = [...keys][0] as string | undefined;
                                              if (!key || key === sortKey) return;
                                              const dir = sorts.find(s => s.key === key)?.defaultDirection ?? "asc";
                                              change({sort: key === "random" ? "random" : `${key}:${dir}`});
                                          }}>
                                {sorts.map(s => <DropdownItem key={s.key}>{s.title}</DropdownItem>)}
                            </DropdownMenu>
                        </Dropdown>
                        {sortKey !== "random" && (
                            <Tooltip content={sortDir === "asc" ? "Ascending" : "Descending"} delay={600} closeDelay={0}>
                                <Button isIconOnly size="sm" radius="full" variant="flat" className="h-9 w-9 bg-content2/80 ring-1 ring-white/5"
                                        aria-label={sortDir === "asc" ? "Sort ascending" : "Sort descending"}
                                        onPress={() => change({sort: `${sortKey}:${sortDir === "asc" ? "desc" : "asc"}`})}>
                                    <Icon icon={sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"} width="18"/>
                                </Button>
                            </Tooltip>
                        )}
                    </div>
                </div>
                {view.rules.length > 0 && (
                    <div className="mt-3">
                        <ActiveFilters view={view} catalog={catalog} sectionId={sectionId} onChange={change} onOpen={() => setEditing(true)}/>
                    </div>
                )}
            </div>

            {isLoading ? (
                <div><div className={tracks ? "" : "grid-posters"}>{Array.from({length: 18}, (_, i) => <SkeletonCard key={i} type={view.itemType}/>)}</div></div>
            ) : error ? (
                <div className="flex flex-col items-center text-center py-20 gap-3">
                    <p className="font-semibold">Couldn't load this library</p>
                    <p className="text-sm text-default-500">{view.rules.length ? "Plex may not know one of these filters." : "Plex didn't answer."}</p>
                    <Button size="sm" radius="full" variant="flat" onPress={() => void refetch()}>Try again</Button>
                </div>
            ) : total > 0 ? (
                <PagedGrid ref={grid} total={total} textHeight={episodes ? 92 : musical ? 48 : 76} aspect={musical ? 1 : 1.5} listRow={tracks ? TRACK_ROW : undefined} onRange={onRange} renderItem={index => {
                    const item = source.itemAt(index);
                    return (
                        <div key={item?.ratingKey ?? `at-${index}`} className="relative">
                            {item ? (
                                <>
                                    {tracks ? <TrackRow track={item} cover album onPlay={() => void playFrom(index)}/> : <MediaCard item={item} variant="portrait" showProgress/>}
                                    <SelectOverlay selection={selection} index={index} item={item}/>
                                </>
                            ) : <SkeletonCard type={view.itemType}/>}
                        </div>
                    );
                }}/>
            ) : (
                <div className="flex flex-col items-center text-center py-20 gap-3">
                    <div className="w-16 h-16 rounded-2xl bg-content2 flex items-center justify-center">
                        <Icon icon={musical ? "mdi:music" : "mdi:movie-open-outline"} width="32" className="text-default-400"/>
                    </div>
                    <p className="font-semibold">{narrowed ? "No matches" : "Nothing here yet"}</p>
                    <p className="text-sm text-default-500">{narrowed ? "Nothing in this library fits these filters." : "This library is empty."}</p>
                    {narrowed && <Button size="sm" radius="full" variant="flat" onPress={() => change({rules: [], matchAny: false, watch: undefined})}>Show all</Button>}
                </div>
            )}

            <SelectionBar selection={selection} total={total}/>
            {editing && <FiltersModal view={view} sectionId={sectionId} types={types} onApply={change} onClose={() => setEditing(false)}/>}

            {/* Alphabet sidebar */}
            {letters && total > 0 && (
                <div className="hidden md:flex fixed right-2 top-1/2 -translate-y-1/2 flex-col items-center z-30 select-none py-2 px-0.5 rounded-full glass ring-1 ring-white/5">
                    {ALPHABET.map(letter => {
                        const index = letterIndex.get(letter);
                        return (
                            <button key={letter} disabled={index === undefined} onClick={() => index !== undefined && grid.current?.scrollToIndex(index)}
                                    className={`text-[10px] font-semibold w-5 h-[18px] rounded-full flex items-center justify-center transition-colors ${
                                        active === letter
                                            ? "bg-primary text-black"
                                            : index !== undefined ? "text-default-600 hover:text-primary" : "text-default-300 cursor-default"}`}>
                                {letter}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
