// A row that scrolls sideways (season chips, the Details tab's cards) and
// keeps the focused view `inset` clear of both edges of the screen. Android
// scrolls such a row only until the focused view's edge shows, which leaves
// the last chip against the screen's edge with its ring cut off. Right past
// the last view does nothing (Android would otherwise jump to whatever lies
// right of it anywhere on the screen, such as the last card of the page);
// so does Left past the first with trapLeft, for a row with nothing left of it.
import {type ComponentRef, type ReactNode, useRef} from "react";
import {ScrollView, type ScrollViewInstance, type StyleProp, TVFocusGuideView, View, type ViewStyle} from "react-native";
import {tv} from "@playarr/theme";

interface Measurable {
    measureLayout?: (relativeTo: unknown, onSuccess: (x: number, y: number, width: number, height: number) => void, onFail?: () => void) => void;
}

export function SideScroll({children, inset = tv.safe.horizontal, contentStyle, trapLeft}: {
    children: ReactNode;
    /** Room kept between the focused view and the screen's sides. */
    inset?: number;
    /** The row's own style (gap, padding); its padding at the sides lines the first view up with the page. */
    contentStyle?: StyleProp<ViewStyle>;
    /** Left past the first view does nothing too (a row with nothing beside it); off, Left may leave the row (a pane beside a sidebar). */
    trapLeft?: boolean;
}) {
    const scroll = useRef<ScrollViewInstance>(null);
    const content = useRef<ComponentRef<typeof View>>(null);
    const x = useRef(0);
    const width = useRef(0);
    return (
        <TVFocusGuideView trapFocusRight trapFocusLeft={trapLeft}>
            <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} scrollEventThrottle={16}
                        onScroll={e => (x.current = e.nativeEvent.contentOffset.x)}
                        onLayout={e => (width.current = e.nativeEvent.layout.width)}>
                <View ref={content} style={[{flexDirection: "row"}, contentStyle]} onFocusCapture={e => {
                    const target = e.target as unknown as Measurable | null;
                    if (!target?.measureLayout || !content.current) return;
                    target.measureLayout(content.current, (left, _y, w) => {
                        let to: number | null = null;
                        if (left - inset < x.current) to = Math.max(0, left - inset);
                        else if (left + w + inset > x.current + width.current) to = left + w + inset - width.current;
                        if (to !== null) scroll.current?.scrollTo({x: to, animated: true});
                    }, () => {});
                }}>
                    {children}
                </View>
            </ScrollView>
        </TVFocusGuideView>
    );
}
