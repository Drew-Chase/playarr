// Home's hero: the featured title's backdrop across the top ~60% of the
// screen (HERO_SHARE says how its text fits under the top bar), fading left
// (for the text) and down (into the rows), with its logo or title, meta
// chips, summary, progress and the buttons (Resume or Play first). It moves
// to the next title every 5 s, focus on its buttons or not, except while it
// is scrolled away, a modal is open or another screen (the player) is in
// front. Its pills fill like a progress bar over those 5 s; the new
// backdrop and text fade in over the last. Right from the last button goes
// to the next title by hand and Left from the first to the one before;
// focus stays on that button and the 5 s start again. Past either end of the
// buttons a key with nowhere to go does nothing (the row traps Left and
// Right), so focus never jumps to the far end of the page. The buttons stay
// the same views from one title to the next (keyed by place), so a turn
// never moves focus; if the focused place is gone, the new last button takes it.
import {type ComponentRef, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {Text, useWindowDimensions, View} from "react-native";
import {useIsFocused} from "expo-router";
import {Image} from "expo-image";
import {LinearGradient} from "expo-linear-gradient";
import Animated, {cancelAnimation, Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming} from "react-native-reanimated";
import {colors, tv} from "@playarr/theme";
import {Button, Chip, type ImageInput} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusGuide, type GuideHandle, useRemote} from "../tv";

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

/** How long each title is featured; the current pill fills over this time. */
export const HERO_ROTATE_MS = 5000;

/** The pills: a dot each, the current one long, filling as its time runs. */
const PILL = {dot: 6, active: 28, height: 6, moveMs: 250};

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

/** Which title the hero shows, and how to move it. */
export interface Rotation {
    index: number;
    count: number;
    /** Whether the timer runs (the current pill fills). */
    running: boolean;
    /** Goes up each time the 5 s start again, so the pill starts filling again too. */
    round: number;
    /** Move by hand: 1 for the next title, -1 for the one before. Restarts the 5 s. */
    step: (delta: number) => void;
}

/**
 * Which of `count` titles to feature: the next one every HERO_ROTATE_MS
 * unless `paused`. A pause, or a step by hand, restarts the wait, so the
 * title in front keeps its full 5 s.
 */
