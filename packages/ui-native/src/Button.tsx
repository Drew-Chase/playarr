import {ActivityIndicator, Platform, Text, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable, focusFill} from "./focus.tsx";
import {Icon} from "./Icon.tsx";

type Color = "primary" | "default" | "danger";
type Variant = "solid" | "flat" | "light";
type Size = "sm" | "md" | "lg";

// The web's HeroUI buttons: solid fills, flat tints, light is text only.
const FILL: Record<Variant, Record<Color, string>> = {
    solid: {primary: "bg-primary", default: "bg-default-200", danger: "bg-danger"},
    flat: {primary: "bg-primary/20", default: "bg-default-100", danger: "bg-danger/20"},
    light: {primary: "bg-transparent", default: "bg-transparent", danger: "bg-transparent"},
};
const INK: Record<Variant, Record<Color, string>> = {
    solid: {primary: colors.primary.foreground, default: colors.foreground, danger: colors.danger.foreground},
    flat: {primary: colors.primary.DEFAULT, default: colors.foreground, danger: colors.danger.DEFAULT},
    light: {primary: colors.primary.DEFAULT, default: colors.foreground, danger: colors.danger.DEFAULT},
};
const SIZE: Record<Size, { box: string; text: string; icon: number }> = {
    sm: {box: "h-8 px-3 gap-1.5", text: "text-xs", icon: 16},
    md: {box: "h-10 px-4 gap-2", text: "text-sm", icon: 18},
    lg: {box: "h-12 px-6 gap-2", text: "text-base", icon: 20},
};

/**
 * Focused on a TV, a button is filled (Focusable look="fill"): its own fill
 * steps aside for the light focus surface and its label turns dark, whatever
 * its color, so the focused one is plain to see among solid and flat ones.
 * Its face is keyed by focus and drawn afresh: Android drew a rounded ground
 * square when it came back after the first draw (on blur).
 */

/**
 * A small button's text-xs (12) is too small at ten feet: on a TV it uses the
 * meta step (14), as a style rather than a class, which NativeWind could put
 * over it.
 */
const TV_SMALL = Platform.isTV ? {fontSize: tv.text.meta.size, lineHeight: tv.text.meta.lineHeight} : undefined;

export interface ButtonProps {
    children?: string;
    onPress?: () => void;
    color?: Color;
    variant?: Variant;
    size?: Size;
    /** An mdi: icon before the label. */
    icon?: string;
    isLoading?: boolean;
    isDisabled?: boolean;
    /** Round, for icon-only buttons and pills. */
    pill?: boolean;
    accessibilityLabel?: string;
    hasTVPreferredFocus?: boolean;
}

export function Button({
    children, onPress, color = "default", variant = "solid", size = "md", icon, isLoading, isDisabled, pill,
    accessibilityLabel, hasTVPreferredFocus,
}: ButtonProps) {
    const s = SIZE[size];
    const rounded = pill ? radius.full : radius.medium;
    return (
        <Focusable onPress={onPress} disabled={isDisabled || isLoading} rounded={rounded}
                   accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children}
                   accessibilityState={{disabled: isDisabled, busy: isLoading}}
                   hasTVPreferredFocus={hasTVPreferredFocus} fill={false} look="fill"
                   style={{opacity: isDisabled ? 0.3 : 1}}>
            {({pressed, focused}) => {
                const ink = focused ? focusFill.ink : INK[variant][color];
                return (
                    <View key={focused ? "focused" : "rest"} className={`flex-row items-center justify-center ${pill ? "rounded-full" : "rounded-medium"} ${s.box} ${focused ? "bg-transparent" : FILL[variant][color]}`}
                          style={{opacity: pressed ? 0.8 : 1}}>
                        {isLoading
                            ? <ActivityIndicator size="small" color={ink}/>
                            : icon ? <Icon icon={icon} size={s.icon} color={ink}/> : null}
                        {children ? (
                            <Text className={`${size === "sm" && TV_SMALL ? "" : s.text} font-semibold`} style={[size === "sm" ? TV_SMALL : undefined, {color: ink}]}>{children}</Text>
                        ) : null}
                    </View>
                );
            }}
        </Focusable>
    );
}
