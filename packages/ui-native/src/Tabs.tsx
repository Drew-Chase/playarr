import {ScrollView, Text, View} from "react-native";
import {radius} from "@playarr/theme";
import {Focusable} from "./focus.tsx";

export interface Tab {
    key: string;
    title: string;
}

/** A row of tabs; the chosen one is a filled pill, like the web's library tabs. */
export function Tabs({tabs, selected, onChange}: { tabs: Tab[]; selected: string; onChange: (key: string) => void }) {
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1 px-1">
            {tabs.map(t => {
                const on = t.key === selected;
                return (
                    <Focusable key={t.key} onPress={() => onChange(t.key)} rounded={radius.full}
                               accessibilityRole="tab" accessibilityState={{selected: on}}>
                        <View className={`h-9 px-4 rounded-full items-center justify-center ${on ? "bg-default-200" : ""}`}>
                            <Text className={`text-sm ${on ? "text-foreground font-semibold" : "text-default-500"}`}>{t.title}</Text>
                        </View>
                    </Focusable>
                );
            })}
        </ScrollView>
    );
}
