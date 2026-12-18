// Home's rows: each a Shelf (a HubRow inside a FocusRow), so coming back to a
// row with the D-pad lands on the card you left there. Home scrolls under the
// top bar, so a row coming into focus is scrolled to sit just below the bar;
// Android would only scroll it until it touched the top, behind the bar.
// When rows above the focused one load, or a watch party's row comes or
// goes, the focused row is put back there.
//
// Rows also knows whether focus is on a card, for the remote's Menu key (the
// item menu): Home's content clears the mark as focus moves, and a card sets
// it again from its own onFocus (markCard).
import {createContext, type MutableRefObject, type ReactNode, useContext, useMemo, useRef} from "react";
import {Text, View} from "react-native";
import {tv} from "@playarr/theme";
import {Shelf, type ShelfKind} from "../ui";
import {textStyle} from "../Page";

export interface HomeRow<T> {
    key: string;
    title: string;
    items: T[] | undefined;
    keyOf: (item: T) => string;
    renderItem: (item: T) => ReactNode;
    /** For the placeholders while loading. */
    kind?: ShelfKind;
    loading?: boolean;
    /** "See all": the screen with all of them. */
    onSeeAll?: () => void;
}

interface Reveal {
    /** Scroll the row at `rowY` (inside Rows) to just under the bar. */
    to: (rowY: number) => void;
    /** The row focus is in, by key: it is scrolled back under the bar when rows above it come, go or change size. */
    active: MutableRefObject<string | null>;
}

const RevealContext = createContext<Reveal>({to: () => {}, active: {current: null}});

/** Called by a card as it takes focus, so Menu opens the item menu. */
const CardFocusContext = createContext<() => void>(() => {});

/** The onFocus to give every card on Home: Menu on it means the item menu. */
export const useMarkCard = () => useContext(CardFocusContext);

export function Row<T>({row}: { row: HomeRow<T> }) {
    const reveal = useContext(RevealContext);
    const y = useRef(0);
    if (!row.items?.length && !row.loading) return null;
    return (
        <View onLayout={e => {
            const next = e.nativeEvent.layout.y;
            const moved = Math.abs(next - y.current) > 1;
            y.current = next;
            // Rows above loaded, or a watch party came or went: keep the focused row where it was
            if (moved && reveal.active.current === row.key) reveal.to(next);
        }}
              // Blur comes before the next view's focus, so moving within the row or to another keeps this right
              onFocusCapture={() => (reveal.active.current = row.key)}
              onBlurCapture={() => {
                  if (reveal.active.current === row.key) reveal.active.current = null;
              }}>
            <Shelf title={row.title} items={row.items} keyOf={row.keyOf} renderItem={row.renderItem} kind={row.kind}
                   loading={row.loading} onSeeAll={row.onSeeAll} onFocusEnter={() => reveal.to(y.current)}/>
        </View>
    );
}

/** The heading over the first Discover row, as on the web and the phone. */
export function DiscoverHeading() {
    return (
        <Text className="text-foreground font-black" style={[textStyle("h1"), {paddingHorizontal: tv.safe.horizontal, paddingTop: 12}]}>
            Discover
        </Text>
    );
}

/** Where focus is on Home, for the Menu key. */
export function useCardFocus() {
    const onCard = useRef(false);
    return {
        onCard,
        /** For Home's content (onFocusCapture runs before the card's own onFocus). */
        clear: () => (onCard.current = false),
        mark: () => (onCard.current = true),
    };
}

/**
 * The rows under the hero, spaced as tv.gap.row. `scrollTo` scrolls Home's
 * ScrollView; Rows must be a direct child of its content, and each Row a
 * direct child of Rows (fragments are fine).
 */
export function Rows({children, scrollTo, markCard}: { children: ReactNode; scrollTo: (y: number) => void; markCard?: () => void }) {
    const top = useRef(0);
    const active = useRef<string | null>(null);
    const latest = useRef(scrollTo);
    latest.current = scrollTo;
    const reveal = useMemo<Reveal>(() => ({to: rowY => latest.current(Math.max(0, top.current + rowY - tv.nav.top)), active}), []);
    return (
        <View style={{gap: tv.gap.row, paddingBottom: tv.safe.vertical}} onLayout={e => (top.current = e.nativeEvent.layout.y)}>
            <RevealContext.Provider value={reveal}>
                <CardFocusContext.Provider value={markCard ?? (() => {})}>{children}</CardFocusContext.Provider>
            </RevealContext.Provider>
        </View>
    );
}
