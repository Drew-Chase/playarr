// Home & navigation: which libraries show up and in what order, and the Home
// rows. Saved to the account, so the web's Home and navigation change too.
import {Pressable, ScrollView, Switch, Text, View} from "react-native";
import {arrange, HOME_ROWS, type NavigationPrefs, useLibraries, usePreferences, useSavePreference} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, toast} from "@playarr/ui-native";
import {Section} from "../../server/ui";
import {Loading, Note, Screen} from "./kit";

/** The Home rows in the user's order, with what changes them. Shared with Home's Customize sheet. */
export function useHomeRows() {
    const {home, hasHome} = usePreferences();
    const save = useSavePreference("home", e => toast.error(`Could not save: ${e.message}`));
    const order = arrange(HOME_ROWS, r => r.id, home.order).map(r => r.id);
    const put = (nextOrder: string[], hidden: string[]) => save.mutate({order: nextOrder, hidden});
    return {
        rows: order.map(id => ({...HOME_ROWS.find(r => r.id === id)!, shown: !home.hidden.includes(id)})),
        hasHome,
        move: (index: number, by: number) => {
            const next = [...order];
            const [row] = next.splice(index, 1);
            next.splice(index + by, 0, row);
            put(next, home.hidden);
        },
        setShown: (id: string, on: boolean) => put(order, on ? home.hidden.filter(h => h !== id) : [...home.hidden, id]),
        reset: () => save.mutate(null),
    };
}

/** The Home rows: up and down to arrange, a switch to show. */
export function HomeRowsList({editor, maxHeight}: { editor: ReturnType<typeof useHomeRows>; maxHeight?: number }) {
    const {rows, move, setShown} = editor;
    const list = rows.map((row, i) => (
        <View key={row.id} className={`flex-row items-center gap-1 pl-4 pr-2 py-1.5 ${i ? "border-t border-divider" : ""}`}>
            <View className="flex-1">
                <Text className={row.shown ? "text-foreground text-sm" : "text-default-400 text-sm"}>{row.title}</Text>
                {row.discover ? <Text className="text-default-500 text-[11px]">Discover</Text> : null}
            </View>
            <Button size="sm" variant="light" pill icon="mdi:chevron-up" accessibilityLabel={`Move ${row.title} up`}
                    isDisabled={i === 0} onPress={() => move(i, -1)}/>
            <Button size="sm" variant="light" pill icon="mdi:chevron-down" accessibilityLabel={`Move ${row.title} down`}
                    isDisabled={i === rows.length - 1} onPress={() => move(i, 1)}/>
            <Switch value={row.shown} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel={`Show ${row.title}`}
                    onValueChange={on => setShown(row.id, on)}/>
        </View>
    ));
    return maxHeight
        ? <ScrollView style={{maxHeight}} contentContainerClassName="bg-content2 rounded-large">{list}</ScrollView>
        : <>{list}</>;
}

const LIBRARY_ICON: Record<string, string> = {movie: "mdi:movie-open-outline", show: "mdi:television-classic"};

function Libraries() {
    const {data: libraries, isLoading} = useLibraries();
    const {navigation, hasNavigation} = usePreferences();
    const save = useSavePreference("navigation", e => toast.error(`Could not save: ${e.message}`));
    const list = arrange(libraries ?? [], l => l.key, navigation.order);
    const persist = (next: Partial<NavigationPrefs>) => save.mutate({...navigation, order: list.map(l => l.key), ...next});
    const toggle = (keys: string[], key: string, on: boolean) => on ? [...new Set([...keys, key])] : keys.filter(k => k !== key);
    const move = (index: number, by: number) => {
        const order = list.map(l => l.key);
        const [key] = order.splice(index, 1);
        order.splice(index + by, 0, key);
        persist({order});
    };
    return (
        <Section title="Libraries in the navigation"
                 right={<Button size="sm" variant="light" isDisabled={!hasNavigation} onPress={() => save.mutate(null)}>Reset</Button>}>
            {isLoading ? <Loading/> : !list.length ? (
                <Text className="text-default-500 text-sm px-4 py-4">No libraries to arrange.</Text>
            ) : list.map((lib, i) => {
                const hidden = navigation.hidden.includes(lib.key);
                const pinned = navigation.pinned.includes(lib.key);
                return (
                    <View key={lib.key} className={`flex-row items-center gap-1 pl-4 pr-2 py-1.5 ${i ? "border-t border-divider" : ""}`}>
                        <Icon icon={LIBRARY_ICON[lib.type] ?? "mdi:folder-outline"} size={20} color={hidden ? colors.default[400] : colors.default[600]}/>
                        <View className="flex-1 pl-2">
                            <Text className={hidden ? "text-default-400 text-sm" : "text-foreground text-sm"} numberOfLines={1}>{lib.title}</Text>
                            {hidden || pinned ? <Text className="text-default-500 text-[11px]">{hidden ? "Hidden from the navigation" : "Pinned"}</Text> : null}
                        </View>
                        <Pressable disabled={hidden} hitSlop={6} accessibilityRole="button" accessibilityState={{selected: pinned}}
                                   accessibilityLabel={pinned ? `Unpin ${lib.title}` : `Pin ${lib.title}`}
                                   onPress={() => persist({pinned: toggle(navigation.pinned, lib.key, !pinned)})}
                                   className={`w-9 h-9 items-center justify-center rounded-full ${hidden ? "opacity-40" : ""}`}>
                            <Icon icon={pinned ? "mdi:pin" : "mdi:pin-outline"} size={20} color={pinned ? colors.primary.DEFAULT : colors.default[500]}/>
                        </Pressable>
                        <Button size="sm" variant="light" pill icon="mdi:chevron-up" accessibilityLabel={`Move ${lib.title} up`}
                                isDisabled={i === 0} onPress={() => move(i, -1)}/>
                        <Button size="sm" variant="light" pill icon="mdi:chevron-down" accessibilityLabel={`Move ${lib.title} down`}
                                isDisabled={i === list.length - 1} onPress={() => move(i, 1)}/>
                        <Switch value={!hidden} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel={`Show ${lib.title}`}
                                onValueChange={on => persist({hidden: toggle(navigation.hidden, lib.key, !on)})}/>
                    </View>
                );
            })}
        </Section>
    );
}

function HomeRows() {
    const editor = useHomeRows();
    return (
        <Section title="Home rows" right={<Button size="sm" variant="light" isDisabled={!editor.hasHome} onPress={editor.reset}>Reset</Button>}>
            <HomeRowsList editor={editor}/>
        </Section>
    );
}

export default function Customize() {
    const {isLoading} = usePreferences();
    if (isLoading) return <Loading/>;
    return (
        <Screen>
            <Libraries/>
            <Note>Pinned libraries sit first in the navigation. Saved to your account, so the web changes too.</Note>
            <HomeRows/>
            <Note>You can also arrange Home from its Customize Home button.</Note>
        </Screen>
    );
}
