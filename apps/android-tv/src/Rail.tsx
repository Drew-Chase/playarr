// The side rail: the TV's navigation, always at the left edge. Icons only
// (72 dp) until focus comes into it, then it opens over the screen (240 dp)
// with labels, as Google TV and the streaming apps do. Entries are the
// web's and phone's destinations: one per movie and show library, and
// Server only for people who may see some of it. The avatar at the bottom
// opens who is signed in. Screens reach it through useRail(): Back on Home
// puts focus here.
import {createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {Animated, ScrollView, Text, View} from "react-native";
import {type Href, usePathname, useRouter} from "expo-router";
import {type Permission, useLibraries} from "@playarr/core";
import {colors, radius, tv, tvFocus} from "@playarr/theme";
import {Button, Dialog, Focusable, type FocusableHandle, Icon, SidePanel} from "@playarr/ui-native";
import {useCan, useSession} from "@playarr/app-native";
import {FocusRow, requestFocus} from "./tv";
import {textStyle} from "./Page";

interface Entry {
    key: string;
    title: string;
    icon: string;
    href: Href;
    /** The path it opens, to show which entry is the current screen. */
    path: string;
}

/** Any of these shows the Server entry: each section inside checks its own. */
const SERVER_PERMISSIONS: Permission[] = [
    "dashboard.view", "activity.view", "arr.manage", "libraries.manage", "indexers.search", "users.manage", "settings.manage",
];

/** Icon boxes are 48 wide; what's left of the collapsed rail, less the focus ring's border, is the margin. */
const ICON_BOX = 48;
const PAD = (tv.rail.collapsed - ICON_BOX - tvFocus.ringWidth * 2) / 2;

interface Rail {
    /** Put focus on the rail, on the entry of the current screen. */
    focusRail: () => void;
    /** Whether focus is in the rail now. */
    railFocused: boolean;
}

const RailContext = createContext<Rail>({focusRail: () => {}, railFocused: false});
export const useRail = () => useContext(RailContext);

interface RailState extends Rail {
    refs: Map<string, RefObject<FocusableHandle | null>>;
    setFocused: (key: string | null) => void;
    focusedKey: string | null;
}

const RailStateContext = createContext<RailState | null>(null);

/** Holds the rail's focus state, for the rail and for the screens beside it. */
export function RailProvider({children}: { children: ReactNode }) {
    const pathname = usePathname();
    const refs = useRef(new Map<string, RefObject<FocusableHandle | null>>()).current;
    const [focusedKey, setFocusedKey] = useState<string | null>(null);
    const blur = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Moving between entries blurs one before focusing the next: wait a moment before closing.
    const setFocused = useCallback((key: string | null) => {
        if (blur.current) clearTimeout(blur.current);
        blur.current = null;
        if (key) setFocusedKey(key);
        else blur.current = setTimeout(() => setFocusedKey(null), 60);
    }, []);
    useEffect(() => () => {
        if (blur.current) clearTimeout(blur.current);
    }, []);
    const focusRail = useCallback(() => {
        const current = [...refs.keys()].find(k => k === pathname) ?? "/";
        const ref = refs.get(current);
        if (ref) requestFocus(ref);
    }, [pathname, refs]);
    const value = useMemo(() => ({focusRail, railFocused: focusedKey !== null, refs, setFocused, focusedKey}),
        [focusRail, focusedKey, refs, setFocused]);
    return (
        <RailStateContext.Provider value={value}>
            <RailContext.Provider value={value}>{children}</RailContext.Provider>
        </RailStateContext.Provider>
    );
}

function RailEntry({entry, open, active, onPress}: { entry: Entry; open: boolean; active: boolean; onPress: () => void }) {
    const state = useContext(RailStateContext)!;
    const ref = useRef<FocusableHandle | null>(null);
    useEffect(() => {
        state.refs.set(entry.path, ref);
        return () => {
            if (state.refs.get(entry.path) === ref) state.refs.delete(entry.path);
        };
    }, [entry.path, state.refs]);
    const ink = active ? colors.primary.DEFAULT : colors.foreground;
    return (
        <Focusable ref={ref} onPress={onPress} rounded={radius.medium} accessibilityRole="link" accessibilityLabel={entry.title}
                   accessibilityState={{selected: active}}
                   onFocus={() => state.setFocused(entry.path)} onBlur={() => state.setFocused(null)}>
            {({focused}) => (
                <View className="flex-row items-center rounded-medium" style={{height: 44, backgroundColor: focused ? colors.content3 : "transparent"}}>
                    <View className="items-center justify-center" style={{width: ICON_BOX}}>
                        <Icon icon={entry.icon} size={24} color={focused || active ? ink : colors.default[500]}/>
                    </View>
                    {open ? (
                        <Text className="flex-1 font-medium pr-3" numberOfLines={1}
                              style={[textStyle("body"), {color: focused || active ? ink : colors.default[600]}]}>
                            {entry.title}
                        </Text>
                    ) : null}
                </View>
            )}
        </Focusable>
    );
}

/** Before signing in: Home with sample titles, and the way back to connecting. */
const SIGNED_OUT: Entry[] = [
    {key: "home", title: "Home", icon: "mdi:home-variant", href: "/", path: "/"},
    {key: "connect", title: "Connect to a server", icon: "mdi:lan-connect", href: "/connect", path: "/connect"},
];

/** Every destination, with one per movie and show library (the query needs the sign-in). */
function useSignedInEntries(): Entry[] {
    const can = useCan();
    const {state} = useSession();
    const libraries = useLibraries();
    const guest = state.status === "signed-in" && !!state.user.isGuest;
    const libs = (libraries.data ?? []).filter(l => l.type === "movie" || l.type === "show").map<Entry>(l => ({
        key: `library-${l.key}`,
        title: l.title,
        icon: l.type === "show" ? "mdi:television-classic" : "mdi:movie-open",
        href: {pathname: "/library/[key]", params: {key: l.key, title: l.title}},
        path: `/library/${l.key}`,
    }));
    return [
        {key: "search", title: "Search", icon: "mdi:magnify", href: "/search", path: "/search"},
        {key: "home", title: "Home", icon: "mdi:home-variant", href: "/", path: "/"},
        ...libs,
        {key: "calendar", title: "Calendar", icon: "mdi:calendar-month", href: "/calendar", path: "/calendar"},
        ...guest ? [] : [{key: "watchlist", title: "Watchlist", icon: "mdi:bookmark-multiple", href: "/watchlist", path: "/watchlist"} as Entry],
        {key: "playlists", title: "Playlists", icon: "mdi:playlist-play", href: "/playlists", path: "/playlists"},
        {key: "requests", title: "Requests", icon: "mdi:movie-open-plus", href: "/requests", path: "/requests"},
        {key: "party", title: "Watch together", icon: "mdi:account-group", href: "/party", path: "/party"},
        ...SERVER_PERMISSIONS.some(p => can(p))
            ? [{key: "server", title: "Server", icon: "mdi:server", href: "/server", path: "/server"} as Entry] : [],
        // Personal settings (Home rows, languages, this TV's playback) need no permission; service settings check their own.
        {key: "settings", title: "Settings", icon: "mdi:cog", href: "/settings", path: "/settings"},
    ];
}

/** Who is signed in, with signing out. Switching profiles comes with sign-in (phase 3). */
function Profile({isOpen, onClose}: { isOpen: boolean; onClose: () => void }) {
    const {state, signOut} = useSession();
    const [confirm, setConfirm] = useState(false);
    if (state.status !== "signed-in") return null;
    return (
        <>
            <SidePanel isOpen={isOpen && !confirm} onClose={onClose} title={state.user.title}>
                <Text className="text-default-500" style={textStyle("body")}>{state.server.name ?? "Playarr"} · {state.server.url}</Text>
                <View className="flex-row pt-2">
                    <Button variant="flat" color="danger" icon="mdi:logout" hasTVPreferredFocus onPress={() => setConfirm(true)}>Sign out</Button>
                </View>
            </SidePanel>
            <Dialog isOpen={confirm} onClose={() => setConfirm(false)} title="Sign out of Playarr?"
                    message="This TV forgets its sign-in. You can pair it again from the web or the phone app."
                    actions={[
                        {label: "Cancel", onPress: () => setConfirm(false)},
                        {label: "Sign out", primary: true, danger: true, onPress: () => {
                            setConfirm(false);
                            onClose();
                            void signOut();
                        }},
                    ]}/>
        </>
    );
}

function Avatar({open}: { open: boolean }) {
    const {state} = useSession();
    const [profile, setProfile] = useState(false);
    const rail = useContext(RailStateContext)!;
    if (state.status !== "signed-in") return null;
    const name = state.user.title || state.user.username;
    return (
        <>
            <Focusable onPress={() => setProfile(true)} rounded={radius.medium} accessibilityRole="button" accessibilityLabel={`${name}, account`}
                       onFocus={() => rail.setFocused("avatar")} onBlur={() => rail.setFocused(null)}>
                {({focused}) => (
                    <View className="flex-row items-center rounded-medium" style={{height: ICON_BOX, backgroundColor: focused ? colors.content3 : "transparent"}}>
                        <View className="items-center justify-center" style={{width: ICON_BOX}}>
                            <View className="w-9 h-9 rounded-full bg-content4 items-center justify-center">
                                <Text className="text-foreground font-semibold" style={textStyle("body")}>{name.slice(0, 1).toUpperCase()}</Text>
                            </View>
                        </View>
                        {open ? <Text className="flex-1 text-foreground font-medium pr-3" style={textStyle("body")} numberOfLines={1}>{name}</Text> : null}
                    </View>
                )}
            </Focusable>
            <Profile isOpen={profile} onClose={() => setProfile(false)}/>
        </>
    );
}

function Entries({entries, open}: { entries: Entry[]; open: boolean }) {
    const router = useRouter();
    const pathname = usePathname();
    const go = (entry: Entry) => {
        if (pathname === entry.path) return;
        // Every destination sits right above Home, so Back from any of them is Home
        if (router.canDismiss()) router.dismissAll();
        if (entry.path !== "/") router.push(entry.href);
    };
    // The margin is inside the scroller: it clips, and a focused entry's lift and ring reach past its edges
    return (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 4, paddingVertical: 8, paddingHorizontal: PAD}}>
            {entries.map(e => <RailEntry key={e.key} entry={e} open={open} active={pathname === e.path} onPress={() => go(e)}/>)}
        </ScrollView>
    );
}

function SignedInEntries({open}: { open: boolean }) {
    return <Entries entries={useSignedInEntries()} open={open}/>;
}

export function SideRail({signedIn}: { signedIn: boolean }) {
    const state = useContext(RailStateContext)!;
    const open = state.focusedKey !== null;
    const width = useRef(new Animated.Value(tv.rail.collapsed)).current;
    useEffect(() => {
        Animated.timing(width, {
            toValue: open ? tv.rail.expanded : tv.rail.collapsed, duration: tvFocus.durationMs, useNativeDriver: false,
        }).start();
    }, [open, width]);

    return (
        <Animated.View
            style={{
                position: "absolute", left: 0, top: 0, bottom: 0, borderRightWidth: 1, borderRightColor: colors.divider,
                width, paddingVertical: tv.safe.vertical,
                // Open, it lies over the screen on a near-opaque surface
                backgroundColor: open ? `${colors.content1}f2` : colors.background,
            }}>
            <FocusRow style={{flex: 1}}>
                {signedIn ? <SignedInEntries open={open}/> : <Entries entries={SIGNED_OUT} open={open}/>}
                <View style={{paddingHorizontal: PAD}}><Avatar open={open}/></View>
            </FocusRow>
        </Animated.View>
    );
}
