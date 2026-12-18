import "../global.css";
import {useEffect} from "react";
import {Stack} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import {StatusBar} from "expo-status-bar";
import {DarkTheme, ThemeProvider} from "@react-navigation/native";
import {GestureHandlerRootView} from "react-native-gesture-handler";
import {SafeAreaProvider} from "react-native-safe-area-context";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {pushApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Toaster} from "@playarr/ui-native";
import {PartyProvider, QueueProvider, SessionProvider, useSession} from "@playarr/app-native";
import {ItemMenuProvider} from "../src/item/ItemMenuProvider";
import {PartyBanner} from "../src/PartyBanner";
import {TabBar} from "../src/TabBar";
import {View} from "react-native";
import {PushProvider, setupNotifications, useNotificationLinks} from "../src/push";
import {phoneDevice} from "../src/device";

void SplashScreen.preventAutoHideAsync();
// Android's notification channels and the foreground banner, before any push can arrive.
void setupNotifications();

/** Signing the phone out drops its push token too. */
const unregisterPush = () => pushApi.unregister();

const queryClient = new QueryClient({defaultOptions: {queries: {staleTime: 30_000, retry: 1}}});

// The web's dark surfaces for the navigators' own backgrounds and headers.
const theme = {
    ...DarkTheme,
    colors: {
        ...DarkTheme.colors,
        primary: colors.primary.DEFAULT,
        background: colors.background,
        card: colors.content1,
        text: colors.foreground,
        border: colors.divider,
    },
};

function Routes() {
    const {state} = useSession();
    useEffect(() => {
        if (state.status !== "loading") void SplashScreen.hideAsync();
    }, [state.status]);
    // A tapped push opens its playarr:// link once someone is signed in.
    useNotificationLinks(state.status === "signed-in");
    if (state.status === "loading") return null;
    const signedIn = state.status === "signed-in";
    // Where each state starts. Named, because otherwise a guarded screen falls
    // back to the first open route by file name, which can be scan.
    const home = signedIn ? "(tabs)" : state.status === "signed-out" ? "sign-in" : "connect";
    return (
        <View style={{flex: 1}}>
            <View style={{flex: 1}}>
                <Stack screenOptions={{headerShown: false, contentStyle: {backgroundColor: colors.background}}}>
                    <Stack.Protected guard={signedIn} redirectTo={home}>
                        <Stack.Screen name="(tabs)"/>
                        <Stack.Screen name="library/[key]"/>
                        <Stack.Screen name="item/[id]"/>
                        <Stack.Screen name="tmdb/[type]/[id]"/>
                        <Stack.Screen name="playlists"/>
                        <Stack.Screen name="playlist/[id]"/>
                        <Stack.Screen name="collection/[id]"/>
                        <Stack.Screen name="person/[id]"/>
                        <Stack.Screen name="status/[section]"/>
                        <Stack.Screen name="settings/[section]"/>
                        <Stack.Screen name="search" options={{animation: "fade_from_bottom"}}/>
                        <Stack.Screen name="requests"/>
                        <Stack.Screen name="watchlist"/>
                        <Stack.Screen name="server"/>
                        <Stack.Screen name="party"/>
                        <Stack.Screen name="pair"/>
                        <Stack.Screen name="player/[id]" options={{animation: "fade", orientation: "landscape"}}/>
                    </Stack.Protected>
                    <Stack.Protected guard={state.status === "signed-out"} redirectTo={home}>
                        <Stack.Screen name="sign-in"/>
                    </Stack.Protected>
                    {/* Also while signed out, so a playarr://connect link from the camera app works then too */}
                    <Stack.Protected guard={!signedIn} redirectTo={home}>
                        <Stack.Screen name="connect"/>
                    </Stack.Protected>
                </Stack>
            </View>
            {signedIn ? <TabBar/> : null}
        </View>
    );
}

export default function RootLayout() {
    return (
        <GestureHandlerRootView style={{flex: 1, backgroundColor: colors.background}}>
            <QueryClientProvider client={queryClient}>
                <SafeAreaProvider>
                    <ThemeProvider value={theme}>
                        <SessionProvider device={phoneDevice} beforeSignOut={unregisterPush}>
                            <StatusBar style="light"/>
                            <PushProvider>
                                <PartyProvider>
                                    <QueueProvider><ItemMenuProvider><Routes/></ItemMenuProvider></QueueProvider>
                                    <PartyBanner/>
                                    <Toaster/>
                                </PartyProvider>
                            </PushProvider>
                        </SessionProvider>
                    </ThemeProvider>
                </SafeAreaProvider>
            </QueryClientProvider>
        </GestureHandlerRootView>
    );
}
