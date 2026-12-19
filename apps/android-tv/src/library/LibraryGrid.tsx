// The Library tab of a library on a TV, the ten-foot version of the phone's
// LibraryGrid (apps/mobile/src/library/grid.tsx) and the web's: a row of
// buttons (Filters, Sort, Show, Views, Select, and Manage for people who may
// manage libraries) over a six-column poster grid that loads a page at a time
// as it comes into sight, with the A–Z rail at the right. Coming back from a
// title's page puts focus back on its card (NavProvider), and the grid
// remembers its card when the library is opened again (lastFocused below; far
// cards are scrolled to and focused after). Select mode picks many titles (OK one, hold OK everything
// since the last one, or Select all) and adds them to a playlist or a
// collection, or marks, refreshes, analyzes or merges them (selection.tsx).
// Views offers a new smart playlist or collection from the current filters.
import {memo, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState} from "react";
import {Text, useWindowDimensions, View} from "react-native";
import {useIsFocused} from "expo-router";
import {DEFAULT_SORT, itemTypesFor, type LibraryView, type PlexLibrary, type PlexMediaItem} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, type FocusGridHandle, Icon, PosterCard, Skeleton, toast} from "@playarr/ui-native";
import {
    fromQuery, LIBRARY_SORTS, posterOf, progressOf, subtitleOf, toQuery, useCan, useCurrentView, useFilterCatalog, useLibraryActivity,
    useLibraryBrowse, useSelection, useSelectionActions, useUser, WATCH_FILTERS,
} from "@playarr/app-native";
import {Empty, textStyle} from "../Page";
import {FocusRow, useBackHandler} from "../tv";
import {keyOfTarget, useItemMenu} from "../menu";
import {cardWidth, Failed, PosterGrid, useTvNav} from "../ui";
import {ManagePanel} from "../server/services/manage";
import {FilterPanel, RulesLine} from "./FilterPanel";
import {LetterRail, RAIL_WIDTH, railActive, railIndex} from "./LetterRail";
import {ShowPanel, SortPanel, ViewsPanel} from "./panels";
import {SelectionCollectionPanel, SelectionMorePanel, SelectionPlaylistPanel} from "./selection";
import {SmartListPanel} from "../lists/SmartListPanel";

const COLUMNS = 5;
/** Rows past the ones on screen whose pages load ahead, so cards are filled before the D-pad reaches them. */
const AHEAD_ROWS = 4;
const SELECTED = "rgba(255,255,255,0.16)";
/**
 * A remembered card this many rows down or nearer starts focused as the grid
 * is drawn. The grid draws every row down to that one at once, so a card
 * further down is reached by scrolling to it and focusing it after.
 */
const RESTORE_ROWS = 10;
/** A saved view's name on its button, cut short so the row of buttons fits. */
const VIEW_NAME_MOST = 18;

/** The card last focused in each library view (`library:<key>:<query>`), for as long as the app runs. */
const lastFocused = new Map<string, number>();

const shorten = (text: string, most: number) => text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text;

type Open = "filters" | "sort" | "show" | "views" | "playlist" | "collection" | "more" | "smart-playlist" | "smart-collection" | null;

/**
 * The check over a poster while selecting; inside the card's ring and lift.
 * White and square, a checkbox: green round checks already mean "watched"
 * (top right), and the green ring means focus.
 */
function SelectMark({on, width}: { on: boolean; width: number }) {
    return (
        <View pointerEvents="none" className="absolute rounded-large"
              style={{
                  left: 3, top: 3, width: width - 6, aspectRatio: 2 / 3, borderWidth: on ? 3 : 0, borderColor: colors.foreground,
                  backgroundColor: on ? SELECTED : "rgba(0,0,0,0.25)",
              }}>
            <View className="absolute top-2 left-2 w-7 h-7 items-center justify-center"
                  style={{borderRadius: 6, backgroundColor: on ? colors.foreground : "rgba(0,0,0,0.55)", borderWidth: on ? 0 : 2, borderColor: "rgba(255,255,255,0.8)"}}>
                {on ? <Icon icon="mdi:check-bold" size={18} color={colors.background}/> : null}
            </View>
        </View>
    );
}

/** What a card does when pressed, kept in a ref by the grid so the cards' props stay the same between renders. */
interface CardActions {
    press: (index: number) => void;
    hold: (index: number) => void;
    /** Focus left the card: the Menu key is no longer for it. */
    blur: (index: number) => void;
}

