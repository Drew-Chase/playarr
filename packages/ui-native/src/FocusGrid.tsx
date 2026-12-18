// A virtualized grid for long lists (a library, search results) that loads
// the next page as the D-pad nears the end: focus scrolls the list, and the
// list asks for more. `initialFocusIndex` puts focus back on the item a
// person opened, after coming back to the grid.
import {type ReactElement, type ReactNode} from "react";
import {FlatList, View} from "react-native";
import {tv} from "@playarr/theme";

export interface FocusGridItem<T> {
    item: T;
    index: number;
    /** Give it to the card's hasTVPreferredFocus. */
    preferredFocus: boolean;
}

export function FocusGrid<T>({
    data, renderItem, keyOf, columns, onEndReached, initialFocusIndex, inset = tv.safe.horizontal,
    gap = tv.gap.card, header, footer, empty,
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
}) {
    // Rows up to the focused one have to exist before it can take focus.
    const focusRow = initialFocusIndex !== undefined ? Math.floor(initialFocusIndex / columns) : 0;
    return (
        <FlatList
            data={data}
            key={columns}
            numColumns={columns}
            keyExtractor={keyOf}
            initialNumToRender={Math.max(4, focusRow + 3)}
            onEndReached={onEndReached}
            onEndReachedThreshold={1.5}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            ListEmptyComponent={empty}
            columnWrapperStyle={columns > 1 ? {gap} : undefined}
            // Room for the focus ring and lift at the edges, as in HubRow
            contentContainerStyle={{paddingHorizontal: inset, paddingVertical: tv.rowPadding, gap}}
            renderItem={({item, index}) => (
                <View>{renderItem({item, index, preferredFocus: index === initialFocusIndex})}</View>
            )}
        />
    );
}
