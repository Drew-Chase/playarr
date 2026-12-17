// While in a watch party: a bar over the app with the party, who's in it, and
// a way back to what everyone is watching. Hidden in the player and on the
// party's own screen.
import {Pressable, Text, View} from "react-native";
import {usePathname, useRouter} from "expo-router";
import Animated, {FadeInDown, FadeOutDown} from "react-native-reanimated";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {colors} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {useParty} from "./party";

/** Screens with the tab bar at the bottom, which the bar sits above. */
const TABS = new Set(["/", "/movies", "/shows", "/more"]);
const TAB_BAR = 56;

export function PartyBanner() {
    const party = useParty();
    const router = useRouter();
    const pathname = usePathname();
    const insets = useSafeAreaInsets();
    const room = party.room;
    if (!room || pathname.startsWith("/player") || pathname === "/party") return null;
    const bottom = insets.bottom + 10 + (TABS.has(pathname) ? TAB_BAR : 0);
    return (
        <Animated.View entering={FadeInDown} exiting={FadeOutDown} pointerEvents="box-none"
                       style={{position: "absolute", left: 12, right: 12, bottom}}>
            <Pressable onPress={() => router.push("/party")} accessibilityRole="button" accessibilityLabel="Watch party"
                       className="flex-row items-center gap-3 rounded-large bg-content2 border border-primary/30 pl-4 pr-2 py-2"
                       style={{elevation: 8}}>
                <Icon icon="mdi:account-group" size={22} color={colors.primary.DEFAULT}/>
                <View className="flex-1">
                    <Text className="text-foreground text-sm font-semibold" numberOfLines={1}>{room.name || "Watch party"}</Text>
                    <Text className="text-default-500 text-xs" numberOfLines={1}>
                        {room.participants.length} watching{room.media_title ? ` · ${room.media_title}` : ""}{party.connected ? "" : " · Reconnecting"}
                    </Text>
                </View>
                {room.media_id ? (
                    <Button size="sm" color="primary" icon="mdi:play" onPress={() => router.push({pathname: "/player/[id]", params: {id: room.media_id, ...(room.media_version ? {v: String(room.media_version)} : {})}})}>
                        Watch
                    </Button>
                ) : null}
            </Pressable>
        </Animated.View>
    );
}
