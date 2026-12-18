// A virtualized grid for long lists (a library, search results) that loads
// the next page as the D-pad nears the end: focus scrolls the list, and the
// list asks for more. `initialFocusIndex` puts focus back on the item a
// person opened, after coming back to the grid. On a TV the grid scrolls
// itself so the focused row's ring and lift stay clear of its edges (Android
// would scroll only until the card's edge shows), and `ref` can jump to an
// item and focus it (an A–Z rail).
//
// Every row of a grid has the same height, so once the first row is drawn
// the grid tells the list where any row is (getItemLayout): a jump to the
// far end scrolls there at once instead of measuring its way down, and the
// rows there are drawn in one go.
import {type ComponentProps, type ReactElement, type ReactNode, type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState} from "react";
import {
    FlatList, type FlatListProps, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Platform, View,
} from "react-native";
import {tv} from "@playarr/theme";

export interface FocusGridItem<T> {
    item: T;
    index: number;
    /** Give it to the card's hasTVPreferredFocus. */
    preferredFocus: boolean;
    /** Give it to the card's `ref`, so `focusIndex` can reach it. */
    focusRef: (node: unknown) => void;
}

/** What a FocusGrid's `ref` can do. */
export interface FocusGridHandle {
    /** Scroll so the item at `index` shows. Cancels a focusIndex still waiting. */
    scrollToIndex: (index: number, animated?: boolean) => void;
    /**
     * Scroll to the item at `index` and focus it once it is drawn (its card
     * must take `focusRef`), however long its rows take to draw, up to a few
     * seconds.
     */
    focusIndex: (index: number) => void;
    scrollToTop: (animated?: boolean) => void;
}

/** A FlatList cell's props (react-native doesn't export the type by name). */
type CellProps<T> = ComponentProps<NonNullable<FlatListProps<T>["CellRendererComponent"]>>;

/** How long focusIndex waits for a far row to be drawn after scrolling to it. */
const FOCUS_WAIT_MS = 6000;
const FOCUS_EVERY_MS = 60;
/** While a far card isn't drawn, the scroll to it is made again every this many checks. */
const RESCROLL_EVERY = 5;
/** Focus asked of a drawn card that didn't arrive: asked again this many times. */
const FOCUS_RETRIES = 4;
/** After the last focus move of a burst, the focused row is checked again (Android may have scrolled after us). */
const SETTLE_MS = 220;
/** Moves closer together than this are a burst: scroll without animating, so each scroll lands before the next. */
const BURST_MS = 250;

interface Frames {
    rows: Map<number, { y: number; height: number }>;
    scrollY: number;
    height: number;
}

/** Where the focused row should scroll to, or null when it already shows with room to spare. */
function revealTo(frames: Frames, index: number, top: number, bottom: number, gap: number) {
    const row = frames.rows.get(index);
    const {scrollY, height} = frames;
    if (!row || !height) return null;
    // Going up to the first row: as much of the header above it as fits with the row
    if (row.y - top < scrollY) return index === 0 ? Math.max(0, Math.min(row.y - top, row.y + row.height - gap + bottom - height)) : Math.max(0, row.y - top);
    if (row.y + row.height + bottom > scrollY + height) return row.y + row.height + bottom - height;
    return null;
}

/**
 * Keeps the focused row `top` from the grid's top and `bottom` from its
 * bottom. The cells here are rows (FlatList groups items by numColumns); the
 * gap between rows is padding inside each row, so every row is the same
 * height and getItemLayout can place them. The first row's measures are
 * reported to `onRow`.
 */
