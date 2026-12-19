// TV focus, built into every pressable component. On a TV the D-pad moves
// focus, and the focused element shows it one of two ways. Artwork (posters,
// episode stills, cast photos) gets the brand-green ring with a soft glow and
// lifts a little, like the web's keyboard focus ring. Controls (buttons, pills,
// tabs, keys, menu and list rows) fill with a light surface, their text turns
// dark and they grow a little, as TV apps draw a focused button: a thin ring
// round a small button was hard to see. On phones nothing is focused, so
// nothing here changes what they draw.
import {type ComponentRef, createContext, type ReactNode, type Ref, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore} from "react";
import {AccessibilityInfo, Animated, Pressable, type PressableProps, type StyleProp, View, type ViewStyle} from "react-native";
import {colors, radius, tvFocus} from "@playarr/theme";

/**
 * What a focused control (Focusable look="fill") is drawn with: a light
 * surface, and dark text and icons on it. The Keyboard's and CodePad's keys
 * drew their focus this way already.
 */
export const focusFill = {
    /** The surface Focusable draws under a focused control. */
    background: colors.foreground,
    /** Text and icons on it. */
    ink: colors.background,
    /** Secondary text on it (meta lines, summaries). */
    muted: colors.default[300],
    /** The quieter surface of look="soft" (tabs), under light text. */
    soft: colors.content4,
} as const;

/**
 * How a Focusable shows focus: the green ring (artwork), a light filled
 * surface (controls), or a subtle grey one that keeps its light text (tabs).
 */
export type FocusLook = "ring" | "fill" | "soft";

// Whether the nearest Focusable is a focused look="fill" control, for parts
// drawn inside one that its render function doesn't colour itself (a status
// chip or a check passed to a settings row as `right`).
const OnFillContext = createContext(false);

/**
 * Whether this is drawn on a focused control's light fill: draw text and
 * icons in focusFill.ink then, as brand and tone colours don't read on it.
 * Always false on a phone.
 */
export function useOnFill() {
    return useContext(OnFillContext);
}

/** Focus state and handlers for a pressable. */
export function useFocus() {
    const [focused, setFocused] = useState(false);
    return {focused, onFocus: () => setFocused(true), onBlur: () => setFocused(false)};
}

/**
 * The fill and lift of a focused control, for a view that isn't Focusable:
 * put it on the control's own surface, and draw its text in focusFill.ink.
 */
export function fillFocusStyle(focused: boolean): ViewStyle {
    return focused ? {backgroundColor: focusFill.background, transform: [{scale: tvFocus.scale}]} : {};
}

/**
 * The ring and lift of a focused element, drawn as a border. Focusable draws
 * its ring as an overlay instead; this is for views that aren't Focusable.
 */
export function focusStyle(focused: boolean, rounded: number = radius.medium): ViewStyle {
    return focused
        ? {
            borderColor: tvFocus.ringColor,
            borderWidth: tvFocus.ringWidth,
            borderRadius: rounded,
            transform: [{scale: tvFocus.scale}],
        }
        : {borderColor: "transparent", borderWidth: tvFocus.ringWidth, borderRadius: rounded};
}

// Modals (Dialog, SidePanel, a TV menu) are layers over the screen. The
// view that opened one keeps Android focus in the window under it, so it
// would keep its ring beside the one inside the modal; only the top layer
// draws focus.
const LayerContext = createContext(0);
const openLayers = new Map<number, number>();
const layerListeners = new Set<() => void>();
let topLayer = 0;

function setLayer(layer: number, delta: number) {
    const n = (openLayers.get(layer) ?? 0) + delta;
    if (n > 0) openLayers.set(layer, n);
    else openLayers.delete(layer);
    topLayer = Math.max(0, ...openLayers.keys());
    layerListeners.forEach(fn => fn());
}

function subscribeLayers(fn: () => void) {
    layerListeners.add(fn);
    return () => {
        layerListeners.delete(fn);
    };
}

/** Wraps a modal's content (inside its Modal, so it is mounted only while open): focus rings under it hide until it closes. */
export function FocusLayer({children}: { children?: ReactNode }) {
    const layer = useContext(LayerContext) + 1;
    useEffect(() => {
        setLayer(layer, 1);
        return () => setLayer(layer, -1);
    }, [layer]);
    return <LayerContext.Provider value={layer}>{children}</LayerContext.Provider>;
}

/** Whether any modal is open, for code that moves focus in the screen under it. */
export function isModalOpen() {
    return topLayer > 0;
}

/** isModalOpen as state, for a screen that must hold still while one is open over it. */
export function useModalOpen() {
    return useSyncExternalStore(subscribeLayers, () => topLayer > 0);
}

/**
 * Asks, when called, whether a modal is open over the layer this is drawn in.
 * React events bubble out of a Modal to the components that render it, so a
 * page's focus handler also hears focus moving inside a panel it opened; this
 * tells it to leave those alone.
 */
export function useCoveredNow(): () => boolean {
    const layer = useContext(LayerContext);
    return useCallback(() => topLayer > layer, [layer]);
}

/**
 * Whether a modal is open over the layer this is drawn in, asked only while
 * `focused`: the answer matters only to a focused view (it hides its ring).
 * Every unfocused view on the page answers false whatever the layers do, so
 * opening a panel draws again only the one focused view under it, not every
 * card on the page, which held up the panel's own focus ring for a second or two.
 */
function useCovered(focused: boolean) {
    const layer = useContext(LayerContext);
    return useSyncExternalStore(subscribeLayers, () => focused && topLayer > layer);
}

