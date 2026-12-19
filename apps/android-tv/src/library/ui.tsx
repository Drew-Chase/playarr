// Small pieces the library screen's tabs and panels share: a focusable list
// row (a choice in a side panel, a folder, a playlist), a group heading, the
// wide two-pane panel the filters open in, the typing dialog (the on-screen
// keyboard, for a saved view's name or finding a value in a long list), a
// scroller that keeps the focused row clear of its edges, and a list that
// keeps the rows it has shown, so a row the D-pad is on never vanishes under it,
// and the library's tab strip.
import {type ComponentRef, type ReactNode, type Ref, useEffect, useImperativeHandle, useRef} from "react";
import {findNodeHandle, Modal, Pressable, ScrollView, type ScrollViewInstance, Text, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Button, FocusLayer, Focusable, type FocusableHandle, focusFill, Icon, isModalOpen, Keyboard, useSidePanelScroll} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusRow, focusNode} from "../tv";
import {SideScroll} from "../ui/SideScroll";

/** A row of a list: an icon, a title with a line under it, and something at the right. */
export function Row({icon, iconColor, title, detail, right, selected, danger, disabled, onPress, onLongPress, onFocus, onBlur, hasTVPreferredFocus, ref, height}: {
    icon?: string;
    iconColor?: string;
    title: string;
    detail?: string;
    right?: ReactNode;
    /** Drawn as the chosen one (a radio's choice, the entry a pane shows). */
    selected?: boolean;
    danger?: boolean;
    disabled?: boolean;
    onPress?: () => void;
    onLongPress?: () => void;
    onFocus?: () => void;
    onBlur?: () => void;
    hasTVPreferredFocus?: boolean;
    ref?: Ref<FocusableHandle>;
    /** A fixed height, for lists that scroll to an index. */
    height?: number;
}) {
    const ink = danger ? colors.danger.DEFAULT : selected ? colors.primary.DEFAULT : colors.foreground;
    // In a SidePanel, a row given first focus below the fold (a late chapter) is scrolled to
    const scrollTo = useSidePanelScroll();
    return (
        // Not lifted: a row across a panel would grow past the panel's sides at the usual scale
        <Focusable ref={ref} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur} disabled={disabled} rounded={radius.medium} scale={1} look="fill"
                   hasTVPreferredFocus={hasTVPreferredFocus} accessibilityRole="button"
                   onLayout={hasTVPreferredFocus && scrollTo ? e => scrollTo(e.nativeEvent.layout.y) : undefined} accessibilityLabel={title}
                   accessibilityState={{selected, disabled}} style={{opacity: disabled ? 0.4 : 1}}>
            {({focused}) => (
                <View className="flex-row items-center gap-3 px-3 rounded-medium"
                      style={{minHeight: height ?? 48, height, paddingVertical: height ? 0 : 8}}>
                    {icon ? <Icon icon={icon} size={22} color={danger ? colors.danger.DEFAULT : focused ? focusFill.ink : iconColor ?? (selected ? colors.primary.DEFAULT : colors.default[500])}/> : null}
                    <View className="flex-1">
                        <Text style={[textStyle("body"), {color: focused && !danger ? focusFill.ink : ink, fontWeight: selected ? "600" : "400"}]} numberOfLines={1}>{title}</Text>
                        {detail ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={2}>{detail}</Text> : null}
                    </View>
                    {right}
                </View>
            )}
        </Focusable>
    );
}

/** A radio choice: a row with its mark. */
export function Choice({title, detail, on, onPress, hasTVPreferredFocus}: {
    title: string; detail?: string; on: boolean; onPress: () => void; hasTVPreferredFocus?: boolean;
}) {
    return <Row icon={on ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} title={title} detail={detail} selected={on} onPress={onPress}
                hasTVPreferredFocus={hasTVPreferredFocus}/>;
}

/** A check mark row: on or off. */
export function Check({title, detail, on, onPress, hasTVPreferredFocus}: {
    title: string; detail?: string; on: boolean; onPress: () => void; hasTVPreferredFocus?: boolean;
}) {
    return <Row icon={on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} title={title} detail={detail} selected={on} onPress={onPress}
                hasTVPreferredFocus={hasTVPreferredFocus}/>;
}

/** A group's heading in a list. */
export function Group({title}: { title: string }) {
    return <Text className="text-default-500 font-semibold px-3 pt-3" style={textStyle("meta")}>{title}</Text>;
}

/**
 * The rows a list has shown while it is open, in the order first seen: a row
 * taken out of the list (a filter removed) stays, drawn as off, so the D-pad
 * never loses its place.
 */
