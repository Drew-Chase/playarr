// Poster and episode cards and the rows they sit in, as on the web's Home.
import {type ComponentProps, type ReactNode, type Ref, useEffect, useMemo, useRef} from "react";
import {
    FlatList, type FlatListProps, Image, type ImageURISource, type LayoutChangeEvent, type NativeScrollEvent,
    type NativeSyntheticEvent, Platform, Text, View,
} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable, type FocusableHandle, focusFill} from "./focus.tsx";
import {Icon} from "./Icon.tsx";

/** An image address, or an address with headers (the apps send their device token). */
export type ImageInput = string | ImageURISource;

const source = (image: ImageInput): ImageURISource => typeof image === "string" ? {uri: image} : image;

/**
 * A card's text colors. On a TV the focused card's text turns bright and the
 * rest is dimmed, so the eye finds focus; phones keep one look.
 */
function ink(focused: boolean) {
    if (!Platform.isTV) return {title: colors.foreground, sub: colors.default[500]};
    return focused ? {title: colors.foreground, sub: colors.default[700]} : {title: colors.default[600], sub: colors.default[500]};
}

/**
 * A card's text sizes on a TV, read from across a living room: the title
 * uses the h2 step (20) and the lines under it the body step (16). Phones
 * keep the class sizes.
 */
const TV_TYPE = Platform.isTV ? {
    // A little in from the sides, so the focus ring around the card doesn't touch the text
    title: {fontSize: tv.text.h2.size, lineHeight: tv.text.h2.lineHeight, paddingHorizontal: 4},
    sub: {fontSize: tv.text.body.size, lineHeight: tv.text.body.lineHeight, paddingHorizontal: 4},
} : {title: undefined, sub: undefined};

/** Room under a TV card's last line, inside its focus ring. */
const CARD_BODY = Platform.isTV ? {paddingBottom: 6} : undefined;

/**
 * The size classes, on phones only: NativeWind can apply a class's font size
 * over the style prop's, which left TV card text below 14.
 */
const TITLE_CLASS = Platform.isTV ? "font-medium" : "text-sm font-medium";
const SUB_CLASS = Platform.isTV ? "" : "text-xs";

/** A row's title and its See all on a TV (h2 and meta), the same way. */
const ROW_TYPE = Platform.isTV ? {
    title: {fontSize: tv.text.h2.size, lineHeight: tv.text.h2.lineHeight},
    link: {fontSize: tv.text.meta.size, lineHeight: tv.text.meta.lineHeight},
} : {title: undefined, link: undefined};

/** Focus callbacks the cards pass through, such as for a backdrop that follows the focused card. */
interface CardFocusProps {
    onFocus?: () => void;
    onBlur?: () => void;
    /** The card's native view, such as for a TV grid to move focus to it. */
    ref?: Ref<FocusableHandle>;
    /** Focused when the screen opens (react-native-tvos). */
    hasTVPreferredFocus?: boolean;
}

/** Watch progress floating inside the artwork, a few pixels in. */
function Progress({value}: { value: number }) {
    return (
        <View className="absolute left-2 right-2 bottom-2 h-1 rounded-full bg-black/60 overflow-hidden">
            <View className="h-full bg-primary rounded-full" style={{width: `${Math.max(2, Math.min(100, value * 100))}%`}}/>
        </View>
    );
}

export interface PosterCardProps extends CardFocusProps {
    title: string;
    subtitle?: string;
    /** A third line, such as "S1 · E4" under an episode's title. */
    detail?: string;
    /** Image address; the app adds the server and token. */
    image?: ImageInput;
    /** 0 to 1. */
    progress?: number;
    watched?: boolean;
    width?: number;
    onPress?: () => void;
    /** Opens the item's menu, as right-click does on the web. */
    onLongPress?: () => void;
}

