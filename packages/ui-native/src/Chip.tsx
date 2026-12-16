import {Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Icon} from "./Icon.tsx";

type Color = "default" | "primary" | "success" | "warning" | "danger";

const TINT: Record<Color, { bg: string; ink: string }> = {
    default: {bg: "bg-default-100", ink: colors.default[700]},
    primary: {bg: "bg-primary/15", ink: colors.primary.DEFAULT},
    success: {bg: "bg-success/15", ink: colors.success.DEFAULT},
    warning: {bg: "bg-warning/15", ink: colors.warning.DEFAULT},
    danger: {bg: "bg-danger/15", ink: colors.danger.DEFAULT},
};

/** A small label, like HeroUI's flat Chip. */
export function Chip({children, color = "default", icon}: { children: string; color?: Color; icon?: string }) {
    const t = TINT[color];
    return (
        <View className={`flex-row items-center self-start gap-1 rounded-full px-2.5 h-6 ${t.bg}`}>
            {icon ? <Icon icon={icon} size={14} color={t.ink}/> : null}
            <Text className="text-xs font-medium" style={{color: t.ink}}>{children}</Text>
        </View>
    );
}
