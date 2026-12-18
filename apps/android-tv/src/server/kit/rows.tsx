// The rows of a settings group: a label with a line under it, the value at
// the right and a chevron when OK opens something. One focus stop per row,
// as wide as the pane (no lift, so it stays inside the safe margins); the
// focused row brightens and gets the ring.
import type {ReactNode, Ref} from "react";
import {Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable, type FocusableHandle, Icon} from "@playarr/ui-native";
import {textStyle} from "../../Page";

export interface RowProps {
    label: string;
    /** A line under the label. */
    detail?: string;
    /** Shown at the right, dimmed: the setting's current value. */
    value?: string;
    /** An mdi: icon before the label. */
    icon?: string;
    /** Drawn instead of (after) the value, such as a switch or a chip. */
    right?: ReactNode;
    /** A chevron at the right; on by default when the row opens something (onPress). */
    chevron?: boolean;
    onPress?: () => void;
    onLongPress?: () => void;
    onFocus?: () => void;
    danger?: boolean;
    disabled?: boolean;
    ref?: Ref<FocusableHandle>;
    /** Only in response to the person's own action (never on a section's first draw): the hub decides first focus. */
    hasTVPreferredFocus?: boolean;
}

/** A setting's row: label, detail, value and chevron; OK runs onPress. */
export function Row({label, detail, value, icon, right, chevron, onPress, onLongPress, onFocus, danger, disabled, ref, hasTVPreferredFocus}: RowProps) {
    const showChevron = chevron ?? !!onPress;
    return (
        <Focusable ref={ref} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} disabled={disabled} scale={1} rounded={radius.medium}
                   hasTVPreferredFocus={hasTVPreferredFocus} accessibilityRole="button"
                   accessibilityLabel={value ? `${label}, ${value}` : label} accessibilityState={{disabled}}
                   style={{opacity: disabled ? 0.45 : 1}}>
            {({focused}) => (
                <View className="flex-row items-center gap-3 px-3 rounded-medium"
                      style={{minHeight: 52, paddingVertical: 8, backgroundColor: focused ? colors.content2 : "transparent"}}>
                    {icon ? <Icon icon={icon} size={22} color={danger ? colors.danger.DEFAULT : focused ? colors.foreground : colors.default[500]}/> : null}
                    <View className="flex-1 gap-0.5">
                        <Text style={[textStyle("body"), {color: danger ? colors.danger.DEFAULT : focused ? colors.foreground : colors.default[800]}]}
                              numberOfLines={1}>{label}</Text>
                        {detail ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={3}>{detail}</Text> : null}
                    </View>
                    {value ? (
                        <Text style={[textStyle("body"), {color: focused ? colors.default[700] : colors.default[500], maxWidth: "45%", textAlign: "right"}]}
                              numberOfLines={1}>{value}</Text>
                    ) : null}
                    {right}
                    {showChevron ? <Icon icon="mdi:chevron-right" size={22} color={focused ? colors.foreground : colors.default[400]}/> : null}
                </View>
            )}
        </Focusable>
    );
}

/** A switch's look, for ToggleRow; not focusable itself. */
export function SwitchMark({on}: { on: boolean }) {
    return (
        <View style={{width: 44, height: 24, borderRadius: 12, padding: 3, backgroundColor: on ? colors.primary.DEFAULT : colors.default[300],
            alignItems: on ? "flex-end" : "flex-start"}}>
            <View style={{width: 18, height: 18, borderRadius: 9, backgroundColor: colors.foreground}}/>
        </View>
    );
}

/** A flag: OK turns it on or off at once (call the save in onChange, or set a draft). */
export function ToggleRow({label, detail, value, onChange, disabled, icon}: {
    label: string;
    detail?: string;
    value: boolean;
    onChange: (on: boolean) => void;
    disabled?: boolean;
    icon?: string;
}) {
    return (
        <Row label={label} detail={detail} icon={icon} disabled={disabled} chevron={false} right={<SwitchMark on={value}/>}
             onPress={() => onChange(!value)}/>
    );
}