/** A 2:3 poster with its title and year. */
export function PosterCard({title, subtitle, detail, image, progress, watched, width = 140, onPress, onLongPress, onFocus, onBlur, ref, hasTVPreferredFocus}: PosterCardProps) {
    return (
        <Focusable ref={ref} hasTVPreferredFocus={hasTVPreferredFocus} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur} rounded={radius.large}
                   accessibilityRole="button" accessibilityLabel={title} style={{width}}>
            {({focused}) => (
                <View className="gap-1.5" style={CARD_BODY}>
                    <View className="bg-content2 rounded-large overflow-hidden" style={{width: width - 6, aspectRatio: 2 / 3}}>
                        {image ? <Image source={source(image)} className="w-full h-full" resizeMode="cover"/> : (
                            <View className="flex-1 items-center justify-center"><Icon icon="mdi:movie-open-outline" size={32} color={colors.default[400]}/></View>
                        )}
                        {watched ? (
                            <View className="absolute top-2 right-2 w-6 h-6 rounded-full bg-primary items-center justify-center">
                                <Icon icon="mdi:check" size={16} color={colors.primary.foreground}/>
                            </View>
                        ) : null}
                        {progress ? <Progress value={progress}/> : null}
                    </View>
                    <Text className={TITLE_CLASS} style={[TV_TYPE.title, {color: ink(focused).title}]} numberOfLines={1}>{title}</Text>
                    {subtitle ? <Text className={SUB_CLASS} style={[TV_TYPE.sub, {color: ink(focused).sub}]} numberOfLines={1}>{subtitle}</Text> : null}
                    {detail ? <Text className={SUB_CLASS} style={[TV_TYPE.sub, {color: ink(focused).sub}]} numberOfLines={1}>{detail}</Text> : null}
                </View>
            )}
        </Focusable>
    );
}

export interface EpisodeCardProps extends CardFocusProps {
    show: string;
    season: number;
    episode: number;
    title: string;
    image?: ImageInput;
    progress?: number;
    width?: number;
    onPress?: () => void;
    /** Opens the item's menu, as right-click does on the web. */
    onLongPress?: () => void;
}

/** A 16:9 episode still with its show, "S1 · E2" and title. */
export function EpisodeCard({show, season, episode, title, image, progress, width = 260, onPress, onLongPress, onFocus, onBlur, ref, hasTVPreferredFocus}: EpisodeCardProps) {
    return (
        <Focusable ref={ref} hasTVPreferredFocus={hasTVPreferredFocus} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur} rounded={radius.large} accessibilityRole="button"
                   accessibilityLabel={`${show}, season ${season} episode ${episode}, ${title}`} style={{width}}>
            {({focused}) => (
                <View className="gap-1.5" style={CARD_BODY}>
                    <View className="bg-content2 rounded-large overflow-hidden" style={{width: width - 6, aspectRatio: 16 / 9}}>
                        {image ? <Image source={source(image)} className="w-full h-full" resizeMode="cover"/> : null}
                        <View className="absolute inset-0 items-center justify-center">
                            <View className="w-11 h-11 rounded-full bg-black/50 items-center justify-center">
                                <Icon icon="mdi:play" size={26}/>
                            </View>
                        </View>
                        {progress ? <Progress value={progress}/> : null}
                    </View>
                    <Text className={TITLE_CLASS} style={[TV_TYPE.title, {color: ink(focused).title}]} numberOfLines={1}>{show}</Text>
                    <Text className={SUB_CLASS} style={[TV_TYPE.sub, {color: ink(focused).sub}]} numberOfLines={1}>S{season} · E{episode} — {title}</Text>
                </View>
            )}
        </Focusable>
    );
}

export interface LandscapeCardProps extends CardFocusProps {
    title: string;
    /** Lines under the title, such as "S1 · E4 — Pilot" or "1 h 52 min". */
    subtitle?: string;
    detail?: string;
    /** A 16:9 image: an episode's still or a movie's backdrop. */
    image?: ImageInput;
    progress?: number;
    watched?: boolean;
    /** A play mark over the image, for cards that start playing. */
    playMark?: boolean;
    width?: number;
    onPress?: () => void;
    onLongPress?: () => void;
}

