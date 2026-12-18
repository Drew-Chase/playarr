// Home's rows: each a HubRow inside a FocusRow, so coming back to a row with
// the D-pad lands on the card you left there. Home scrolls under the top
// bar, so a row coming into focus is scrolled to sit just below the bar;
// Android would only scroll it until it touched the top, behind the bar.
import {createContext, type ReactNode, useContext, useRef} from "react";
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

/** A row's place inside Rows, for scrolling it into view. */
const RevealContext = createContext<(rowY: number) => void>(() => {});

export function Row<T>({row}: { row: HomeRow<T> }) {
    const reveal = useContext(RevealContext);
    const y = useRef(0);
    if (!row.items.length) return null;
    return (
        <View onLayout={e => (y.current = e.nativeEvent.layout.y)}>
            <FocusRow onFocusEnter={() => reveal(y.current)}>
                <HubRow inset={tv.safe.horizontal} title={row.title} items={row.items} keyOf={row.keyOf} renderItem={row.renderItem}/>
            </FocusRow>
        </View>
    );
}

/**
 * The rows under the hero, spaced as tv.gap.row. `scrollTo` scrolls Home's
 * ScrollView; Rows must be a direct child of its content.
 */
export function Rows({children, scrollTo}: { children: ReactNode; scrollTo: (y: number) => void }) {
    const top = useRef(0);
    const reveal = (rowY: number) => scrollTo(Math.max(0, top.current + rowY - tv.nav.top));
    return (
        <View style={{gap: tv.gap.row, paddingBottom: tv.safe.vertical}} onLayout={e => (top.current = e.nativeEvent.layout.y)}>
            <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
        </View>
    );
}
