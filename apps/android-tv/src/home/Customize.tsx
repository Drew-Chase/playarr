// Customize Home on the TV, the phone's Customize sheet in a side panel: each
// Home row with Show or Hide and Move up and down, in the person's order,
// saved to the server (useHomeRows in @playarr/app-native), so the phone's
// and the web's Home change too. Focus follows a moved row, so pressing OK
// again moves it on. Back closes the panel.
import {useState} from "react";
import {Text, View} from "react-native";
import {Button, SidePanel} from "@playarr/ui-native";
import {useHomeRows} from "@playarr/app-native";
import {textStyle} from "../Page";

type Control = "show" | "up" | "down";

/** Drawn only while open, so first focus goes to the row on top as it opens. */
export function CustomizeHome({onClose}: { onClose: () => void }) {
    const {rows, hasHome, move, setShown, reset} = useHomeRows();
    // The button to focus: the top row's at first, then the one that moved a row, at the row's new place
    const [want, setWant] = useState<{ id: string | undefined; control: Control }>(() => ({id: rows[0]?.id, control: "show"}));
    const moveBy = (i: number, by: number) => {
        const to = i + by;
        if (to < 0 || to >= rows.length) return;
        setWant({id: rows[i].id, control: by < 0 ? "up" : "down"});
        move(i, by);
    };
    const preferred = (id: string, control: Control) => want.id === id && want.control === control;
    return (
        <SidePanel isOpen onClose={onClose} title="Customize Home"
                   actions={<Button variant="flat" onPress={() => hasHome && reset()}>Reset to default</Button>}>
            {/* Keyed by place, not by row: Android drops focus from a view that is moved, so the views stay and their rows change */}
            {rows.map((row, i) => (
                <View key={i} className="flex-row items-center gap-2">
                    <View className="flex-1">
                        <Text className={row.shown ? "text-foreground" : "text-default-400"} style={textStyle("body")} numberOfLines={1}>{row.title}</Text>
                        {row.discover || !row.shown ? (
                            <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>
                                {[row.discover ? "Discover" : "", row.shown ? "" : "Hidden"].filter(Boolean).join(" · ")}
                            </Text>
                        ) : null}
                    </View>
                    {/* Never disabled: a focused button that turned disabled would drop focus */}
                    <Button variant="flat" pill icon={row.shown ? "mdi:eye-outline" : "mdi:eye-off-outline"} hasTVPreferredFocus={preferred(row.id, "show")}
                            accessibilityLabel={`${row.shown ? "Hide" : "Show"} ${row.title}`} onPress={() => setShown(row.id, !row.shown)}/>
                    <Button variant="flat" pill icon="mdi:chevron-up" accessibilityLabel={`Move ${row.title} up`}
                            hasTVPreferredFocus={preferred(row.id, "up")} onPress={() => moveBy(i, -1)}/>
                    <Button variant="flat" pill icon="mdi:chevron-down" accessibilityLabel={`Move ${row.title} down`}
                            hasTVPreferredFocus={preferred(row.id, "down")} onPress={() => moveBy(i, 1)}/>
                </View>
            ))}
        </SidePanel>
    );
}
