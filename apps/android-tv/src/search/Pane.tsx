// A scrolling column of sections beside something that stays put (search's
// results beside its keyboard). Android scrolls only until the focused card's
// edge shows, which leaves a row's title above the pane and its ring cut
// off; here each Section scrolls itself fully into view when focus enters
// it (or to its top, when it is taller than the pane).
import {type ComponentProps, type ComponentRef, createContext, type ReactNode, type Ref, useContext, useImperativeHandle, useRef} from "react";
import {ScrollView, type ScrollViewInstance, type StyleProp, View, type ViewStyle} from "react-native";
import {tv} from "@playarr/theme";
import {Shelf} from "../ui";

/** Room kept between a section and the pane's edges, for the focused card's lift and ring. */
const EDGE = 12;

type Reveal = (node: ComponentRef<typeof View> | null) => void;

const RevealContext = createContext<Reveal>(() => {});

interface Measurable {
    measureLayout?: (relativeTo: unknown, onSuccess: (x: number, y: number, width: number, height: number) => void, onFail?: () => void) => void;
}

export interface PaneHandle {
    scrollToTop: () => void;
}

export function Pane({children, style, onFocusInside, ref, focusable = true}: {
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
    /** Something in the pane took focus (every move inside it too). */
    onFocusInside?: () => void;
    ref?: Ref<PaneHandle>;
    /**
     * False while nothing inside can take focus: an Android scroller takes
     * focus itself when none of its content can (react-native makes it
     * focusable while it can scroll), and then no ring shows anywhere.
     */
    focusable?: boolean;
}) {
    const scroll = useRef<ScrollViewInstance>(null);
    const content = useRef<ComponentRef<typeof View>>(null);
    const y = useRef(0);
    const height = useRef(0);
    useImperativeHandle(ref, () => ({scrollToTop: () => scroll.current?.scrollTo({y: 0, animated: false})}), []);

    const reveal: Reveal = node => {
        const target = node as Measurable | null;
        if (!target?.measureLayout || !content.current) return;
        target.measureLayout(content.current, (_x, y0, _w, h) => {
            // Measured inside the content, which starts below the scroller's top padding
            const top = y0 + EDGE;
            let to: number | null = null;
            if (top - EDGE < y.current || h + EDGE * 2 > height.current) to = Math.max(0, top - EDGE);
            else if (top + h + EDGE > y.current + height.current) to = top + h + EDGE - height.current;
            if (to !== null) scroll.current?.scrollTo({y: to, animated: true});
        }, () => {});
    };

    return (
        <RevealContext.Provider value={reveal}>
            <ScrollView ref={scroll} style={style} showsVerticalScrollIndicator={false} scrollEventThrottle={16} scrollEnabled={focusable}
                        contentContainerStyle={{paddingTop: EDGE, paddingBottom: tv.safe.vertical}}
                        onScroll={e => (y.current = e.nativeEvent.contentOffset.y)}
                        onLayout={e => (height.current = e.nativeEvent.layout.height)}>
                <View ref={content} style={{gap: tv.gap.row}} onFocusCapture={onFocusInside}>
                    {children}
                </View>
            </ScrollView>
        </RevealContext.Provider>
    );
}

/** One block of a Pane (a shelf, a list), brought into view whole when focus enters it. */
export function Section({children}: { children: ReactNode }) {
    const reveal = useContext(RevealContext);
    const self = useRef<ComponentRef<typeof View>>(null);
    return (
        <View ref={self} onFocusCapture={() => reveal(self.current)}>
            {children}
        </View>
    );
}

/** A Shelf in its own Section, left out (with the gap it would take) when it has nothing to show. */
export function ShelfSection<T>(props: ComponentProps<typeof Shelf<T>>) {
    if (!props.loading && !props.items?.length && !props.empty) return null;
    return <Section><Shelf {...props}/></Section>;
}
