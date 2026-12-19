// A numbered row of a vertical list: a season's episodes, a playlist's items.
// The number, a 16:9 still with progress, the title with a line of facts and
// two lines of summary; the whole row is one focus stop, filled light with
// dark text while focused (the still keeps its picture). Wrap a list of them
// in a FocusRow so coming back lands on the row left.
import type {Ref} from "react";
import {Image, Text, View} from "react-native";
import type {PlexMediaItem} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Focusable, type FocusableHandle, focusFill, Icon, type ImageInput} from "@playarr/ui-native";
import {art, formatDuration, progressOf} from "@playarr/app-native";
import {textStyle} from "../Page";
import {useMenuTarget} from "../menu";

/** The still's width; 16:9. */
const STILL = 224;

export function ListRow({index, title, eyebrow, meta, summary, image, progress, watched, onPress, onLongPress, onFocus, onBlur, ref, hasTVPreferredFocus}: {
    /** Drawn as the row's number, such as an episode's; none when unset. */
    index?: number;
    title: string;
    /** Above the title, such as an episode's show in a playlist. */
    eyebrow?: string;
    meta?: string[];
    summary?: string;
    image?: ImageInput;
    progress?: number;
    watched?: boolean;
    onPress?: () => void;
    onLongPress?: () => void;
    onFocus?: () => void;
    onBlur?: () => void;
    ref?: Ref<FocusableHandle>;
    hasTVPreferredFocus?: boolean;
}) {
    return (
        // No lift: a row as wide as the screen would grow past its safe margins; the fill shows focus
        <Focusable ref={ref} hasTVPreferredFocus={hasTVPreferredFocus} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} onBlur={onBlur} scale={1} look="fill"
                   rounded={radius.large} accessibilityRole="button" accessibilityLabel={index !== undefined ? `${index}. ${title}` : title}>
            {({focused}) => {
                const muted = focused ? {color: focusFill.muted} : null;
                return (
                    <View className="flex-row items-center gap-4 p-2 rounded-large">
                        {index !== undefined ? (
                            <Text className="text-right font-semibold" style={[textStyle("h2"), {width: 36, color: focused ? focusFill.ink : colors.default[500]}]}>
                                {index}
                            </Text>
                        ) : null}
                        <View className="rounded-medium overflow-hidden bg-content3 items-center justify-center" style={{width: STILL, aspectRatio: 16 / 9}}>
                            {image ? <Image source={typeof image === "string" ? {uri: image} : image} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                                : <Icon icon="mdi:television" size={32} color={colors.default[400]}/>}
                            {watched ? (
                                <View className="absolute top-2 right-2 w-6 h-6 rounded-full bg-primary items-center justify-center">
                                    <Icon icon="mdi:check" size={16} color={colors.primary.foreground}/>
                                </View>
                            ) : null}
                            {progress ? (
                                <View className="absolute left-2 right-2 bottom-2 h-1 rounded-full bg-black/60 overflow-hidden">
                                    <View className="h-full bg-primary" style={{width: `${Math.max(2, Math.min(100, progress * 100))}%`}}/>
                                </View>
                            ) : null}
                        </View>
                        <View className="flex-1 gap-1">
                            {eyebrow ? <Text className="text-default-500" style={[textStyle("meta"), muted]} numberOfLines={1}>{eyebrow}</Text> : null}
                            <Text className="font-semibold" style={[textStyle("body"), {color: focused ? focusFill.ink : colors.default[700]}]} numberOfLines={1}>{title}</Text>
                            {meta?.length ? <Text className="text-default-500" style={[textStyle("meta"), muted]} numberOfLines={1}>{meta.join("  ·  ")}</Text> : null}
                            {summary ? <Text className="text-default-500" style={[textStyle("meta"), muted]} numberOfLines={2}>{summary}</Text> : null}
                        </View>
                    </View>
                );
            }}
        </Focusable>
    );
}

/** A Plex episode or movie as a ListRow: its still, length, air date and progress; holding OK is the item menu (later). */
export function PlexListRow({item, index, showEyebrow, onFocus, ...rest}: {
    item: PlexMediaItem;
    /** The number drawn, such as the episode's own (item.index); none when unset. */
    index?: number;
    /** Put the show's name and "S1 · E4" above the title (a playlist mixes shows). */
    showEyebrow?: boolean;
    onPress?: () => void;
    onFocus?: () => void;
    ref?: Ref<FocusableHandle>;
    hasTVPreferredFocus?: boolean;
}) {
    const episode = item.type === "episode";
    const menu = useMenuTarget({kind: "plex", item}, onFocus);
    const aired = item.originallyAvailableAt
        ? new Date(`${item.originallyAvailableAt}T00:00:00`).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"})
        : undefined;
    return (
        <ListRow {...rest} index={index} title={item.title}
                 eyebrow={showEyebrow && episode ? `${item.grandparentTitle ?? ""} · S${item.parentIndex ?? 0} · E${item.index ?? 0}` : undefined}
                 meta={[formatDuration(item.duration), episode ? aired : item.year ? String(item.year) : undefined].filter((m): m is string => !!m)}
                 summary={item.summary} image={art(episode ? item.thumb : item.art || item.thumb, 448, 252)}
                 progress={progressOf(item)} watched={!!item.viewCount && !item.viewOffset}
                 {...menu}/>
    );
}
