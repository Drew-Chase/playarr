// An on-screen keyboard for the D-pad: a grid of letters and digits with
// space, delete and clear, as TV apps put beside their search results. Typing
// with arrows is slow, so the grid is short (a–z, 0–9) and results follow
// every key; `symbols` adds a row such as ". : / -" for addresses, and `caps`
// draws and types the letters in capitals. On a phone
// it is a grid of buttons that also works by touch.
//
// Each key is drawn once and kept: typing changes `value`, and only the keys
// themselves (not their handlers) would differ, so a burst of keys doesn't
// wait on 40 keys drawing again after each one.
import {memo, type RefObject, useRef} from "react";
import {Text, View} from "react-native";
import {colors, radius, tvFocus} from "@playarr/theme";
import {Focusable, focusFill} from "./focus.tsx";
import {Icon} from "./Icon.tsx";

const KEYS = "abcdefghijklmnopqrstuvwxyz1234567890".split("");
/** Keys per row: six rows of six, a square that the D-pad crosses quickly. */
const COLUMNS = 6;
const KEY = 44;
const GAP = 6;

type Action = { type: "char"; ch: string } | { type: "space" } | { type: "delete" } | { type: "clear" };

const Key = memo(function Key({label, icon, wide, size, action, press, accessibilityLabel, hasTVPreferredFocus}: {
    label?: string;
    icon?: string;
    /** How many key widths it spans. */
    wide?: number;
    size: number;
    action: Action;
    press: RefObject<(action: Action) => void>;
    accessibilityLabel?: string;
    hasTVPreferredFocus?: boolean;
}) {
    const span = wide ?? 1;
    return (
        <Focusable onPress={() => press.current(action)} rounded={radius.small} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
                   hasTVPreferredFocus={hasTVPreferredFocus} look="fill">
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="items-center justify-center rounded-small"
                      style={{width: size * span + (GAP + 2 * tvFocus.ringWidth) * (span - 1), height: size, backgroundColor: focused ? "transparent" : colors.content2}}>
                    {icon
                        ? <Icon icon={icon} size={22} color={focused ? focusFill.ink : colors.foreground}/>
                        : <Text className="text-lg font-semibold" style={{color: focused ? focusFill.ink : colors.foreground}}>{label}</Text>}
                </View>
            )}
        </Focusable>
    );
});

const SPACE: Action = {type: "space"};
const DELETE: Action = {type: "delete"};
const CLEAR: Action = {type: "clear"};
const CHARS = new Map<string, Action>();
const charAction = (ch: string) => {
    let a = CHARS.get(ch);
    if (!a) CHARS.set(ch, (a = {type: "char", ch}));
    return a;
};

export function Keyboard({value, onChange, autoFocus, maxLength, symbols, width, caps}: {
    value: string;
    onChange: (value: string) => void;
    /** Extra keys in a last row, such as ". : / -" for typing an address. */
    symbols?: string[];
    /** Focus the first key when the keyboard appears. */
    autoFocus?: boolean;
    maxLength?: number;
    /** The width it may take; keys shrink to fit it (never grow past their usual size). */
    width?: number;
    /** Letters in capitals, drawn and typed (API keys and passwords mix cases). */
    caps?: boolean;
}) {
    // Each key's ring takes ringWidth on both sides, outside the key
    const fit = width ? Math.floor((width - (COLUMNS - 1) * GAP) / COLUMNS) - 2 * tvFocus.ringWidth : KEY;
    const size = Math.min(KEY, fit);
    // The latest value, read when a key is pressed: two keys pressed before the screen draws again both count
    const text = useRef(value);
    text.current = value;
    const press = useRef<(action: Action) => void>(() => {});
    press.current = action => {
        const now = text.current;
        let next = now;
        if (action.type === "char" || action.type === "space") {
            if (maxLength !== undefined && now.length >= maxLength) return;
            next = now + (action.type === "char" ? action.ch : " ");
        } else if (action.type === "delete") next = now.slice(0, -1);
        else next = "";
        text.current = next;
        onChange(next);
    };
    const rows: string[][] = [];
    for (let i = 0; i < KEYS.length; i += COLUMNS) rows.push(KEYS.slice(i, i + COLUMNS));
    return (
        <View style={{gap: GAP}}>
            <View className="flex-row" style={{gap: GAP}}>
                <Key icon="mdi:keyboard-space" wide={2} size={size} accessibilityLabel="Space" action={SPACE} press={press}/>
                <Key icon="mdi:backspace-outline" wide={2} size={size} accessibilityLabel="Delete" action={DELETE} press={press}/>
                <Key label="Clear" wide={2} size={size} action={CLEAR} press={press}/>
            </View>
            {rows.map((row, r) => (
                <View key={r} className="flex-row" style={{gap: GAP}}>
                    {row.map((ch, c) => (
                        <Key key={ch} label={caps ? ch.toUpperCase() : ch} size={size} action={charAction(caps ? ch.toUpperCase() : ch)} press={press} hasTVPreferredFocus={autoFocus && r === 0 && c === 0}/>
                    ))}
                </View>
            ))}
            {symbols?.length ? (
                <View className="flex-row" style={{gap: GAP}}>
                    {symbols.map(ch => <Key key={ch} label={ch} size={size} action={charAction(ch)} press={press}/>)}
                </View>
            ) : null}
        </View>
    );
}
