// Home's hero: the featured title's backdrop across the top ~60% of the
// screen (HERO_SHARE says how its text fits under the top bar), fading left
// (for the text) and down (into the rows), with its logo or title, meta
// chips, summary, progress and the buttons (Resume or Play first). It moves
// to the next title every 8 s, except while focus is on its buttons, it is
// scrolled away, or another screen is in front; a new backdrop fades in over
// the last. The buttons stay the same views from one title to the next, so a
// rotation never moves focus.
import {useEffect, useMemo, useRef, useState} from "react";
import {Text, useWindowDimensions, View} from "react-native";
import {Image} from "expo-image";
import {LinearGradient} from "expo-linear-gradient";
import Animated, {FadeIn} from "react-native-reanimated";
import {colors, tv} from "@playarr/theme";
import {Button, Chip, type ImageInput} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusRow} from "../tv";

/**
 * The hero's share of the screen. Its text and buttons sit between the top
 * bar (tv.nav.top) and its bottom edge: at 540 dp that is about 300 dp, which
 * holds the tallest slide (an episode with a logo, its line, chips, two lines
 * of summary, progress and the buttons). The art fades out from halfway down,
 * so about the top 60% of the screen is backdrop, and the first row peeks in
 * below.
 */
export const HERO_SHARE = 0.72;
const LOGO_HEIGHT = 80;

/** How long each title is featured. */
export const HERO_ROTATE_MS = 8000;

export interface HeroAction {
    /** Stays the same while the label changes ("Add to Watchlist", "On your Watchlist"). */
    id: string;
    label: string;
    icon: string;
    onPress: () => void;
}

export interface HeroSlide {
    key: string;
    title: string;
    /** The title's logo, drawn in place of its name. */
    logo?: ImageInput;
    /** Under the title: an episode's "S2 · E4 — Title", a season's name. */
    line?: string;
    /** Year, rating, length… */
    chips?: string[];
    summary?: string;
    /** 0 to 1; draws a bar with `progressLabel` beside it. */
    progress?: number;
    progressLabel?: string;
    image?: ImageInput;
    /** Resume, Play or Episodes. */
    primary: HeroAction;
    /** Details, Watchlist… beside it. */
    actions?: HeroAction[];
}

const source = (image: ImageInput) => typeof image === "string" ? {uri: image} : image;

/**
 * Which of `count` titles to feature: the next one every HERO_ROTATE_MS
 * unless `paused`. A pause restarts the wait, so a title just left keeps its
 * full 8 s.
 */
export function useRotation(count: number, paused: boolean) {
    const [index, setIndex] = useState(0);
    useEffect(() => {
        if (paused || count < 2) return;
        const timer = setInterval(() => setIndex(i => (i + 1) % count), HERO_ROTATE_MS);
        return () => clearInterval(timer);
    }, [paused, count]);
    return count ? index % count : 0;
}

/**
 * Whether Home is scrolled past most of the hero, told only to the hero
 * (subscribe), so crossing the line re-renders it and not every row. Home
 * calls report from its onScroll.
 */
export function useScrolledPast() {
    const listener = useRef<((past: boolean) => void) | null>(null);
    const past = useRef(false);
    return useMemo(() => ({
        /** `y` is the scroll offset, `screen` the scroller's height. */
        report: (y: number, screen: number) => {
            const now = y > screen * HERO_SHARE * 0.6;
            if (now === past.current) return;
            past.current = now;
            listener.current?.(now);
        },
        subscribe: (fn: (past: boolean) => void) => {
            listener.current = fn;
            fn(past.current);
            return () => {
                if (listener.current === fn) listener.current = null;
            };
        },
    }), []);
}

export type ScrolledPast = ReturnType<typeof useScrolledPast>;

/** The backdrops shown: the current one fading in over the one before, so the hero never flashes to black. */
function Backdrop({slide}: { slide: HeroSlide }) {
    const [layers, setLayers] = useState<HeroSlide[]>([slide]);
    useEffect(() => {
        setLayers(l => l[l.length - 1]?.key === slide.key ? l : [...l.slice(-1), slide]);
        // A slide with the same key has the same art
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slide.key]);
    return (
        <>
            {layers.map((l, i) => (
                <Animated.View key={l.key} entering={i > 0 ? FadeIn.duration(600) : undefined}
                               style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.background}}>
                    {l.image ? <Image source={source(l.image)} style={{width: "100%", height: "100%"}} contentFit="cover" contentPosition="top"/> : null}
                </Animated.View>
            ))}
        </>
    );
}

