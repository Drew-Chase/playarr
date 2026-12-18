// Poster and episode cards and the rows they sit in, as on the web's Home.
import {type ComponentProps, type ReactNode, useMemo, useRef} from "react";
import {
    FlatList, type FlatListProps, Image, type ImageURISource, type LayoutChangeEvent, type NativeScrollEvent,
    type NativeSyntheticEvent, Platform, Text, View,
} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable} from "./focus.tsx";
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
 * A card's text sizes on a TV: text-xs (12) is too small at ten feet, so the
 * lines under the title use the TV meta step (14) and the title the body step.
 * Phones keep the class sizes.
 */
const TV_TYPE = Platform.isTV ? {
    title: {fontSize: tv.text.body.size, lineHeight: tv.text.body.lineHeight},
    sub: {fontSize: tv.text.meta.size, lineHeight: tv.text.meta.lineHeight},
} : {title: undefined, sub: undefined};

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
export function PosterCard({title, subtitle, detail, image, progress, watched, width = 140, onPress, onLongPress, onFocus, onBlur}: PosterCardProps) {
    return (
        <Focusable onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur} rounded={radius.large}
                   accessibilityRole="button" accessibilityLabel={title} style={{width}}>
            {({focused}) => (
                <View className="gap-1.5">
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
export function EpisodeCard({show, season, episode, title, image, progress, width = 260, onPress, onLongPress, onFocus, onBlur}: EpisodeCardProps) {
    return (
        <Focusable onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur} rounded={radius.large} accessibilityRole="button"
                   accessibilityLabel={`${show}, season ${season} episode ${episode}, ${title}`} style={{width}}>
            {({focused}) => (
                <View className="gap-1.5">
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
                      const cell = frames.current.cells.get(index);
                      const {scrollX, width} = frames.current;
                      if (!cell || !width) return;
                      // A scroll Android made a moment ago may not be in scrollX yet; the target is absolute, so that only matters to whether to move
                      const to = cell.x + cell.width > scrollX + width - inset ? cell.x + cell.width - width + inset
                          : cell.x < scrollX + inset ? Math.max(0, cell.x - inset) : null;
                      if (to !== null) list.current?.scrollToOffset({offset: to, animated: true});
                  }}>
                {children}
            </View>
        );
    }, [inset]);
    return {
        ref: list,
        CellRendererComponent: Cell,
        onLayout: (e: LayoutChangeEvent) => (frames.current.width = e.nativeEvent.layout.width),
        onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => (frames.current.scrollX = e.nativeEvent.contentOffset.x),
        scrollEventThrottle: 16,
    };
}

/**
 * A titled row that scrolls sideways, like the web's Home rows. `inset` lines
 * it up with the screen's margin (16 on phones, 48 on TV). The list keeps
 * room around its cards so a focused card's ring and lift aren't clipped;
 * more on a TV, where cards are bigger and the ring glows.
 */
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
                {onSeeAll ? (
                    <Focusable onPress={onSeeAll} rounded={radius.full} accessibilityRole="link">
                        <Text className={Platform.isTV ? "text-primary font-medium px-2 py-1" : "text-primary text-sm font-medium px-2 py-1"} style={ROW_TYPE.link}>See all</Text>
                    </Focusable>
                ) : null}
            </View>
            {items.length === 0 && empty ? <Text className={Platform.isTV ? "text-default-500" : "text-default-500 text-sm"} style={[ROW_TYPE.link, {paddingHorizontal: inset}]}>{empty}</Text> : (
                <FlatList horizontal data={items} keyExtractor={keyOf} showsHorizontalScrollIndicator={false} renderScrollComponent={renderScrollComponent}
                          {...Platform.isTV ? reveal : null}
                          contentContainerClassName="gap-3"
                          contentContainerStyle={{paddingHorizontal: inset, paddingVertical: Platform.isTV ? tv.rowPadding : 12}} renderItem={({item}) => <>{renderItem(item)}</>}/>
            )}
        </View>
    );
}