export function useSticky<T>(items: T[], keyOf: (t: T) => string): T[] {
    const seen = useRef(new Map<string, T>()).current;
    for (const t of items) if (!seen.has(keyOf(t))) seen.set(keyOf(t), t);
    return [...seen.values()];
}

/**
 * A wide panel at the right edge, for what needs two panes (the filters):
 * a Modal, so focus stays inside and Back closes it.
 */
export function WidePanel({isOpen, onClose, title, aside, width = 760, children, actions}: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    /** Beside the title, such as how many titles the filters match. */
    aside?: ReactNode;
    width?: number;
    children: ReactNode;
    actions?: ReactNode;
}) {
    return (
        <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 flex-row justify-end">
                    <Pressable className="absolute inset-0 bg-black/60" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                    <View className="h-full bg-content1 border-l border-divider gap-3" accessibilityViewIsModal
                          style={{width, paddingVertical: tv.safe.vertical, paddingHorizontal: 24}}>
                        <View className="flex-row items-center gap-3">
                            <Text className="text-foreground font-semibold" style={textStyle("h2")}>{title}</Text>
                            <View className="flex-1">{aside}</View>
                        </View>
                        <View className="flex-1">{children}</View>
                        {actions ? <View className="flex-row justify-end gap-3">{actions}</View> : null}
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}

/**
 * Typing with the D-pad: what is typed so far over the on-screen keyboard,
 * with Cancel and the action. The first key has focus when it opens.
 */
export function TypeDialog({isOpen, title, value, onChange, onClose, onDone, doneLabel = "Done", placeholder, maxLength, symbols, children, canDone = true}: {
    isOpen: boolean;
    title: string;
    value: string;
    onChange: (value: string) => void;
    onClose: () => void;
    onDone: () => void;
    doneLabel?: string;
    placeholder?: string;
    maxLength?: number;
    symbols?: string[];
    /** More choices under the keyboard, such as Pin to the navigation. */
    children?: ReactNode;
    canDone?: boolean;
}) {
    return (
        <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center">
                    <Pressable className="absolute inset-0 bg-black/70" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                    <View className="bg-content1 rounded-large border border-divider p-6 gap-4 flex-row" accessibilityViewIsModal>
                        <Keyboard value={value} onChange={onChange} autoFocus maxLength={maxLength} symbols={symbols}/>
                        <View className="gap-3" style={{width: 280}}>
                            <Text className="text-foreground font-semibold" style={textStyle("h2")}>{title}</Text>
                            <View className="rounded-medium bg-content2 px-3 justify-center" style={{height: 48}}>
                                <Text style={[textStyle("body"), {color: value ? colors.foreground : colors.default[500]}]} numberOfLines={1}>
                                    {value || placeholder || " "}
                                </Text>
                            </View>
                            {children}
                            <View className="flex-1"/>
                            <View className="flex-row justify-end gap-3">
                                <Button variant="flat" onPress={onClose}>Cancel</Button>
                                <Button color="primary" isDisabled={!canDone} onPress={onDone}>{doneLabel}</Button>
                            </View>
                        </View>
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}

/** Room kept between a focused view and the scroller's edges, for its ring and lift. */
const EDGE = tv.rowPadding;

interface Measurable {
    measureLayout?: (relativeTo: unknown, onSuccess: (x: number, y: number, width: number, height: number) => void, onFail?: () => void) => void;
}

/**
 * Native tags of the RevealScrolls on screen. A ScrollView takes focus itself
 * when asked while it has nothing focusable in it yet (a section still
 * loading); code that moves focus in can tell that from a real view.
 */
const scrollers = new Set<number>();

/** Whether this native tag is a RevealScroll's own ScrollView (focused while it had nothing else to focus). */
export function isRevealScroll(tag: unknown): boolean {
    return typeof tag === "number" && scrollers.has(tag);
}

/**
 * A vertical scroller that keeps the focused view EDGE clear of its top and
 * bottom (Android scrolls only until its edge shows, cutting off the ring),
 * as Page does for whole screens. Focus inside a dialog opened from it comes
 * up the React tree too and is left alone; when the scroller gets shorter (a
 * save bar shows under it) the focused view is brought clear again.
 */
export function RevealScroll({children, gap = tv.gap.row}: { children: ReactNode; gap?: number }) {
    const scroll = useRef<ScrollViewInstance>(null);
    const content = useRef<ComponentRef<typeof View>>(null);
    const y = useRef(0);
    const height = useRef(0);
    /** The view focused in it last, kept while focus is in a dialog over it (it keeps Android focus under the dialog). */
    const last = useRef<Measurable | null>(null);
    useEffect(() => {
        const tag = findNodeHandle(scroll.current);
        if (tag == null) return;
        scrollers.add(tag);
        return () => void scrollers.delete(tag);
    }, []);
    const reveal = (target: Measurable | null) => {
        if (!target?.measureLayout || !content.current) return;
        target.measureLayout(content.current, (_x, top, _w, h) => {
            let to: number | null = null;
            if (top - EDGE < y.current) to = Math.max(0, top - EDGE);
            else if (top + h + EDGE > y.current + height.current) to = top + h + EDGE - height.current;
            if (to !== null) scroll.current?.scrollTo({y: to, animated: true});
        }, () => {});
    };
    return (
        <ScrollView ref={scroll} className="flex-1" showsVerticalScrollIndicator={false} scrollEventThrottle={16}
                    onScroll={e => (y.current = e.nativeEvent.contentOffset.y)}
                    onLayout={e => {
                        const was = height.current;
                        height.current = e.nativeEvent.layout.height;
                        if (was && height.current < was) reveal(last.current);
                    }}
                    contentContainerStyle={{paddingBottom: tv.safe.vertical}}>
            <View ref={content} style={{gap}} onFocusCapture={e => {
                // A dialog's (a Modal's) views aren't in this scroller, whatever the React tree says
                if (isModalOpen()) return;
                const target = e.target as unknown as Measurable | null;
                last.current = target;
                reveal(target);
            }} onBlurCapture={e => {
                if (!isModalOpen() && (e.target as unknown) === last.current) last.current = null;
            }}>
                {children}
            </View>
        </ScrollView>
    );
}

/** Two tab focus changes this close together are a move along the tabs, not focus coming in from elsewhere. */
const ALONG_TABS_MS = 150;

export interface LibraryTabsHandle {
    /** Focus the tab with this key (the one showing, after code switched to it). */
    focus: (key: string) => void;
}

/**
 * A library's tabs, drawn as TabStrip draws a details page's: moving along
 * them shows each one. Unlike TabStrip, focus coming into them from outside
 * (Down from the top bar, Up from the buttons, or Android's pick after the
 * focused view went away) lands on the tab that is showing, not on the first
 * or the nearest one, which would switch away from it on the way in.
 */
export function LibraryTabs({tabs, selected, onChange, ref}: {
    tabs: { key: string; title: string }[];
    selected: string;
    onChange: (key: string) => void;
    ref?: Ref<LibraryTabsHandle>;
}) {
    const nodes = useRef(new Map<string, FocusableHandle | null>()).current;
    // Tabs focused now (focus and blur may reach JS in either order) and when one last lost focus
    const inside = useRef(0);
    const blurAt = useRef(0);
    const latest = useRef(selected);
    latest.current = selected;
    useImperativeHandle(ref, () => ({focus: key => focusNode(nodes.get(key))}), [nodes]);
    if (!tabs.length) return null;
    return (
        // Scrolls sideways with focus: with every tab (Clean up last) the strip is wider than the screen.
        // The padding keeps room for a focused tab's ring and lift, which the scroller would clip
        <FocusRow style={{marginVertical: -6}}>
            <SideScroll contentStyle={{gap: 8, paddingHorizontal: tv.safe.horizontal - 12, paddingVertical: 6}}>
            {tabs.map(t => {
                const on = t.key === selected;
                return (
                    <Focusable key={t.key} ref={node => void nodes.set(t.key, node)} rounded={radius.medium} look="soft"
                               accessibilityRole="tab" accessibilityState={{selected: on}} accessibilityLabel={t.title}
                               onFocus={() => {
                                   const along = inside.current > 0 || Date.now() - blurAt.current < ALONG_TABS_MS;
                                   inside.current++;
                                   if (t.key === latest.current) return;
                                   if (along) onChange(t.key);
                                   else focusNode(nodes.get(latest.current));
                               }}
                               onBlur={() => {
                                   inside.current = Math.max(0, inside.current - 1);
                                   blurAt.current = Date.now();
                               }}
                               onPress={() => onChange(t.key)}>
                        {({focused}) => (
                            <View className="px-3 pt-1.5 pb-1 items-center gap-1">
                                <Text className="font-semibold" style={[textStyle("h2"), {color: focused || on ? colors.foreground : colors.default[500]}]}>
                                    {t.title}
                                </Text>
                                <View style={{height: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: on ? colors.primary.DEFAULT : "transparent"}}/>
                            </View>
                        )}
                    </Focusable>
                );
            })}
            </SideScroll>
        </FocusRow>
    );
}
