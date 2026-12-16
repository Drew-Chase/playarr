// TV focus, built into every pressable component. On a TV the D-pad moves
// focus; the focused element gets the brand-green ring and lifts a little,
// like the web's keyboard focus ring. On phones nothing is focused.
import {useState} from "react";
import {Pressable, type PressableProps, type StyleProp, type ViewStyle} from "react-native";
import {radius, tvFocus} from "@playarr/theme";

/** Focus state and handlers for a pressable. */
export function useFocus() {
    const [focused, setFocused] = useState(false);
    return {focused, onFocus: () => setFocused(true), onBlur: () => setFocused(false)};
}

/** The ring and lift of a focused element. */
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

export interface FocusableProps extends Omit<PressableProps, "style"> {
    className?: string;
    style?: StyleProp<ViewStyle>;
    /** Corner radius of the focus ring, in pixels. */
    rounded?: number;
}

/** A Pressable that shows TV focus. */
export function Focusable({rounded, style, onFocus, onBlur, ...props}: FocusableProps) {
    const focus = useFocus();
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
            style={[focusStyle(focus.focused, rounded), style]}
        />
    );
}
