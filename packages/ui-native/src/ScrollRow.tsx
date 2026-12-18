import {type ElementType, type ReactNode, type Ref, useImperativeHandle, useRef, useState} from "react";
import {type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, type StyleProp, View, type ViewStyle} from "react-native";
import Svg, {Defs, LinearGradient, Rect, Stop} from "react-native-svg";
import {colors} from "@playarr/theme";

const FADE = 36;

/** The part of a scroller a ScrollRow uses: React Native's ScrollView or gesture handler's. */
type Scroller = { scrollTo: (to: { x?: number; y?: number; animated?: boolean }) => void };

/** What a ScrollRow's `ref` can do: scroll so a stretch of the row is in view. */
export interface ScrollRowHandle {
    /** Brings x … x + width into view, centred when it can be. */
    reveal: (x: number, width: number, animated?: boolean) => void;
}

/** An edge of the row that fades into the background, saying there's more that way. */
function Fade({side, color}: { side: "left" | "right"; color: string }) {
    const id = `fade-${side}`;
    return (
        <View pointerEvents="none" style={{position: "absolute", top: 0, bottom: 0, width: FADE, [side]: 0}}>
            <Svg width="100%" height="100%">
                <Defs>
                    <LinearGradient id={id} x1={side === "left" ? "1" : "0"} y1="0" x2={side === "left" ? "0" : "1"} y2="0">
                        <Stop offset="0" stopColor={color} stopOpacity={0}/>
                        <Stop offset="1" stopColor={color} stopOpacity={1}/>
                    </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`}/>
            </Svg>
        </View>
    );
}

/**
 * A row that scrolls sideways (chips, tabs, breadcrumbs). Its edges fade
 * while there's more to see that way, so a cut-off row reads as one that
 * scrolls. `ScrollComponent` swaps the scroller, for rows inside another
 * swiping view (gesture handler's ScrollView keeps the swipe in the row).
 */
export function ScrollRow({children, ref, fadeColor = colors.background, ScrollComponent = ScrollView, style, contentContainerStyle, contentContainerClassName}: {
    children?: ReactNode;
    ref?: Ref<ScrollRowHandle>;
    /** The colour behind the row, which the edges fade into. */
    fadeColor?: string;
    ScrollComponent?: ElementType;
    style?: StyleProp<ViewStyle>;
    contentContainerStyle?: StyleProp<ViewStyle>;
    contentContainerClassName?: string;
}) {
    const scroller = useRef<Scroller>(null);
    const [width, setWidth] = useState(0);
    const [content, setContent] = useState(0);
    const [x, setX] = useState(0);

    useImperativeHandle(ref, () => ({
        reveal: (at, w, animated = true) => {
            if (!width || content <= width) return;
            const centred = at + w / 2 - width / 2;
            scroller.current?.scrollTo({x: Math.max(0, Math.min(content - width, centred)), animated});
        },
    }), [width, content]);

    const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => setX(e.nativeEvent.contentOffset.x);
    return (
        <View style={[{flexGrow: 0}, style]} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
            <ScrollComponent ref={scroller} horizontal showsHorizontalScrollIndicator={false} scrollEventThrottle={32}
                             onScroll={onScroll} onContentSizeChange={(w: number) => setContent(w)}
                             contentContainerStyle={contentContainerStyle} contentContainerClassName={contentContainerClassName}>
                {children}
            </ScrollComponent>
            {x > 2 ? <Fade side="left" color={fadeColor}/> : null}
            {content - width - x > 2 ? <Fade side="right" color={fadeColor}/> : null}
        </View>
    );
}
