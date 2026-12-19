// Settings and the Server area on the TV, in two panes, as the web's
// /server/:section groups them (Status, Downloads, Requests, Users, Sonarr &
// Radarr, Settings, Your account, and This TV for the web's "This browser").
//
// Left: the groups and the sections the person may open (sectionAllowed).
// Focusing a section there shows it on the right as a preview (after a short
// pause, so running down the list doesn't load every section); Right or OK
// goes into it (the list traps Right, so Android never moves focus into a
// pane still showing the section before). In the section, Back (or Left)
// returns to its entry on the left; Back there goes to the top bar, as on
// every top-level screen (NavProvider). A section with unsaved edits (its
// SaveBar) stays on the right while focus moves through the list, and opening
// another one, going to another destination from the bar or Back to Home
// asks first.
//
// Routes: /server (with ?section=<key>), /settings (Home & navigation) and
// /downloads (the download clients' queue) all draw this, opened on a section.
import {type Ref, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {findNodeHandle, Text, View} from "react-native";
import {useIsFocused, useRouter} from "expo-router";
import {colors, radius, tv} from "@playarr/theme";
import {Dialog, Focusable, type FocusableHandle, Icon, isModalOpen} from "@playarr/ui-native";
import {groupSections, sectionAllowed, useCan, useSession} from "@playarr/app-native";
import {Empty, Page, textStyle} from "../Page";
import {isRevealScroll, RevealScroll} from "../library/ui";
import {FocusGuide, type GuideHandle, useBackHandler, useRemote} from "../tv";
import {useNav, useNavState} from "../nav/NavProvider";
import {setLeaveGuard} from "../nav/leaveGuard";
import {HubSectionContext} from "./context";
import {Group, Row, SectionPage} from "./kit";
import type {TvSection} from "./types";
import {statusSections} from "./sections/status";
import {downloadsSections} from "./sections/downloads";
import {usersSections} from "./sections/users";
import {arrSections} from "./sections/arr";
import {servicesSections} from "./sections/services";
import {clientsSections} from "./sections/clients";
import {personalSections} from "./sections/personal";

/** How long focus rests on an entry before its section is drawn on the right. */
const PREVIEW_MS = 220;
/** Long enough for a section just chosen to be drawn before focus moves into it. */
const ENTER_MS = 80;
/** Long enough for focus events already sent to reach JS (they are sent once a frame). */
const SETTLE_MS = 50;
const LEFT_WIDTH = 272;
/** Long enough for a closing dialog to give focus back to the window before it is moved. */
const AFTER_MODAL_MS = 120;
/**
 * A section still loading has nothing to focus yet, and the pane's guide
 * takes focus itself (no ring anywhere): it is asked again this often, so
 * focus lands on the first row once it is drawn, for at most this many times.
 */
const ENTER_RETRY_MS = 150;
const ENTER_RETRIES = 20;
/** Asks after the section's scroller took focus itself, before it is taken as having nothing to focus. */
const ENTER_BOUNCES = 10;

const REQUESTS_KEY = "requests";

/** Requests has its own screen (app/requests.tsx); its entry here says so and opens it. */
function RequestsPreview() {
    const router = useRouter();
    const can = useCan();
    return (
        <SectionPage description="Movies and shows people asked for, and what's waiting for approval.">
            <Group>
                <Row label={can("requests.manage") ? "Open Requests" : "Open my requests"} icon="mdi:inbox-arrow-down-outline"
                     detail="Discover titles to ask for, see where yours stand and approve others'." onPress={() => router.push("/requests")}/>
            </Group>
        </SectionPage>
    );
}

const SECTIONS: TvSection[][] = [statusSections, downloadsSections, usersSections, arrSections, servicesSections, clientsSections, personalSections];

/** Every section the person may open, in the hub's order of groups; Requests goes after Downloads. */
function useSections(): TvSection[] {
    const can = useCan();
    const manages = can("requests.manage");
    const asks = can("arr.request");
    const requests = useMemo<TvSection[]>(() => (manages || asks ? [{
        key: REQUESTS_KEY, title: manages ? "Requests" : "My requests", icon: "mdi:inbox-arrow-down-outline",
        group: "Requests", permission: null, Component: RequestsPreview, webPath: manages ? "/server/requests" : "/server/my-requests",
    }] : []), [manages, asks]);
    const [status, downloads, ...rest] = SECTIONS;
    return [...status, ...downloads, ...requests, ...rest.flat()].filter(s => sectionAllowed(s, can));
}

function Entry({section, selected, dirty, preferred, onFocus, onBlur, onPress, ref}: {
    section: TvSection;
    selected: boolean;
    dirty: boolean;
    preferred: boolean;
    onFocus: () => void;
    onBlur: () => void;
    onPress: () => void;
    ref: Ref<FocusableHandle>;
}) {
    return (
        <Focusable ref={ref} onFocus={onFocus} onBlur={onBlur} onPress={onPress} scale={1} rounded={radius.medium} look="soft" hasTVPreferredFocus={preferred}
                   accessibilityRole="tab" accessibilityState={{selected}} accessibilityLabel={section.title}>
            {({focused}) => (
                <View className="flex-row items-center gap-3 px-3 rounded-medium"
                      key={focused ? "focused" : "rest"} style={{height: 44, backgroundColor: focused ? "transparent" : selected ? colors.content1 : "transparent"}}>
                    <Icon icon={section.icon} size={20} color={selected ? colors.primary.DEFAULT : focused ? colors.foreground : colors.default[500]}/>
                    <Text className="flex-1" numberOfLines={1}
                          style={[textStyle("body"), {color: focused || selected ? colors.foreground : colors.default[600], fontWeight: selected ? "600" : "400"}]}>
                        {section.title}
                    </Text>
                    {dirty ? <View style={{width: 8, height: 8, borderRadius: 4, backgroundColor: colors.warning.DEFAULT}}/> : null}
                </View>
            )}
        </Focusable>
    );
}

export function Hub({initial, request}: {
    /** The section to open on (its key); the first one allowed when missing or not allowed. */
    initial?: string;
    /** Changes whenever the bar asks for `initial` again (the dashboard button), so it switches even to the same key. */
    request?: string;
}) {
    const {state} = useSession();
    if (state.status !== "signed-in") {
        return (
            <Page scroll={false}>
                <Empty icon="mdi:cog-outline" title="Sign in for settings" text="Settings and the Server area work with your Playarr server. Connect this TV to it first."/>
            </Page>
        );
    }
    return <SignedInHub initial={initial} request={request}/>;
}

/** What the discard question goes on to when the person agrees. */
type Pending =
    | { kind: "section"; section: TvSection; focus: boolean }
    | { kind: "leave"; proceed: () => void };

function SignedInHub({initial, request}: { initial?: string; request?: string }) {
    const router = useRouter();
    const sections = useSections();
    const nav = useNav();
    const groups = groupSections(sections);
    const keys = sections.map(s => s.key).join(",");
    const pick = (key?: string) => sections.find(s => s.key === key)?.key ?? sections[0]?.key ?? null;
    const [shown, setShown] = useState<string | null>(() => pick(initial));
    const [dirty, setDirtyState] = useState(false);
    const dirtyRef = useRef(false);
    const setDirty = useCallback((d: boolean) => {
        dirtyRef.current = d;
        setDirtyState(d);
    }, []);
    const [pending, setPending] = useState<Pending | null>(null);
    const shownRef = useRef(shown);
    shownRef.current = shown;

    // A new ?section= (the bar's buttons) opens that one, asking first when the open one has unsaved edits
    const opened = useRef(`${initial}|${request}`);
    useEffect(() => {
        const asked = `${initial}|${request}`;
        if (opened.current === asked) return;
        opened.current = asked;
        const key = pick(initial);
        const next = sections.find(s => s.key === key);
        if (!next || key === shown) return;
        if (dirtyRef.current) setPending({kind: "section", section: next, focus: false});
        else {
            setShown(key);
            // Focus is on the bar: Down from it goes to this entry, not to the one focused before
            const tag = findNodeHandle(entries.get(next.key) as never);
            if (tag != null) nav.preferOnDown(tag);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initial, request]);
    // A section taken away (permissions changed) gives way to the first
    useEffect(() => {
        if (shown === null || !keys.split(",").includes(shown)) setShown(pick());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [keys, shown]);

    const left = useRef<GuideHandle | null>(null);
    const right = useRef<GuideHandle | null>(null);
    /** The open section's body (SectionPage's guide around its rows): focus goes in there, so it lands on a row. */
    const bodies = useRef<GuideHandle[]>([]);
    const setBody = useCallback((b: GuideHandle, on: boolean) => {
        bodies.current = bodies.current.filter(x => x !== b);
        if (on) bodies.current.push(b);
    }, []);
    const body = {get current() { return bodies.current[bodies.current.length - 1] ?? null; }};
    /** Where focus is asked to go in the section. */
    const target = () => body.current ?? right.current;
    /** Each entry's native view, so focus coming back to the list lands on the open section's entry. */
    const entries = useRef(new Map<string, FocusableHandle | null>()).current;
    /** Focus is (or is about to be) in the right pane. */
    const inRight = useRef(false);
    /** The entry focused on the left, while one is. */
    const focusedEntry = useRef<TvSection | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** The pending timer moves focus into the section (Right or OK), not a preview. */
    const entering = useRef(false);
    /** Asking the section for focus until one of its views has it (it may still be loading). */
    const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopRetry = () => {
        if (retry.current) clearTimeout(retry.current);
        retry.current = null;
    };
    const clear = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        entering.current = false;
        stopRetry();
    };
    /** Spinners (kit's Loading) drawn in the section now: while there are any, it may have nothing to focus yet. */
    const loading = useRef(0);
    const countLoading = useCallback((delta: number) => {
        loading.current = Math.max(0, loading.current + delta);
    }, []);
    /** The section drawn last (set after its first draw, its spinners counted by then). */
    const drawn = useRef<string | null>(null);
    useEffect(() => {
        drawn.current = shown;
    }, [shown]);
    /** Focus went back to the list because the section had nothing to focus yet: that focus event is ours, not a move. */
    const bounced = useRef(false);
    /** Asks left before a section with nothing to focus (empty) gives focus back to its entry. */
    const bounces = useRef(0);
    /**
     * Focus into the section: its last focused view, or its first one. While
     * it loads it is asked again until it has one (asked too early, the pane's
     * guide takes focus itself and gives it back to the list).
     */
    const focusRight = (key: string | null = shownRef.current) => {
        stopRetry();
        // Counted as in the section from now: a Back before its focus event comes must return to the list
        inRight.current = true;
        bounces.current = ENTER_BOUNCES;
        let tries = ENTER_RETRIES;
        const ask = () => {
            retry.current = null;
            if (!inRight.current || isModalOpen()) return;
            // Drawn, and done loading: before that it may have nothing to focus
            if ((drawn.current !== key || loading.current > 0) && tries-- > 0) {
                retry.current = setTimeout(ask, ENTER_RETRY_MS);
                return;
            }
            target()?.requestTVFocus?.();
        };
        ask();
    };
    useEffect(() => clear, []);
    // The entry first focused: the one opened on, once
    const firstDraw = useRef(true);
    useEffect(() => {
        firstDraw.current = false;
    }, []);
    // Left from the section, Back, and Down from the bar land on the open section's entry, not the list's last focused one
    useEffect(() => {
        const node = shown ? entries.get(shown) : null;
        left.current?.setDestinations(node ? [node] : []);
    }, [shown, keys, entries]);

    const preview = (s: TvSection) => {
        // Right is waiting for this focus event: it enters this entry itself
        if (entering.current) return;
        clear();
        if (dirtyRef.current || s.key === shown) return;
        timer.current = setTimeout(() => {
            timer.current = null;
            setShown(s.key);
        }, PREVIEW_MS);
    };
    const enter = (s: TvSection) => {
        clear();
        if (s.key === REQUESTS_KEY) {
            router.push("/requests");
            return;
        }
        if (s.key !== shown && dirtyRef.current) {
            setPending({kind: "section", section: s, focus: true});
            return;
        }
        const wait = s.key !== shown;
        setShown(s.key);
        entering.current = true;
        timer.current = setTimeout(() => {
            timer.current = null;
            entering.current = false;
            focusRight(s.key);
        }, wait ? ENTER_MS : 0);
    };

    // Right on the list is ours (the list traps it): it enters the focused entry's section, never
    // whatever the right pane still shows from before
    const focused = useIsFocused();
    const {barFocused} = useNavState();
    const onBar = useRef(barFocused);
    onBar.current = barFocused;
    useRemote({
        right: () => {
            if (inRight.current || onBar.current || !focusedEntry.current) return;
            // The key comes to JS before the focus events of keys pressed just before it (those are
            // sent once a frame): wait for them, so a quick Down then Right enters the entry Down reached
            clear();
            entering.current = true;
            timer.current = setTimeout(() => {
                timer.current = null;
                entering.current = false;
                const s = focusedEntry.current;
                if (s) enter(s);
            }, SETTLE_MS);
        },
    }, focused, {underModals: false});

    // Back inside a section returns to its entry; on the left, NavProvider takes it to the bar
    useBackHandler(() => {
        if (onBar.current) return false;
        if (entering.current) {
            // Right a moment ago hasn't moved focus yet: stay on the list
            clear();
            return true;
        }
        if (!inRight.current) return false;
        inRight.current = false;
        stopRetry();
        left.current?.requestTVFocus?.();
        return true;
    }, focused);

    // Going to another destination from the bar, or Back to Home, asks first while there are unsaved edits
    useEffect(() => {
        if (!dirty || !focused) return;
        return setLeaveGuard(proceed => {
            setPending({kind: "leave", proceed});
            return true;
        });
    }, [dirty, focused]);

    const current = sections.find(s => s.key === shown) ?? null;
    const hubSection = useMemo(() => (current ? {section: current, setDirty, countLoading, setBody} : null), [current, setDirty, countLoading, setBody]);

    if (!sections.length) {
        return (
            <Page scroll={false}>
                <Empty icon="mdi:lock-outline" title="Nothing to show" text="Your account can't open any part of Settings or the Server area."/>
            </Page>
        );
    }
    const keepEditing = () => {
        const was = pending;
        setPending(null);
        // Asked from the bar: back into the section, whose edits are kept
        if (was?.kind === "leave") setTimeout(() => focusRight(), AFTER_MODAL_MS);
    };
    const discard = () => {
        const was = pending;
        setPending(null);
        setDirty(false);
        if (!was) return;
        if (was.kind === "leave") {
            // The dialog's window gives focus back first; then the bar's move goes on
            setTimeout(was.proceed, AFTER_MODAL_MS);
            return;
        }
        if (was.focus) enter(was.section);
        else {
            setShown(was.section.key);
            const tag = findNodeHandle(entries.get(was.section.key) as never);
            if (tag != null) nav.preferOnDown(tag);
        }
    };
    const Section = current?.Component;
    return (
        <Page scroll={false}>
            <View className="flex-1 flex-row" style={{paddingLeft: tv.safe.horizontal - 6, paddingRight: tv.safe.horizontal - 6, gap: 24}}>
                <View style={{width: LEFT_WIDTH}} onFocusCapture={() => {
                    // A dialog's focus comes up through the React tree too; it says nothing about the panes
                    if (isModalOpen()) return;
                    if (bounced.current) {
                        bounced.current = false;
                        return;
                    }
                    inRight.current = false;
                    stopRetry();
                }}>
                    <FocusGuide ref={left} autoFocus trapFocusRight style={{flex: 1}}>
                        <RevealScroll gap={2}>
                            {groups.map(([group, list]) => (
                                <View key={group} style={{gap: 2, paddingBottom: 10}}>
                                    <Text className="text-default-500 font-semibold px-3 pb-1" style={textStyle("meta")}>{group}</Text>
                                    {list.map(s => (
                                        <Entry key={s.key} section={s} selected={s.key === shown} dirty={dirty && s.key === shown}
                                               preferred={firstDraw.current && s.key === shown}
                                               ref={node => void entries.set(s.key, node)}
                                               onFocus={() => {
                                                   focusedEntry.current = s;
                                                   preview(s);
                                               }}
                                               onBlur={() => {
                                                   if (focusedEntry.current === s) focusedEntry.current = null;
                                               }}
                                               onPress={() => enter(s)}/>
                                    ))}
                                </View>
                            ))}
                        </RevealScroll>
                    </FocusGuide>
                </View>
                <View className="flex-1" onFocusCapture={e => {
                    if (isModalOpen()) return;
                    inRight.current = true;
                    // The pane's guide or a scroller itself: the section had nothing to focus yet (still
                    // loading). Ask again in a moment (the scroller then hands focus to its first row); a
                    // section that never has anything to focus gives focus back to its entry
                    const tag = (e.nativeEvent as { target?: unknown }).target;
                    const own = (g: GuideHandle | null) => g != null && tag === findNodeHandle(g as never);
                    if (own(right.current) || own(body.current) || isRevealScroll(tag)) {
                        if (retry.current) return;
                        // Asked again on a timer (a scroller asked again while it has focus sends no new event),
                        // until one of the section's views sends one (which stops this)
                        const again = () => {
                            retry.current = null;
                            if (!inRight.current) return;
                            if (bounces.current-- <= 0) {
                                bounced.current = true;
                                inRight.current = false;
                                left.current?.requestTVFocus?.();
                                return;
                            }
                            target()?.requestTVFocus?.();
                            retry.current = setTimeout(again, ENTER_RETRY_MS * 2);
                        };
                        retry.current = setTimeout(again, ENTER_RETRY_MS * 2);
                        return;
                    }
                    if (!entering.current) clear();
                    stopRetry();
                }}>
                    <FocusGuide ref={right} autoFocus style={{flex: 1}}>
                        {Section && hubSection ? (
                            <HubSectionContext.Provider value={hubSection}>
                                <Section key={current.key}/>
                            </HubSectionContext.Provider>
                        ) : null}
                    </FocusGuide>
                </View>
            </View>
            <Dialog isOpen={!!pending} onClose={keepEditing} title="Discard unsaved changes?"
                    message={`${current?.title ?? "This section"} has changes that aren't saved yet.`}
                    actions={[
                        {label: "Keep editing", onPress: keepEditing, focusFirst: true},
                        {label: "Discard", primary: true, danger: true, onPress: discard},
                    ]}/>
        </Page>
    );
}