function useRevealRow<T>(top: number, bottom: number, gap: number, onRow: (y: number, height: number, index: number) => void) {
    const list = useRef<FlatList<T>>(null);
    const frames = useRef<Frames>({rows: new Map(), scrollY: 0, height: 0});
    const focus = useRef({index: -1, at: 0, timer: null as ReturnType<typeof setTimeout> | null});
    const rowRef = useRef(onRow);
    rowRef.current = onRow;
    useEffect(() => () => {
        if (focus.current.timer) clearTimeout(focus.current.timer);
    }, []);
    const Cell = useMemo(() => function RevealRow({index, onLayout, onFocusCapture, style, children}: CellProps<T>) {
        return (
            <View style={[style, {paddingBottom: gap}]}
                  onLayout={e => {
                      const {y, height} = e.nativeEvent.layout;
                      frames.current.rows.set(index, {y, height});
                      rowRef.current(y, height, index);
                      onLayout?.(e);
                  }}
                  onFocusCapture={e => {
                      onFocusCapture?.(e);
                      const now = Date.now();
                      const burst = now - focus.current.at < BURST_MS;
                      focus.current.at = now;
                      focus.current.index = index;
                      const to = revealTo(frames.current, index, top, bottom, gap);
                      if (to !== null) list.current?.scrollToOffset({offset: to, animated: !burst});
                      // Once the D-pad rests, check again: a scroll Android made itself, or one cut short, may have left the row at the edge
                      if (focus.current.timer) clearTimeout(focus.current.timer);
                      focus.current.timer = setTimeout(() => {
                          focus.current.timer = null;
                          if (focus.current.index !== index) return;
                          const again = revealTo(frames.current, index, top, bottom, gap);
                          if (again !== null) list.current?.scrollToOffset({offset: again, animated: true});
                      }, SETTLE_MS);
                  }}>
                {children}
            </View>
        );
    }, [top, bottom, gap]);
    return {list, frames, Cell};
}

