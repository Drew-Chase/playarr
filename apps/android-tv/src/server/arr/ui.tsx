// Pieces the TV's Sonarr & Radarr and Users sections share on top of the
// settings kit (../kit): a line of a list with a poster and a selection
// check, the bar of what can be done with the selected lines, a "Show more"
// row for paged lists, a page drawn in the section's place (a user, a role,
// the bulk editor's form) that Back closes, Select mode, and the TV / Movies
// switch of the arr lists.
import {type ReactNode, type Ref, useCallback, useEffect, useState} from "react";
import {ActivityIndicator, Image, Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Button, Dialog, Focusable, type FocusableHandle, focusFill, Icon} from "@playarr/ui-native";
import type {ArrService} from "@playarr/core";
import {useArrSources, useCan} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {useBackHandler} from "../../tv";
import {TabStrip} from "../../ui";
import {Empty, Loading, Row, StatusChip, TextDialog, type TextKind, type Tone} from "../kit";

/* Lines ─────────────────────────────────────────────────────────────────── */

/** A poster from an arr (a remote URL, no sign-in needed), or a film-strip placeholder. */
export function Thumb({uri, icon = "mdi:filmstrip", width = 40, round}: { uri?: string | null; icon?: string; width?: number; round?: boolean }) {
    const size = round ? {width, height: width, borderRadius: width / 2} : {width, height: width * 1.5, borderRadius: radius.small};
    return (
        <View className="bg-content3 items-center justify-center overflow-hidden" style={size}>
            {uri ? <Image source={{uri}} style={{width: "100%", height: "100%"}}/> : <Icon icon={icon} size={width * 0.45} color={colors.default[400]}/>}
        </View>
    );
}

/**
 * A line of a list: an optional check (Select mode), a poster or an icon, a
 * title with lines under it, chips, a progress bar and warnings. One focus
 * stop as wide as the pane; OK runs onPress (ticks it in Select mode, opens
 * its details otherwise).
 */
export function Line({title, subtitle, meta, chips, check, thumb, icon, iconColor, progress, progressColor, notes, onPress, onFocus, dim, ref,
                         hasTVPreferredFocus, chevron, right}: {
    title: string;
    subtitle?: string | null;
    /** Short facts joined with dots. */
    meta?: (string | null | undefined | false)[];
    chips?: ({ label: string; tone?: Tone } | null | undefined | false)[];
    /** Drawn as a checkbox when set (true or false). */
    check?: boolean;
    /** A poster (or avatar, with `icon` as its placeholder). */
    thumb?: { uri?: string | null; round?: boolean; icon?: string };
    icon?: string;
    iconColor?: string;
    /** 0–100. */
    progress?: number;
    progressColor?: string;
    /** Warnings under the line, coloured by `notes.tone`. */
    notes?: { lines: string[]; tone: "warning" | "danger" };
    onPress?: () => void;
    onFocus?: () => void;
    /** Drawn faded (access off, not monitored). */
    dim?: boolean;
    ref?: Ref<FocusableHandle>;
    hasTVPreferredFocus?: boolean;
    chevron?: boolean;
    right?: ReactNode;
}) {
    const facts = (meta ?? []).filter((m): m is string => !!m);
    const shownChips = (chips ?? []).filter((c): c is { label: string; tone?: Tone } => !!c);
    const ticked = check === true;
    return (
        <Focusable ref={ref} onPress={onPress} onFocus={onFocus} scale={1} rounded={radius.medium} look="fill" hasTVPreferredFocus={hasTVPreferredFocus}
                   accessibilityRole={check === undefined ? "button" : "checkbox"} accessibilityState={check === undefined ? undefined : {checked: ticked}}
                   accessibilityLabel={[title, subtitle, ...shownChips.map(c => c.label)].filter(Boolean).join(", ")}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="px-3 rounded-medium gap-1.5"
                      style={{paddingVertical: 8, opacity: dim && !focused ? 0.6 : 1,
                          backgroundColor: focused ? "transparent" : ticked ? `${colors.primary.DEFAULT}14` : "transparent"}}>
                    <View className="flex-row items-center gap-3">
                        {check !== undefined ? (
                            <Icon icon={ticked ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} size={24}
                                  color={focused ? focusFill.ink : ticked ? colors.primary.DEFAULT : colors.default[400]}/>
                        ) : null}
                        {thumb ? <Thumb uri={thumb.uri} round={thumb.round} icon={thumb.icon} width={thumb.round ? 40 : 36}/> : null}
                        {icon ? <Icon icon={icon} size={24} color={focused ? focusFill.ink : iconColor ?? colors.default[500]}/> : null}
                        <View className="flex-1 gap-0.5">
                            <Text style={[textStyle("body"), {color: focused ? focusFill.ink : colors.default[800]}]} numberOfLines={1}>{title}</Text>
                            {subtitle ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{subtitle}</Text> : null}
                            {facts.length ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{facts.join("  ·  ")}</Text> : null}
                        </View>
                        {shownChips.length ? (
                            <View className="flex-row items-center gap-1.5" style={{maxWidth: "40%", flexWrap: "wrap", justifyContent: "flex-end"}}>
                                {shownChips.map(c => <StatusChip key={c.label} label={c.label} tone={c.tone} onFill={focused}/>)}
                            </View>
                        ) : null}
                        {right}
                        {chevron ?? (check === undefined && !!onPress)
                            ? <Icon icon="mdi:chevron-right" size={22} color={focused ? focusFill.ink : colors.default[400]}/> : null}
                    </View>
                    {progress !== undefined ? (
                        <View className="h-1 rounded-full bg-default-200 overflow-hidden">
                            <View className="h-full rounded-full" style={{width: `${Math.max(0, Math.min(100, progress))}%`, backgroundColor: progressColor ?? colors.primary.DEFAULT}}/>
                        </View>
                    ) : null}
                    {notes?.lines.slice(0, 3).map(m => (
                        <Text key={m} style={[textStyle("meta"), {color: notes.tone === "danger" ? colors.danger.DEFAULT : focused ? focusFill.ink : colors.warning.DEFAULT}]} numberOfLines={2}>{m}</Text>
                    ))}
                </View>
            )}
        </Focusable>
    );
}

