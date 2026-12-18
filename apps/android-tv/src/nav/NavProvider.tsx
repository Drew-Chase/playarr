// The top bar's focus model, as Netflix's TV app does it. Each screen keeps
// the views that last had focus in it (NavScreen, around every screen of the
// Stack). On a top-level screen Back puts focus on the bar's entry for that
// screen; Down from the bar goes back to exactly the view that had it (the
// bar traps Down and the remote handler here focuses that view). Back again
// goes Home, and on Home asks "Exit Playarr?". Coming back to a screen by
// popping the one over it (Back from a title's page) refocuses its view too.
import {createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState} from "react";
import {BackHandler, type NativeScrollEvent, type NativeSyntheticEvent, View} from "react-native";
import {router, useIsFocused, useNavigationContainerRef} from "expo-router";
import {Dialog, isModalOpen} from "@playarr/ui-native";
import {FocusGuide, focusNode, focusTags, type GuideHandle, useRemote} from "../tv";
import {leaveOr} from "./leaveGuard";

/** Routes with the top bar. Everything else is pushed over them, hides the bar, and Back pops it. */
export const TOP_LEVEL = new Set(["index", "library/[key]", "calendar", "search", "server", "downloads", "settings"]);

/** A screen's last focused views, newest first: when the latest is gone (a closed dialog's button), the one before it takes focus. */
const HISTORY = 8;
/** Long enough for a closing Modal to give focus back to the window. */
const AFTER_MODAL_MS = 120;
/** Long enough for the screen under a popped one to be on screen again. */
const AFTER_POP_MS = 80;
/**
 * A screen shown again after a pop may not keep focus (the popped screen,
 * fading out, can take it back, then lose it to the window's root as it
 * goes). It is checked this often, and focus asked for again while nothing
 * in it has it: counted in checks rather than time, as a busy device runs
 * timers late.
 */
const RESUME_EVERY_MS = 150;
/** Checks after the popped screen is gone; and at most, should it never go. */
const RESUME_CHECKS_AFTER_GONE = 4;
const RESUME_CHECKS_AT_MOST = 50;
/** A Back this soon after OK waits that long for the screen OK may be opening. */
const SELECT_GRACE_MS = 350;
/** One empty list, so a screen without history doesn't re-render the bar. */
const NO_TAGS: number[] = [];

export interface NavScreenInfo {
    /** The route's key: one per screen instance. */
    key: string;
    name: string;
    topLevel: boolean;
}

interface NavActions {
    /** The bar's entries register their native views here, by entry key. */
    registerItem: (key: string, node: unknown) => void;
    item: (key: string) => unknown;
    /** The bar's entry for the screen in front, which Back focuses. */
    setCurrentItem: (key: string) => void;
    focusBar: (key?: string) => void;
    barEnter: () => void;
    barLeave: () => void;
    setScrolled: (screenKey: string, scrolled: boolean) => void;
    /** A menu entry of the bar (`item`) is about to push a screen: popping it puts focus back on that entry. */
    coverFromBar: (item: string) => void;
    /** Down from the bar goes to this view (a native tag) of the screen in front, as if it had been focused last. */
    preferOnDown: (tag: number) => void;
}

interface NavState {
    screen: NavScreenInfo | null;
    /** The screen in front has scrolled under the bar, which turns solid. */
    solid: boolean;
    barFocused: boolean;
    /** Where Down from the bar goes: the screen's last focused views, newest first. */
    resumeTags: number[];
}

interface Internal extends NavActions {
    record: (screenKey: string, tag: number) => void;
    /** A view in a screen lost focus. */
    release: (screenKey: string, tag: number) => void;
    /** A screen joined the Stack (on top of it). */
    mount: (screen: NavScreenInfo) => void;
    /** A screen is leaving the Stack: the one under it is in front from now on, before it is focused. */
    forget: (screenKey: string) => void;
    /** A screen was taken off the Stack (unmounted). */
    unmount: (screenKey: string) => void;
    setScreen: (screen: NavScreenInfo) => void;
    /** Refocus a screen's last view, after the one over it was popped. */
    resume: (screenKey: string) => void;
    isBarFocused: () => boolean;
    /** Down from the bar: back to the view that had focus before it. */
    down: () => void;
    /** Back, for the screen in front: true when it was handled here. */
    back: () => boolean;
}

const ActionsContext = createContext<Internal | null>(null);
const StateContext = createContext<NavState>({screen: null, solid: false, barFocused: false, resumeTags: NO_TAGS});
const ScreenContext = createContext<NavScreenInfo | null>(null);

function useInternal() {
    const nav = useContext(ActionsContext);
    if (!nav) throw new Error("useNav outside NavProvider");
    return nav;
}

