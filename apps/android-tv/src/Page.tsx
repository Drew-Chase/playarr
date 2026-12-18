// The frame of a TV screen: the overscan-safe margins, a page title, and the
// designed empty state (the phone's Empty, at ten-foot sizes).
import type {ReactNode} from "react";
import {ScrollView, Text, View} from "react-native";
import {colors, tv} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";

/** Font size and line height from the TV type scale. */
export function textStyle(step: keyof typeof tv.text) {
    return {fontSize: tv.text[step].size, lineHeight: tv.text[step].lineHeight};
}

/** A screen with a title, inside the safe margins; scrolls unless told not to. */
export function Page({title, children, scroll = true}: { title?: string; children?: ReactNode; scroll?: boolean }) {
    const header = title ? (
        <Text className="text-foreground font-bold" style={[textStyle("h1"), {paddingHorizontal: tv.safe.horizontal, paddingBottom: 16}]}>
            {title}
        </Text>
    ) : null;
    return scroll ? (
        <ScrollView className="flex-1 bg-background" contentContainerStyle={{paddingVertical: tv.safe.vertical}}>
            {header}
            {children}
        </ScrollView>
    ) : (
        <View className="flex-1 bg-background" style={{paddingVertical: tv.safe.vertical}}>
            {header}
            {children}
        </View>
    );
}

/** A message for an empty or not-yet-built screen. */
export function Empty({icon, title, text, children}: { icon?: string; title: string; text?: string; children?: ReactNode }) {
    return (
        <View className="flex-1 items-center justify-center gap-3 px-12 py-16">
            {icon ? <Icon icon={icon} size={48} color={colors.default[400]}/> : null}
            <Text className="text-foreground font-semibold text-center" style={textStyle("h2")}>{title}</Text>
            {text ? <Text className="text-default-500 text-center" style={[textStyle("body"), {maxWidth: 520}]}>{text}</Text> : null}
            {children ? <View className="flex-row gap-3 pt-3">{children}</View> : null}
        </View>
    );
}

/** A destination the rail already lists, whose screen comes in a later phase. */
export function ComingLater({title, icon}: { title: string; icon: string }) {
    return (
        <Page title={title} scroll={false}>
            <Empty icon={icon} title="Coming in a later phase" text={`${title} isn't on the TV yet. It is on the web and the phone app.`}/>
        </Page>
    );
}
