// A screen's grid of posters (a library, a collection, the watchlist, search
// results): FocusGrid at the TV's sizes, six across by default, with the card
// width worked out from the screen. Focus memory: Back from a title's page
// refocuses the card through NavProvider, and a grid drawn again (a tab
// switched back to, a library opened again from the bar) starts on the card
// last focused in it, by `restoreKey`, rather than on the first.
//
// A last row that isn't full is filled out with focus guides that lead back
// to the last card, so Right from it stays put instead of Android jumping up
// to the row above (the nearest card to the right). Not beside an A–Z rail,
// which Right from the last card reaches as from the end of any row.
import {type ReactElement, type ReactNode, type Ref, useMemo, useRef} from "react";
import {type NativeScrollEvent, type NativeSyntheticEvent, useWindowDimensions} from "react-native";
import {tv} from "@playarr/theme";
import {FocusGrid, type FocusGridHandle, type FocusGridItem} from "@playarr/ui-native";
import {FocusGuide, type GuideHandle} from "../tv";

/** The key last focused in each grid, by restoreKey, for as long as the app runs. */
const lastFocused = new Map<string, string>();

export interface PosterGridEntry<T> extends FocusGridItem<T> {
    /** The card's width: give it to PosterCard's `width`. */
    width: number;
}

/** The card width that fits `columns` across `available` with `gap` between. */
export function cardWidth(available: number, columns: number, gap: number = tv.gap.card) {
    return Math.floor((available - (columns - 1) * gap) / columns);
}

/** An empty place in the last row. */
interface Filler {
    filler: number;
}

type Slot<T> = { item: T } | Filler;

const isFiller = <T, >(slot: Slot<T>): slot is Filler => "filler" in slot;

/** The guides in the last row's empty places (by place), all leading to its last card. */
function useFillers() {
    const last = useRef<unknown>(null);
    const guides = useRef(new Map<number, GuideHandle>()).current;
    const refs = useRef(new Map<number, (guide: GuideHandle | null) => void>()).current;
    return useMemo(() => {
        const point = (guide: GuideHandle) => guide.setDestinations(last.current ? [last.current as object] : []);
        return {
            lastRef: (node: unknown) => {
                last.current = node;
                guides.forEach(point);
            },
            /** One ref callback per place, kept, so a guide isn't detached and attached again on every draw. */
            guideRef: (place: number) => {
                let fn = refs.get(place);
                if (!fn) {
                    fn = guide => {
                        if (!guide) {
                            guides.delete(place);
                            return;
                        }
                        guides.set(place, guide);
                        point(guide);
                    };
                    refs.set(place, fn);
                }
                return fn;
            },
        };
    }, [guides, refs]);
}

export function PosterGrid<T>({
    data, keyOf, renderItem, columns = 5, trailing = 0, inset = tv.safe.horizontal, restoreKey, autoFocus, initialFocusIndex,
    onEndReached, onViewableRange, onScroll, onFocusItem, header, footer, empty, ref, extraData,
    safeTop = 0, safeBottom = tv.safe.vertical,
}: {
    data: T[];
    keyOf: (item: T) => string;
    renderItem: (entry: PosterGridEntry<T>) => ReactNode;
    columns?: number;
    /** Width kept free at the right, such as for an A–Z rail beside the grid. */
    trailing?: number;
    inset?: number;
    /** Names this grid for focus memory, such as `library:${key}:${tab}`. Unset: no memory. */
    restoreKey?: string;
    /** With nothing to restore, focus the first card when the grid first fills. */
    autoFocus?: boolean;
    /** Start on this item instead of the remembered one (a list whose items load by page, where the key may not be loaded yet). */
    initialFocusIndex?: number;
    onEndReached?: () => void;
    onViewableRange?: (first: number, last: number) => void;
    onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onFocusItem?: (item: T, index: number) => void;
    header?: ReactElement;
    footer?: ReactElement;
    empty?: ReactElement;
    ref?: Ref<FocusGridHandle>;
    /** Changes when the cards' content changes without `data` changing (a page arrived), so they draw again. */
    extraData?: unknown;
    /** Room for the overscan margin when the grid's top is the screen's (a pushed page without the bar). */
    safeTop?: number;
    /** The same at the bottom; grids reach the screen's bottom, so on by default. */
    safeBottom?: number;
}) {
    const {width: screen} = useWindowDimensions();
    const width = cardWidth(screen - inset * 2 - trailing, columns);
    // Worked out once, when the grid first has items; after the first focus inside it, never again,
    // so a refetch can't pull focus back to it
    const start = useRef<{ settled: boolean; index?: number }>({settled: false});
    if (!start.current.settled && data.length) {
        const remembered = restoreKey ? lastFocused.get(restoreKey) : undefined;
        const at = remembered !== undefined ? data.findIndex(i => keyOf(i) === remembered) : -1;
        start.current = {settled: true, index: initialFocusIndex ?? (at >= 0 ? at : autoFocus ? 0 : undefined)};
    }
    const fillers = useFillers();
    // Beside an A–Z rail, Right from the last card goes to the rail (level with it, so Android picks it), as from any row's end
    const missing = !trailing && data.length % columns ? columns - data.length % columns : 0;
    const slots = useMemo<Slot<T>[]>(() => [
        ...data.map(item => ({item})),
        ...Array.from({length: missing}, (_, i) => ({filler: i})),
    ], [data, missing]);
    const lastIndex = data.length - 1;
    return (
        <FocusGrid<Slot<T>> ref={ref} data={slots} keyOf={s => isFiller(s) ? `filler-${s.filler}` : keyOf(s.item)} columns={columns} inset={inset}
                            initialFocusIndex={start.current.index} extraData={extraData} safeTop={safeTop} safeBottom={safeBottom}
                            onEndReached={onEndReached} onViewableRange={onViewableRange} onScroll={onScroll}
                            header={header} footer={footer} empty={empty}
                            onFocusItem={(slot, index) => {
                                if (isFiller(slot)) return;
                                start.current.index = undefined;
                                if (restoreKey) lastFocused.set(restoreKey, keyOf(slot.item));
                                onFocusItem?.(slot.item, index);
                            }}
                            renderItem={entry => {
                                const slot = entry.item;
                                if (isFiller(slot)) {
                                    return <FocusGuide ref={fillers.guideRef(slot.filler)} style={{width, flex: 1}}/>;
                                }
                                const focusRef = entry.index === lastIndex
                                    ? (node: unknown) => {
                                        entry.focusRef(node);
                                        fillers.lastRef(node);
                                    }
                                    : entry.focusRef;
                                return renderItem({...entry, item: slot.item, focusRef, width});
                            }}/>
    );
}