export const useNav = (): NavActions => useInternal();
export const useNavState = () => useContext(StateContext);
/** The screen this is drawn in; null outside the Stack. */
export const useNavScreen = () => useContext(ScreenContext);

export function NavProvider({children}: { children: ReactNode }) {
    const [screen, setScreen] = useState<NavScreenInfo | null>(null);
    const [scrolled, setScrolledMap] = useState<Record<string, boolean>>({});
    const [barFocused, setBarFocused] = useState(false);
    const [resumeTags, setResumeTags] = useState<number[]>(NO_TAGS);
    const [exit, setExit] = useState(false);
    const items = useRef(new Map<string, unknown>()).current;
    const history = useRef(new Map<string, number[]>()).current;
    /** Screens covered by a screen the bar opened, and the bar entry that opened it. */
    const origins = useRef(new Map<string, string>()).current;
    const current = useRef({item: "home", screen: null as NavScreenInfo | null, barFocused: false});
    /** The Stack's screens, bottom first. Kept here, not from navigation state, so it is right the moment a screen is popped. */
    const stack = useRef<NavScreenInfo[]>([]).current;
    /** A bar entry to focus once it is drawn: Back right after a pop, while the bar is still hidden. */
    const wanted = useRef<string | null>(null);
    const jump = useRef<GuideHandle | null>(null);
    const timers = useRef(new Set<ReturnType<typeof setTimeout>>()).current;
    /** The refocus after a pop, which a quick second Back must cancel or it takes focus back from the bar. */
    const pendingResume = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** A refocus after a pop, watched until it is sure to have stuck: the screen, and until when. */
    const resuming = useRef<{ key: string; checks: number } | null>(null);
    /** The view that has focus inside a screen (from its focus and blur events); null when focus is anywhere else. */
    const holding = useRef<{ key: string; tag: number } | null>(null);
    const navigation = useNavigationContainerRef();
    /** When a screen was last taken off the Stack. */
    const lastGone = useRef(0);
    /** When OK was last pressed. */
    const lastSelect = useRef(0);
    useEffect(() => () => timers.forEach(clearTimeout), [timers]);

    const actions = useMemo<Internal>(() => {
        const later = (ms: number, fn: () => void) => {
            const t = setTimeout(() => {
                timers.delete(t);
                if (pendingResume.current === t) pendingResume.current = null;
                fn();
            }, ms);
            timers.add(t);
            return t;
        };
        const cancelResume = () => {
            resuming.current = null;
            if (!pendingResume.current) return;
            clearTimeout(pendingResume.current);
            timers.delete(pendingResume.current);
            pendingResume.current = null;
        };
        const focusBar = (key?: string) => {
            const k = key ?? current.current.item;
            cancelResume();
            // Counted as in the bar at once: its focus event comes later, and a second Back right
            // after this one (or in the same burst) must go on to Home or the exit question
            current.current.barFocused = true;
            const node = items.get(k) ?? items.get("home");
            wanted.current = node ? null : k;
            focusNode(node);
        };
        const barLeave = () => {
            current.current.barFocused = false;
            setBarFocused(false);
        };
        const self: Internal = {
            registerItem: (key, node) => {
                if (!node) {
                    items.delete(key);
                    return;
                }
                items.set(key, node);
                if (wanted.current === key) {
                    wanted.current = null;
                    later(AFTER_POP_MS, () => focusNode(items.get(key)));
                }
            },
            item: key => items.get(key),
            setCurrentItem: key => (current.current.item = key),
            focusBar,
            barEnter: () => {
                current.current.barFocused = true;
                // Focus went to the bar on purpose: a refocus watching the screen under it must not take it back
                resuming.current = null;
                const s = current.current.screen;
                setResumeTags(s ? history.get(s.key) ?? NO_TAGS : NO_TAGS);
                setBarFocused(true);
            },
            barLeave,
            setScrolled: (key, on) => setScrolledMap(m => (!!m[key] === on ? m : {...m, [key]: on})),
            preferOnDown: tag => {
                const s = current.current.screen;
                if (!s) return;
                const list = (history.get(s.key) ?? []).filter(t => t !== tag);
                list.unshift(tag);
                history.set(s.key, list.slice(0, HISTORY));
                if (current.current.barFocused) setResumeTags(history.get(s.key) ?? NO_TAGS);
            },
            coverFromBar: item => {
                const s = current.current.screen;
                if (s) origins.set(s.key, item);
            },
            record: (key, tag) => {
                // Focus is in a screen, so not in the bar, whatever the bar last heard
                if (current.current.barFocused) barLeave();
                holding.current = {key, tag};
                const list = (history.get(key) ?? []).filter(t => t !== tag);
                list.unshift(tag);
                history.set(key, list.slice(0, HISTORY));
            },
            mount: s => {
                // Another screen opened: the one under it isn't to be refocused any more
                if (resuming.current && resuming.current.key !== s.key) resuming.current = null;
                if (!stack.some(x => x.key === s.key)) stack.push(s);
            },
            unmount: key => {
                const i = stack.findIndex(x => x.key === key);
                if (i >= 0) stack.splice(i, 1);
                // The popped screen is gone at last (its own first focus can come late, and take focus as it
                // goes): watch the screen under it a moment longer, then stop
                lastGone.current = Date.now();
                const want = resuming.current;
                if (want && want.key !== key) want.checks = Math.min(want.checks, RESUME_CHECKS_AFTER_GONE);
            },
            forget: key => {
                const i = stack.findIndex(x => x.key === key);
                if (i >= 0) stack.splice(i, 1);
                if (current.current.screen?.key === key) current.current.screen = stack[stack.length - 1] ?? null;
                history.delete(key);
                origins.delete(key);
                setScrolledMap(m => {
                    if (!(key in m)) return m;
                    const {[key]: _, ...rest} = m;
                    return rest;
                });
            },
            setScreen: s => {
                if (resuming.current && resuming.current.key !== s.key) resuming.current = null;
                current.current.screen = s;
                // The focused screen is the top one, whatever order the screens mounted in
                const i = stack.findIndex(x => x.key === s.key);
                if (i >= 0) stack.splice(i, 1);
                stack.push(s);
                setScreen(prev => (prev?.key === s.key ? prev : s));
                // Moving between destinations from the bar (a pill, a library, Back to Home): Down goes to
                // the screen now in front, or with no history to its first view through Android's own search
                if (current.current.barFocused) setResumeTags(history.get(s.key) ?? NO_TAGS);
            },
            resume: key => {
                const origin = origins.get(key);
                origins.delete(key);
                cancelResume();
                if (origin) {
                    pendingResume.current = later(AFTER_POP_MS, () => focusBar(origin));
                    return;
                }
                const tags = history.get(key) ?? [];
                if (!tags.length) return;
                // The popped screen may be gone already (it went before this screen was focused), or go later
                const gone = Date.now() - lastGone.current < 1000;
                resuming.current = {key, checks: gone ? RESUME_CHECKS_AFTER_GONE : RESUME_CHECKS_AT_MOST};
                // Focus lands, but can be taken again while the popped screen fades out (a slow screen's
                // first focus arriving late) and then lost to the window's root as it goes, with no ring
                // anywhere: until it is gone, whenever nothing in this screen has focus, ask again
                const ask = () => {
                    const want = resuming.current;
                    if (!want || want.key !== key) return;
                    if (want.checks-- <= 0) {
                        resuming.current = null;
                        return;
                    }
                    if (holding.current?.key !== key) focusTags(jump.current, history.get(key) ?? []);
                    pendingResume.current = later(RESUME_EVERY_MS, ask);
                };
                pendingResume.current = later(AFTER_POP_MS, ask);
            },
            release: (key, tag) => {
                if (holding.current?.key === key && holding.current.tag === tag) holding.current = null;
            },
            isBarFocused: () => current.current.barFocused,
            down: () => {
                // The bar traps Down while it has somewhere to go back to (TopBar), so Android moves nothing and this does
                if (!current.current.barFocused || isModalOpen()) return;
                const s = current.current.screen;
                focusTags(jump.current, s ? history.get(s.key) ?? [] : []);
            },
            back: () => {
                cancelResume();
                // OK a moment ago may be opening a screen whose push hasn't been made yet (its press is handled
                // after this Back): wait for it, then pop that screen instead of going to the bar under it
                if (Date.now() - lastSelect.current < SELECT_GRACE_MS && !current.current.barFocused) {
                    lastSelect.current = 0;
                    later(SELECT_GRACE_MS, () => {
                        if (self.back()) return;
                        // A pushed screen, which a real Back would have let expo-router pop
                        if (router.canGoBack()) router.back();
                    });
                    return true;
                }
                // The route really in front: a screen pushed a moment ago is in the navigation state at once,
                // but tells this provider only once it has drawn, and a Back in between must pop it, not
                // go to the bar of the screen under it
                const route = (navigation.isReady() ? navigation.getCurrentRoute() : undefined) as { key: string; name: string } | undefined;
                const pushed = !!route && !TOP_LEVEL.has(route.name);
                const s = pushed ? stack.find(x => x.key === route.key) ?? null : current.current.screen;
                if (pushed || !s?.topLevel) {
                    // A pushed screen: expo-router pops it. The screen under it is in front from now on, though
                    // it is focused (and its navigation state says so) only a moment later, after a second Back
                    // in a quick pair has come here
                    if (s && stack.length > 1) self.forget(s.key);
                    return false;
                }
                const home = s.name === "index";
                if (!current.current.barFocused) focusBar();
                else if (home) setExit(true);
                else {
                    // Home is at the bottom of the stack, under every other destination. A screen with
                    // unsaved edits (the hub's section) asks first, and goes on from its dialog
                    leaveOr(() => {
                        router.dismissTo("/");
                        focusBar("home");
                    });
                }
                return true;
            },
        };
        return self;
    }, [history, items, origins, stack, timers]);

    // One handler for every top-level screen, registered after expo-router's own (the
    // navigation container's effect runs after its children's, hence the timer), so it runs
    // first. Per screen, on focus, a Back right after a pop came before the screen under it
    // had registered, and went to expo-router instead.
    useEffect(() => {
        let sub: { remove: () => void } | null = null;
        const t = setTimeout(() => (sub = BackHandler.addEventListener("hardwareBackPress", actions.back)), 0);
        return () => {
            clearTimeout(t);
            sub?.remove();
        };
    }, [actions]);

    // Not a focus guide under the bar: a row of cards scrolled up to the bar is nearer than any guide, and Android picks it
    useRemote({down: actions.down, select: () => (lastSelect.current = Date.now())});

    const state = useMemo<NavState>(() => ({
        screen, solid: !!(screen && scrolled[screen.key]), barFocused, resumeTags,
    }), [screen, scrolled, barFocused, resumeTags]);

    const stay = () => {
        setExit(false);
        // The dialog's window gives focus back to the window under it, not to the bar
        setTimeout(() => actions.focusBar(), AFTER_MODAL_MS);
    };

    return (
        <ActionsContext.Provider value={actions}>
            <StateContext.Provider value={state}>
                {children}
                {/* Focuses views known only by their tag (focusTags); never focusable itself */}
                <FocusGuide ref={jump} pointerEvents="none" style={{position: "absolute", left: 0, top: 0, width: 1, height: 1}}/>
                <Dialog isOpen={exit} onClose={stay} title="Exit Playarr?"
                        actions={[
                            // Cancel first: a leftover Back and OK from a quick burst mustn't quit
                            {label: "Cancel", onPress: stay, focusFirst: true},
                            {label: "Exit", primary: true, onPress: () => BackHandler.exitApp()},
                        ]}/>
            </StateContext.Provider>
        </ActionsContext.Provider>
    );
}

