// Choosing from a list: a row with the current choice that opens radio cards
// in a side panel (checkboxes for several), the current one focused first.
// Picking one closes the panel; with several, Done does.
import {useMemo, useState} from "react";
import {Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Button, Focusable, focusFill, Icon, SidePanel, useSidePanelScroll} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {Row} from "./rows";

/** One choice: its value (any string, number or null), its label and an optional line under it. */
export interface ChoiceOption<T> {
    value: T;
    label: string;
    detail?: string;
}

/** A radio or checkbox card of a ChoicePanel. */
function ChoiceCard({label, detail, on, multiple, onPress, hasTVPreferredFocus}: {
    label: string; detail?: string; on: boolean; multiple?: boolean; onPress: () => void; hasTVPreferredFocus?: boolean;
}) {
    // The first-focused card may sit below the fold (a 1-star rating, the last
    // of a long list): scroll the panel to it once it has a place
    const scrollTo = useSidePanelScroll();
    const icon = multiple ? (on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline") : on ? "mdi:radiobox-marked" : "mdi:radiobox-blank";
    return (
        <Focusable onPress={onPress} scale={1} rounded={radius.medium} look="fill" hasTVPreferredFocus={hasTVPreferredFocus}
                   onLayout={hasTVPreferredFocus && scrollTo ? e => scrollTo(e.nativeEvent.layout.y) : undefined}
                   accessibilityRole={multiple ? "checkbox" : "radio"} accessibilityState={{checked: on}} accessibilityLabel={label}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="flex-row items-center gap-3 px-3 rounded-medium border"
                      style={{minHeight: 52, paddingVertical: 8, backgroundColor: focused ? "transparent" : colors.content1,
                          borderColor: on ? colors.primary.DEFAULT : focused ? "transparent" : colors.divider}}>
                    <Icon icon={icon} size={22} color={focused ? focusFill.ink : on ? colors.primary.DEFAULT : colors.default[500]}/>
                    <View className="flex-1">
                        <Text style={[textStyle("body"), {color: focused ? focusFill.ink : on ? colors.primary.DEFAULT : colors.foreground, fontWeight: on ? "600" : "400"}]}>{label}</Text>
                        {detail ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]}>{detail}</Text> : null}
                    </View>
                </View>
            )}
        </Focusable>
    );
}

/**
 * Radio cards in a SidePanel; the chosen one has focus first. Single: OK
 * picks and closes. `multiple`: OK ticks, Done closes; `value` is then the
 * list of chosen values.
 */
export function ChoicePanel<T>({isOpen, title, options, value, onPick, onClose, multiple, note}: {
    isOpen: boolean;
    title: string;
    options: ChoiceOption<T>[];
    value: T | T[];
    /** A value picked (single) or ticked or unticked (multiple). */
    onPick: (value: T) => void;
    onClose: () => void;
    multiple?: boolean;
    /** A sentence above the choices. */
    note?: string;
}) {
    const chosen = (v: T) => (Array.isArray(value) ? value.includes(v) : value === v);
    // Worked out as the panel opens: ticking boxes mustn't move focus to another card
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const firstChosen = useMemo(() => options.findIndex(o => chosen(o.value)), [isOpen]);
    return (
        <SidePanel isOpen={isOpen} onClose={onClose} title={title}
                   actions={multiple ? <Button color="primary" onPress={onClose}>Done</Button> : undefined}>
            {note ? <Text className="text-default-500 px-1 pb-1" style={textStyle("meta")}>{note}</Text> : null}
            {options.length ? options.map((o, i) => (
                <ChoiceCard key={`${String(o.value)}-${i}`} label={o.label} detail={o.detail} on={chosen(o.value)} multiple={multiple}
                            hasTVPreferredFocus={i === Math.max(0, firstChosen)}
                            onPress={() => {
                                if (multiple) return onPick(o.value);
                                onClose();
                                if (!chosen(o.value)) onPick(o.value);
                            }}/>
            )) : <Text className="text-default-500 px-1" style={textStyle("body")}>Nothing to choose from.</Text>}
        </SidePanel>
    );
}

/** A row showing the current choice; OK opens a ChoicePanel. A value the list lacks still shows as itself. */
export function ChoiceRow<T>({label, detail, value, options, onChange, disabled, icon, panelTitle, note, placeholder = "Choose"}: {
    label: string;
    detail?: string;
    value: T;
    options: ChoiceOption<T>[];
    onChange: (value: T) => void;
    disabled?: boolean;
    icon?: string;
    /** The panel's title, when not the label. */
    panelTitle?: string;
    /** A sentence above the choices in the panel. */
    note?: string;
    /** Shown when the value matches no option and is empty. */
    placeholder?: string;
}) {
    const [open, setOpen] = useState(false);
    const current = options.find(o => o.value === value);
    const shown = current?.label ?? (value === null || value === undefined || value === "" ? placeholder : String(value));
    return (
        <>
            <Row label={label} detail={detail} icon={icon} value={shown} disabled={disabled} onPress={() => setOpen(true)}/>
            {open ? (
                <ChoicePanel isOpen title={panelTitle ?? label} options={options} value={value} note={note}
                             onPick={onChange} onClose={() => setOpen(false)}/>
            ) : null}
        </>
    );
}

/** Several choices: the row shows the chosen ones' names (or a count), OK opens a checklist. */
export function MultiChoiceRow<T>({label, detail, value, options, onChange, disabled, icon, none = "None"}: {
    label: string;
    detail?: string;
    value: T[];
    options: ChoiceOption<T>[];
    onChange: (value: T[]) => void;
    disabled?: boolean;
    icon?: string;
    /** Shown when nothing is chosen. */
    none?: string;
}) {
    const [open, setOpen] = useState(false);
    const names = options.filter(o => value.includes(o.value)).map(o => o.label);
    const shown = !names.length ? none : names.length > 2 ? `${names.length} chosen` : names.join(", ");
    return (
        <>
            <Row label={label} detail={detail} icon={icon} value={shown} disabled={disabled} onPress={() => setOpen(true)}/>
            {open ? (
                <ChoicePanel isOpen multiple title={label} options={options} value={value} onClose={() => setOpen(false)}
                             onPick={v => onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v])}/>
            ) : null}
        </>
    );
}
