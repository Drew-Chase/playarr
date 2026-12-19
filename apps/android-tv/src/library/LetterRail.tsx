// The A–Z rail at the right of a library's grid, the TV's version of the
// phone's letter strip. Right from the grid's last column reaches it; moving
// along it scrolls the grid to the letter as a preview, and OK puts focus on
// the first title under it. Letters with no titles are drawn dim and skipped.
// Twenty-seven letters don't fit the screen's height at a readable size, so
// the rail scrolls with focus, and keeps the letter of the titles on screen
// in view. Coming onto the rail from the grid lands on that letter, not on
// whichever one happens to sit level with the card.
import {useEffect, useRef, useState} from "react";
import {findNodeHandle, ScrollView, type ScrollViewInstance, Text, View} from "react-native";
import {colors, radius, tv, tvFocus} from "@playarr/theme";
import {Focusable} from "@playarr/ui-native";
import {ALPHABET} from "@playarr/app-native";
import {textStyle} from "../Page";
import {FocusGuide, type GuideHandle} from "../tv";

/** The rail's width, kept free at the right of the grid. */
export const RAIL_WIDTH = 40;
const LETTER = 30;
const GAP = 2;
const PAD = 8;
/** One letter's height on the rail, with its ring's room and the gap. */
const STEP = LETTER + 2 * tvFocus.ringWidth + GAP;

export function LetterRail({index, active, onPreview, onJump}: {
    /** Where each letter's titles start in the grid ("#" for the rest). */
    index: Map<string, number>;
    /** The letter of the titles on screen. */
    active: string | null;
    onPreview: (at: number) => void;
    onJump: (at: number) => void;
}) {
    const scroll = useRef<ScrollViewInstance>(null);
    const guide = useRef<GuideHandle>(null);
    const nodes = useRef(new Map<string, object>()).current;
    const height = useRef(0);
    // Each letter's native tag, so Up and Down name the next letter outright. Left to Android, a quick run of
    // Down outpaces the rail's scroll, and focus jumps from a letter not yet on screen to a card in the grid
    const [tags, setTags] = useState<Map<string, number>>(() => new Map());
    useEffect(() => {
        const next = new Map<string, number>();
        for (const [l, node] of nodes) {
            const tag = findNodeHandle(node as Parameters<typeof findNodeHandle>[0]);
            if (tag != null) next.set(l, tag);
        }
        setTags(prev => prev.size === next.size && [...next].every(([l, t]) => prev.get(l) === t) ? prev : next);
    }, [index, nodes]);
    const live = ALPHABET.filter(l => index.has(l));
    // The active letter shows (in the middle of the rail when it can), and is where focus enters the rail
    const latest = useRef(active);
    latest.current = active;
    const show = (animated: boolean) => {
        const at = latest.current ? ALPHABET.indexOf(latest.current) : -1;
        // The rail runs to the screen's bottom edge: its end keeps the overscan margin free (paddingBottom)
        if (at < 0 || !height.current) return;
        scroll.current?.scrollTo({y: Math.max(0, PAD + at * STEP - (height.current - STEP) / 2), animated});
    };
    useEffect(() => {
        show(true);
        const node = active ? nodes.get(active) : undefined;
        guide.current?.setDestinations(node ? [node] : []);
        // show reads refs only
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, nodes]);
    return (
        <FocusGuide ref={guide} style={{flex: 1}}>
        <ScrollView ref={scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingTop: PAD, paddingBottom: Math.max(PAD, tv.safe.vertical), alignItems: "center", gap: GAP}}
                    onLayout={e => {
                        height.current = e.nativeEvent.layout.height;
                        show(false);
                    }} accessibilityLabel="Jump to a letter">
            {ALPHABET.map(l => {
                const at = index.get(l);
                const on = active === l;
                const i = live.indexOf(l);
                // Down from the last letter stays on it; Up from the first is left to Android (the top bar)
                const down = i < 0 ? undefined : tags.get(live[Math.min(i + 1, live.length - 1)]);
                const up = i > 0 ? tags.get(live[i - 1]) : undefined;
                return (
                    <Focusable key={l} disabled={at === undefined} look="fill"
                               ref={node => {
                                   if (node) nodes.set(l, node);
                                   else nodes.delete(l);
                               }} rounded={radius.full} accessibilityRole="button"
                               // Sized outright: left to itself the first letter stretched to the rail's height
                               style={{flexGrow: 0, flexShrink: 0, height: LETTER + 2 * tvFocus.ringWidth}} accessibilityLabel={`Jump to ${l}`}
                               nextFocusDown={down} nextFocusUp={up}
                               onFocus={() => at !== undefined && onPreview(at)} onPress={() => at !== undefined && onJump(at)}>
                        {({focused}) => (
                            <View className="items-center justify-center rounded-full"
                                  style={{width: LETTER, height: LETTER, borderRadius: LETTER / 2, backgroundColor: focused ? colors.foreground : on ? colors.primary.DEFAULT : "transparent"}}>
                                <Text className="font-semibold" style={[textStyle("meta"), {
                                    color: focused ? colors.background : on ? colors.primary.foreground : at !== undefined ? colors.default[600] : colors.default[300],
                                }]}>{l}</Text>
                            </View>
                        )}
                    </Focusable>
                );
            })}
        </ScrollView>
        </FocusGuide>
    );
}

/** The rail's letter for a letter Plex reports: A–Z as it is, the rest "#". */
export const railLetter = (letter: string) => /^[A-Z]$/.test(letter) ? letter : "#";

/** Where each rail letter starts, from Plex's letters (index of each letter's first title). */
export function railIndex(letters: { letter: string; index: number }[] | null | undefined) {
    const out = new Map<string, number>();
    for (const l of letters ?? []) {
        const key = railLetter(l.letter);
        if (!out.has(key)) out.set(key, l.index);
    }
    return out;
}

/** The letter of the title at `top`. */
export function railActive(letters: { letter: string; index: number }[] | null | undefined, top: number) {
    const at = letters?.reduce<string | null>((found, l) => l.index <= top ? l.letter : found, null) ?? null;
    return at && railLetter(at);
}

