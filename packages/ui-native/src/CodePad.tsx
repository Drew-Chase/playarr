// Typing a short code with the D-pad: a row of boxes showing what has been
// entered, over a key grid of digits (PINs) or letters and digits (party and
// pairing codes). `onComplete` fires when the last box fills, so a PIN needs
// no extra OK press.
import {useRef} from "react";
import {Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable, focusFill} from "./focus.tsx";
import {Icon} from "./Icon.tsx";

const DIGITS = "1234567890".split("");
const ALPHANUMERIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
const KEY = 48;
const GAP = 6;

// Keys stay enabled when the code is full: a disabled key can't hold focus, and the D-pad would jump away.
function PadKey({label, icon, onPress, accessibilityLabel, hasTVPreferredFocus}: {
    label?: string;
    icon?: string;
    onPress: () => void;
    accessibilityLabel?: string;
    hasTVPreferredFocus?: boolean;
}) {
    return (
        <Focusable onPress={onPress} rounded={radius.small} accessibilityRole="button"
                   accessibilityLabel={accessibilityLabel ?? label} hasTVPreferredFocus={hasTVPreferredFocus} look="fill">
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="items-center justify-center rounded-small"
                      style={{width: KEY, height: KEY, backgroundColor: focused ? "transparent" : colors.content2}}>
                    {icon
                        ? <Icon icon={icon} size={22} color={focused ? focusFill.ink : colors.foreground}/>
                        : <Text className="text-xl font-semibold" style={{color: focused ? focusFill.ink : colors.foreground}}>{label}</Text>}
                </View>
            )}
        </Focusable>
    );
}

export function CodePad({length, value, onChange, onComplete, keys = "digits", secret, autoFocus}: {
    /** How many characters the code has. */
    length: number;
    value: string;
    onChange: (value: string) => void;
    /** Called with the full code once the last character is typed. */
    onComplete?: (value: string) => void;
    /** Digits for PINs; letters and digits for party and pairing codes. */
    keys?: "digits" | "alphanumeric";
    /** Show dots instead of what was typed, for PINs. */
    secret?: boolean;
    autoFocus?: boolean;
}) {
    const list = keys === "digits" ? DIGITS : ALPHANUMERIC;
    // Digits as a phone pad (three wide); the alphabet in rows of nine
    const columns = keys === "digits" ? 3 : 9;
    // What has been typed, ahead of the next render: presses quicker than
    // React draws would each start from the same value and lose characters
    const typed = useRef(value);
    typed.current = value;
    const set = (next: string) => {
        typed.current = next;
        onChange(next);
    };
    const type = (ch: string) => {
        if (typed.current.length >= length) return;
        const next = typed.current + ch;
        set(next);
        if (next.length === length) onComplete?.(next);
    };
    const rows: string[][] = [];
    // Digits end with 0 on its own row, between clear and delete
    const grid = keys === "digits" ? list.slice(0, 9) : list;
    for (let i = 0; i < grid.length; i += columns) rows.push(grid.slice(i, i + columns));
    const boxes = Array.from({length}, (_, i) => value[i]);
    return (
        <View className="items-center gap-5">
            <View className="flex-row gap-2" accessible accessibilityLabel={`${value.length} of ${length} entered`}>
                {boxes.map((ch, i) => (
                    <View key={i} className="items-center justify-center rounded-medium bg-content2"
                          style={{
                              width: 44, height: 56, borderWidth: 2,
                              borderColor: i === value.length ? colors.default[400] : "transparent",
                          }}>
                        <Text className="text-foreground text-2xl font-bold">{ch === undefined ? "" : secret ? "•" : ch}</Text>
                    </View>
                ))}
            </View>
            <View style={{gap: GAP}}>
                {rows.map((row, r) => (
                    <View key={r} className="flex-row justify-center" style={{gap: GAP}}>
                        {row.map((ch, c) => (
                            <PadKey key={ch} label={ch} onPress={() => type(ch)}
                                    hasTVPreferredFocus={autoFocus && r === 0 && c === 0}/>
                        ))}
                    </View>
                ))}
                <View className="flex-row justify-center" style={{gap: GAP}}>
                    <PadKey icon="mdi:close" accessibilityLabel="Clear" onPress={() => set("")}/>
                    {keys === "digits" ? <PadKey label="0" onPress={() => type("0")}/> : null}
                    <PadKey icon="mdi:backspace-outline" accessibilityLabel="Delete" onPress={() => set(typed.current.slice(0, -1))}/>
                </View>
            </View>
        </View>
    );
}
