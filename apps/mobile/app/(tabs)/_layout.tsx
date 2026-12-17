import {Tabs} from "expo-router";
import {colors} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";

// The web's main areas as a tab bar: Home, Search, Watchlist, Requests, More.
const TABS = [
    {name: "index", title: "Home", icon: "mdi:home-variant"},
    {name: "search", title: "Search", icon: "mdi:magnify"},
    {name: "watchlist", title: "Watchlist", icon: "mdi:bookmark-multiple"},
    {name: "requests", title: "Requests", icon: "mdi:movie-open-plus"},
    {name: "more", title: "More", icon: "mdi:dots-horizontal-circle-outline"},
] as const;

export default function TabsLayout() {
    return (
        <Tabs
            screenOptions={{
                headerShown: false,
                tabBarActiveTintColor: colors.primary.DEFAULT,
                tabBarInactiveTintColor: colors.default[500],
                tabBarStyle: {backgroundColor: colors.content1, borderTopColor: colors.divider},
                tabBarLabelStyle: {fontSize: 11, fontWeight: "600"},
                sceneStyle: {backgroundColor: colors.background},
            }}>
            {TABS.map(t => (
                <Tabs.Screen key={t.name} name={t.name} options={{
                    title: t.title,
                    tabBarIcon: ({color, size}) => <Icon icon={t.icon} color={String(color)} size={size}/>,
                }}/>
            ))}
        </Tabs>
    );
}
