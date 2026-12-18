// Playarr on Android TV: the providers in the phone's order (no push: a TV
// has none), the side rail beside the screens, and which screens open in
// which state. Signed out, the TV starts on /connect; sign-in itself comes
// in a later phase.
import "../global.css";
import {useEffect} from "react";
import {View} from "react-native";
import {DarkTheme, Stack, ThemeProvider, usePathname} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import {StatusBar} from "expo-status-bar";
import {SafeAreaProvider} from "react-native-safe-area-context";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {colors, tv} from "@playarr/theme";
import {Toaster} from "@playarr/ui-native";
import {PartyProvider, QueueProvider, SessionProvider, useSession} from "@playarr/app-native";
import {tvDevice} from "../src/device";
import {PreviewProvider, usePreview} from "../src/preview";
import {RailProvider, SideRail} from "../src/Rail";
import {FocusRow} from "../src/tv";

void SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({defaultOptions: {queries: {staleTime: 30_000, retry: 1}}});

// The web's dark surfaces for the navigator's own backgrounds.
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

/** Screens drawn over the whole TV, without the rail. */
const FULL_SCREEN = ["/connect", "/player"];

function Routes() {
    const {state} = useSession();
    const {previewing} = usePreview();
    const pathname = usePathname();
    useEffect(() => {
        if (state.status !== "loading") void SplashScreen.hideAsync();
    }, [state.status]);
    if (state.status === "loading") return null;
    const signedIn = state.status === "signed-in";
    // Home is open to a signed-out TV only to look around with sample titles.
    const home = signedIn || previewing;
    const rail = home && !FULL_SCREEN.some(p => pathname === p || pathname.startsWith(p + "/"));
    return (
        <View style={{flex: 1, backgroundColor: colors.background}}>
            {/* A focus guide with memory: Right from the rail goes back to what had focus, not to whatever is nearest */}
            <FocusRow style={{flex: 1, marginLeft: rail ? tv.rail.collapsed : 0}}>
                <Stack screenOptions={{headerShown: false, animation: "fade", contentStyle: {backgroundColor: colors.background}}}>
                    {/* redirectTo is a route name, not an href: a blocked screen is replaced at once instead of showing empty until a link redirect runs */}
                    <Stack.Protected guard={home} redirectTo="connect">
                        <Stack.Screen name="index"/>
                    </Stack.Protected>
                    <Stack.Protected guard={signedIn} redirectTo="connect">
                        <Stack.Screen name="search"/>
                        <Stack.Screen name="library/[key]"/>
                        <Stack.Screen name="item/[id]"/>
                        <Stack.Screen name="calendar"/>
                        <Stack.Screen name="watchlist"/>
                        <Stack.Screen name="playlists"/>
                        <Stack.Screen name="requests"/>
                        <Stack.Screen name="party"/>
                        <Stack.Screen name="server"/>
                        <Stack.Screen name="settings"/>
                    </Stack.Protected>
                    <Stack.Protected guard={!signedIn} redirectTo="index">
                        <Stack.Screen name="connect"/>
                    </Stack.Protected>
                </Stack>
            </FocusRow>
            {rail ? <SideRail signedIn={signedIn}/> : null}
        </View>
    );
}

export default function RootLayout() {
    return (
        <View style={{flex: 1, backgroundColor: colors.background}}>
            <QueryClientProvider client={queryClient}>
                <SafeAreaProvider>
                    <ThemeProvider value={theme}>
                        <SessionProvider device={tvDevice}>
                            <StatusBar hidden/>
                            <PartyProvider>
                                <QueueProvider>
                                    <PreviewProvider>
                                        <RailProvider><Routes/></RailProvider>
                                    </PreviewProvider>
                                </QueueProvider>
                                <Toaster/>
                            </PartyProvider>
                        </SessionProvider>
                    </ThemeProvider>
                </SafeAreaProvider>
            </QueryClientProvider>
        </View>
    );
}
