// A titled row of cards on a TV page (a details page's Related or Extras, a
// person's films, search results, Home-like rows elsewhere): ui-native's
// HubRow inside a FocusRow, so coming back to the row lands on the card left
// there, and Right past its last card (or See all) does nothing instead of
// jumping to whatever lies right of it further down the screen. Left of the
// first card isn't held: search's shelves sit right of its keyboard. Inside a Page, the Page scrolls the row into view; Home has its own
// Rows (src/home/Rows.tsx), which keep the focused row under the bar.
import type {ReactNode} from "react";
import {TVFocusGuideView, View} from "react-native";
import {radius, tv} from "@playarr/theme";
import {HubRow, Skeleton} from "@playarr/ui-native";

/** The kinds of card a shelf holds, for its loading placeholders. */
export type ShelfKind = "poster" | "landscape" | "person";

const PLACEHOLDER: Record<ShelfKind, { width: number; height: number; rounded: number }> = {
    poster: {width: tv.card.poster - 6, height: Math.round((tv.card.poster - 6) * 1.5), rounded: radius.large},
    landscape: {width: tv.card.landscape - 6, height: Math.round((tv.card.landscape - 6) * 9 / 16), rounded: radius.large},
    person: {width: tv.card.person - 6, height: tv.card.person - 6, rounded: radius.full},
};

export function Shelf<T>({title, items, keyOf, renderItem, kind = "poster", loading, empty, onSeeAll, onFocusEnter}: {
    title: string;
    items: T[] | undefined;
    keyOf: (item: T) => string;
    renderItem: (item: T) => ReactNode;
    kind?: ShelfKind;
    /** Draw placeholders while the items load. */
    loading?: boolean;
    /** Said when there are none; without it an empty shelf is left out. */
    empty?: string;
    onSeeAll?: () => void;
    /** Focus came into the row from outside it. */
    onFocusEnter?: () => void;
}) {
    if (loading && !items?.length) {
        const p = PLACEHOLDER[kind];
        return (
            <View style={{paddingHorizontal: tv.safe.horizontal, gap: tv.gap.title}}>
                <Skeleton width={180} height={tv.text.h2.lineHeight}/>
                <View className="flex-row" style={{gap: tv.gap.card, paddingVertical: tv.rowPadding}}>
                    {[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} width={p.width} height={p.height} rounded={p.rounded}/>)}
                </View>
            </View>
        );
    }
    if (!items?.length && !empty) return null;
    return (
        // FocusRow's guide (autoFocus), also holding Right
        <TVFocusGuideView autoFocus trapFocusRight onFocusEnter={onFocusEnter}>
            <HubRow inset={tv.safe.horizontal} title={title} items={items ?? []} keyOf={keyOf} renderItem={renderItem} onSeeAll={onSeeAll} empty={empty}/>
        </TVFocusGuideView>
    );
}

/** A card's width for a shelf of `kind`. */
export const shelfCardWidth = (kind: ShelfKind) => kind === "poster" ? tv.card.poster : kind === "landscape" ? tv.card.landscape : tv.card.person;
