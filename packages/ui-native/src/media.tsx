// Poster and episode cards and the rows they sit in, as on the web's Home.
import type {ReactNode} from "react";
import {FlatList, type FlatListProps, Image, type ImageURISource, Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable} from "./focus.tsx";
import {Icon} from "./Icon.tsx";

/** An image address, or an address with headers (the apps send their device token). */
export type ImageInput = string | ImageURISource;

const source = (image: ImageInput): ImageURISource => typeof image === "string" ? {uri: image} : image;

/** Watch progress floating inside the artwork, a few pixels in. */
function Progress({value}: { value: number }) {
    return (
        <View className="absolute left-2 right-2 bottom-2 h-1 rounded-full bg-black/60 overflow-hidden">
            <View className="h-full bg-primary rounded-full" style={{width: `${Math.max(2, Math.min(100, value * 100))}%`}}/>
        </View>
    );
}

export interface PosterCardProps {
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
export function PosterCard({title, subtitle, detail, image, progress, watched, width = 140, onPress, onLongPress}: PosterCardProps) {
    return (
        <Focusable onPress={onPress} onLongPress={onLongPress} rounded={radius.large} accessibilityRole="button" accessibilityLabel={title} style={{width}}>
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
                <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{title}</Text>
                {subtitle ? <Text className="text-default-500 text-xs" numberOfLines={1}>{subtitle}</Text> : null}
                {detail ? <Text className="text-default-500 text-xs" numberOfLines={1}>{detail}</Text> : null}
            </View>
        </Focusable>
    );
}

export interface EpisodeCardProps {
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
export function EpisodeCard({show, season, episode, title, image, progress, width = 260, onPress, onLongPress}: EpisodeCardProps) {
    return (
        <Focusable onPress={onPress} onLongPress={onLongPress} rounded={radius.large} accessibilityRole="button"
                   accessibilityLabel={`${show}, season ${season} episode ${episode}, ${title}`} style={{width}}>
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
                <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{show}</Text>
                <Text className="text-default-500 text-xs" numberOfLines={1}>S{season} · E{episode} — {title}</Text>
            </View>
        </Focusable>
    );
}

/**
 * A titled row that scrolls sideways, like the web's Home rows. `inset` lines
 * it up with the screen's margin (16 on phones, 48 on TV). The list keeps
 * room around its cards so a focused card's ring and lift aren't clipped.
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
    return (
        <View className="gap-1">
            <View className="flex-row items-center justify-between" style={{paddingHorizontal: inset}}>
                <Text className="text-foreground text-lg font-bold">{title}</Text>
                {onSeeAll ? (
                    <Focusable onPress={onSeeAll} rounded={radius.full} accessibilityRole="link">
                        <Text className="text-primary text-sm font-medium px-2 py-1">See all</Text>
                    </Focusable>
                ) : null}
            </View>
            {items.length === 0 && empty ? <Text className="text-default-500 text-sm" style={{paddingHorizontal: inset}}>{empty}</Text> : (
                <FlatList horizontal data={items} keyExtractor={keyOf} showsHorizontalScrollIndicator={false} renderScrollComponent={renderScrollComponent}
                          contentContainerClassName="gap-3"
                          contentContainerStyle={{paddingHorizontal: inset, paddingVertical: 12}} renderItem={({item}) => <>{renderItem(item)}</>}/>
            )}
        </View>
    );
}
