// The TV's top bar, laid out like the web's (apps/web/src/components/
// Navigation.tsx): the logo on the left; Home, pinned libraries and views,
// Movies, TV Shows and Calendar as pills in the middle; the dashboard,
// Search, Downloads, the watch party (while in one) and the avatar on the right. The middle group is centred
// on the screen whatever the two sides measure, and scrolls sideways rather
// than run into them when there are many pins. Over Home's art the bar is
// clear with a fade behind it; it turns solid once the page scrolls under it.
import {useEffect, useRef, useState} from "react";
import {Image, ScrollView, Text, View, type ViewStyle} from "react-native";
import {type Href, useGlobalSearchParams, usePathname, useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import {colors, radius, tv, tvFocus} from "@playarr/theme";
import {Dialog, Focusable, focusFill, Icon} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusGuide, type GuideHandle} from "../tv";
import {type NavData, useLiveNav, useSampleNav} from "./data";
import {StartPanel} from "../party/StartPanel";
import {Logo} from "./Logo";
import {type Anchor, Menu, type MenuSection} from "./Menu";
import {useNav, useNavState} from "./NavProvider";
import {leaveOr} from "./leaveGuard";

/**
 * Pills and round buttons fill light with dark text while focused
 * (Focusable look="fill"); the current one keeps a faint tint otherwise.
 * The avatar is a picture, so it keeps the ring.
 *
 * Pills and round buttons are this tall. Their tints clip with
 * overflow-hidden: without it Android sometimes drew them square. The bar
 * (tv.nav.height) leaves room for their lift.
 */
const CONTROL = 36;
/** Room around the middle group for a focused pill's ring and glow, which a sideways scroller would clip. */
const GLOW = 10;
/** Least space between the middle group and either side. */
const SIDE_GAP = 12;
/** Long enough for a closing Modal to give focus back to the window. */
const AFTER_MODAL_MS = 120;

const FILL = {position: "absolute", left: 0, right: 0, top: 0, bottom: 0} as const satisfies ViewStyle;
const TINT_ACTIVE = `${colors.foreground}26`;

const libraryHref = (key: string, title: string, view?: string): Href =>
    ({pathname: "/library/[key]", params: view ? {key, title, view} : {key, title}});
const libraryPath = (key: string) => `/library/${key}`;

/** The bar's entry for the screen in front: Back focuses it, and it is drawn as the current one. */
function currentItemOf(pathname: string, view: string | undefined, d: NavData): string {
    if (pathname === "/") return "home";
    const lib = /^\/library\/([^/]+)$/.exec(pathname)?.[1];
    if (lib) {
        if (view && d.views.some(v => v.id === view && v.sectionId === lib)) return `view-${view}`;
        if (d.pinned.some(l => l.key === lib)) return `lib-${lib}`;
        if (d.movies.some(l => l.key === lib)) return d.movies.length > 1 ? "movies" : `lib-${lib}`;
        if (d.shows.some(l => l.key === lib)) return d.shows.length > 1 ? "shows" : `lib-${lib}`;
        return "home";
    }
    const routes: Record<string, string> = {
        "/calendar": "calendar", "/search": "search", "/downloads": "downloads", "/settings": "account",
        // Server opens from the user menu too, for people without the dashboard button
        "/server": d.activity.show ? "activity" : "account",
    };
    return routes[pathname] ?? "home";
}

/** Registers an entry's native view with the bar, so Back can focus it. */
function useItemRef(key: string) {
    const nav = useNav();
    return (node: unknown) => nav.registerItem(key, node);
}

function Pill({itemKey, label, active, chevron, onPress}: {
    itemKey: string;
    label: string;
    active: boolean;
    chevron?: boolean;
    onPress: () => void;
}) {
    const ref = useItemRef(itemKey);
    return (
        <Focusable ref={ref} onPress={onPress} rounded={radius.full} look="fill" accessibilityRole={chevron ? "button" : "link"}
                   accessibilityLabel={label} accessibilityState={{selected: active}}>
            {({focused}) => (
                <View className="flex-row items-center rounded-full overflow-hidden"
                      style={{height: CONTROL, paddingHorizontal: 12, gap: 4, backgroundColor: active && !focused ? TINT_ACTIVE : "transparent"}}>
                    <Text className="font-semibold" numberOfLines={1}
                          style={[textStyle("body"), {color: focused ? focusFill.ink : active ? colors.foreground : colors.default[600]}]}>
                        {label}
                    </Text>
                    {chevron ? <Icon icon="mdi:chevron-down" size={18} color={focused ? focusFill.ink : active ? colors.foreground : colors.default[600]}/> : null}
                </View>
            )}
        </Focusable>
    );
}