/**
 * One card of the grid. It is the same PosterCard while its page loads and
 * after, so a card the D-pad is on keeps focus when its title arrives; the
 * placeholder has as many lines as the title will, so the row keeps its
 * height. Memoized: the grid draws again as pages arrive and focus moves,
 * and only the cards whose title or selection changed draw again.
 */
const GridCard = memo(function GridCard({item, index, episodes, width, focusRef, preferredFocus, selecting, selected, actions}: {
    item: PlexMediaItem | undefined;
    index: number;
    /** The grid lists episodes (three lines a card). */
    episodes: boolean;
    width: number;
    focusRef: (node: unknown) => void;
    preferredFocus: boolean;
    selecting: boolean;
    selected: boolean;
    actions: RefObject<CardActions>;
}) {
    const episode = item ? item.type === "episode" : episodes;
    return (
        <View>
            <PosterCard ref={focusRef} hasTVPreferredFocus={preferredFocus} width={width}
                        title={item ? episode ? item.grandparentTitle ?? item.title : item.title : " "}
                        subtitle={item ? episode ? item.title : subtitleOf(item) ?? " " : " "}
                        detail={episode ? (item ? subtitleOf(item) : undefined) ?? " " : undefined}
                        image={item ? posterOf(item) : undefined} progress={item ? progressOf(item) : undefined}
                        watched={!!item?.viewCount && !item.viewOffset}
                        onPress={() => actions.current.press(index)} onLongPress={() => actions.current.hold(index)}
                        onBlur={() => actions.current.blur(index)}/>
            {selecting ? <SelectMark on={selected} width={width}/> : null}
        </View>
    );
});

/**
 * The Manage button: Plex's progress on this library while it works on it.
 * OK opens the library's tools (scan, refresh, analyze, empty trash,
 * optimize, and its settings in Settings › Libraries).
 */
function ManageButton({library, watching}: { library: PlexLibrary; watching: boolean }) {
    const [open, setOpen] = useState(false);
    // Plex's activities are polled only while this library is the screen and tab in front
    const running = useLibraryActivity(library.key, watching && !open);
    return (
        <>
            {running ? (
                <Button variant="flat" pill icon="mdi:cog-sync-outline" accessibilityLabel={`Manage library, ${running.title}`}
                        onPress={() => setOpen(true)}>
                    {running.progress >= 0 ? `${running.progress}%` : "Working…"}
                </Button>
            ) : <Button variant="flat" pill icon="mdi:cog-outline" accessibilityLabel="Manage library" onPress={() => setOpen(true)}/>}
            {open ? <ManagePanel library={library} onClose={() => setOpen(false)}/> : null}
        </>
    );
}