// Asked once and kept current: the lift and fade are skipped when the system asks for less motion.
let reduceMotion = false;
void AccessibilityInfo.isReduceMotionEnabled().then(on => (reduceMotion = on)).catch(() => {});
AccessibilityInfo.addEventListener("reduceMotionChanged", on => (reduceMotion = on));

/**
 * A soft green glow outside the ring, so focus shows on bright artwork too.
 * Kept small (8 dp, no spread) so it fits in tv.rowPadding beside the lift.
 */
const GLOW = `0px 0px 8px 0px ${tvFocus.ringColor}59`;

/** Focusable's native view, for a ref. */
export type FocusableHandle = ComponentRef<typeof Pressable>;

/** What Focusable's children can draw differently. */
export interface FocusState {
    pressed: boolean;
    focused: boolean;
}

export interface FocusableProps extends Omit<PressableProps, "style" | "children"> {
    className?: string;
    style?: StyleProp<ViewStyle>;
    /** Corner radius of the focus ring, in pixels. */
    rounded?: number;
    children?: ReactNode | ((state: FocusState) => ReactNode);
    /** The native view, such as for a TV app to move focus to it. */
    ref?: Ref<FocusableHandle>;
    /**
     * How much it grows when focused, in place of tvFocus.scale. Wide or tall
     * views (a list row across the screen, a big card) grow by many dp at the
     * usual scale, past the screen's safe margins: 1 keeps them their size.
     */
    scale?: number;
    /**
     * Its content fills it (the default), for a Focusable given a size from
     * outside (a tile, a stretched row). False for one sized by its content
     * (a button): React Native's layout lets a filling child grow to all the
     * room offered (a header's height, a scroller's length), and the focus
     * ring is drawn around that, not around the button.
     */
    fill?: boolean;
    /**
     * How focus shows. "ring" (the default) is the green ring, for artwork:
     * posters, episode stills, cast photos. "fill" is for controls (buttons,
     * pills, tabs, keys, menu and list rows): no ring; a light surface
     * (focusFill.background) shows under the children, which leave their
     * own background off while focused and draw their text in focusFill.ink.
     */
    look?: FocusLook;
}

/**
 * A Pressable that shows TV focus. The ring is an overlay over the space a
 * transparent border keeps for it, so focusing never moves anything, and the
 * lift and ring fade over tvFocus.durationMs. With look="fill" the same space
 * stays (so the two looks lay out alike), and a filled surface shows under
 * the children in place of the ring (at once, with their colors; the lift still eases).
 */
export function Focusable({rounded = radius.medium, style, onFocus, onBlur, children, scale: lift = tvFocus.scale, fill = true, look = "ring", ...props}: FocusableProps) {
    const focus = useFocus();
    // Under an open modal the view keeps Android focus but is drawn as not focused
    const covered = useCovered(focus.focused);
    const focused = focus.focused && !covered;
    const progress = useRef(new Animated.Value(0)).current;
    const scale = useRef(progress.interpolate({inputRange: [0, 1], outputRange: [1, lift]})).current;
    // The overlay is only added once something has been focused, so phones draw nothing extra.
    const [ringShown, setRingShown] = useState(false);

    useEffect(() => {
        // Nothing to animate until the first focus (on a phone, never)
        if (!focused && !ringShown) return;
        if (focused) setRingShown(true);
        const to = focused ? 1 : 0;
        if (reduceMotion) {
            progress.setValue(to);
            return;
        }
        const anim = Animated.timing(progress, {toValue: to, duration: tvFocus.durationMs, useNativeDriver: true});
        anim.start();
        return () => anim.stop();
        // ringShown is left out: showing the ring must not restart the animation
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focused, progress]);

    return (
        <Pressable
            {...props}
            focusable={props.disabled ? false : props.focusable ?? true}
            onFocus={e => {
                focus.onFocus();
                onFocus?.(e);
            }}
            onBlur={e => {
                focus.onBlur();
                onBlur?.(e);
            }}
            style={[{borderColor: "transparent", borderWidth: tvFocus.ringWidth, borderRadius: rounded}, style]}
        >
            {({pressed}) => (
                <Animated.View style={{flexGrow: fill ? 1 : 0, transform: [{scale}]}}>
                    {(ringShown || focused) && look !== "ring" ? (
                        // Drawn first, so the children sit on it. It always has its color and only its opacity
                        // changes: Android drew a rounded background square when it appeared after the first draw.
                        // Not faded: the children switch their own ground and text color in the same render, and
                        // a fade showed dark text on a dark ground (and light on light) for its length
                        <View
                            pointerEvents="none"
                            style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                right: 0,
                                bottom: 0,
                                backgroundColor: look === "soft" ? focusFill.soft : focusFill.background,
                                borderRadius: rounded,
                                opacity: focused ? 1 : 0,
                            }}
                        />
                    ) : null}
                    <OnFillContext.Provider value={look === "fill" && focused}>
                        {typeof children === "function" ? children({pressed, focused}) : children}
                    </OnFillContext.Provider>
                    {ringShown && look === "ring" ? (
                        <Animated.View
                            pointerEvents="none"
                            style={{
                                position: "absolute",
                                top: -tvFocus.ringWidth,
                                left: -tvFocus.ringWidth,
                                right: -tvFocus.ringWidth,
                                bottom: -tvFocus.ringWidth,
                                borderWidth: tvFocus.ringWidth,
                                borderColor: tvFocus.ringColor,
                                borderRadius: rounded,
                                boxShadow: GLOW,
                                opacity: progress,
                            }}
                        />
                    ) : null}
                </Animated.View>
            )}
        </Pressable>
    );
}
