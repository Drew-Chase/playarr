import {type ElementType, useEffect, useRef} from "react";
import {Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable} from "./focus.tsx";
import {ScrollRow, type ScrollRowHandle} from "./ScrollRow.tsx";

export interface Tab {
    key: string;
    title: string;
}

/**
 * A row of tabs; the chosen one is a filled pill, like the web's library tabs.
 * When the row is wider than the screen it scrolls, fading at the edges, and
 * keeps the chosen tab in view, also when it changes by a swipe elsewhere.
 */
export function Tabs({tabs, selected, onChange, ScrollComponent}: {
    tabs: Tab[];
    selected: string;
    onChange: (key: string) => void;
    /** For a row inside another swiping view (see ScrollRow). */
    ScrollComponent?: ElementType;
}) {
    const row = useRef<ScrollRowHandle>(null);
    const places = useRef(new Map<string, { x: number; width: number }>());
    const reveal = (animated: boolean) => {
        const at = places.current.get(selected);
        if (at) row.current?.reveal(at.x, at.width, animated);
    };
    useEffect(() => reveal(true), [selected]);

    return (
        <ScrollRow ref={row} ScrollComponent={ScrollComponent} contentContainerStyle={{gap: 4, paddingHorizontal: 4}}>
            {tabs.map(t => {
                const on = t.key === selected;
                return (
                    <View key={t.key} onLayout={e => {
                        places.current.set(t.key, {x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width});
                        if (on) reveal(false);
                    }}>
                        <Focusable onPress={() => onChange(t.key)} rounded={radius.full} look="soft"
                                   accessibilityRole="tab" accessibilityState={{selected: on}}>
                            {/* Keyed by its background: Android drew the pill square when its background
                                appeared after the first draw, so it is drawn afresh instead. Focused (on a TV),
                                the focus fill takes the chosen pill's place */}
                            {({focused}) => {
                                const tinted = on && !focused;
                                return (
                                    <View key={tinted ? "on" : "off"} className="h-9 px-4 items-center justify-center"
                                          style={{borderRadius: radius.full, backgroundColor: tinted ? colors.default[200] : "transparent"}}>
                                        <Text className={`text-sm ${on ? "text-foreground font-semibold" : "text-default-500"}`}
                                              style={focused ? {color: colors.foreground} : undefined}>{t.title}</Text>
                                    </View>
                                );
                            }}
                        </Focusable>
                    </View>
                );
            })}
        </ScrollRow>
    );
}
