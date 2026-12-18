// The Library tab of a library, the phone's version of the web's LibraryGrid:
// watch state, the filter rules, saved views, sort and Select above a grid of
// posters that loads a page at a time as it scrolls, with an A–Z strip down
// the side to jump to a letter (drag along it, as in Contacts).
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {
    FlatList, type FlatListProps, type GestureResponderEvent, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View,
} from "react-native";
import {useRouter} from "expo-router";
import {DEFAULT_SORT, itemTypesFor, type LibraryView, type PlexLibrary, type SmartItemType, type Watch} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, PosterCard, ScrollRow, Sheet, Skeleton} from "@playarr/ui-native";
import {useItemMenu} from "../item/ItemMenuProvider";
import {itemHref, posterOf, progressOf, subtitleOf} from "../media";
import {Empty} from "../Page";
import {useCan, useUser} from "../session";
import {ActiveFilters, FilterSheet, useFilterCatalog} from "./filters";
import {SelectionBar, SelectMark, useSelection} from "./selection";
import {SmartListSheet, type SmartKind} from "./smart";
import {fromQuery, toQuery, useLibraryBrowse} from "./view";
import {ScrollView as SideScroll} from "react-native-gesture-handler";
import {useCurrentView, ViewsSheet} from "./views";

/** The web's sorts for movies and shows (LibraryGrid), each with the direction it starts in. */
const SORTS: { key: string; title: string; defaultDirection?: string }[] = [
    {key: "titleSort", title: "Title"},
    {key: "year", title: "Year", defaultDirection: "desc"},
    {key: "originallyAvailableAt", title: "Release date", defaultDirection: "desc"},
    {key: "rating", title: "Critic rating", defaultDirection: "desc"},
    {key: "audienceRating", title: "Audience rating", defaultDirection: "desc"},
    {key: "userRating", title: "Your rating", defaultDirection: "desc"},
    {key: "contentRating", title: "Content rating"},
    {key: "duration", title: "Duration", defaultDirection: "desc"},
    {key: "addedAt", title: "Date added", defaultDirection: "desc"},
    {key: "lastViewedAt", title: "Date viewed", defaultDirection: "desc"},
    {key: "mediaHeight", title: "Resolution", defaultDirection: "desc"},
    {key: "mediaBitrate", title: "Bitrate", defaultDirection: "desc"},
    {key: "random", title: "Randomly"},
];

const WATCH: { key: "all" | Watch; title: string }[] = [
    {key: "all", title: "All"}, {key: "unwatched", title: "Unwatched"}, {key: "inProgress", title: "In progress"},
];

const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const STRIP = 22;
const GAP = 8;
const ROW_GAP = 14;

type Viewable = Parameters<NonNullable<FlatListProps<number>["onViewableItemsChanged"]>>[0];

