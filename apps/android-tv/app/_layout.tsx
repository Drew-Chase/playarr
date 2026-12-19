// Playarr on Android TV: the providers in the phone's order (no push: a TV
// has none), the top bar over the top-level screens, and which screens open
// in which state. Without a sign-in the TV starts on /connect (choosing a
// server), then /sign-in (pairing by QR code, or a Plex PIN); signing out
// lands on /connect again, with the server offered first.
import "../global.css";
import {type ReactNode, useEffect} from "react";
import {View} from "react-native";
import {DarkTheme, Stack, ThemeProvider} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import {StatusBar} from "expo-status-bar";
import {SafeAreaProvider} from "react-native-safe-area-context";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {colors} from "@playarr/theme";
import {Toaster} from "@playarr/ui-native";
import {PartyProvider, QueueProvider, SessionProvider, useSession} from "@playarr/app-native";
import {tvDevice} from "../src/device";
import {ItemMenuProvider} from "../src/menu";
import {PreviewProvider, usePreview} from "../src/preview";
import {NavProvider, NavScreen, type NavScreenNavigation, useNavState} from "../src/nav/NavProvider";
import {LiveBar, SampleBar} from "../src/nav/TopBar";
import {PartyBanner} from "../src/party/PartyBanner";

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

/** Every screen inside a NavScreen, which keeps its focus for the top bar. */
const screenLayout = ({route, navigation, children}: { route: { key: string; name: string }; navigation: NavScreenNavigation; children: ReactNode }) =>
    <NavScreen route={route} navigation={navigation}>{children}</NavScreen>;

/** The top bar, on top-level screens (TOP_LEVEL) only; screens pushed over them hide it. */
function Bar({signedIn}: { signedIn: boolean }) {
    const {screen} = useNavState();
    if (!screen?.topLevel) return null;
    return signedIn ? <LiveBar/> : <SampleBar/>;
}

function Routes() {
    const {state} = useSession();
    const {previewing} = usePreview();
    useEffect(() => {
        if (state.status !== "loading") void SplashScreen.hideAsync();
    }, [state.status]);
    if (state.status === "loading") return null;
    const signedIn = state.status === "signed-in";
    // Home is open to a signed-out TV only to look around with sample titles.
    const home = signedIn || previewing;
    return (
        <View style={{flex: 1, backgroundColor: colors.background}}>
            <Stack screenOptions={{headerShown: false, animation: "fade", contentStyle: {backgroundColor: colors.background}}}
                   screenLayout={screenLayout}>
                {/* redirectTo is a route name, not an href: a blocked screen is replaced at once instead of showing empty until a link redirect runs */}
                {/* Placeholders open with sample titles too, so every entry of the bar can be tried; a screen that needs the server moves under signedIn when it is built */}
                <Stack.Protected guard={home} redirectTo="connect">
                    {/* Top-level: the bar's destinations (TOP_LEVEL in src/nav/NavProvider.tsx) */}
                    <Stack.Screen name="index"/>
                    <Stack.Screen name="search"/>
                    <Stack.Screen name="library/[key]"/>
                    <Stack.Screen name="calendar"/>
                    <Stack.Screen name="server"/>
                    <Stack.Screen name="downloads"/>
                    <Stack.Screen name="settings"/>
                    {/* Pushed over them (no bar, Back pops it); src/ui/nav.ts (useTvNav) opens the browse ones */}
                    <Stack.Screen name="watchlist"/>
                    <Stack.Screen name="playlists"/>
                    <Stack.Screen name="requests"/>
                    <Stack.Screen name="party"/>
                    <Stack.Screen name="profiles"/>
                    {/* Sample posters open it too, so a pushed screen can be tried without a server */}
                    <Stack.Screen name="item/[id]"/>
                    <Stack.Screen name="season/[id]"/>
                    <Stack.Screen name="tmdb/[type]/[id]"/>
                    <Stack.Screen name="person/[id]"/>
                    <Stack.Screen name="playlist/[id]"/>
                    <Stack.Screen name="collection/[id]"/>
                    {/* One player at a time: opening another title (a deep link, a party following the host) replaces it, so Back still leaves */}
                    <Stack.Screen name="player/[id]" dangerouslySingular={() => "player"}/>
                    {/* Trailers and extras (src/trailer), pushed over the page they open from; signed out it says to sign in */}
                    <Stack.Screen name="player/trailer"/>
                </Stack.Protected>
                <Stack.Protected guard={state.status === "signed-out"} redirectTo={home ? "index" : "connect"}>
                    <Stack.Screen name="sign-in"/>
                </Stack.Protected>
                <Stack.Protected guard={!signedIn} redirectTo="index">
                    <Stack.Screen name="connect"/>
                </Stack.Protected>
            </Stack>
            {home ? <Bar signedIn={signedIn}/> : null}
            {/* While in a watch party, on every screen but the player and the party screen */}
            {signedIn ? <PartyBanner/> : null}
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
                                        <ItemMenuProvider><NavProvider><Routes/></NavProvider></ItemMenuProvider>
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