export function useRotation(count: number, paused: boolean): Rotation {
    const [state, setState] = useState({index: 0, round: 0});
    const running = !paused && count > 1;
    useEffect(() => {
        if (!running) return;
        const timer = setTimeout(() => setState(s => ({index: (s.index + 1) % count, round: s.round + 1})), HERO_ROTATE_MS);
        return () => clearTimeout(timer);
    }, [running, count, state]);
    return useMemo(() => ({
        index: count ? state.index % count : 0,
        count,
        running,
        round: state.round,
        step: (delta: number) => {
            if (count < 2) return;
            setState(s => ({index: (((s.index + delta) % count) + count) % count, round: s.round + 1}));
        },
    }), [count, running, state]);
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

/**
 * One pill. The current one grows long and fills with the primary colour
 * over HERO_ROTATE_MS while the rotation runs; it starts again empty when
 * `round` changes (a turn, a step by hand, a pause ending).
 */
function Pill({active, running, round}: { active: boolean; running: boolean; round: number }) {
    const width = useSharedValue(active ? PILL.active : PILL.dot);
    const fill = useSharedValue(0);
    useEffect(() => {
        width.value = withTiming(active ? PILL.active : PILL.dot, {duration: PILL.moveMs});
    }, [active, width]);
    useEffect(() => {
        cancelAnimation(fill);
        fill.value = 0;
        if (active && running) fill.value = withTiming(1, {duration: HERO_ROTATE_MS, easing: Easing.linear});
    }, [active, running, round, fill]);
    const box = useAnimatedStyle(() => ({width: width.value}));
    // A full-length bar slid in from the left: a transform, so the 5 s fill never re-lays out the row each frame
    const bar = useAnimatedStyle(() => ({transform: [{translateX: (fill.value - 1) * PILL.active}]}));
    return (
        <Animated.View style={[{height: PILL.height, borderRadius: PILL.height / 2, overflow: "hidden", backgroundColor: colors.default[400]}, box]}>
            {active ? (
                <Animated.View style={[{position: "absolute", left: 0, top: 0, bottom: 0, width: PILL.active, backgroundColor: colors.primary.DEFAULT}, bar]}/>
            ) : null}
        </Animated.View>
    );
}

function Pills({rotation}: { rotation: Rotation }) {
    const {index, count, running, round} = rotation;
    return (
        <View className="flex-row items-center gap-1.5" accessibilityLabel={`Title ${index + 1} of ${count}`}>
            {Array.from({length: count}, (_, n) => <Pill key={n} active={n === index} running={running} round={round}/>)}
        </View>
    );
}

/**
 * The buttons, in a guide that traps Left and Right: past the first or the
 * last button the key does nothing natively, and here it steps the rotation
 * instead. A key fires on its way up, after a move it caused (focus events
 * come first), so a key that just moved focus onto the end button is not
 * also taken as a step: `moved` is set by each focus inside and cleared by
 * every arrow key. The keys are heard all the time and checked against
 * `inside` (a ref set by the guide's focus events), so the Up or Down that
 * brought focus in always clears `moved`: with a state flag that key could
 * come before the re-render and be missed, and the first Right on a single
 * button would then do nothing.
 */
function HeroButtons({slide, rotation, preferFocus, onFocusEnter, onFocusLeave}: {
    slide: HeroSlide;
    rotation?: Rotation;
    preferFocus?: boolean;
    onFocusEnter?: () => void;
    onFocusLeave?: () => void;
}) {
    const buttons = [slide.primary, ...slide.actions ?? []];
    const guide = useRef<GuideHandle>(null);
    const places = useRef<(ComponentRef<typeof View> | null)[]>([]);
    const inside = useRef(false);
    const focused = useRef(-1);
    const moved = useRef(false);
    const last = buttons.length - 1;

    // The focused button's place is gone on this title (it has fewer buttons): focus the new last button.
    // Aimed at a place that stays, not the guide's remembered child, which is the one being removed.
    useLayoutEffect(() => {
        if (focused.current > last) {
            focused.current = last;
            const target = places.current[last];
            const g = guide.current;
            if (target && g) {
                g.setDestinations([target]);
                g.requestTVFocus?.();
                g.setDestinations([]);
            }
        }
    }, [slide.key, last]);

    const arrow = (delta: number) => {
        const fresh = !moved.current;
        moved.current = false;
        if (!inside.current || !fresh || !rotation || rotation.count < 2) return;
        if (delta > 0 && focused.current === last) rotation.step(1);
        if (delta < 0 && focused.current === 0) rotation.step(-1);
    };
    const clear = () => (moved.current = false);
    // Only while Home is in front: the keys are heard app-wide, and Left or Right on a page opened from
    // here (Episodes) would otherwise step the hero behind it if its focus events left `inside` set
    const screenFocused = useIsFocused();
    useRemote({right: () => arrow(1), left: () => arrow(-1), up: clear, down: clear}, screenFocused, {underModals: false});

    return (
        <FocusGuide ref={guide} autoFocus trapFocusLeft trapFocusRight style={{flexDirection: "row", gap: 12}}
                    onFocusEnter={() => {
                        inside.current = true;
                        onFocusEnter?.();
                    }}
                    onFocusLeave={() => {
                        inside.current = false;
                        focused.current = -1;
                        onFocusLeave?.();
                    }}>
            {buttons.map((a, i) => (
                // Keyed by place, not id: a turn changes the labels, never the views, so focus stays put
                <View key={i} ref={v => void (places.current[i] = v)} collapsable={false} onFocusCapture={() => {
                    // Focus put back on the place already marked (a turn to a title with fewer buttons) is no
                    // key move: counted as one, it would swallow the next Right
                    if (focused.current !== i) moved.current = true;
                    focused.current = i;
                }}>
                    <Button color={i === 0 ? "primary" : "default"} variant={i === 0 ? "solid" : "flat"} size="lg" icon={a.icon}
                            hasTVPreferredFocus={i === 0 && preferFocus} onPress={a.onPress}>{a.label}</Button>
                </View>
            ))}
        </FocusGuide>
    );
}

export function Hero({slide, rotation, preferFocus, onFocusEnter, onFocusLeave}: {
    slide: HeroSlide;
    /** The titles taking turns, for the pills and stepping with Left and Right; none for a single title. */
    rotation?: Rotation;
    /** Focus the first button when it appears (Home's first focus). */
    preferFocus?: boolean;
    /** Focus came into the buttons: Home scrolls to the top. */
    onFocusEnter?: () => void;
    onFocusLeave?: () => void;
}) {
    const {height: screen} = useWindowDimensions();
    const height = Math.round(screen * HERO_SHARE);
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
                {/* The text fades in with each title; the buttons under it stay */}
                <Animated.View key={slide.key} entering={FadeIn.duration(500)} style={{gap: 10}}>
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
                </Animated.View>
                <View className="flex-row items-center justify-between pt-1">
                    <HeroButtons slide={slide} rotation={rotation} preferFocus={preferFocus} onFocusEnter={onFocusEnter} onFocusLeave={onFocusLeave}/>
                    {rotation && rotation.count > 1 ? <Pills rotation={rotation}/> : null}
                </View>
            </View>
        </View>
    );
}