/** Sort by a field; the direction is the button beside it. */
function SortSheet({sorts, sort, onChange, onClose}: {
    sorts: { key: string; title: string; defaultDirection?: string }[]; sort: string; onChange: (sort: string) => void; onClose: () => void;
}) {
    const {height} = useWindowDimensions();
    const [key] = sort.split(":");
    return (
        <Sheet isOpen onClose={onClose} title="Sort by">
            <ScrollView style={{maxHeight: height * 0.6}}>
                {sorts.map(s => (
                    <Pressable key={s.key} className="flex-row items-center justify-between py-3 px-1" accessibilityRole="button"
                               accessibilityState={{selected: s.key === key}}
                               onPress={() => {
                                   if (s.key !== key) onChange(s.key === "random" ? "random" : `${s.key}:${s.defaultDirection ?? "asc"}`);
                                   onClose();
                               }}>
                        <Text className={s.key === key ? "text-primary text-base font-medium" : "text-foreground text-base"}>{s.title}</Text>
                        {s.key === key ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                    </Pressable>
                ))}
            </ScrollView>
        </Sheet>
    );
}

/** The letters down the side; a tap or a drag jumps to the first title under it. */
function LetterStrip({index, active, onJump}: { index: Map<string, number>; active: string | null; onJump: (at: number) => void }) {
    const [height, setHeight] = useState(0);
    const last = useRef<string | null>(null);
    const at = (e: GestureResponderEvent) => {
        if (!height) return;
        const letter = ALPHABET[Math.max(0, Math.min(ALPHABET.length - 1, Math.floor(e.nativeEvent.locationY / (height / ALPHABET.length))))];
        if (letter === last.current) return;
        last.current = letter;
        // A letter with no titles jumps to the next one that has some
        const next = ALPHABET.slice(ALPHABET.indexOf(letter)).find(l => index.has(l));
        if (next) onJump(index.get(next)!);
    };
    return (
        <View className="absolute right-0 top-0 bottom-0 justify-center" style={{width: STRIP}}>
            <View onLayout={e => setHeight(e.nativeEvent.layout.height)}
                  onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
                  onResponderGrant={at} onResponderMove={at} onResponderRelease={() => (last.current = null)}
                  onResponderTerminationRequest={() => false}
                  accessibilityRole="adjustable" accessibilityLabel="Jump to a letter"
                  className="items-center py-1 rounded-full bg-content1/80" style={{width: STRIP - 4}}>
                {ALPHABET.map(l => (
                    <View key={l} pointerEvents="none" className={`w-4 h-4 rounded-full items-center justify-center ${active === l ? "bg-primary" : ""}`}>
                        <Text style={{fontSize: 10, fontWeight: "600", color: active === l ? colors.primary.foreground : index.has(l) ? colors.default[600] : colors.default[300]}}>{l}</Text>
                    </View>
                ))}
            </View>
        </View>
    );
}

type Open = "filters" | "sort" | "views" | "type" | null;

/** What a library of shows lists: shows, seasons or episodes. Other filters go with the change, as on the web. */
function TypeSheet({types, selected, onChange, onClose}: {
    types: { key: SmartItemType; label: string }[]; selected: SmartItemType; onChange: (t: SmartItemType) => void; onClose: () => void;
}) {
    return (
        <Sheet isOpen onClose={onClose} title="Show">
            <View>
                {types.map(t => (
                    <Pressable key={t.key} className="flex-row items-center justify-between py-3 px-1" accessibilityRole="button"
                               accessibilityState={{selected: t.key === selected}}
                               onPress={() => {
                                   if (t.key !== selected) onChange(t.key);
                                   onClose();
                               }}>
                        <Text className={t.key === selected ? "text-primary text-base font-medium" : "text-foreground text-base"}>{t.label}</Text>
                        {t.key === selected ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                    </Pressable>
                ))}
            </View>
        </Sheet>
    );
}

/** Everything in a library: filters, sort, saved views, Select and the A–Z strip over a paged poster grid. */
export function LibraryGrid({library, view, onChange, bottomInset = 0}: {
    library: PlexLibrary;
    view: LibraryView;
    onChange: (view: LibraryView) => void;
    /** Room the selection bar leaves at the bottom (a pushed page's safe area). */
    bottomInset?: number;
}) {
    const router = useRouter();
    const menu = useItemMenu();
    const can = useCan();
    const isGuest = !!useUser().isGuest;
    const {width} = useWindowDimensions();
    const sectionId = library.key;
    const types = itemTypesFor(library.type);
    const defaultType = types[0].key;
    const query = toQuery(view, defaultType);
    const {data: catalog} = useFilterCatalog(sectionId, view.itemType);
    const {source, letters, version, setRange, isLoading, error, refetch, refresh} = useLibraryBrowse(sectionId, view);
    const current = useCurrentView(sectionId, query);
    const [open, setOpen] = useState<Open>(null);
    const [smart, setSmart] = useState<SmartKind | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [top, setTop] = useState(0);
    const list = useRef<FlatList<number>>(null);

    const change = (next: Partial<LibraryView>) => {
        onChange({...view, ...next, sort: "sort" in next ? next.sort ?? DEFAULT_SORT : view.sort});
        list.current?.scrollToOffset({offset: 0, animated: false});
    };

    const selection = useSelection(source);
    const {exit: exitSelection} = selection;
    useEffect(() => exitSelection(), [sectionId, query, exitSelection]);

    const total = source.total;
    const showLetters = !!letters && total > 0;
    const columns = Math.max(3, Math.floor((width - 16 - (showLetters ? STRIP : 0)) / 150));
    const cardWidth = Math.floor((width - 16 - (showLetters ? STRIP : 0) - (columns - 1) * GAP) / columns);
    // The poster, the gap under it, the title and the line under that, as PosterCard draws them
    const rowHeight = Math.ceil((cardWidth - 6) * 1.5) + 50 + ROW_GAP;
    const rows = useMemo(() => Array.from({length: Math.ceil(total / columns)}, (_, i) => i), [total, columns]);

    // Which items are on screen, so their pages load
    const onViewable = useRef<(info: Viewable) => void>(() => undefined);
    onViewable.current = ({viewableItems}) => {
        const shown = viewableItems.map(v => v.item).filter((r): r is number => typeof r === "number");
        if (!shown.length) return;
        const first = Math.min(...shown), last = Math.max(...shown);
        setRange(first * columns, (last + 1) * columns - 1);
        setTop(first * columns);
    };
    const viewable = useCallback((info: Viewable) => onViewable.current(info), []);

    const narrowed = view.rules.length > 0 || !!view.watch;
    const noun = view.itemType === defaultType ? "title" : view.itemType;
    const count = isLoading ? "Loading…" : error ? "" : `${total.toLocaleString()} ${total === 1 ? noun : `${noun}s`}${narrowed ? (total === 1 ? " matches" : " match") : ""}`;
    const [sortKey, sortDir = "asc"] = view.sort.split(":");
    const sorts = view.itemType === "movie" || view.itemType === "show" || !catalog?.sorts.length ? SORTS : catalog.sorts;

    // Plex groups everything outside A–Z under "#" or its own character
    const letterIndex = useMemo(() => {
        const out = new Map<string, number>();
        for (const l of letters ?? []) {
            const key = /^[A-Z]$/.test(l.letter) ? l.letter : "#";
            if (!out.has(key)) out.set(key, l.index);
        }
        return out;
    }, [letters]);
    const activeLetter = letters?.reduce<string | null>((at, l) => l.index <= top ? l.letter : at, null) ?? null;
    const active = activeLetter && (/^[A-Z]$/.test(activeLetter) ? activeLetter : "#");

    const watchable = library.type === "movie" || library.type === "show";
    const barBottom = 12 + bottomInset;

    return (
        <View className="flex-1">
            <View className="gap-2 pb-2">
                <ScrollRow ScrollComponent={SideScroll} contentContainerStyle={{gap: 8, paddingHorizontal: 12, alignItems: "center"}}>
                    {watchable ? WATCH.map(w => {
                        const on = (view.watch ?? "all") === w.key;
                        return <Button key={w.key} size="sm" pill variant={on ? "solid" : "flat"} color={on ? "primary" : "default"}
                                       onPress={() => !on && change({watch: w.key === "all" ? undefined : w.key})}>{w.title}</Button>;
                    }) : null}
                    {types.length > 1 ? (
                        <Button size="sm" pill variant="flat" color={view.itemType !== defaultType ? "primary" : "default"} icon="mdi:layers-outline"
                                accessibilityLabel={`Showing ${types.find(t => t.key === view.itemType)?.label ?? ""}`}
                                onPress={() => setOpen("type")}>{types.find(t => t.key === view.itemType)?.label ?? "Shows"}</Button>
                    ) : null}
                    <Button size="sm" pill variant="flat" color={view.rules.length ? "primary" : "default"} icon="mdi:filter-variant"
                            onPress={() => setOpen("filters")}>{view.rules.length ? `Filters (${view.rules.length})` : "Filters"}</Button>
                    {!isGuest ? (
                        <Button size="sm" pill variant="flat" color={current ? "primary" : "default"} icon={current ? "mdi:bookmark" : "mdi:bookmark-outline"}
                                onPress={() => setOpen("views")}>{current?.name ?? "Views"}</Button>
                    ) : null}
                    <Button size="sm" pill variant="flat" icon="mdi:sort" onPress={() => setOpen("sort")}>
                        {sorts.find(s => s.key === sortKey)?.title ?? "Title"}
                    </Button>
                    {sortKey !== "random" ? (
                        <Button size="sm" pill variant="flat" icon={sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"}
                                accessibilityLabel={sortDir === "asc" ? "Sorted ascending" : "Sorted descending"}
                                onPress={() => change({sort: `${sortKey}:${sortDir === "asc" ? "desc" : "asc"}`})}/>
                    ) : (
                        <Button size="sm" pill variant="flat" icon="mdi:shuffle-variant" accessibilityLabel="Shuffle again"
                                onPress={() => void refetch()}/>
                    )}
                    {!isGuest && total > 0 ? (
                        <Button size="sm" pill variant={selection.active ? "solid" : "flat"} color={selection.active ? "primary" : "default"}
                                icon="mdi:checkbox-multiple-marked-outline" onPress={selection.active ? selection.exit : selection.start}>
                            {selection.active ? "Done" : "Select"}
                        </Button>
                    ) : null}
                </ScrollRow>
                <ActiveFilters view={view} catalog={catalog} sectionId={sectionId} onChange={change} onOpen={() => setOpen("filters")}/>
                {count ? <Text className="text-default-500 text-xs px-4">{selection.active ? "Tap to pick titles; hold to pick everything since the last one" : count}</Text> : null}
            </View>

            {isLoading ? (
                <View className="flex-row flex-wrap px-2" style={{gap: GAP}}>
                    {Array.from({length: columns * 3}, (_, i) => <Skeleton key={i} width={cardWidth - 6} height={(cardWidth - 6) * 1.5} rounded={14}/>)}
                </View>
            ) : error ? (
                <View className="items-center py-16 gap-3 px-6">
                    <Text className="text-foreground font-semibold">Couldn't load this library</Text>
                    <Text className="text-default-500 text-sm text-center">{view.rules.length ? "Plex may not know one of these filters." : "Plex didn't answer."}</Text>
                    <Button size="sm" variant="flat" pill onPress={() => void refetch()}>Try again</Button>
                </View>
            ) : total === 0 ? (
                <View className="items-center">
                    <Empty icon={<Icon icon={narrowed ? "mdi:filter-off-outline" : "mdi:movie-open-outline"} size={40} color={colors.default[400]}/>}
                           title={narrowed ? "No matches" : "Nothing here yet"}
                           text={narrowed ? "Nothing in this library fits these filters." : "This library is empty."}/>
                    {narrowed ? <Button size="sm" variant="flat" pill onPress={() => change({rules: [], matchAny: false, watch: undefined})}>Show all</Button> : null}
                </View>
            ) : (
                <View className="flex-1">
                    <FlatList
                        ref={list}
                        data={rows}
                        keyExtractor={r => String(r)}
                        extraData={`${version}|${selection.active}|${selection.chosen.length}`}
                        getItemLayout={(_, index) => ({length: rowHeight, offset: rowHeight * index, index})}
                        initialNumToRender={4}
                        windowSize={7}
                        maxToRenderPerBatch={4}
                        onViewableItemsChanged={viewable}
                        viewabilityConfig={{itemVisiblePercentThreshold: 1}}
                        contentContainerStyle={{paddingLeft: 8, paddingRight: 8 + (showLetters ? STRIP : 0), paddingBottom: selection.active ? 90 : 40}}
                        refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]}
                                                        onRefresh={async () => {
                                                            setRefreshing(true);
                                                            await refresh();
                                                            setRefreshing(false);
                                                        }}/>}
                        renderItem={({item: row}) => (
                            <View className="flex-row" style={{height: rowHeight, gap: GAP, overflow: "hidden"}}>
                                {Array.from({length: columns}, (_, c) => {
                                    const index = row * columns + c;
                                    if (index >= total) return <View key={c} style={{width: cardWidth}}/>;
                                    const item = source.itemAt(index);
                                    if (!item) return <View key={c} style={{width: cardWidth}}><Skeleton width={cardWidth - 6} height={(cardWidth - 6) * 1.5} rounded={14}/></View>;
                                    const on = selection.isSelected(item.ratingKey);
                                    return (
                                        <View key={c} style={{width: cardWidth}}>
                                            <PosterCard width={cardWidth} title={item.type === "episode" ? item.grandparentTitle ?? item.title : item.title}
                                                        subtitle={item.type === "episode" ? `${subtitleOf(item)} · ${item.title}` : subtitleOf(item)}
                                                        image={posterOf(item)} progress={progressOf(item)} watched={!!item.viewCount && !item.viewOffset}
                                                        onPress={() => selection.active ? selection.toggle(index, false) : router.push(itemHref(item))}
                                                        onLongPress={() => selection.active ? selection.toggle(index, true) : menu(item)}/>
                                            {selection.active ? <SelectMark on={on} width={cardWidth}/> : null}
                                        </View>
                                    );
                                })}
                            </View>
                        )}
                    />
                    {showLetters ? (
                        <LetterStrip index={letterIndex} active={active}
                                     onJump={at => rows.length && list.current?.scrollToIndex({index: Math.min(rows.length - 1, Math.floor(at / columns)), animated: false})}/>
                    ) : null}
                </View>
            )}

            <SelectionBar selection={selection} total={total} bottom={barBottom} sectionId={sectionId}/>

            {open === "type" ? (
                <TypeSheet types={types} selected={view.itemType} onClose={() => setOpen(null)}
                           onChange={itemType => change({itemType, rules: [], matchAny: false, sort: undefined})}/>
            ) : null}
            {open === "sort" ? <SortSheet sorts={sorts} sort={view.sort} onChange={sort => change({sort})} onClose={() => setOpen(null)}/> : null}
            {open === "filters" ? <FilterSheet view={view} sectionId={sectionId} types={types} onApply={change} onClose={() => setOpen(null)}/> : null}
            {open === "views" ? (
                <ViewsSheet sectionId={sectionId} query={query} filtered={view.rules.length > 0}
                            canPlaylist={!isGuest} canCollection={can("collections.manage")}
                            onOpen={q => {
                                onChange(fromQuery(q, defaultType, types.map(t => t.key)));
                                list.current?.scrollToOffset({offset: 0, animated: false});
                            }}
                            onSmart={kind => {
                                setOpen(null);
                                setSmart(kind);
                            }}
                            onClose={() => setOpen(null)}/>
            ) : null}
            {smart ? (
                <SmartListSheet kind={smart} library={library} onClose={() => setSmart(null)}
                                initial={{itemType: view.itemType, rules: view.rules, matchAny: view.matchAny, sort: view.sort === DEFAULT_SORT ? "" : view.sort}}/>
            ) : null}
        </View>
    );
}
