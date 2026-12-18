// A details page's tabs (Episodes, Cast & crew, Extras, Related, Details), as
// TV apps draw them: plain words in a row, the chosen one bright with a green
// bar under it. Moving onto a tab chooses it, so what's under it shows before
// OK is pressed; coming back up from the content lands on the chosen tab.
import {Text, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusRow} from "../tv";

export interface StripTab {
    key: string;
    title: string;
}

export function TabStrip({tabs, selected, onChange, inset = tv.safe.horizontal}: {
    tabs: StripTab[];
    selected: string;
    onChange: (key: string) => void;
    inset?: number;
}) {
    if (!tabs.length) return null;
    return (
        <FocusRow style={{flexDirection: "row", gap: 8, paddingHorizontal: inset - 12}}>
            {tabs.map(t => {
                const on = t.key === selected;
                return (
                    <Focusable key={t.key} rounded={radius.medium} accessibilityRole="tab" accessibilityState={{selected: on}}
                               onFocus={() => {
                                   if (!on) onChange(t.key);
                               }}
                               onPress={() => onChange(t.key)}>
                        {({focused}) => (
                            <View className="px-3 pt-1.5 pb-1 items-center gap-1">
                                <Text className="font-semibold" style={[textStyle("h2"), {color: on || focused ? colors.foreground : colors.default[500]}]}>
                                    {t.title}
                                </Text>
                                <View style={{height: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: on ? colors.primary.DEFAULT : "transparent"}}/>
                            </View>
                        )}
                    </Focusable>
                );
            })}
        </FocusRow>
    );
}
