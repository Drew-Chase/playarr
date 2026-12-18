// Home's rows: each a HubRow inside a FocusRow, so coming back to a row with
// the D-pad lands on the card you left there.
import type {ReactNode} from "react";
import {View} from "react-native";
import {tv} from "@playarr/theme";
import {HubRow} from "@playarr/ui-native";
import {FocusRow} from "../tv";

export interface HomeRow<T> {
    key: string;
    title: string;
    items: T[];
    keyOf: (item: T) => string;
    renderItem: (item: T) => ReactNode;
}

export function Row<T>({row}: { row: HomeRow<T> }) {
    if (!row.items.length) return null;
    return (
        <FocusRow>
            <HubRow inset={tv.safe.horizontal} title={row.title} items={row.items} keyOf={row.keyOf} renderItem={row.renderItem}/>
        </FocusRow>
    );
}

/** The rows under the hero, spaced as tv.gap.row. */
export function Rows({children}: { children: ReactNode }) {
    return <View style={{gap: tv.gap.row, paddingBottom: tv.safe.vertical}}>{children}</View>;
}
