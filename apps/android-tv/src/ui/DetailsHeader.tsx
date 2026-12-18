// The top of a title's page, Plex or TMDB alike (and a person's or a
// collection's): the backdrop on the right, fading left into the page for
// the text and down into what's under it; on the left the show's name (for
// a season or an episode), the title or its logo, the facts, badges, summary
// and progress; then the wide buttons (Resume "S2 · E4", Restart, Request…)
// and a row of round ones (Trailer, Watchlist, Watch together, Mark
// watched, More), whose name shows under the row while one is focused. The
// first wide button is focused when the page opens.
import {type ReactNode, useState} from "react";
import {Image, Text, useWindowDimensions, View} from "react-native";
import {LinearGradient} from "expo-linear-gradient";
import {colors, tv} from "@playarr/theme";
import {Button, Chip, type ImageInput, Skeleton} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusRow} from "../tv";

export interface HeaderAction {
    key: string;
    label: string;
    /** An `mdi:` icon. */
    icon: string;
    onPress: () => void;
    isLoading?: boolean;
    isDisabled?: boolean;
    /** A round button that is on (on the watchlist, watched): drawn tinted green. */
    active?: boolean;
}

export interface HeaderBadge {
    label: string;
    icon?: string;
    color?: "default" | "primary" | "success" | "warning" | "danger";
}

const source = (image: ImageInput) => typeof image === "string" ? {uri: image} : image;

/** How much of the screen's height the header takes. */
const HEIGHT = 0.66;

export function DetailsHeader({
    eyebrow, title, logo, meta, badges, summary, progress, progressLabel, backdrop, actions, icons, loading, children,
}: {
    /** Above the title: the show's name for a season or an episode, "Collection"… */
    eyebrow?: string;
    title: string;
    /** The title's logo, drawn in place of the title text. */
    logo?: ImageInput;
    /** Year, rating, length… joined with dots. */
    meta?: string[];
    badges?: HeaderBadge[];
    summary?: string;
    /** 0 to 1. */
    progress?: number;
    /** Beside the progress bar, such as "32 min left". */
    progressLabel?: string;
    backdrop?: ImageInput;
    /** The wide buttons; the first is the primary one, focused when the page opens. */
    actions?: HeaderAction[];
    /** The round buttons after them. */
    icons?: HeaderAction[];
    /** Still loading: placeholders where the text goes, and no buttons. */
    loading?: boolean;
    /** Anything else under the summary, before the buttons. */
    children?: ReactNode;
}) {
    const {width: screen, height: screenHeight} = useWindowDimensions();
    const height = Math.round(screenHeight * HEIGHT);
    const [label, setLabel] = useState<string | null>(null);
    return (
        // At least `height`, and taller when the text needs it (a logo, badges and progress at 960 x 540), so nothing is pushed above the screen
        <View style={{minHeight: height}}>
            {backdrop ? (
                <View style={{position: "absolute", right: 0, top: 0, bottom: 0, width: Math.round(screen * 0.68)}}>
                    <Image source={source(backdrop)} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                    <LinearGradient colors={[colors.background, `${colors.background}00`]} start={{x: 0, y: 0}} end={{x: 0.6, y: 0}}
                                    style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                    <LinearGradient colors={[`${colors.background}00`, colors.background]} locations={[0.5, 1]}
                                    style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                </View>
            ) : null}
            <View className="justify-end gap-3"
                  style={{flexGrow: 1, paddingHorizontal: tv.safe.horizontal, paddingTop: tv.safe.vertical, maxWidth: 520 + tv.safe.horizontal * 2}}>
                {loading ? (
                    <View className="gap-3">
                        <Skeleton width={320} height={tv.text.display.lineHeight}/>
                        <Skeleton width={220} height={tv.text.meta.lineHeight}/>
                        <Skeleton width={460} height={tv.text.body.lineHeight * 3}/>
                    </View>
                ) : (
                    <>
                        {eyebrow ? <Text className="text-default-600 font-semibold" style={textStyle("h2")} numberOfLines={1}>{eyebrow}</Text> : null}
                        {logo ? (
                            <Image source={source(logo)} style={{width: 360, height: 110}} resizeMode="contain" accessibilityLabel={title}
                                   className="self-start"/>
                        ) : <Text className="text-foreground font-bold" style={textStyle("display")} numberOfLines={2}>{title}</Text>}
                        {meta?.length ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{meta.join("  ·  ")}</Text> : null}
                        {badges?.length ? (
                            <View className="flex-row flex-wrap gap-2">
                                {badges.map(b => <Chip key={b.label} icon={b.icon} color={b.color}>{b.label}</Chip>)}
                            </View>
                        ) : null}
                        {summary ? <Text className="text-default-600" style={textStyle("body")} numberOfLines={3}>{summary}</Text> : null}
                        {progress ? (
                            <View className="flex-row items-center gap-3">
                                <View className="h-1 rounded-full bg-default-200 overflow-hidden" style={{width: 240}}>
                                    <View className="h-full bg-primary" style={{width: `${Math.round(Math.min(1, progress) * 100)}%`}}/>
                                </View>
                                {progressLabel ? <Text className="text-default-500" style={textStyle("meta")}>{progressLabel}</Text> : null}
                            </View>
                        ) : null}
                        {children}
                    </>
                )}
                {!loading && (actions?.length || icons?.length) ? (
                    <View className="gap-1 pt-1">
                        <FocusRow style={{flexDirection: "row", alignItems: "center", gap: 12}} onFocusLeave={() => setLabel(null)}>
                            {actions?.map((a, i) => (
                                <View key={a.key} onFocusCapture={() => setLabel(null)}>
                                    <Button size="lg" color={i === 0 ? "primary" : "default"} variant={i === 0 ? "solid" : "flat"}
                                            icon={a.icon} isLoading={a.isLoading} isDisabled={a.isDisabled} hasTVPreferredFocus={i === 0}
                                            onPress={a.onPress}>{a.label}</Button>
                                </View>
                            ))}
                            {icons?.map(a => (
                                <View key={a.key} onFocusCapture={() => setLabel(a.label)}>
                                    <Button size="lg" pill variant="flat" color={a.active ? "primary" : "default"} icon={a.icon}
                                            isLoading={a.isLoading} isDisabled={a.isDisabled} accessibilityLabel={a.label}
                                            hasTVPreferredFocus={!actions?.length && a === icons[0]} onPress={a.onPress}/>
                                </View>
                            ))}
                        </FocusRow>
                        {/* The focused round button's name; the line keeps its height so nothing moves */}
                        <Text className="text-default-600" style={textStyle("meta")} numberOfLines={1}>
                            {label ?? " "}
                        </Text>
                    </View>
                ) : null}
            </View>
        </View>
    );
}