/* Paged lists ───────────────────────────────────────────────────────────── */

/** What a paged (infinite) query offers a list. */
export interface Paged {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
}

/** Loads the next page as focus nears the end of what is loaded (call from a line's onFocus). */
export function nearEnd(index: number, length: number, q: Paged) {
    if (index >= length - 5 && q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
}

/** "Show more" under a paged list (OK loads the next page), a spinner while it loads, nothing at the end. */
export function MoreRow({q, left}: { q: Paged; left?: number }) {
    if (q.isFetchingNextPage) return <View className="py-3 items-center"><ActivityIndicator color={colors.primary.DEFAULT}/></View>;
    if (!q.hasNextPage) return null;
    return <Row label="Show more" icon="mdi:chevron-double-down" value={left ? `${left.toLocaleString()} more` : undefined}
                onPress={() => void q.fetchNextPage()}/>;
}

/* Selecting ─────────────────────────────────────────────────────────────── */

/**
 * Lines picked by id. With `mode`, picking is a mode (Select … Done) and Back
 * leaves it; OK opens a line's details outside it. Without, OK always ticks.
 */
export function useSelect(mode = true) {
    const [selecting, setSelecting] = useState(!mode);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const toggle = useCallback((id: number) => setPicked(p => {
        const next = new Set(p);
        if (!next.delete(id)) next.add(id);
        return next;
    }), []);
    const clear = useCallback(() => setPicked(new Set()), []);
    const exit = useCallback(() => {
        if (!mode) return;
        setSelecting(false);
        setPicked(new Set());
    }, [mode]);
    useBackHandler(() => {
        exit();
        return true;
    }, mode && selecting);
    return {
        selecting, picked, toggle, clear, exit, set: setPicked,
        start: () => setSelecting(true),
        has: (id: number) => picked.has(id),
    };
}

/** The bar under a list while lines are selected: how many, and what can be done with them. */
export function SelectBar({count, label, children}: { count: number; label?: string; children: ReactNode }) {
    return (
        <View className="flex-row items-center gap-3 rounded-large border border-divider bg-content2 px-4 py-2">
            <Text className="flex-1 text-foreground font-semibold" style={textStyle("body")} numberOfLines={1}>
                {label ?? (count ? `${count.toLocaleString()} selected` : "Nothing selected")}
            </Text>
            {children}
        </View>
    );
}

/** Select … Done, the button beside a section's title that starts and ends Select mode. */
export function SelectButton({selecting, onStart, onDone, disabled, hasTVPreferredFocus}: {
    selecting: boolean; onStart: () => void; onDone: () => void; disabled?: boolean;
    /** Takes focus as it is drawn: after the bar under the list (which had focus) goes away. */
    hasTVPreferredFocus?: boolean;
}) {
    return (
        <Button pill variant={selecting ? "solid" : "flat"} color={selecting ? "primary" : "default"} isDisabled={disabled && !selecting}
                hasTVPreferredFocus={hasTVPreferredFocus}
                icon={selecting ? "mdi:check" : "mdi:checkbox-multiple-marked-outline"} onPress={selecting ? onDone : onStart}>
            {selecting ? "Done" : "Select"}
        </Button>
    );
}

/* Pages in place ────────────────────────────────────────────────────────── */

/**
 * A page drawn in the section's place (a user, a role, an edit form), which
 * Back closes. `back` is the key of the line that opened it, so that line
 * takes focus again (hasTVPreferredFocus as the list comes back).
 */
export function usePage<T>() {
    const [page, setPage] = useState<T | null>(null);
    const [back, setBack] = useState<string | null>(null);
    // Whether a page was ever opened: the first row of what opened it takes focus only before that
    const [used, setUsed] = useState(false);
    const open = useCallback((p: T, from?: string) => {
        setUsed(true);
        setBack(from ?? null);
        setPage(p);
    }, []);
    const close = useCallback(() => setPage(null), []);
    useBackHandler(() => {
        setPage(null);
        return true;
    }, page !== null);
    // Once the list is back and its line has taken focus, no line asks for it any more (a list read again mustn't pull focus)
    useEffect(() => {
        if (page !== null || back === null) return;
        const t = setTimeout(() => setBack(null), 600);
        return () => clearTimeout(t);
    }, [page, back]);
    return {page, open, close, setPage, back, used, focusBack: (key: string) => page === null && back === key};
}

/**
 * Asks before Back throws away a page's unsaved edits (a page drawn in the
 * section's place, which usePage closes on Back). Its handler is added when
 * the edits start, after the page's own, so it runs first. Draw the
 * returned dialog once in the page; Keep editing has focus first.
 */
export function useLeaveGuard(dirty: boolean, leave: () => void): ReactNode {
    const [asking, setAsking] = useState(false);
    useBackHandler(() => {
        setAsking(true);
        return true;
    }, dirty);
    return (
        <Dialog isOpen={asking} onClose={() => setAsking(false)} title="Discard unsaved changes?" message="What you changed here isn't saved yet."
                actions={[
                    {label: "Keep editing", onPress: () => setAsking(false), focusFirst: true},
                    {
                        label: "Discard", primary: true, danger: true, onPress: () => {
                            setAsking(false);
                            leave();
                        },
                    },
                ]}/>
    );
}

/* Sonarr and Radarr ─────────────────────────────────────────────────────── */

export type Source = "all" | ArrService;

/** Shown when neither Sonarr nor Radarr is connected. */
export function NoArr() {
    const can = useCan();
    return <Empty icon="mdi:connection" title="Sonarr and Radarr aren't set up"
                  text={can("settings.manage") ? "Add them under Settings to see them here." : "The server owner hasn't connected Sonarr or Radarr yet."}/>;
}

const SOURCE_TITLE: Record<Source, string> = {all: "All", sonarr: "TV", radarr: "Movies"};

/**
 * The connected arrs and the one shown, with a TV / Movies strip (All too
 * when `all`) when there is a choice. Moving along the strip switches.
 */
export function useArrSource(all?: boolean) {
    const {sources, isLoading, urls} = useArrSources();
    const [picked, setPicked] = useState<Source | null>(null);
    const [switched, markSwitched] = useSwitched();
    const source: Source | null = !sources.length ? null
        : picked && (picked === "all" ? all && sources.length > 1 : sources.includes(picked)) ? picked
            : all && sources.length > 1 ? "all" : sources[0];
    const keys: Source[] = [...(all && sources.length > 1 ? ["all" as const] : []), ...sources];
    const strip = keys.length > 1 && source
        ? <TabStrip inset={12} tabs={keys.map(k => ({key: k, title: SOURCE_TITLE[k]}))} selected={source} focusSelected={switched}
                    onChange={k => {
                        markSwitched();
                        setPicked(k as Source);
                    }}/>
        : null;
    const gate = isLoading ? <Loading/> : !sources.length ? <NoArr/> : null;
    return {source, sources, urls, strip, gate};
}

/** A heading, its count and buttons above a list. */
export function ListHead({title, children}: { title: string; children?: ReactNode }) {
    return (
        <View className="flex-row items-center gap-3" style={{paddingHorizontal: 12, minHeight: 40}}>
            <Text className="flex-1 text-default-500 font-semibold" style={textStyle("meta")} numberOfLines={1}>{title}</Text>
            {children}
        </View>
    );
}

/**
 * Whether a strip of tabs was just switched. What it switches may be drawn
 * again (the strip with it), losing focus, so for a moment after a switch
 * the strip's chosen tab takes focus as it is drawn (TabStrip's
 * focusSelected); at other times it never does, so a section's preview and a
 * page closing don't pull focus there.
 */
export function useSwitched(): [boolean, () => void] {
    const [switched, setSwitched] = useState(false);
    useEffect(() => {
        if (!switched) return;
        const t = setTimeout(() => setSwitched(false), 400);
        return () => clearTimeout(t);
    }, [switched]);
    return [switched, useCallback(() => setSwitched(true), [])];
}

/**
 * A text setting that can take focus as its page opens (the kit's TextRow
 * can't): label and value, OK opens the typing dialog.
 */
export function FocusTextRow({label, detail, value, onChange, kind = "text", placeholder, empty = "Not set", maxLength, hasTVPreferredFocus, disabled}: {
    label: string;
    detail?: string;
    value: string;
    onChange: (value: string) => void;
    kind?: TextKind;
    placeholder?: string;
    empty?: string;
    maxLength?: number;
    hasTVPreferredFocus?: boolean;
    disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Row label={label} detail={detail} value={value || empty} disabled={disabled} hasTVPreferredFocus={hasTVPreferredFocus} onPress={() => setOpen(true)}/>
            {open ? (
                <TextDialog title={label} detail={detail} value={value} kind={kind} placeholder={placeholder} maxLength={maxLength}
                            onDone={onChange} onClose={() => setOpen(false)}/>
            ) : null}
        </>
    );
}
