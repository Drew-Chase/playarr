// While in a watch party: a small banner in the bottom right corner of every
// screen but the player and the party's own, the TV's version of the phone's
// PartyBanner. It shows the party, who is watching, what's on and whether
// the connection is down. It takes no focus, so it never sits in the
// D-pad's way: the party button in the top bar (and the account menu) open
// the party screen, where Leave is. It floats over the screen, so it shows
// only for a while (on each new screen, and when someone joins or leaves,
// the title changes or the connection drops) and stays only while the
// connection is down; the top bar's party button stays all the time.
import {useEffect, useState} from "react";
import {Text, View} from "react-native";
import {usePathname} from "expo-router";
import Animated, {FadeInDown, FadeOutDown} from "react-native-reanimated";
import {colors, tv} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";
import {useParty, useSession} from "@playarr/app-native";
import {textStyle} from "../Page";
import {Avatar} from "./parts";

const FACES = 3;
/** How long it shows after something changes (ms). */
const SHOWN_MS = 6000;

export function PartyBanner() {
    const {state} = useSession();
    const party = useParty();
    const pathname = usePathname();
    const room = party.room;
    const [shownFor, setShownFor] = useState<string | null>(null);
    // What, when it changes, is worth showing again
    const news = room ? [room.id, pathname, room.participants.length, room.media_title ?? "", party.connected].join("|") : null;
    useEffect(() => {
        if (!news) return;
        setShownFor(news);
        const timer = setTimeout(() => setShownFor(null), SHOWN_MS);
        return () => clearTimeout(timer);
    }, [news]);
    const visible = shownFor === news || !party.connected;
    if (state.status !== "signed-in" || !room || !visible || pathname.startsWith("/player") || pathname === "/party") return null;
    const shown = room.participants.slice(0, FACES);
    const people = room.participants.length;
    return (
        <Animated.View entering={FadeInDown} exiting={FadeOutDown} pointerEvents="none"
                       style={{position: "absolute", right: tv.safe.horizontal, bottom: tv.safe.vertical, maxWidth: 440}}>
            <View className="flex-row items-center gap-3 rounded-large bg-content2 border pl-4 pr-5 py-3"
                  style={{borderColor: `${colors.primary.DEFAULT}4d`, elevation: 8}}
                  accessible accessibilityLabel={`In ${room.name || "a watch party"}, ${people} watching`}>
                <Icon icon="mdi:account-group" size={26} color={party.connected ? colors.primary.DEFAULT : colors.warning.DEFAULT}/>
                <View className="flex-row">
                    {shown.map((p, i) => (
                        <View key={p.user_id} style={{marginLeft: i ? -10 : 0, borderRadius: 999, borderWidth: 2, borderColor: colors.content2}}>
                            <Avatar name={p.username || "Guest"} thumb={p.thumb} size={30}/>
                        </View>
                    ))}
                </View>
                <View className="flex-shrink">
                    <Text className="text-foreground font-semibold" style={textStyle("body")} numberOfLines={1}>{room.name || "Watch party"}</Text>
                    <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>
                        {people} watching{room.media_title ? ` · ${room.media_title}` : ""}{party.connected ? "" : " · Reconnecting"}
                    </Text>
                </View>
            </View>
        </Animated.View>
    );
}