function IconButton({itemKey, icon, label, active, badge, onPress}: {
    itemKey: string;
    icon: string;
    label: string;
    active: boolean;
    badge?: number;
    onPress: () => void;
}) {
    const ref = useItemRef(itemKey);
    const ring = tvFocus.ringWidth;
    return (
        // The badge is drawn after the button, so the focus ring passes under it rather than through its number
        <View>
            <Focusable ref={ref} onPress={onPress} rounded={radius.full} look="fill" accessibilityRole="button"
                       accessibilityLabel={badge ? `${label} (${badge} active)` : label} accessibilityState={{selected: active}}>
                {({focused}) => (
                    <View className="items-center justify-center rounded-full overflow-hidden"
                          style={{width: CONTROL, height: CONTROL}}>
                        <Icon icon={icon} size={22} color={focused ? focusFill.ink : active ? colors.primary.DEFAULT : colors.default[700]}/>
                    </View>
                )}
            </Focusable>
            {badge ? (
                <View pointerEvents="none" className="absolute items-center justify-center rounded-full"
                      style={{top: ring - 6, right: ring - 6, minWidth: 20, height: 20, paddingHorizontal: 5, backgroundColor: colors.primary.DEFAULT}}>
                    <Text className="font-bold" style={[textStyle("meta"), {lineHeight: 18, color: colors.primary.foreground}]}>{badge}</Text>
                </View>
            ) : null}
        </View>
    );
}

/**
 * The web's Activity button: a pulse, or while people watch, their count
 * beside a green pulse. One Focusable either way, so a count coming or going
 * doesn't take focus away.
 */
function ActivityButton({watching, active, onPress}: { watching: number; active: boolean; onPress: () => void }) {
    const ref = useItemRef("activity");
    return (
        <Focusable ref={ref} onPress={onPress} rounded={radius.full} look="fill" accessibilityRole="button"
                   accessibilityLabel={watching ? `Dashboard (${watching} watching)` : "Dashboard"} accessibilityState={{selected: active}}>
            {({focused}) => watching ? (
                <View className="flex-row items-center rounded-full overflow-hidden"
                      style={{height: CONTROL, paddingLeft: 10, paddingRight: 4, gap: 6}}>
                    <Text className="font-semibold" style={[textStyle("body"), {color: focused ? focusFill.ink : colors.primary.DEFAULT}]}>{watching}</Text>
                    <View className="items-center justify-center rounded-full" style={{width: 28, height: 28, backgroundColor: colors.primary.DEFAULT}}>
                        <Icon icon="mdi:pulse" size={18} color={colors.primary.foreground}/>
                    </View>
                </View>
            ) : (
                <View className="items-center justify-center rounded-full overflow-hidden"
                      style={{width: CONTROL, height: CONTROL}}>
                    <Icon icon="mdi:pulse" size={22} color={focused ? focusFill.ink : active ? colors.primary.DEFAULT : colors.default[700]}/>
                </View>
            )}
        </Focusable>
    );
}

function Avatar({name, thumb, active, onPress}: { name: string; thumb?: string; active: boolean; onPress: () => void }) {
    const ref = useItemRef("account");
    return (
        <Focusable ref={ref} onPress={onPress} rounded={radius.full} accessibilityRole="button"
                   accessibilityLabel={`${name}, account menu`} accessibilityState={{selected: active}}>
            <View className="items-center justify-center rounded-full overflow-hidden bg-content4"
                  style={{width: CONTROL, height: CONTROL, borderWidth: 2, borderColor: active ? colors.primary.DEFAULT : TINT_ACTIVE}}>
                {thumb ? <Image source={{uri: thumb}} style={{width: CONTROL - 4, height: CONTROL - 4}}/> : (
                    <Text className="text-foreground font-semibold" style={textStyle("body")}>{(name || "?").slice(0, 1).toUpperCase()}</Text>
                )}
            </View>
        </Focusable>
    );
}

