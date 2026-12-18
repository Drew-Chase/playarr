import {Tabs} from "expo-router";
import {colors} from "@playarr/theme";
import {Icon} from "@playarr/ui-native";

// Home, the movie and TV libraries, the calendar, and More. Search is at the top right of
// each, the watchlist is a row on Home and a tab in each library, and
// Requests is in More.
const TABS = [
    {name: "index", title: "Home", icon: "mdi:home-variant"},
    {name: "movies", title: "Movies", icon: "mdi:movie-open"},
    {name: "shows", title: "TV Shows", icon: "mdi:television-classic"},
    {name: "calendar", title: "Calendar", icon: "mdi:calendar-month"},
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