export function LibraryGrid({library, view, onChange, active, onCompact, focusFirst = false, onFocusFirst}: {
    library: PlexLibrary;
    view: LibraryView;
    onChange: (view: LibraryView) => void;
    /** This tab is the one shown, so Back may leave Select mode. */
    active: boolean;
    /** Focus went past the first row (true) or came back up (false): the screen folds its header away to show more of the grid. */
    onCompact: (compact: boolean) => void;
    /** Focus the first title once the grid has some (the focused view went away, as a picked category does). */
    focusFirst?: boolean;
    /** Ask for focusFirst (true), or it is done (false). */
    onFocusFirst?: (focus: boolean) => void;
}) {
    const nav = useTvNav();
    const can = useCan();
    const isGuest = !!useUser().isGuest;
    const sectionId = library.key;
    const types = itemTypesFor(library.type);
    const defaultType = types[0].key;
    const query = toQuery(view, defaultType);
    const {data: catalog} = useFilterCatalog(sectionId, view.itemType);
    const {source, letters, version, setRange, isLoading, error, refetch} = useLibraryBrowse(sectionId, view);
    const current = useCurrentView(sectionId, query);
    const [open, setOpen] = useState<Open>(null);
    /** The rail's letter: the focused title's, or the one the rail last moved the grid to. */
    const [railLetter, setRailLetter] = useState<string | null>(null);
    const grid = useRef<FocusGridHandle>(null);

    const selection = useSelection(source);
    const {exit: exitSelection} = selection;
    const chosenActions = useSelectionActions(selection.chosen);
    /** Something picked, or say so (a button disabled under focus drops it, so they stay enabled). */
    const withChosen = (next: Open) => () => {
        if (!selection.chosen.length) toast("Pick some titles first");
        else if (selection.loading) toast("Still selecting…");
        else setOpen(next);
    };
    useEffect(() => exitSelection(), [sectionId, query, exitSelection]);
    // Back leaves Select mode before it goes to the top bar (only while this screen is in front)
    const inFront = useIsFocused();
    useBackHandler(() => {
        exitSelection();
        return true;
    }, inFront && active && selection.active);
    // Deep in the grid the buttons and the tabs fold away; choosing titles keeps them, with the count, in sight
    const [deep, setDeep] = useState(false);
    const folded = deep && !selection.active;
    useEffect(() => onCompact(folded), [folded, onCompact]);
    // Back deep in the grid goes back up to its first title, where the buttons and tabs are; Back from there goes to the top bar
    useBackHandler(() => {
        grid.current?.scrollToTop(false);
        grid.current?.focusIndex(0);
        return true;
    }, inFront && active && folded);

    const change = (next: Partial<LibraryView>) => {
        onChange({...view, ...next, sort: "sort" in next ? next.sort ?? DEFAULT_SORT : view.sort});
        grid.current?.scrollToTop(false);
        setRailLetter(null);
        setDeep(false);
    };

    const total = source.total;
    const indices = useMemo(() => Array.from({length: total}, (_, i) => i), [total]);
    const railAt = useMemo(() => railIndex(letters), [letters]);
    const letterAt = (index: number) => setRailLetter(railActive(letters, index));
    // What the cards do, read when pressed: the cards' own props stay the same, so they needn't draw again
    const menu = useItemMenu();
    const actions = useRef<CardActions>({press: () => {}, hold: () => {}, blur: () => {}});
    actions.current = {
        press: index => {
            const item = source.itemAt(index);
            if (!item) return;
            if (selection.active) selection.toggle(index, false);
            else nav.item(item);
        },
        hold: index => {
            if (selection.active) selection.toggle(index, true);
            else {
                const item = source.itemAt(index);
                if (item) menu.item(item);
            }
        },
        blur: index => {
            const item = source.itemAt(index);
            if (item) menu.blur(keyOfTarget({kind: "plex", item}));
        },
    };
    const episodes = view.itemType === "episode";
    const showRail = !!letters && total > 0;
    const width = cardWidth(useWindowDimensions().width - tv.safe.horizontal * 2 - (showRail ? RAIL_WIDTH : 0), COLUMNS);

    // Where focus starts: the card last focused in this view, near ones as the grid is drawn, far ones after
    const memoryKey = `library:${sectionId}:${query}`;
    const remembered = lastFocused.get(memoryKey);
    const near = remembered !== undefined && remembered < total && remembered < RESTORE_ROWS * COLUMNS ? remembered : undefined;
    const startAt = near ?? (focusFirst && total > 0 ? 0 : undefined);
    const far = useRef<{ key: string; index: number } | null>(
        remembered !== undefined && remembered >= RESTORE_ROWS * COLUMNS ? {key: memoryKey, index: remembered} : null);
    useEffect(() => {
        const pending = far.current;
        if (!pending || isLoading || !total) return;
        far.current = null;
        if (pending.key === memoryKey && pending.index < total) grid.current?.focusIndex(pending.index);
    }, [isLoading, total, memoryKey]);

    const narrowed = view.rules.length > 0 || !!view.watch;
    const noun = view.itemType === defaultType ? "title" : view.itemType;
    const count = selection.active ? `${selection.chosen.length.toLocaleString()} selected`
        : isLoading || error ? "" : `${total.toLocaleString()} ${total === 1 ? noun : `${noun}s`}${narrowed ? (total === 1 ? " matches" : " match") : ""}`;
    const [sortKey, sortDir = "asc"] = view.sort.split(":");
    const sorts = view.itemType === "movie" || view.itemType === "show" || !catalog?.sorts.length ? LIBRARY_SORTS : catalog.sorts;
    const watchable = library.type === "movie" || library.type === "show";
    const watchTitle = WATCH_FILTERS.find(w => w.key === (view.watch ?? "all"))?.title ?? "All";
    const typeTitle = view.itemType !== defaultType ? types.find(t => t.key === view.itemType)?.label : undefined;
    const showLabel = [watchable ? watchTitle : null, typeTitle].filter(Boolean).join(" · ") || "All";

    const toolbar = (
        <View style={{paddingHorizontal: tv.safe.horizontal, gap: 8, paddingBottom: 4}}>
            {/* The buttons wrap rather than run off the screen when their labels are long (a saved view, "Unwatched · Episodes") */}
            <FocusRow trapRight style={{flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12}}>
                    {selection.active ? (
                        <>
                            {/* Not isLoading: a disabled button loses focus while the rest of the titles load */}
                            <Button key="all" variant="flat" pill
                                    onPress={selection.loading ? () => undefined : selection.chosen.length === total ? selection.clear : selection.selectAll}>
                                {selection.loading ? "Selecting…" : selection.chosen.length === total ? "Clear" : "Select all"}
                            </Button>
                            <Button key="playlist" variant="flat" pill icon="mdi:playlist-plus" onPress={withChosen("playlist")}>Add to playlist</Button>
                            {can("collections.manage") ? (
                                <Button key="collection" variant="flat" pill icon="mdi:folder-multiple-image"
                                        onPress={chosenActions.collectable || !selection.chosen.length ? withChosen("collection")
                                            : () => toast("Pick movies or shows from one library to add to a collection")}>Add to collection</Button>
                            ) : null}
                            <Button key="more" variant="flat" pill icon="mdi:dots-horizontal" accessibilityLabel="More actions"
                                    onPress={withChosen("more")}/>
                        </>
                    ) : (
                        <>
                            <Button key="filters" variant="flat" pill color={view.rules.length ? "primary" : "default"} icon="mdi:filter-variant"
                                    onPress={() => setOpen("filters")}>{view.rules.length ? `Filters (${view.rules.length})` : "Filters"}</Button>
                            <Button key="sort" variant="flat" pill
                                    icon={sortKey === "random" ? "mdi:shuffle-variant" : sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"}
                                    accessibilityLabel={`Sort: ${sorts.find(s => s.key === sortKey)?.title ?? "Title"}, ${sortDir === "asc" ? "ascending" : "descending"}`}
                                    onPress={() => setOpen("sort")}>{sorts.find(s => s.key === sortKey)?.title ?? "Title"}</Button>
                            {watchable || types.length > 1 ? (
                                <Button key="show" variant="flat" pill color={view.watch || typeTitle ? "primary" : "default"} icon="mdi:eye-outline"
                                        accessibilityLabel={`Show: ${showLabel}`} onPress={() => setOpen("show")}>{showLabel}</Button>
                            ) : null}
                            {!isGuest ? (
                                <Button key="views" variant="flat" pill color={current ? "primary" : "default"}
                                        icon={current ? "mdi:bookmark" : "mdi:bookmark-outline"} accessibilityLabel={current ? `Views: ${current.name}` : "Views"}
                                onPress={() => setOpen("views")}>
                                    {current ? shorten(current.name, VIEW_NAME_MOST) : "Views"}
                                </Button>
                            ) : null}
                        </>
                    )}
                    {!isGuest && (total > 0 || selection.active) ? (
                        <Button key="select" pill variant={selection.active ? "solid" : "flat"} color={selection.active ? "primary" : "default"}
                                icon={selection.active ? "mdi:check" : "mdi:checkbox-multiple-marked-outline"}
                                onPress={selection.active ? selection.exit : selection.start}>
                            {selection.active ? "Done" : "Select"}
                        </Button>
                    ) : null}
                    {can("libraries.manage") && !selection.active ? <ManageButton key="manage" library={library} watching={inFront && active}/> : null}
            </FocusRow>
            {/* How many, and the filters or the help for Select under the buttons, where the row of buttons leaves them room */}
            {count || selection.active || view.rules.length ? (
                <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
                    {count ? <Text className="text-default-500 font-semibold" style={textStyle("meta")} numberOfLines={1}>{count}</Text> : null}
                    {selection.active ? (
                        <Text className="text-default-500 flex-shrink" style={textStyle("meta")}>
                            OK picks a title. Hold OK to pick everything since the last one. Back stops selecting.
                        </Text>
                    ) : <RulesLine view={view} catalog={catalog} sectionId={sectionId}/>}
                </View>
            ) : null}
        </View>
    );

    let body: ReactNode;
    if (isLoading) {
        body = (
            <View className="flex-row" style={{paddingHorizontal: tv.safe.horizontal, paddingTop: tv.rowPadding, gap: tv.gap.card}}>
                {Array.from({length: COLUMNS}, (_, i) => <Skeleton key={i} width={width - 6} height={(width - 6) * 1.5} rounded={radius.large}/>)}
            </View>
        );
    } else if (error) {
        body = <Failed title="Couldn't load this library" error={view.rules.length ? new Error("Plex may not know one of these filters.") : error}
                       onRetry={() => void refetch()}/>;
    } else if (total === 0) {
        body = (
            <Empty icon={narrowed ? "mdi:filter-off-outline" : "mdi:movie-open-outline"} title={narrowed ? "No matches" : "Nothing here yet"}
                   text={narrowed ? "Nothing in this library fits these filters." : "This library is empty."}>
                {narrowed ? (
                    // The button goes away with the empty message, so the first title takes focus once there are some
                    <Button color="primary" onPress={() => {
                        onFocusFirst?.(true);
                        change({rules: [], matchAny: false, watch: undefined});
                    }}>Show all</Button>
                ) : null}
            </Empty>
        );
    } else {
        body = (
            <View className="flex-1">
                <PosterGrid key={query} ref={grid} data={indices} keyOf={String} columns={COLUMNS} trailing={showRail ? RAIL_WIDTH : 0}
                            initialFocusIndex={startAt}
                            // Pages arrive without the list of indices changing: the cards must draw again
                            extraData={`${version}|${selection.active}|${selection.chosen.length}`}
                            onViewableRange={(first, last) => {
                                setRange(first, Math.min(total - 1, last + AHEAD_ROWS * COLUMNS));
                            }}
                            onFocusItem={(_, index) => {
                                lastFocused.set(memoryKey, index);
                                // The Menu key opens this card's menu (not while picking titles)
                                const focusedItem = source.itemAt(index);
                                if (focusedItem && !selection.active) menu.focus({kind: "plex", item: focusedItem});
                                if (focusFirst) onFocusFirst?.(false);
                                setDeep(index >= COLUMNS);
                                letterAt(index);
                            }}
                            renderItem={({item: index, width: w, focusRef, preferredFocus}) => {
                                const item = source.itemAt(index);
                                return (
                                    <GridCard item={item} index={index} episodes={episodes} width={w} focusRef={focusRef} preferredFocus={preferredFocus}
                                              selecting={selection.active} selected={!!item && selection.isSelected(item.ratingKey)}
                                              actions={actions}/>
                                );
                            }}/>
                {showRail ? (
                    <View className="absolute top-0 bottom-0" style={{right: tv.safe.horizontal - 8, width: RAIL_WIDTH}}>
                        <LetterRail index={railAt} active={railLetter ?? railActive(letters, 0)}
                                    onPreview={at => {
                                        grid.current?.scrollToIndex(at, false);
                                        letterAt(at);
                                    }}
                                    onJump={at => grid.current?.focusIndex(at)}/>
                    </View>
                ) : null}
            </View>
        );
    }

    return (
        <View className="flex-1">
            {/* Focus in the buttons unfolds the header again, in case it came here some other way than up the grid */}
            <View style={{display: folded ? "none" : "flex"}} onFocusCapture={() => setDeep(false)}>{toolbar}</View>
            {body}
            {open === "filters" ? <FilterPanel view={view} sectionId={sectionId} onApply={change} onClose={() => setOpen(null)}/> : null}
            {open === "sort" ? (
                <SortPanel sorts={sorts} sort={view.sort} onChange={sort => change({sort})} onShuffle={() => void refetch()} onClose={() => setOpen(null)}/>
            ) : null}
            {open === "show" ? <ShowPanel view={view} watchable={watchable} types={types} onChange={change} onClose={() => setOpen(null)}/> : null}
            {open === "views" ? (
                <ViewsPanel sectionId={sectionId} query={query} filtered={view.rules.length > 0}
                            canPlaylist={!isGuest} canCollection={can("collections.manage")}
                            onOpen={q => {
                                onChange(fromQuery(q, defaultType, types.map(t => t.key)));
                                grid.current?.scrollToTop(false);
                            }}
                            onNewSmart={kind => setOpen(kind === "playlist" ? "smart-playlist" : "smart-collection")}
                            onClose={() => setOpen(null)}/>
            ) : null}
            {open === "smart-playlist" || open === "smart-collection" ? (
                <SmartListPanel kind={open === "smart-playlist" ? "playlist" : "collection"} sectionId={sectionId}
                                initial={{itemType: view.itemType, rules: view.rules, matchAny: view.matchAny,
                                    sort: view.sort !== DEFAULT_SORT ? view.sort : undefined}}
                                onClose={() => setOpen(null)}/>
            ) : null}
            {open === "playlist" ? <SelectionPlaylistPanel items={selection.chosen} onClose={() => setOpen(null)}/> : null}
            {open === "collection" ? <SelectionCollectionPanel items={selection.chosen} sectionId={sectionId} onClose={() => setOpen(null)}/> : null}
            {open === "more" ? <SelectionMorePanel items={selection.chosen} onExit={exitSelection} onClose={() => setOpen(null)}/> : null}
        </View>
    );
}
