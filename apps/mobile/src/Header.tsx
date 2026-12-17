import type {ReactNode} from "react";
import {Text, View} from "react-native";
import {useRouter} from "expo-router";
import {Button} from "@playarr/ui-native";

/** The top of a pushed screen: back, a title, and actions on the right. */
export function Header({title, right, floating}: { title?: string; right?: ReactNode; floating?: boolean }) {
    const router = useRouter();
    return (
        <View className={`flex-row items-center gap-1 px-2 h-14 ${floating ? "absolute left-0 right-0 z-10" : ""}`}>
            <Button variant={floating ? "flat" : "light"} pill icon="mdi:arrow-left" accessibilityLabel="Back"
                    onPress={() => router.canGoBack() ? router.back() : router.replace("/")}/>
            <Text className="flex-1 text-foreground text-lg font-semibold" numberOfLines={1}>{floating ? "" : title}</Text>
            {right}
        </View>
    );
}
