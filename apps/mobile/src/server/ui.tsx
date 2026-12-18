// Building blocks of the Server screens: titled groups of rows, progress bars,
// and rows split by hairlines, in the web's look.
import type {ReactNode} from "react";
import {Text, View} from "react-native";
import {colors} from "@playarr/theme";

export function Section({title, right, children}: { title: string; right?: ReactNode; children: ReactNode }) {
    return (
        <View className="gap-2">
            <View className="flex-row items-center justify-between px-5 min-h-8">
                <Text className="text-default-500 text-xs font-semibold uppercase">{title}</Text>
                {right}
            </View>
            <View className="bg-content1 rounded-large overflow-hidden mx-4 border border-divider">{children}</View>
        </View>
    );
}
export function Bar({value, color = colors.primary.DEFAULT}: { value: number; color?: string }) {
    return (
        <View className="h-1.5 rounded-full bg-default-200 overflow-hidden">
            <View className="h-full rounded-full" style={{width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: color}}/>
        </View>
    );
}
export function Divided({children}: { children: ReactNode[] }) {
    return <>{children.map((c, i) => <View key={i} className={i ? "border-t border-divider" : ""}>{c}</View>)}</>;
}

/** A row with a title, a line under it, and something on the right. */
export function Line({title, detail, right, children}: { title: string; detail?: string | null; right?: ReactNode; children?: ReactNode }) {
    return (
        <View className="px-4 py-3 gap-2">
            <View className="flex-row items-center gap-3">
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium" numberOfLines={2}>{title}</Text>
                    {detail ? <Text className="text-default-500 text-xs" numberOfLines={3}>{detail}</Text> : null}
                </View>
                {right}
            </View>
            {children}
        </View>
    );
}

/** "3 min ago" (in @playarr/app-native, shared with the TV). */
export {ago} from "@playarr/app-native";
