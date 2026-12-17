import type {ReactNode} from "react";
import {ScrollView, Text, View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";

/** A tab's screen: safe area, a large title like the web's page headers, and scrolling content. */
export function Page({title, right, children, scroll = true}: {
    title?: string;
    right?: ReactNode;
    children?: ReactNode;
    scroll?: boolean;
}) {
    const header = title ? (
        <View className="flex-row items-center justify-between px-4 pt-2 pb-3">
            <Text className="text-foreground text-3xl font-bold">{title}</Text>
            {right}
        </View>
    ) : null;
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            {scroll ? (
                <ScrollView contentContainerClassName="pb-10">
                    {header}
                    {children}
                </ScrollView>
            ) : (
                <View className="flex-1">
                    {header}
                    {children}
                </View>
            )}
        </SafeAreaView>
    );
}

/** A message for an empty or not-yet-built screen. */
export function Empty({icon, title, text}: { icon?: ReactNode; title: string; text?: string }) {
    return (
        <View className="items-center justify-center gap-2 px-8 py-16">
            {icon}
            <Text className="text-foreground text-lg font-semibold text-center">{title}</Text>
            {text ? <Text className="text-default-500 text-sm text-center">{text}</Text> : null}
        </View>
    );
}
