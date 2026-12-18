// Home's hero: the featured title's backdrop across the top ~60% of the
// screen, fading left (for the text) and down (into the rows), with its
// meta, summary, progress and the buttons. Play is focused first.
import {Image, Text, useWindowDimensions, View} from "react-native";
import {LinearGradient} from "expo-linear-gradient";
import {colors, tv} from "@playarr/theme";
import {Button, Chip, type ImageInput} from "@playarr/ui-native";
import {textStyle} from "../Page";

export interface HeroAction {
    label: string;
    icon: string;
    onPress: () => void;
}

export function Hero({title, chips, summary, progress, image, play, more, onFocus}: {
    title: string;
    /** Year, rating, "4K"… */
    chips?: string[];
    summary?: string;
    /** 0 to 1; shows a bar and makes Play say Resume. */
    progress?: number;
    image?: ImageInput;
    play: () => void;
    /** Details, Watchlist… beside Play. */
    more?: HeroAction[];
    /** Focus came into the hero, such as for Home to scroll back to the top. */
    onFocus?: () => void;
}) {
    const {height: screen} = useWindowDimensions();
    const height = Math.round(screen * 0.62);
    return (
        <View style={{height}} onFocusCapture={onFocus}>
            {image ? (
                <Image source={typeof image === "string" ? {uri: image} : image} className="absolute inset-0 w-full h-full" resizeMode="cover"/>
            ) : null}
            <LinearGradient colors={[`${colors.background}d9`, `${colors.background}00`]} start={{x: 0, y: 0}} end={{x: 0.55, y: 0}}
                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
            <LinearGradient colors={[`${colors.background}00`, colors.background]} locations={[0.55, 1]}
                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
            <View className="flex-1 justify-end gap-3" style={{paddingHorizontal: tv.safe.horizontal, paddingBottom: 8, maxWidth: 480 + tv.safe.horizontal * 2}}>
                <Text className="text-foreground font-bold" style={textStyle("display")} numberOfLines={2}>{title}</Text>
                {chips?.length ? (
                    <View className="flex-row flex-wrap gap-2">{chips.map(c => <Chip key={c}>{c}</Chip>)}</View>
                ) : null}
                {summary ? <Text className="text-default-600" style={textStyle("body")} numberOfLines={3}>{summary}</Text> : null}
                {progress ? (
                    <View className="h-1 rounded-full bg-default-200 overflow-hidden" style={{width: 240}}>
                        <View className="h-full bg-primary" style={{width: `${Math.round(progress * 100)}%`}}/>
                    </View>
                ) : null}
                <View className="flex-row gap-3 pt-1">
                    <Button color="primary" size="lg" icon="mdi:play" hasTVPreferredFocus onPress={play}>{progress ? "Resume" : "Play"}</Button>
                    {more?.map(a => <Button key={a.label} variant="flat" size="lg" icon={a.icon} onPress={a.onPress}>{a.label}</Button>)}
                </View>
            </View>
        </View>
    );
}
