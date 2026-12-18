import {Platform, Text, View} from "react-native";
import {colors, tv} from "@playarr/theme";
import {Icon} from "./Icon.tsx";

type Color = "default" | "primary" | "success" | "warning" | "danger";

const TINT: Record<Color, { bg: string; ink: string }> = {
    default: {bg: "bg-default-100", ink: colors.default[700]},
    primary: {bg: "bg-primary/15", ink: colors.primary.DEFAULT},
    success: {bg: "bg-success/15", ink: colors.success.DEFAULT},
    warning: {bg: "bg-warning/15", ink: colors.warning.DEFAULT},
    danger: {bg: "bg-danger/15", ink: colors.danger.DEFAULT},
};

/** A TV's chips are a step larger: text-xs (12) is too small at ten feet. */
const TV_TEXT = Platform.isTV ? {fontSize: tv.text.meta.size, lineHeight: tv.text.meta.lineHeight} : undefined;

/** A small label, like HeroUI's flat Chip. */
export function Chip({children, color = "default", icon}: { children: string; color?: Color; icon?: string }) {
    const t = TINT[color];
    return (
        <View className={`flex-row items-center self-start gap-1 rounded-full ${Platform.isTV ? "px-3 h-8" : "px-2.5 h-6"} ${t.bg}`}>
            {icon ? <Icon icon={icon} size={Platform.isTV ? 16 : 14} color={t.ink}/> : null}
            <Text className="text-xs font-medium" style={[TV_TEXT, {color: t.ink}]}>{children}</Text>
        </View>
    );
}
