// The frame of a TV screen: the overscan-safe margins (on top-level screens,
// room for the top bar), a page title, and the designed empty state (the
// phone's Empty, at ten-foot sizes).
import {type ComponentRef, type ReactNode, useEffect, useRef} from "react";
import {type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, type ScrollViewInstance, Text, View} from "react-native";
import {colors, tv} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";
import {useBarScroll, useNavScreen} from "./nav/NavProvider";

/** Font size and line height from the TV type scale. */
export function textStyle(step: keyof typeof tv.text) {
    return {fontSize: tv.text[step].size, lineHeight: tv.text[step].lineHeight};
}

/**
 * Room kept between a focused view and the scroller's edges: its lift, ring
 * and glow reach about this far past it (tv.rowPadding says why).
 */
const EDGE = tv.rowPadding;
/** At the screen's bottom edge the room is at least the overscan margin, as the scroller reaches the edge. */
const EDGE_BOTTOM = Math.max(EDGE, tv.safe.vertical);
/** A little room at the top of a page for a focused view's ring and lift, which the scroller clips. */
const PAD_TOP = 8;
/**
 * How long after a focus change the scroll is checked. Android may scroll
 * first on its own: when focus enters a group taller than the screen (a
 * FocusRow's guide), it scrolls the group's top to the screen's top, which
 * the page only hears of a moment later.
 */
const SETTLE_MS = 80;

interface Measurable {
    measureLayout?: (relativeTo: unknown, onSuccess: (x: number, y: number, width: number, height: number) => void, onFail?: () => void) => void;
}

/**
 * Android scrolls a focused view only until its edge shows, so its lift and
 * ring are cut off by the scroller (under the top bar, too). This scrolls a
 * little further, so the whole ring shows with EDGE to spare.
 */
function useReveal(padTop: number, edgeTop: number) {
    const scroll = useRef<ScrollViewInstance>(null);
    const content = useRef<ComponentRef<typeof View>>(null);
    const y = useRef(0);
    const height = useRef(0);
    const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
    const barScroll = useBarScroll();
    useEffect(() => () => {
        if (pending.current) clearTimeout(pending.current);
    }, []);
    return {
        scroll, content,
        onLayout: (e: { nativeEvent: { layout: { height: number } } }) => (height.current = e.nativeEvent.layout.height),
        onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            y.current = e.nativeEvent.contentOffset.y;
            barScroll.onScroll(e);
        },
        onFocus: (e: { target?: unknown }) => {
            const target = e.target as Measurable | null | undefined;
            if (!target?.measureLayout) return;
            if (pending.current) clearTimeout(pending.current);
            pending.current = setTimeout(() => {
                pending.current = null;
                if (!content.current) return;
                target.measureLayout?.(content.current, (_x, y0, _w, h) => {
                    // Measured inside the content, which starts below the scroller's top padding
                    const top = y0 + padTop;
                    const bottom = top + h + EDGE_BOTTOM;
                    let to: number | null = null;
                    // Going up to something that shows with the page at its top (a header's buttons): back to the top, so the header shows whole
                    if (top - edgeTop - padTop < y.current) to = bottom <= height.current ? 0 : Math.max(0, top - edgeTop - padTop);
                    else if (bottom > y.current + height.current) to = bottom - height.current;
                    if (to !== null && Math.abs(to - y.current) > 1) scroll.current?.scrollTo({y: to, animated: true});
                }, () => {});
            }, SETTLE_MS);
        },
    };
}

/**
 * A screen with a title, inside the safe margins; scrolls unless told not to.
 * Under the top bar the page starts below it rather than scrolling beneath
 * it, so Android never scrolls a focused view up behind the bar.
 */
export function Page({title, children, scroll = true, bleed = false}: {
    title?: string;
    children?: ReactNode;
    scroll?: boolean;
    /** Start the content at the screen's top edge (a details page's backdrop, which keeps its own safe margins). Pushed screens only. */
    bleed?: boolean;
}) {
    const top = useNavScreen()?.topLevel ? tv.nav.top : bleed ? 0 : tv.safe.vertical;
    // A page from the screen's top edge keeps a focused view inside the overscan margin there
    const reveal = useReveal(top ? PAD_TOP : 0, top ? EDGE : Math.max(EDGE, tv.safe.vertical));
    const header = title ? (
        <Text className="text-foreground font-bold" style={[textStyle("h1"), {paddingHorizontal: tv.safe.horizontal, paddingBottom: 16}]}>
            {title}
        </Text>
    ) : null;
    return scroll ? (
        <View className="flex-1 bg-background" style={{paddingTop: Math.max(0, top - PAD_TOP)}}>
            <ScrollView ref={reveal.scroll} className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{paddingTop: top ? PAD_TOP : 0, paddingBottom: tv.safe.vertical}}
                        scrollEventThrottle={16} onScroll={reveal.onScroll} onLayout={reveal.onLayout}>
                <View ref={reveal.content} onFocusCapture={reveal.onFocus}>
                    {header}
                    {children}
                </View>
            </ScrollView>
        </View>
    ) : (
        <View className="flex-1 bg-background" style={{paddingTop: top, paddingBottom: tv.safe.vertical}}>
            {header}
            {children}
        </View>
    );
}

/** A message for an empty or not-yet-built screen. */
export function Empty({icon, title, text, children}: { icon?: string; title: string; text?: string; children?: ReactNode }) {
    return (
        <View className="flex-1 items-center justify-center gap-3 px-12 py-16">
            {icon ? <Icon icon={icon} size={48} color={colors.default[400]}/> : null}
            <Text className="text-foreground font-semibold text-center" style={textStyle("h2")}>{title}</Text>
            {text ? <Text className="text-default-500 text-center" style={[textStyle("body"), {maxWidth: 520}]}>{text}</Text> : null}
            {children ? <View className="flex-row gap-3 pt-3">{children}</View> : null}
        </View>
    );
}

/** A destination the top bar or a menu already opens, whose screen comes in a later phase. */
export function ComingLater({title, icon, text, children}: {
    title: string;
    icon: string;
    /** Instead of "<title> isn't on the TV yet…". */
    text?: string;
    /** Buttons under the message. */
    children?: ReactNode;
}) {
    return (
        <Page title={title} scroll={false}>
            <Empty icon={icon} title="Coming in a later phase" text={text ?? `${title} isn't on the TV yet. It is on the web and the phone app.`}>{children}</Empty>
        </Page>
    );
}
