// Numbers with a remote: a row showing the value (with its unit) that opens a
// dialog with a stepper (− and +, by `step`) and a digit pad. The first digit
// typed replaces the value; Done checks it against min and max.
import {useRef, useState} from "react";
import {Modal, Pressable, Text, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Button, FocusLayer, Focusable, focusFill, Icon} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {Row} from "./rows";

const PAD = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "delete"] as const;
const KEY = 52;

function PadKey({k, onPress}: { k: (typeof PAD)[number]; onPress: () => void }) {
    const icon = k === "delete" ? "mdi:backspace-outline" : undefined;
    const label = k === "clear" ? "Clear" : k === "delete" ? "Delete" : k;
    return (
        <Focusable onPress={onPress} rounded={radius.small} look="fill" accessibilityRole="button" accessibilityLabel={label}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="items-center justify-center rounded-small"
                      style={{width: KEY * 1.4, height: KEY, backgroundColor: focused ? "transparent" : colors.content2}}>
                    {icon ? <Icon icon={icon} size={22} color={focused ? focusFill.ink : colors.foreground}/>
                        : <Text className="font-semibold" style={[textStyle(k === "clear" ? "meta" : "h2"), {color: focused ? focusFill.ink : colors.foreground}]}>{label}</Text>}
                </View>
            )}
        </Focusable>
    );
}

/**
 * The number dialog on its own, for a NumberRow-like control drawn
 * differently. Mount it only while open (first focus goes to +).
 */
export function NumberDialog({title, detail, value, onDone, onClose, min, max, step = 1, unit, optional}: {
    title: string;
    detail?: string;
    value: number | null;
    onDone: (value: number | null) => void;
    onClose: () => void;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    /** Empty is allowed (Clear then Done gives null). */
    optional?: boolean;
}) {
    const [text, setText] = useState(value == null ? "" : String(value));
    // The first digit replaces what was there, as TV number fields do
    const fresh = useRef(true);
    const typed = useRef(text);
    typed.current = text;
    const set = (next: string) => {
        typed.current = next;
        setText(next);
    };
    const num = text.trim() === "" || text === "-" ? null : Number(text);
    const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    const stepBy = (by: number) => {
        fresh.current = false;
        set(String(clamp((num ?? min ?? 0) + by)));
    };
    const press = (k: (typeof PAD)[number]) => {
        const now = fresh.current ? "" : typed.current;
        fresh.current = false;
        if (k === "clear") set("");
        else if (k === "delete") set(typed.current.slice(0, -1));
        else if (now.replace("-", "").length < 12) set(now === "0" ? k : now + k);
    };
    const problem = num === null
        ? (optional ? null : "Type a number")
        : !Number.isFinite(num) ? "Type a number"
            : min !== undefined && num < min ? `At least ${min}`
                : max !== undefined && num > max ? `At most ${max}` : null;
    const rows: (typeof PAD)[number][][] = [];
    for (let i = 0; i < PAD.length; i += 3) rows.push(PAD.slice(i, i + 3) as (typeof PAD)[number][]);
    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center">
                    <Pressable className="absolute inset-0 bg-black/70" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                    <View className="bg-content1 rounded-large border border-divider p-6 gap-4" style={{width: tv.dialog.maxWidth}} accessibilityViewIsModal>
                        <View className="gap-1">
                            <Text className="text-foreground font-semibold" style={textStyle("h2")}>{title}</Text>
                            {detail ? <Text className="text-default-500" style={textStyle("meta")}>{detail}</Text> : null}
                        </View>
                        <View className="flex-row gap-6">
                            <View className="flex-1 gap-3 justify-center">
                                <View className="flex-row items-center gap-3">
                                    <Button variant="flat" pill icon="mdi:minus" accessibilityLabel={`Less by ${step}`} onPress={() => stepBy(-step)}/>
                                    <View className="flex-1 items-center rounded-medium bg-content2 py-2">
                                        <Text className="text-foreground font-bold" style={textStyle("h1")} numberOfLines={1}>{text === "" ? "–" : text}</Text>
                                        {unit ? <Text className="text-default-500" style={textStyle("meta")}>{unit}</Text> : null}
                                    </View>
                                    <Button variant="flat" pill icon="mdi:plus" accessibilityLabel={`More by ${step}`} hasTVPreferredFocus onPress={() => stepBy(step)}/>
                                </View>
                                <Text style={[textStyle("meta"), {color: problem ? colors.warning.DEFAULT : colors.default[500], textAlign: "center"}]}>
                                    {problem ?? ([min !== undefined ? `From ${min}` : "", max !== undefined ? `up to ${max}` : ""].filter(Boolean).join(" ") || " ")}
                                </Text>
                            </View>
                            <View style={{gap: 6}}>
                                {rows.map((r, i) => (
                                    <View key={i} className="flex-row" style={{gap: 6}}>
                                        {r.map(k => <PadKey key={k} k={k} onPress={() => press(k)}/>)}
                                    </View>
                                ))}
                            </View>
                        </View>
                        <View className="flex-row justify-end gap-3">
                            <Button variant="flat" onPress={onClose}>Cancel</Button>
                            <Button color="primary" isDisabled={!!problem} onPress={() => {
                                onClose();
                                if (num !== value) onDone(num);
                            }}>Done</Button>
                        </View>
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}

/** A number setting: the value (and unit) at the right; OK opens the NumberDialog. */
export function NumberRow({label, detail, value, onChange, min, max, step, unit, optional, disabled, icon, empty = "Not set"}: {
    label: string;
    detail?: string;
    value: number | null | undefined;
    onChange: (value: number | null) => void;
    min?: number;
    max?: number;
    /** What − and + change it by (1 by default). */
    step?: number;
    unit?: string;
    /** May be left empty (null). */
    optional?: boolean;
    disabled?: boolean;
    icon?: string;
    /** Shown for an empty value. */
    empty?: string;
}) {
    const [open, setOpen] = useState(false);
    const shown = value == null ? empty : unit ? `${value} ${unit}` : String(value);
    return (
        <>
            <Row label={label} detail={detail} icon={icon} value={shown} disabled={disabled} onPress={() => setOpen(true)}/>
            {open ? (
                <NumberDialog title={label} detail={detail} value={value ?? null} min={min} max={max} step={step} unit={unit} optional={optional}
                              onDone={onChange} onClose={() => setOpen(false)}/>
            ) : null}
        </>
    );
}