/** A 16:9 card for anything (Continue Watching's movies and episodes, extras): the image, a title and up to two lines. */
export function LandscapeCard({title, subtitle, detail, image, progress, watched, playMark, width = 260, onPress, onLongPress, onFocus, onBlur, ref, hasTVPreferredFocus}: LandscapeCardProps) {
    return (
        <Focusable ref={ref} hasTVPreferredFocus={hasTVPreferredFocus} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur}
                   rounded={radius.large} accessibilityRole="button" accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title} style={{width}}>
            {({focused}) => (
                <View className="gap-1.5" style={CARD_BODY}>
                    <View className="bg-content2 rounded-large overflow-hidden" style={{width: width - 6, aspectRatio: 16 / 9}}>
                        {image ? <Image source={source(image)} className="w-full h-full" resizeMode="cover"/> : (
                            <View className="flex-1 items-center justify-center"><Icon icon="mdi:movie-open-outline" size={32} color={colors.default[400]}/></View>
                        )}
                        {playMark ? (
                            <View className="absolute inset-0 items-center justify-center">
                                <View className="w-11 h-11 rounded-full bg-black/50 items-center justify-center">
                                    <Icon icon="mdi:play" size={26}/>
                                </View>
                            </View>
                        ) : null}
                        {watched ? (
                            <View className="absolute top-2 right-2 w-6 h-6 rounded-full bg-primary items-center justify-center">
                                <Icon icon="mdi:check" size={16} color={colors.primary.foreground}/>
                            </View>
                        ) : null}
                        {progress ? <Progress value={progress}/> : null}
                    </View>
                    <Text className={TITLE_CLASS} style={[TV_TYPE.title, {color: ink(focused).title}]} numberOfLines={1}>{title}</Text>
                    {subtitle ? <Text className={SUB_CLASS} style={[TV_TYPE.sub, {color: ink(focused).sub}]} numberOfLines={1}>{subtitle}</Text> : null}
                    {detail ? <Text className={SUB_CLASS} style={[TV_TYPE.sub, {color: ink(focused).sub}]} numberOfLines={1}>{detail}</Text> : null}
                </View>
            )}
        </Focusable>
    );
}

export interface PersonCardProps extends CardFocusProps {
    name: string;
    /** Their character or job. */
    role?: string;
    image?: ImageInput;
    width?: number;
    onPress?: () => void;
}

/** A cast or crew member: a round portrait, their name and their role. */
export function PersonCard({name, role, image, width = Platform.isTV ? tv.card.person : 80, onPress, onFocus, onBlur, ref, hasTVPreferredFocus}: PersonCardProps) {
    const size = width - 6;
    return (
        <Focusable ref={ref} hasTVPreferredFocus={hasTVPreferredFocus} onPress={onPress} onFocus={onFocus} onBlur={onBlur} rounded={radius.large}
                   accessibilityRole="link" accessibilityLabel={role ? `${name}, ${role}` : name} style={{width}}>
            {({focused}) => (
                <View className="items-center gap-1.5" style={CARD_BODY}>
                    <View className="bg-content2 overflow-hidden items-center justify-center" style={{width: size, height: size, borderRadius: size / 2}}>
                        {image ? <Image source={source(image)} className="w-full h-full" resizeMode="cover"/>
                            : <Icon icon="mdi:account" size={Math.round(size / 2.2)} color={colors.default[400]}/>}
                    </View>
                    <Text className={`${TITLE_CLASS} text-center`} style={[TV_TYPE.title, {color: ink(focused).title}]} numberOfLines={2}>{name}</Text>
                    {role ? <Text className={`${SUB_CLASS} text-center`} style={[TV_TYPE.sub, {color: ink(focused).sub}]} numberOfLines={1}>{role}</Text> : null}
                </View>
            )}
        </Focusable>
    );
}

