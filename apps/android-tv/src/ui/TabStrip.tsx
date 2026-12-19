// A details page's tabs (Episodes, Cast & crew, Extras, Related, Details), as
// TV apps draw them: plain words in a row, the chosen one bright with a green
// bar under it, the focused one filled light with dark text. Right of the
// last tab does nothing (Android would jump to whatever lies right of it
// anywhere on the screen); Left of the first leaves, for a strip beside a
// sidebar (the server hub's). Moving onto a tab chooses it, so what's under it shows before
// OK is pressed; coming back up from the content lands on the chosen tab.
import {Text, TVFocusGuideView, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable} from "@playarr/ui-native";
import {textStyle} from "../Page";

export interface StripTab {
    key: string;
    title: string;
}

export function TabStrip({tabs, selected, onChange, inset = tv.safe.horizontal, focusSelected}: {
    tabs: StripTab[];
    selected: string;
    onChange: (key: string) => void;
    inset?: number;
    /** The chosen tab takes focus when the screen opens, so a screen opened on its second tab doesn't land on the first (which would choose it). */
    focusSelected?: boolean;
}) {
    if (!tabs.length) return null;
    return (
        // A FocusRow (autoFocus: coming back lands on the tab left) that also keeps Right inside
        <TVFocusGuideView autoFocus trapFocusRight style={{flexDirection: "row", gap: 8, paddingHorizontal: inset - 12}}>
            {tabs.map(t => {
                const on = t.key === selected;
                return (
                    <Focusable key={t.key} rounded={radius.medium} look="soft" accessibilityRole="tab" accessibilityState={{selected: on}} hasTVPreferredFocus={focusSelected && on}
                               onFocus={() => {
                                   if (!on) onChange(t.key);
                               }}
                               onPress={() => onChange(t.key)}>
                        {({focused}) => (
                            <View className="px-3 pt-1.5 pb-1 items-center gap-1">
                                <Text className="font-semibold" style={[textStyle("h2"), {color: focused || on ? colors.foreground : colors.default[500]}]}>
                                    {t.title}
                                </Text>
                                <View style={{height: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: on ? colors.primary.DEFAULT : "transparent"}}/>
                            </View>
                        )}
                    </Focusable>
                );
            })}
        </TVFocusGuideView>
    );
}
