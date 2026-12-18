// TV focus, built into every pressable component. On a TV the D-pad moves
// focus; the focused element gets the brand-green ring with a soft glow and
// lifts a little, like the web's keyboard focus ring. On phones nothing is
// focused, so nothing here changes what they draw.
import {type ComponentRef, type ReactNode, type Ref, useEffect, useRef, useState} from "react";
import {AccessibilityInfo, Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle} from "react-native";
import {radius, tvFocus} from "@playarr/theme";

/** Focus state and handlers for a pressable. */
export function useFocus() {
    const [focused, setFocused] = useState(false);
    return {focused, onFocus: () => setFocused(true), onBlur: () => setFocused(false)};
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
}

/**
 * A Pressable that shows TV focus. The ring is an overlay over the space a
 * transparent border keeps for it, so focusing never moves anything, and the
 * lift and ring fade over tvFocus.durationMs.
 */
export function Focusable({rounded = radius.medium, style, onFocus, onBlur, children, ...props}: FocusableProps) {
    const focus = useFocus();
    const progress = useRef(new Animated.Value(0)).current;
    const scale = useRef(progress.interpolate({inputRange: [0, 1], outputRange: [1, tvFocus.scale]})).current;
    // The overlay is only added once something has been focused, so phones draw nothing extra.
    const [ringShown, setRingShown] = useState(false);

    useEffect(() => {
        // Nothing to animate until the first focus (on a phone, never)
        if (!focus.focused && !ringShown) return;
        if (focus.focused) setRingShown(true);
        const to = focus.focused ? 1 : 0;
        if (reduceMotion) {
            progress.setValue(to);
            return;
        }
        const anim = Animated.timing(progress, {toValue: to, duration: tvFocus.durationMs, useNativeDriver: true});
        anim.start();
        return () => anim.stop();
        // ringShown is left out: showing the ring must not restart the animation
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focus.focused, progress]);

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
                <Animated.View style={{flexGrow: 1, transform: [{scale}]}}>
                    {typeof children === "function" ? children({pressed, focused: focus.focused}) : children}
                    {ringShown ? (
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