export function FocusGrid<T>({
    data, renderItem, keyOf, columns, onEndReached, initialFocusIndex, inset = tv.safe.horizontal,
    gap = tv.gap.card, header, footer, empty, ref, onViewableRange, onScroll, onFocusItem, edge = tv.rowPadding, extraData,
    safeTop = 0, safeBottom = 0,
}: {
    data: T[];
    renderItem: (entry: FocusGridItem<T>) => ReactNode;
    keyOf: (item: T) => string;
    columns: number;
    /** Load the next page; called while the last rows are still a screen or so away. */
    onEndReached?: () => void;
    /** The item focus starts on, such as the one opened before coming back. */
    initialFocusIndex?: number;
    /** Margin at the sides, lining the grid up with the rest of the screen. */
    inset?: number;
    /** Space between cards, across and down. */
    gap?: number;
    header?: ReactElement;
    footer?: ReactElement;
    empty?: ReactElement;
    ref?: Ref<FocusGridHandle>;
    /** The first and last item index on screen, such as for loading the pages they fall in. */
    onViewableRange?: (first: number, last: number) => void;
    onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
    /** An item took focus. */
    onFocusItem?: (item: T, index: number) => void;
    /** Room kept between the focused row and the grid's top and bottom on a TV (ring, lift and glow). */
    edge?: number;
    /**
     * More room at the grid's top or bottom when that edge is the screen's
     * (a pushed page without the bar, the bottom of every screen), so a
     * focused row stays inside the TV's overscan margin.
     */
    safeTop?: number;
    safeBottom?: number;
    /** Changes when what the cards draw changes without `data` changing (a page of items arrived), so the rows draw again. */
    extraData?: unknown;
}) {
    const isTV = Platform.isTV;
    // The first row's place and every row's height, once drawn; unset while rows differ (getItemLayout would misplace them)
    const [rows, setRows] = useState<{ y: number; height: number } | null>(null);
    const uneven = useRef(false);
    const onRow = (y: number, height: number, index: number) => {
        if (uneven.current || !isTV) return;
        if (index === 0) {
            if (!rows || Math.abs(rows.y - y) > 0.5 || Math.abs(rows.height - height) > 0.5) setRows({y, height});
        } else if (rows && Math.abs(rows.height - height) > 1 && index < Math.ceil(data.length / columns) - 1) {
            // A row of another height (not the last, which may be cut short by a footer's spacing): measure them all instead
            uneven.current = true;
            setRows(null);
        }
    };
    const {list, frames, Cell} = useRevealRow<T>(edge + safeTop, edge + safeBottom, gap, onRow);
    const nodes = useRef(new Map<number, unknown>()).current;
    const refs = useRef(new Map<number, (node: unknown) => void>()).current;
    /** An item focusIndex is waiting for, until it takes focus or time runs out. */
    const pending = useRef<{ index: number; until: number; retries: number; scrolled: boolean; tries: number } | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopWaiting = () => {
        pending.current = null;
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    useEffect(() => stopWaiting, []);
    const attempt = () => {
        timer.current = null;
        const want = pending.current;
        if (!want || !want.scrolled) return;
        if (Date.now() > want.until) {
            pending.current = null;
            return;
        }
        const node = nodes.get(want.index) as { requestTVFocus?: () => void } | undefined;
        if (node?.requestTVFocus) {
            // Drawn: ask for focus, and ask again only if it doesn't arrive (onFocusCapture below ends the wait)
            if (want.retries-- <= 0) {
                pending.current = null;
                return;
            }
            node.requestTVFocus();
            timer.current = setTimeout(attempt, FOCUS_EVERY_MS * 4);
        } else {
            // Not drawn yet. A grid that has just been drawn may not be tall enough yet for the scroll to
            // reach the row (it stops short): scroll there again now and then until the row is drawn
            if (++want.tries % RESCROLL_EVERY === 0) scrollRef.current(want.index, false);
            timer.current = setTimeout(attempt, FOCUS_EVERY_MS);
        }
    };
    const focusRef = (index: number) => {
        let fn = refs.get(index);
        if (!fn) {
            fn = (node: unknown) => {
                if (!node) {
                    nodes.delete(index);
                    return;
                }
                nodes.set(index, node);
                // The card focusIndex is waiting for is drawn: focus it as soon as it is laid out
                if (pending.current?.index === index) {
                    if (timer.current) clearTimeout(timer.current);
                    timer.current = setTimeout(attempt, 0);
                }
            };
            refs.set(index, fn);
        }
        return fn;
    };

    const rowStride = rows?.height ?? 0;
    const getItemLayout = isTV && rows && !uneven.current
        ? (_: unknown, index: number) => ({length: rowStride, offset: rows.y + index * rowStride, index})
        : undefined;
    // Rows can be placed without drawing them (or, rows of mixed heights, never will be)
    const placed = !isTV || !!getItemLayout || uneven.current;
    const scrollTo = (index: number, animated: boolean) => {
        const row = Math.floor(index / columns);
        if (row < 0 || index >= data.length) return;
        list.current?.scrollToIndex({index: row, animated, viewOffset: edge + safeTop});
    };
    const scrollRef = useRef(scrollTo);
    scrollRef.current = scrollTo;
    // A jump asked for before the first row was measured (the grid has just been drawn) scrolls once it is:
    // before, the list would guess where a far row is, and land rows away from it
    useEffect(() => {
        const want = pending.current;
        if (!placed || !want || want.scrolled) return;
        want.scrolled = true;
        want.until = Date.now() + FOCUS_WAIT_MS;
        scrollTo(want.index, false);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(attempt, FOCUS_EVERY_MS);
        // scrollTo and attempt read refs and props of this render
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [placed]);

    useImperativeHandle(ref, () => {
        return {
            scrollToIndex: (index, animated = true) => {
                stopWaiting();
                scrollTo(index, animated);
            },
            focusIndex: index => {
                stopWaiting();
                if (index < 0 || index >= data.length) return;
                pending.current = {index, until: Date.now() + FOCUS_WAIT_MS, retries: FOCUS_RETRIES, scrolled: placed, tries: 0};
                if (!placed) return;
                scrollTo(index, false);
                timer.current = setTimeout(attempt, FOCUS_EVERY_MS);
            },
            scrollToTop: (animated = true) => list.current?.scrollToOffset({offset: 0, animated}),
        };
        // attempt and stopWaiting read refs only
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [columns, data.length, edge, safeTop, list, nodes, placed]);

    // Rows up to the focused one have to exist before it can take focus.
    const focusRow = initialFocusIndex !== undefined ? Math.floor(initialFocusIndex / columns) : 0;
    const viewable = useRef(onViewableRange);
    viewable.current = onViewableRange;
    const columnsRef = useRef(columns);
    columnsRef.current = columns;
    const onViewableItemsChanged = useRef(({viewableItems}: { viewableItems: { index?: number | null }[] }) => {
        // FlatList reports each item of a viewable row, by the item's own index (not the row's)
        const items = viewableItems.map(v => v.index).filter((i): i is number => i != null);
        if (!items.length || !viewable.current) return;
        // Whole rows, for a row that is only partly filled in yet
        const first = Math.min(...items), last = Math.max(...items);
        viewable.current(first - first % columnsRef.current, last - last % columnsRef.current + columnsRef.current - 1);
    }).current;

    return (
        <FlatList
            ref={list}
            data={data}
            key={columns}
            numColumns={columns}
            extraData={extraData}
            keyExtractor={keyOf}
            initialNumToRender={Math.max(4, focusRow + 3)}
            // A TV draws posters slowly: three screens either side is room for a burst of the D-pad, and
            // a jump draws only that much before the cards under focus show
            {...isTV ? {windowSize: 7, maxToRenderPerBatch: 3, updateCellsBatchingPeriod: 30, getItemLayout} : null}
            // On a TV only this grid scrolls itself (RevealRow). Left to Android, a D-pad faster than the rows
            // are drawn scrolls past the last drawn row, and the scroller takes focus itself: no ring anywhere.
            // Off, the D-pad waits on the last drawn row instead, and the scroller can never take focus
            scrollEnabled={!isTV}
            // Android's FlatList detaches rows outside the scroller's bounds, and a detached card can't take
            // focus: the D-pad would stop at the screen's edge until the scroll caught up. Kept attached, it
            // moves on through every drawn row
            removeClippedSubviews={!isTV}
            onEndReached={onEndReached}
            onEndReachedThreshold={1.5}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            ListEmptyComponent={empty}
            showsVerticalScrollIndicator={false}
            onViewableItemsChanged={onViewableItemsChanged}
            {...isTV ? {CellRendererComponent: Cell} : null}
            onLayout={(e: LayoutChangeEvent) => (frames.current.height = e.nativeEvent.layout.height)}
            scrollEventThrottle={16}
            onScroll={e => {
                frames.current.scrollY = e.nativeEvent.contentOffset.y;
                onScroll?.(e);
            }}
            onScrollToIndexFailed={info => {
                // Rows not drawn yet have no size: go near it, then try again
                list.current?.scrollToOffset({offset: info.averageItemLength * info.index, animated: false});
                setTimeout(() => list.current?.scrollToIndex({index: info.index, animated: false, viewOffset: edge + safeTop}), FOCUS_EVERY_MS);
            }}
            columnWrapperStyle={columns > 1 ? {gap} : undefined}
            // Room for the focus ring and lift at the edges, as in HubRow. On a TV the rows carry the gap
            // under them (RevealRow), so getItemLayout's rows are all one height
            contentContainerStyle={{
                paddingHorizontal: inset,
                paddingTop: tv.rowPadding + (header ? 0 : safeTop),
                paddingBottom: (isTV ? Math.max(0, tv.rowPadding - gap) : tv.rowPadding) + safeBottom,
                ...isTV ? null : {gap},
            }}
            renderItem={({item, index}) => (
                <View onFocusCapture={() => {
                    // The card focusIndex waited for, or the D-pad moved elsewhere in the grid: either way the wait is over
                    if (pending.current) stopWaiting();
                    onFocusItem?.(item, index);
                }}>
                    {renderItem({item, index, preferredFocus: index === initialFocusIndex, focusRef: focusRef(index)})}
                </View>
            )}
        />
    );
}