/** The logo, or the title when there is none or it fails to load. */
function Title({slide}: { slide: HeroSlide }) {
    const [failed, setFailed] = useState<string | null>(null);
    if (slide.logo && failed !== slide.key) {
        return (
            <Image source={source(slide.logo)} style={{width: 320, height: LOGO_HEIGHT}} contentFit="contain" contentPosition="left bottom"
                   accessibilityLabel={slide.title} onError={() => setFailed(slide.key)}/>
        );
    }
    // A long title steps down to h1 for its two lines, so it takes no more room than a logo and a short title
    const long = slide.title.length > 22;
    return <Text className="text-foreground font-bold" style={textStyle(long ? "h1" : "display")} numberOfLines={long ? 2 : 1}>{slide.title}</Text>;
}

export function Hero({slide, count = 1, index = 0, preferFocus, onFocusEnter, onFocusLeave}: {
    slide: HeroSlide;
    /** How many titles take turns, for the dots. */
    count?: number;
    index?: number;
    /** Focus the first button when it appears (Home's first focus). */
    preferFocus?: boolean;
    /** Focus came into the buttons: Home scrolls to the top and the rotation stops. */
    onFocusEnter?: () => void;
    onFocusLeave?: () => void;
}) {
    const {height: screen} = useWindowDimensions();
    const height = Math.round(screen * HERO_SHARE);
    const buttons = [slide.primary, ...slide.actions ?? []];
    return (
        <View style={{height}}>
            <Backdrop slide={slide}/>
            <LinearGradient colors={[`${colors.background}f2`, `${colors.background}99`, `${colors.background}00`]} locations={[0, 0.35, 0.7]}
                            start={{x: 0, y: 0}} end={{x: 1, y: 0}}
                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
            <LinearGradient colors={[`${colors.background}00`, colors.background]} locations={[0.5, 1]}
                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
            {/* Keeps the top bar readable over bright art */}
            <LinearGradient colors={[`${colors.background}b3`, `${colors.background}00`]} locations={[0, 0.25]}
                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
            <View className="flex-1 justify-end gap-2.5" style={{paddingHorizontal: tv.safe.horizontal, paddingBottom: 8, maxWidth: 520 + tv.safe.horizontal * 2}}>
                <Title slide={slide}/>
                {slide.line ? <Text className="text-default-700 font-semibold" style={textStyle("h2")} numberOfLines={1}>{slide.line}</Text> : null}
                {slide.chips?.length ? (
                    <View className="flex-row flex-wrap gap-2">{slide.chips.map(c => <Chip key={c}>{c}</Chip>)}</View>
                ) : null}
                {slide.summary ? <Text className="text-default-600" style={textStyle("body")} numberOfLines={2}>{slide.summary}</Text> : null}
                {slide.progress ? (
                    <View className="flex-row items-center gap-3">
                        <View className="h-1 rounded-full bg-default-200 overflow-hidden" style={{width: 240}}>
                            <View className="h-full bg-primary" style={{width: `${Math.round(slide.progress * 100)}%`}}/>
                        </View>
                        {slide.progressLabel ? <Text className="text-default-500" style={textStyle("meta")}>{slide.progressLabel}</Text> : null}
                    </View>
                ) : null}
                <View className="flex-row items-center justify-between pt-1">
                    <FocusRow style={{flexDirection: "row", gap: 12}} onFocusEnter={onFocusEnter} onFocusLeave={onFocusLeave}>
                        {buttons.map((a, i) => (
                            <Button key={a.id} color={i === 0 ? "primary" : "default"} variant={i === 0 ? "solid" : "flat"} size="lg" icon={a.icon}
                                    hasTVPreferredFocus={i === 0 && preferFocus} onPress={a.onPress}>{a.label}</Button>
                        ))}
                    </FocusRow>
                    {count > 1 ? (
                        <View className="flex-row gap-1.5" accessibilityLabel={`Title ${index + 1} of ${count}`}>
                            {Array.from({length: count}, (_, n) => (
                                <View key={n} className={n === index ? "w-5 h-1.5 rounded-full bg-primary" : "w-1.5 h-1.5 rounded-full bg-default-400"}/>
                            ))}
                        </View>
                    ) : null}
                </View>
            </View>
        </View>
    );
}
