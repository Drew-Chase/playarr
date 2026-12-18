// An on-screen keyboard for the D-pad: a grid of letters and digits with
// space, delete and clear, as TV apps put beside their search results. Typing
// with arrows is slow, so the grid is short (a–z, 0–9) and results follow
// every key; `symbols` adds a row such as ". : / -" for addresses. On a phone
// it is a grid of buttons that also works by touch.
import {Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable} from "./focus.tsx";
import {Icon} from "./Icon.tsx";

const KEYS = "abcdefghijklmnopqrstuvwxyz1234567890".split("");
/** Keys per row: six rows of six, a square that the D-pad crosses quickly. */
const COLUMNS = 6;
const KEY = 44;
const GAP = 6;

function Key({label, icon, wide, onPress, accessibilityLabel, hasTVPreferredFocus}: {
    label?: string;
    icon?: string;
    /** How many key widths it spans. */
    wide?: number;
    onPress: () => void;
    accessibilityLabel?: string;
    hasTVPreferredFocus?: boolean;
}) {
    const span = wide ?? 1;
    return (
        <Focusable onPress={onPress} rounded={radius.small} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
                   hasTVPreferredFocus={hasTVPreferredFocus}>
            {({focused}) => (
                <View className="items-center justify-center rounded-small"
                      style={{width: KEY * span + GAP * (span - 1), height: KEY, backgroundColor: focused ? colors.foreground : colors.content2}}>
                    {icon
                        ? <Icon icon={icon} size={22} color={focused ? colors.background : colors.foreground}/>
                        : <Text className="text-lg font-semibold" style={{color: focused ? colors.background : colors.foreground}}>{label}</Text>}
                </View>
            )}
        </Focusable>
    );
}

export function Keyboard({value, onChange, autoFocus, maxLength, symbols}: {
    value: string;
    onChange: (value: string) => void;
    /** Extra keys in a last row, such as ". : / -" for typing an address. */
    symbols?: string[];
    /** Focus the first key when the keyboard appears. */
    autoFocus?: boolean;
    maxLength?: number;
}) {
    const type = (ch: string) => {
        if (maxLength === undefined || value.length < maxLength) onChange(value + ch);
    };
    const rows: string[][] = [];
    for (let i = 0; i < KEYS.length; i += COLUMNS) rows.push(KEYS.slice(i, i + COLUMNS));
    return (
        <View style={{gap: GAP}}>
            <View className="flex-row" style={{gap: GAP}}>
                <Key icon="mdi:keyboard-space" wide={2} accessibilityLabel="Space" onPress={() => type(" ")}/>
                <Key icon="mdi:backspace-outline" wide={2} accessibilityLabel="Delete" onPress={() => onChange(value.slice(0, -1))}/>
                <Key label="Clear" wide={2} onPress={() => onChange("")}/>
            </View>
            {rows.map((row, r) => (
                <View key={r} className="flex-row" style={{gap: GAP}}>
                    {row.map((ch, c) => (
                        <Key key={ch} label={ch} onPress={() => type(ch)} hasTVPreferredFocus={autoFocus && r === 0 && c === 0}/>
                    ))}
                </View>
            ))}
            {symbols?.length ? (
                <View className="flex-row" style={{gap: GAP}}>
                    {symbols.map(ch => <Key key={ch} label={ch} onPress={() => type(ch)}/>)}
                </View>
            ) : null}
        </View>
    );
}
