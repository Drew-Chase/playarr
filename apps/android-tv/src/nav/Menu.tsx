// A dropdown under one of the top bar's entries, as the web's HeroUI
// dropdowns open: the list of libraries under Movies, and the user menu
// under the avatar. It is a Modal, so focus stays inside it and Back closes
// it; the entry that opened it gets focus back.
import {Modal, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable, focusFill, FocusLayer, Icon} from "@playarr/ui-native";
import {textStyle} from "../Page";

export interface MenuEntry {
    key: string;
    label: string;
    icon?: string;
    tone?: "warning" | "danger";
    /** A count after the label, such as requests waiting. */
    badge?: number;
    /** The current one, such as the library open now: checked, and focused first. */
    selected?: boolean;
    onPress: () => void;
}

export interface MenuSection {
    key: string;
    title?: string;
    entries: MenuEntry[];
}

/** Where the entry that opens the menu is, in window coordinates. */
export interface Anchor {
    x: number;
    y: number;
    width: number;
    height: number;
}

const WIDTH = 280;
/** Room around the rows for a focused row's ring and lift (1.06 of 280 is about 8 each side). */
const PAD = 10;

const TONE = {warning: colors.warning.DEFAULT, danger: colors.danger.DEFAULT};

function Row({entry, first}: { entry: MenuEntry; first: boolean }) {
    const tint = entry.tone ? TONE[entry.tone] : undefined;
    // On the light focus fill, danger stays red (it reads there); warning's yellow doesn't, so it turns dark
    const onFill = entry.tone === "danger" ? tint : focusFill.ink;
    return (
        <Focusable onPress={entry.onPress} rounded={radius.medium} look="fill" hasTVPreferredFocus={entry.selected || first}
                   accessibilityRole="menuitem" accessibilityLabel={entry.badge ? `${entry.label}, ${entry.badge}` : entry.label}
                   accessibilityState={{selected: entry.selected}}>
            {({focused}) => (
                <View className="flex-row items-center rounded-medium px-3"
                      style={{height: 40, gap: 12}}>
                    {entry.icon ? <Icon icon={entry.icon} size={20} color={focused ? onFill : tint ?? colors.default[600]}/> : null}
                    <Text className="flex-1 font-medium" numberOfLines={1}
                          style={[textStyle("body"), {color: focused ? onFill : tint ?? (entry.selected ? colors.foreground : colors.default[700])}]}>
                        {entry.label}
                    </Text>
                    {entry.badge ? (
                        <View className="rounded-full px-2" style={{backgroundColor: focused ? `${focusFill.ink}1a` : `${colors.primary.DEFAULT}26`}}>
                            <Text className="font-semibold" style={[textStyle("meta"), {color: focused ? focusFill.ink : colors.primary.DEFAULT}]}>{entry.badge}</Text>
                        </View>
                    ) : null}
                    {entry.selected ? <Icon icon="mdi:check" size={20} color={focused ? focusFill.ink : colors.primary.DEFAULT}/> : null}
                </View>
            )}
        </Focusable>
    );
}

export function Menu({isOpen, onClose, anchor, align = "left", label, heading, sections}: {
    isOpen: boolean;
    onClose: () => void;
    anchor: Anchor | null;
    /** Line the menu up with the entry's left edge, or (at the right of the bar) its right edge. */
    align?: "left" | "right";
    label: string;
    /** Who the menu is about, above the entries (the user menu's name and server). */
    heading?: { title: string; subtitle?: string };
    sections: MenuSection[];
}) {
    const {width: screenW, height: screenH} = useWindowDimensions();
    const top = anchor ? anchor.y + anchor.height + 6 : tv.nav.top;
    const wanted = anchor ? (align === "left" ? anchor.x : anchor.x + anchor.width - WIDTH) : screenW - tv.safe.horizontal - WIDTH;
    const left = Math.max(tv.safe.horizontal, Math.min(wanted, screenW - tv.safe.horizontal - WIDTH));
    const shown = sections.filter(s => s.entries.length);
    const firstKey = shown[0]?.entries[0]?.key;
    const anySelected = shown.some(s => s.entries.some(e => e.selected));
    return (
        <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <Pressable className="absolute inset-0 bg-black/40" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                <View className="bg-content1 rounded-large border border-divider overflow-hidden" accessibilityViewIsModal accessibilityLabel={label}
                      style={{position: "absolute", top, left, width: WIDTH, maxHeight: screenH - top - tv.safe.vertical}}>
                    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{padding: PAD, gap: 2}}>
                        {heading ? (
                            <View className="px-3 pt-1 pb-2">
                                <Text className="text-foreground font-semibold" style={textStyle("body")} numberOfLines={1}>{heading.title}</Text>
                                {heading.subtitle ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{heading.subtitle}</Text> : null}
                            </View>
                        ) : null}
                        {shown.map((s, i) => (
                            <View key={s.key} style={{gap: 2}}>
                                {i > 0 ? <View className="bg-divider" style={{height: 1, marginVertical: 6}}/> : null}
                                {s.title ? (
                                    <Text className="text-default-500 font-semibold px-3 pt-1 pb-1" style={textStyle("meta")}>{s.title}</Text>
                                ) : null}
                                {s.entries.map(e => <Row key={e.key} entry={e} first={!anySelected && e.key === firstKey}/>)}
                            </View>
                        ))}
                    </ScrollView>
                </View>
            </FocusLayer>
        </Modal>
    );
}