/** The See all tile's key among a row's cells. */
const FOOTER = -1;
/** After the last focus move of a burst, the focused card is checked again (Android may have scrolled after us). */
const SETTLE_MS = 220;
/** Moves closer together than this are a burst: scroll without animating, so each scroll lands before the next. */
const BURST_MS = 250;

/** A FlatList cell's props (react-native doesn't export the type by name). */
type CellProps<T> = ComponentProps<NonNullable<FlatListProps<T>["CellRendererComponent"]>>;

/** Where each card sits in its row, and the row's scroll, for keeping the focused card in view. */
interface RowFrames {
    cells: Map<number, { x: number; width: number }>;
    scrollX: number;
    width: number;
}

/**
 * Android scrolls a row only until the focused card touches the screen's
 * edge, which clips its ring and lift and spends the next Right on a scroll
 * instead of a move. On a TV each row scrolls itself instead, keeping the
 * focused card `inset` from either edge.
 */
function useRevealOnFocus<T>(inset: number) {
    const list = useRef<FlatList<T>>(null);
    const frames = useRef<RowFrames>({cells: new Map(), scrollX: 0, width: 0});
    const focus = useRef({index: -1, at: 0, timer: null as ReturnType<typeof setTimeout> | null});
    useEffect(() => () => {
        if (focus.current.timer) clearTimeout(focus.current.timer);
    }, []);
    /** Scroll so the cell at `index` (FOOTER: the See all tile) is `inset` clear of both edges. */
    const reveal = useMemo(() => (index: number, animated: boolean) => {
        // The tile is the row's last thing: the end of the list keeps `inset` after it
        if (index === FOOTER) {
            list.current?.scrollToEnd({animated});
            return;
        }
        const cell = frames.current.cells.get(index);
        const {scrollX, width} = frames.current;
        if (!cell || !width) return;
        // A scroll Android made a moment ago may not be in scrollX yet; the target is absolute, so that only matters to whether to move
        const to = cell.x + cell.width > scrollX + width - inset ? cell.x + cell.width - width + inset
            : cell.x < scrollX + inset ? Math.max(0, cell.x - inset) : null;
        if (to !== null) list.current?.scrollToOffset({offset: to, animated});
    }, [inset]);
    /** A cell took focus: reveal it now, and again once the D-pad rests (a burst can leave the last card half off the screen). */
    const focused = useMemo(() => (index: number) => {
        const now = Date.now();
        const burst = now - focus.current.at < BURST_MS;
        focus.current.at = now;
        focus.current.index = index;
        reveal(index, !burst);
        if (focus.current.timer) clearTimeout(focus.current.timer);
        focus.current.timer = setTimeout(() => {
            focus.current.timer = null;
            if (focus.current.index === index) reveal(index, true);
        }, SETTLE_MS);
    }, [reveal]);
    const Cell = useMemo(() => function RevealCell({index, onLayout, onFocusCapture, style, children}: CellProps<T>) {
        return (
            <View style={style}
                  onLayout={e => {
                      const {x, width} = e.nativeEvent.layout;
                      frames.current.cells.set(index, {x, width});
                      onLayout?.(e);
                  }}
                  onFocusCapture={e => {
                      onFocusCapture?.(e);
                      focused(index);
                  }}>
                {children}
            </View>
        );
    }, [focused]);
    return {
        /** For the row's footer (See all), which isn't a cell. */
        footer: {onFocusCapture: () => focused(FOOTER)},
        list: {
            ref: list,
            CellRendererComponent: Cell,
            // Only this scrolls the row (as FocusGrid's rows): Android's own scroll on Right, faster than cards
            // are drawn, would scroll past them and focus the scroller itself
            scrollEnabled: false,
            // Cards outside the row's bounds stay attached, so the D-pad can reach them before the scroll does
            removeClippedSubviews: false,
            onLayout: (e: LayoutChangeEvent) => (frames.current.width = e.nativeEvent.layout.width),
            onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => (frames.current.scrollX = e.nativeEvent.contentOffset.x),
            scrollEventThrottle: 16,
        },
    };
}

