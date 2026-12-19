// The pieces the sign-in screens share: a wide row to pick (a server, an
// action), a section heading over a list, and the screen's title block.
import type {ReactNode} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable, focusFill, Icon} from "@playarr/ui-native";
import {textStyle} from "../Page";

/**
 * A row of a list: an icon, a title with a line under it, and a chevron or a
 * spinner. A busy row keeps its focus and ignores presses: a disabled view
 * can't hold focus, so disabling the focused row would lose it.
 */
export function PickRow({icon, title, detail, busy, disabled, onPress, onFocus, hasTVPreferredFocus, trailing}: {
    icon: string;
    title: string;
    detail?: string;
    busy?: boolean;
    disabled?: boolean;
    onPress: () => void;
    onFocus?: () => void;
    hasTVPreferredFocus?: boolean;
    /** Something focusable after the row, such as a remove button; D-pad Right reaches it. */
    trailing?: ReactNode;
}) {
    return (
        <View className="flex-row items-center gap-2">
            <View className="flex-1">
                <Focusable onPress={() => {
                    if (!busy) onPress();
                }} onFocus={onFocus} disabled={disabled} rounded={radius.medium} look="fill" accessibilityRole="button"
                           accessibilityLabel={detail ? `${title}, ${detail}` : title} hasTVPreferredFocus={hasTVPreferredFocus}
                           style={{opacity: disabled ? 0.5 : 1}}>
                    {({focused}) => (
                        <View key={focused ? "focused" : "rest"} className="flex-row items-center gap-4 rounded-medium px-4"
                              style={{height: 64, backgroundColor: focused ? "transparent" : colors.content1}}>
                            <Icon icon={icon} size={26} color={focused ? focusFill.ink : colors.primary.DEFAULT}/>
                            <View className="flex-1">
                                <Text className="text-foreground font-semibold" style={[textStyle("body"), focused ? {color: focusFill.ink} : null]} numberOfLines={1}>{title}</Text>
                                {detail ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{detail}</Text> : null}
                            </View>
                            {busy
                                ? <ActivityIndicator color={focused ? focusFill.ink : colors.primary.DEFAULT}/>
                                : <Icon icon="mdi:chevron-right" size={22} color={focused ? focusFill.ink : colors.default[400]}/>}
                        </View>
                    )}
                </Focusable>
            </View>
            {trailing}
        </View>
    );
}

/** A small heading over a list, with a spinner while it is still filling. */
export function SectionTitle({title, busy}: { title: string; busy?: boolean }) {
    return (
        <View className="flex-row items-center gap-2 px-1 pt-2">
            <Text className="text-default-500 font-semibold uppercase" style={textStyle("meta")}>{title}</Text>
            {busy ? <ActivityIndicator size="small" color={colors.default[400]}/> : null}
        </View>
    );
}

/** The icon, title and line at the top of a sign-in screen. */
export function Lead({icon, title, text}: { icon: string; title: string; text?: string }) {
    return (
        <View className="gap-3">
            <View className="rounded-large items-center justify-center" style={{width: 56, height: 56, backgroundColor: `${colors.primary.DEFAULT}26`}}>
                <Icon icon={icon} size={30} color={colors.primary.DEFAULT}/>
            </View>
            <Text className="text-foreground font-bold" style={textStyle("h1")}>{title}</Text>
            {text ? <Text className="text-default-500" style={textStyle("body")}>{text}</Text> : null}
        </View>
    );
}

/** An address as people read it: without http://. */
export function shortUrl(url: string): string {
    return url.replace(/^http:\/\//, "");
}