type MenuKey = "movies" | "shows" | "account";

export function TopBar({data}: { data: NavData }) {
    const router = useRouter();
    const pathname = usePathname();
    const {view} = useGlobalSearchParams<{ view?: string }>();
    const nav = useNav();
    const {solid, barFocused, resumeTags} = useNavState();
    const current = currentItemOf(pathname, view, data);

    // Up from the page lands on the current screen's entry, not on whichever pill is nearest
    const barGuide = useRef<GuideHandle | null>(null);
    // A bar taken away while it has focus (a menu entry pushed a screen) sends no blur
    useEffect(() => () => nav.barLeave(), [nav]);
    useEffect(() => {
        nav.setCurrentItem(current);
        const node = nav.item(current) ?? nav.item("home");
        if (node) barGuide.current?.setDestinations([node]);
    });

    /** Open a destination; `path` (and the saved view, for views) says whether it is open already. */
    const go = (path: string, href: Href, viewId?: string) => {
        if (path === pathname && viewId === view) return;
        // A screen with unsaved edits (the hub's section) asks before it is left
        leaveOr(() => {
            // Home sits at the bottom of the stack and every other destination right above it, so Back from any of them is Home
            if (href === "/") router.dismissTo("/");
            else {
                if (router.canDismiss()) router.dismissAll();
                router.push(href);
            }
        });
    };

    /** The dashboard button: the hub on Now playing (switching to it when the hub is open already). */
    const openNowPlaying = () => {
        // `open` changes every time, so the hub switches even when ?section= is now-playing already
        if (pathname === "/server") router.setParams({section: "now-playing", open: String(Date.now())});
        else go("/server", {pathname: "/server", params: {section: "now-playing"}});
    };

    // Widths, to centre the middle group on the screen and keep it clear of both sides
    const [barW, setBarW] = useState(0);
    const [leftW, setLeftW] = useState(0);
    const [rightW, setRightW] = useState(0);
    const [middleW, setMiddleW] = useState(0);
    // Its GLOW padding is only room for a ring, so it may reach past SIDE_GAP into the sides' margin
    const middleMax = barW ? barW - 2 * (Math.max(leftW, rightW) + SIDE_GAP) + 2 * GLOW : 0;
    const scrolls = !!middleMax && middleW > middleMax;

    const [menu, setMenu] = useState<MenuKey | null>(null);
    const [anchor, setAnchor] = useState<Anchor | null>(null);
    const [signOut, setSignOut] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
    }, []);
    const open = (key: MenuKey) => {
        const node = nav.item(key) as { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | undefined;
        if (!node?.measureInWindow) return setMenu(key);
        node.measureInWindow((x, y, width, height) => {
            setAnchor({x, y, width, height});
            setMenu(key);
        });
    };
    const close = () => {
        const from = menu;
        setMenu(null);
        // Focus goes back to the entry that opened the menu (if a choice pushed a screen, the bar is gone and this does nothing)
        if (timer.current) clearTimeout(timer.current);
        if (from) timer.current = setTimeout(() => nav.focusBar(from), AFTER_MODAL_MS);
    };
    const pick = (fn: () => void) => () => {
        close();
        fn();
    };

    const libraryMenu = (list: NavData["movies"], icon: string): MenuSection[] => [{
        key: "libraries",
        entries: list.map(l => ({
            key: l.key, label: l.title, icon, selected: pathname === `/library/${l.key}` && !view,
            onPress: pick(() => go(libraryPath(l.key), libraryHref(l.key, l.title))),
        })),
    }];
    /** A screen over this one, from the user menu: Back from it comes back to the avatar. */
    const push = (href: Href) => {
        nav.coverFromBar("account");
        router.push(href);
    };
    const party = data.party;
    // Creating opens the start panel over this screen, then the party screen with its invite; looking around pretends
    const [starting, setStarting] = useState(false);
    const [confirmEnd, setConfirmEnd] = useState(false);
    const join = () => {
        party.pretend?.();
        push("/party");
    };
    const create = () => (data.sample ? join() : setStarting(true));
    const accountMenu: MenuSection[] = [
        {
            key: "party", title: "Watch together",
            entries: party.inParty ? [
                {key: "leave", label: "Leave the watch party", icon: "mdi:exit-run", tone: "warning" as const, onPress: pick(party.leave)},
                ...party.isHost ? [{key: "end", label: "End the watch party", icon: "mdi:close-circle", tone: "danger" as const, onPress: pick(() => setConfirmEnd(true))}] : [],
            ] : [
                {key: "create", label: "Create a watch party", icon: "mdi:plus-circle", onPress: pick(create)},
                {key: "join", label: "Join a watch party", icon: "mdi:account-group", onPress: pick(join)},
            ],
        },
        {
            key: "places",
            entries: [
                ...data.canSwitchProfile ? [{key: "profiles", label: "Switch profile", icon: "mdi:account-switch", onPress: pick(() => push("/profiles"))}] : [],
                ...data.requests ? [{
                    key: "requests", label: data.requests.label, icon: "mdi:inbox-arrow-down-outline", badge: data.requests.waiting,
                    onPress: pick(() => push("/requests")),
                }] : [],
                ...data.server ? [{key: "server", label: "Server", icon: "mdi:server", onPress: pick(() => go("/server", "/server"))}] : [],
                {key: "settings", label: "Settings", icon: "mdi:cog", selected: pathname === "/settings", onPress: pick(() => go("/settings", "/settings"))},
            ],
        },
        {key: "out", entries: [{key: "sign-out", label: data.signOut.label, icon: "mdi:logout", tone: "danger", onPress: pick(() => setSignOut(true))}]},
    ];

    const libraryPill = (list: NavData["movies"], key: "movies" | "shows", label: string) => {
        if (list.length === 1) {
            const l = list[0];
            return <Pill itemKey={`lib-${l.key}`} label={l.title} active={current === `lib-${l.key}`} onPress={() => go(libraryPath(l.key), libraryHref(l.key, l.title))}/>;
        }
        // Drawn as current while its list is open: the list has focus, and the pill shows what it belongs to
        if (list.length > 1) return <Pill itemKey={key} label={label} chevron active={current === key || menu === key} onPress={() => open(key)}/>;
        return null;
    };
    const middle = (
        <>
            <Pill itemKey="home" label="Home" active={current === "home"} onPress={() => go("/", "/")}/>
            {data.pinned.map(l => (
                <Pill key={l.key} itemKey={`lib-${l.key}`} label={l.title} active={current === `lib-${l.key}`}
                      onPress={() => go(libraryPath(l.key), libraryHref(l.key, l.title))}/>
            ))}
            {data.views.map(v => (
                <Pill key={v.id} itemKey={`view-${v.id}`} label={v.name} active={current === `view-${v.id}`}
                      onPress={() => go(libraryPath(v.sectionId), libraryHref(v.sectionId, v.name, v.id), v.id)}/>
            ))}
            {libraryPill(data.movies, "movies", "Movies")}
            {libraryPill(data.shows, "shows", "TV Shows")}
            <Pill itemKey="calendar" label="Calendar" active={current === "calendar"} onPress={() => go("/calendar", "/calendar")}/>
        </>
    );
    const row: ViewStyle = {flexDirection: "row", alignItems: "center", gap: 4, padding: GLOW};

    return (
        <View pointerEvents="box-none" style={{position: "absolute", left: 0, right: 0, top: 0, height: tv.nav.top}}>
            {solid ? (
                <View pointerEvents="none" style={[FILL, {backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.divider}]}/>
            ) : (
                <LinearGradient pointerEvents="none" colors={[`${colors.background}e6`, `${colors.background}00`]} style={FILL}/>
            )}
            {/*
              Focus stays in the bar sideways and up. Down leaves it: to Android's nearest view, or while the screen
              has a view to go back to, nowhere, and NavProvider focuses that view instead (whatever lies nearer)
            */}
            <FocusGuide ref={barGuide} autoFocus trapFocusUp trapFocusLeft trapFocusRight trapFocusDown={barFocused && resumeTags.length > 0}
                        onFocusEnter={nav.barEnter} onFocusLeave={nav.barLeave}
                        onLayout={e => setBarW(e.nativeEvent.layout.width)}
                        style={{position: "absolute", top: tv.safe.vertical, left: tv.safe.horizontal, right: tv.safe.horizontal, height: tv.nav.height}}>
                <View style={{flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between"}}>
                    {/* Not focusable: Home is the first pill, as on the web's keyboard order */}
                    <View onLayout={e => setLeftW(e.nativeEvent.layout.width)}><Logo size={32}/></View>
                    {/* A set height: left to fit its buttons, Yoga grew them to the bar's full height, off the pills' centre line */}
                    <View style={{flexDirection: "row", alignItems: "center", gap: 4, height: CONTROL + 2 * tvFocus.ringWidth}}
                          onLayout={e => setRightW(e.nativeEvent.layout.width)}>
                        {data.activity.show ? (
                            <ActivityButton watching={data.activity.watching} active={current === "activity"} onPress={openNowPlaying}/>
                        ) : null}
                        <IconButton itemKey="search" icon="mdi:magnify" label="Search" active={current === "search"} onPress={() => go("/search", "/search")}/>
                        {party.inParty ? (
                            <IconButton itemKey="party" icon="mdi:account-group" label="Watch party" active badge={party.people}
                                        onPress={() => {
                                            nav.coverFromBar("party");
                                            router.push("/party");
                                        }}/>
                        ) : null}
                        {data.downloads.show ? (
                            <IconButton itemKey="downloads" icon="mdi:download" label="Downloads" active={current === "downloads"} badge={data.downloads.active}
                                        onPress={() => go("/downloads", "/downloads")}/>
                        ) : null}
                        <Avatar name={data.user.name} thumb={data.user.thumb} active={current === "account" || menu === "account"} onPress={() => open("account")}/>
                    </View>
                </View>
                {/* Centred over the whole bar, so it sits in the middle of the screen whatever the sides measure */}
                <View pointerEvents="box-none" style={{position: "absolute", left: 0, right: 0, top: -GLOW, bottom: -GLOW, alignItems: "center", justifyContent: "center"}}>
                    {scrolls ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow: 0, maxWidth: middleMax}} contentContainerStyle={row}
                                    onContentSizeChange={w => setMiddleW(w)}>
                            {middle}
                        </ScrollView>
                    ) : (
                        <View style={row} onLayout={e => setMiddleW(e.nativeEvent.layout.width)}>{middle}</View>
                    )}
                </View>
            </FocusGuide>
            <Menu isOpen={menu === "movies"} onClose={close} anchor={anchor} label="Movie libraries" sections={libraryMenu(data.movies, "mdi:movie-open")}/>
            <Menu isOpen={menu === "shows"} onClose={close} anchor={anchor} label="TV libraries" sections={libraryMenu(data.shows, "mdi:television-classic")}/>
            <Menu isOpen={menu === "account"} onClose={close} anchor={anchor} align="right" label="Account"
                  heading={{title: data.user.name, subtitle: data.user.server}} sections={accountMenu}/>
            {/* The bar shows only for someone signed in or looking around; starting needs the server */}
            {!data.sample ? (
                <StartPanel isOpen={starting} onClose={() => setStarting(false)} onStarted={() => {
                    setStarting(false);
                    push("/party");
                }}/>
            ) : null}
            <Dialog isOpen={confirmEnd} onClose={() => setConfirmEnd(false)} title="End the watch party?"
                    message="Everyone in it stops watching together. They keep playing on their own."
                    actions={[
                        {label: "Cancel", onPress: () => setConfirmEnd(false), focusFirst: true},
                        {label: "End for everyone", primary: true, danger: true, onPress: () => {
                            setConfirmEnd(false);
                            party.close();
                        }},
                    ]}/>
            <Dialog isOpen={signOut} onClose={() => setSignOut(false)} title={data.signOut.title} message={data.signOut.message}
                    actions={[
                        {label: "Cancel", onPress: () => setSignOut(false), focusFirst: true},
                        {label: data.signOut.label, primary: true, danger: true, onPress: () => {
                            setSignOut(false);
                            data.signOut.run();
                        }},
                    ]}/>
        </View>
    );
}

/** The bar for someone signed in. */
export function LiveBar() {
    return <TopBar data={useLiveNav()}/>;
}

/** The bar before signing in, with sample libraries, counts and avatar. */
export function SampleBar() {
    return <TopBar data={useSampleNav()}/>;
}