/**
 * A titled row that scrolls sideways, like the web's Home rows. `inset` lines
 * it up with the screen's margin (16 on phones, 48 on TV). The list keeps
 * room around its cards so a focused card's ring and lift aren't clipped;
 * more on a TV, where cards are bigger and the ring glows.
 */
/** A TV row's "See all", after its last card. */
function SeeAllTile({onPress, onFocusCapture}: { onPress: () => void; onFocusCapture?: () => void }) {
    return (
        <View style={{flex: 1}} onFocusCapture={onFocusCapture}>
            <Focusable onPress={onPress} rounded={radius.large} accessibilityRole="link" accessibilityLabel="See all" look="fill"
                       style={{flex: 1, width: 160}}>
                {({focused}) => (
                    <View key={focused ? "focused" : "rest"} className="flex-1 items-center justify-center" style={{gap: 8, borderRadius: radius.large, backgroundColor: focused ? "transparent" : colors.content2}}>
                        <Icon icon="mdi:arrow-right" size={36} color={focused ? focusFill.ink : colors.primary.DEFAULT}/>
                        <Text className="text-foreground font-medium" style={[ROW_TYPE.link, focused ? {color: focusFill.ink} : null]}>See all</Text>
                    </View>
                )}
            </Focusable>
        </View>
    );
}

export function HubRow<T>({title, items, renderItem, keyOf, onSeeAll, empty, inset = 16, renderScrollComponent}: {
    title: string;
    items: T[];
    renderItem: (item: T) => ReactNode;
    keyOf: (item: T) => string;
    onSeeAll?: () => void;
    empty?: string;
    inset?: number;
    /** A scroll view that wins swipes inside another sideways scroller, such as tabs that swipe (react-native-gesture-handler's) */
    renderScrollComponent?: FlatListProps<T>["renderScrollComponent"];
}) {
    const reveal = useRevealOnFocus<T>(inset);
    return (
        <View className="gap-1">
            <View className="flex-row items-center justify-between" style={{paddingHorizontal: inset}}>
                <Text className={Platform.isTV ? "text-foreground font-bold" : "text-foreground text-lg font-bold"} style={ROW_TYPE.title}>{title}</Text>
                {onSeeAll && !Platform.isTV ? (
                    <Focusable onPress={onSeeAll} rounded={radius.full} accessibilityRole="link">
                        <Text className={Platform.isTV ? "text-primary font-medium px-2 py-1" : "text-primary text-sm font-medium px-2 py-1"} style={ROW_TYPE.link}>See all</Text>
                    </Focusable>
                ) : null}
            </View>
            {items.length === 0 && empty ? <Text className={Platform.isTV ? "text-default-500" : "text-default-500 text-sm"} style={[ROW_TYPE.link, {paddingHorizontal: inset}]}>{empty}</Text> : (
                <FlatList horizontal data={items} keyExtractor={keyOf} showsHorizontalScrollIndicator={false} renderScrollComponent={renderScrollComponent}
                          {...Platform.isTV ? reveal.list : null}
                          contentContainerClassName="gap-3"
                          contentContainerStyle={{paddingHorizontal: inset, paddingVertical: Platform.isTV ? tv.rowPadding : 12}} renderItem={({item}) => <>{renderItem(item)}</>}
                          // On a TV, See all is the row's last tile: a heading button would be the first thing
                          // in the row, so coming down into the row would land on it instead of the first card
                          ListFooterComponent={Platform.isTV && onSeeAll ? <SeeAllTile onPress={onSeeAll} {...reveal.footer}/> : undefined}
                          ListFooterComponentStyle={Platform.isTV && onSeeAll ? {alignSelf: "stretch", marginLeft: 12} : undefined}/>
            )}
        </View>
    );
}
