// A row that scrolls sideways (season chips, the Details tab's cards) and
// keeps the focused view `inset` clear of both edges of the screen. Android
// scrolls such a row only until the focused view's edge shows, which leaves
// the last chip against the screen's edge with its ring cut off.
import {type ComponentRef, type ReactNode, useRef} from "react";
import {ScrollView, type ScrollViewInstance, type StyleProp, View, type ViewStyle} from "react-native";
import {tv} from "@playarr/theme";

interface Measurable {
    measureLayout?: (relativeTo: unknown, onSuccess: (x: number, y: number, width: number, height: number) => void, onFail?: () => void) => void;
}

export function SideScroll({children, inset = tv.safe.horizontal, contentStyle}: {
    children: ReactNode;
    /** Room kept between the focused view and the screen's sides. */
    inset?: number;
    /** The row's own style (gap, padding); its padding at the sides lines the first view up with the page. */
    contentStyle?: StyleProp<ViewStyle>;
}) {
    const scroll = useRef<ScrollViewInstance>(null);
    const content = useRef<ComponentRef<typeof View>>(null);
    const x = useRef(0);
    const width = useRef(0);
    return (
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
    );
}
