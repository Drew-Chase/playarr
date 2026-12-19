// Small pieces the calendar's views share: an event's status tint and the
// segmented view switcher in the header.
import {Text, View} from "react-native";
import {colors, tvFocus} from "@playarr/theme";
import {Focusable} from "@playarr/ui-native";
import {CALENDAR_VIEWS, type CalendarViewKind} from "@playarr/app-native";
import {textStyle} from "../Page";

/** A status colour at low opacity, for an event card's ground (the web's bg-*-500/15). */
export function tint(color: string, alpha = 0.15): string {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return colors.content2;
    return `${color}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
}

/** A pill's height; its corners are half of it. */
const PILL = 40;
/**
 * Android draws a pill whose ground went from transparent to green with
 * square corners (the chosen pill turned into a green box after a switch).
 * So the ground is never transparent (the bar's own colour instead), and a
 * pill draws afresh when it is chosen or not.
 */
const PILL_RADIUS = PILL / 2;
const RING_RADIUS = PILL_RADIUS + tvFocus.ringWidth;

/**
 * Month, Week, Upcoming and Day as one segmented control, the web's tabs: the
 * chosen view filled green. OK switches; moving across doesn't (a view
 * fetches its own range, and the D-pad passes over them to reach Subscribe).
 */
export function ViewSwitch({view, onChange}: { view: CalendarViewKind; onChange: (view: CalendarViewKind) => void }) {
    return (
        <View className="flex-row items-center bg-content2" style={{padding: 4, gap: 2, borderRadius: RING_RADIUS + 4}} accessibilityRole="tablist">
            {CALENDAR_VIEWS.map(v => {
                const on = v.key === view;
                return (
                    <Focusable key={v.key} rounded={RING_RADIUS} look="soft" onPress={() => onChange(v.key)} scale={1.04}
                               accessibilityRole="tab" accessibilityState={{selected: on}} accessibilityLabel={`${v.label} view`}>
                        {({focused}) => (
                            <View key={focused ? "focused" : on ? "on" : "off"} className="items-center justify-center px-4"
                                  style={{height: PILL, borderRadius: PILL_RADIUS, backgroundColor: on ? colors.primary.DEFAULT : focused ? "transparent" : colors.content2}}>
                                <Text className="font-semibold"
                                      style={[textStyle("body"), {color: on ? colors.primary.foreground : focused ? colors.foreground : colors.default[600]}]}>
                                    {v.label}
                                </Text>
                            </View>
                        )}
                    </Focusable>
                );
            })}
        </View>
    );
}
