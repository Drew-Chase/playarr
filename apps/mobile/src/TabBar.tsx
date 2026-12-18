// The tab bar on screens pushed over the tabs (a title, a library, a section
// of More), so Home and the other tabs stay one tap away, like the web's
// navigation bar. It looks like the tabs' own bar and lights the tab you came
// from; tapping a tab closes the pushed screens and opens it.
import {useEffect, useRef, useState} from "react";
import {Keyboard, Pressable, Text, View} from "react-native";
import {useRouter, useSegments} from "expo-router";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {colors} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";

export const TABS = [
    {name: "index", href: "/", title: "Home", icon: "mdi:home-variant"},
    {name: "movies", href: "/movies", title: "Movies", icon: "mdi:movie-open"},
    {name: "shows", href: "/shows", title: "TV Shows", icon: "mdi:television-classic"},
    {name: "calendar", href: "/calendar", title: "Calendar", icon: "mdi:calendar-month"},
    {name: "more", href: "/more", title: "More", icon: "mdi:dots-horizontal-circle-outline"},
] as const;

/** Screens that cover the whole display, or come before signing in: no bar. */
const BARE = new Set(["(tabs)", "player", "sign-in", "connect"]);

export function TabBar() {
    const segments = useSegments() as string[];
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const last = useRef<string>("index");
    const [keyboard, setKeyboard] = useState(false);
    if (segments[0] === "(tabs)") last.current = segments[1] ?? "index";

    useEffect(() => {
        const show = Keyboard.addListener("keyboardDidShow", () => setKeyboard(true));
        const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(false));
        return () => {
            show.remove();
            hide.remove();
        };
    }, []);

    if (!segments.length || BARE.has(segments[0]) || keyboard) return null;
    return (
        <View className="flex-row border-t" style={{backgroundColor: colors.content1, borderTopColor: colors.divider, paddingBottom: insets.bottom}}>
            {TABS.map(t => {
                const active = t.name === last.current;
                const color = active ? colors.primary.DEFAULT : colors.default[500];
                return (
                    <Pressable key={t.name} accessibilityRole="tab" accessibilityLabel={t.title} accessibilityState={{selected: active}}
                               onPress={() => {
                                   router.dismissAll();
                                   router.navigate(t.href);
                               }}
                               className="flex-1 items-center justify-center pt-1.5 pb-1 gap-0.5" style={{minHeight: 56}}>
                        <Icon icon={t.icon} size={24} color={color}/>
                        <Text style={{color, fontSize: 11, fontWeight: "600"}}>{t.title}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}