/**
 * Every screen of the Stack is drawn inside one of these (its screenLayout).
 * It keeps the views focused in the screen, tells the bar which screen is in
 * front. Back is handled once for all of them, in NavProvider.
 */
/** What NavScreen needs of the screen's navigation object. */
export interface NavScreenNavigation {
    addListener: (event: "beforeRemove", fn: () => void) => () => void;
}

export function NavScreen({route, navigation, children}: {
    route: { key: string; name: string };
    navigation: NavScreenNavigation;
    children: ReactNode;
}) {
    const nav = useInternal();
    const focused = useIsFocused();
    const topLevel = TOP_LEVEL.has(route.name);
    const info = useMemo(() => ({key: route.key, name: route.name, topLevel}), [route.key, route.name, topLevel]);
    // nav and info are stable, so this runs when the screen comes to the front (or is shown again)
    const shown = useRef(false);
    useEffect(() => {
        if (!focused) return;
        nav.setScreen(info);
        // Back from a screen pushed over this one. Moving between destinations
        // from the bar leaves focus on the bar instead.
        if (shown.current && !nav.isBarFocused()) nav.resume(info.key);
        shown.current = true;
    }, [focused, info, nav]);
    useEffect(() => {
        nav.mount(info);
        const off = navigation.addListener("beforeRemove", () => nav.forget(route.key));
        return () => {
            off();
            nav.unmount(route.key);
        };
    }, [info, nav, navigation, route.key]);
    return (
        <ScreenContext.Provider value={info}>
            <View style={{flex: 1}} onFocusCapture={e => {
                const tag = (e.nativeEvent as { target?: unknown }).target;
                if (typeof tag === "number") nav.record(route.key, tag);
            }} onBlurCapture={e => {
                const tag = (e.nativeEvent as { target?: unknown }).target;
                if (typeof tag === "number") nav.release(route.key, tag);
            }}>
                {children}
            </View>
        </ScreenContext.Provider>
    );
}

/** A screen's ScrollView reports its scroll here, so the bar turns solid once content runs under it. */
export function useBarScroll() {
    const nav = useInternal();
    const screen = useNavScreen();
    const key = screen?.key;
    return useMemo(() => ({
        scrollEventThrottle: 16,
        onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            if (key) nav.setScrolled(key, e.nativeEvent.contentOffset.y > 8);
        },
    }), [key, nav]);
}
