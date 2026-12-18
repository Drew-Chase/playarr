// Home & navigation on the TV, the phone's Customize (apps/mobile/src/settings/personal/customize.tsx):
// which libraries the top bar shows, pinned first and in what order, and the
// rows of Home, saved to the account with the same preference hooks, so the
// web's and the phone's Home and navigation change too. Each line has its
// buttons in a row (show, pin, up, down); focus follows a moved line, so
// pressing OK again moves it on.
import {useState} from "react";
import {Text, View} from "react-native";
import {arrange, type NavigationPrefs, useLibraries, usePreferences, useSavePreference} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, toast} from "@playarr/ui-native";
import {useHomeRows} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {Group, Loading, Note, SectionPage} from "../kit";

type Control = "show" | "pin" | "up" | "down";

/** The button to focus after a change, at the line's new place; none until the person changes something. */
type Want = { id: string; control: Control } | null;

const LIBRARY_ICON: Record<string, string> = {movie: "mdi:movie-open-outline", show: "mdi:television-classic"};

/** One line to arrange: its name and the buttons. Keyed by place by the caller, so focus stays on the view as lines move. */
function ArrangeLine({id, title, detail, icon, shown, pinned, want, onShow, onPin, onMove}: {
    id: string;
    title: string;
    detail?: string;
    icon?: string;
    shown: boolean;
    /** Undefined: the line can't be pinned. */
    pinned?: boolean;
    want: Want;
    onShow: (control: Control) => void;
    onPin?: (control: Control) => void;
    onMove: (by: number, control: Control) => void;
}) {
    const preferred = (control: Control) => want?.id === id && want.control === control;
    return (
        <View className="flex-row items-center gap-2 px-3" style={{minHeight: 52}}>
            {icon ? <Icon icon={icon} size={20} color={shown ? colors.default[600] : colors.default[400]}/> : null}
            <View className="flex-1">
                <Text style={[textStyle("body"), {color: shown ? colors.foreground : colors.default[400]}]} numberOfLines={1}>{title}</Text>
                {detail ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{detail}</Text> : null}
            </View>
            {/* Never disabled: a focused button that turned disabled would drop focus */}
            <Button variant="flat" pill icon={shown ? "mdi:eye-outline" : "mdi:eye-off-outline"} hasTVPreferredFocus={preferred("show")}
                    accessibilityLabel={`${shown ? "Hide" : "Show"} ${title}`} onPress={() => onShow("show")}/>
            {onPin ? (
                <Button variant="flat" pill icon={pinned ? "mdi:pin" : "mdi:pin-outline"} hasTVPreferredFocus={preferred("pin")}
                        accessibilityLabel={pinned ? `Unpin ${title}` : `Pin ${title}`} onPress={() => onPin("pin")}/>
            ) : null}
            <Button variant="flat" pill icon="mdi:chevron-up" accessibilityLabel={`Move ${title} up`} hasTVPreferredFocus={preferred("up")}
                    onPress={() => onMove(-1, "up")}/>
            <Button variant="flat" pill icon="mdi:chevron-down" accessibilityLabel={`Move ${title} down`} hasTVPreferredFocus={preferred("down")}
                    onPress={() => onMove(1, "down")}/>
        </View>
    );
}

function Libraries({want, setWant}: { want: Want; setWant: (w: Want) => void }) {
    const {data: libraries, isLoading} = useLibraries();
    const {navigation, hasNavigation} = usePreferences();
    const save = useSavePreference("navigation", e => toast.error(`Could not save: ${e.message}`));
    const list = arrange(libraries ?? [], l => l.key, navigation.order);
    const persist = (next: Partial<NavigationPrefs>) => save.mutate({...navigation, order: list.map(l => l.key), ...next});
    const toggle = (keys: string[], key: string, on: boolean) => (on ? [...new Set([...keys, key])] : keys.filter(k => k !== key));
    const move = (index: number, by: number, control: Control) => {
        const to = index + by;
        if (to < 0 || to >= list.length) return;
        const order = list.map(l => l.key);
        const [key] = order.splice(index, 1);
        order.splice(to, 0, key);
        setWant({id: key, control});
        persist({order});
    };
    return (
        <Group title="Libraries in the top bar"
               right={hasNavigation ? <Button size="sm" variant="light" onPress={() => save.mutate(null)}>Reset</Button> : undefined}>
            {isLoading ? <Loading/> : !list.length ? (
                <Text className="text-default-500 px-3 py-3" style={textStyle("body")}>No libraries to arrange.</Text>
            ) : list.map((lib, i) => {
                const hidden = navigation.hidden.includes(lib.key);
                const pinned = navigation.pinned.includes(lib.key);
                return (
                    <ArrangeLine key={i} id={lib.key} title={lib.title} icon={LIBRARY_ICON[lib.type] ?? "mdi:folder-outline"}
                                 detail={hidden ? "Hidden from the top bar" : pinned ? "Pinned" : undefined}
                                 shown={!hidden} pinned={pinned} want={want}
                                 onShow={c => {
                                     setWant({id: lib.key, control: c});
                                     persist({hidden: toggle(navigation.hidden, lib.key, !hidden)});
                                 }}
                                 onPin={c => {
                                     setWant({id: lib.key, control: c});
                                     persist({pinned: toggle(navigation.pinned, lib.key, !pinned)});
                                 }}
                                 onMove={(by, c) => move(i, by, c)}/>
                );
            })}
        </Group>
    );
}

function HomeRows({want, setWant}: { want: Want; setWant: (w: Want) => void }) {
    const {rows, hasHome, move, setShown, reset} = useHomeRows();
    return (
        <Group title="Home rows" right={hasHome ? <Button size="sm" variant="light" onPress={reset}>Reset</Button> : undefined}>
            {rows.map((row, i) => (
                <ArrangeLine key={i} id={`home-${row.id}`} title={row.title} shown={row.shown} want={want}
                             detail={[row.discover ? "Discover" : "", row.shown ? "" : "Hidden"].filter(Boolean).join(" · ") || undefined}
                             onShow={c => {
                                 setWant({id: `home-${row.id}`, control: c});
                                 setShown(row.id, !row.shown);
                             }}
                             onMove={(by, c) => {
                                 const to = i + by;
                                 if (to < 0 || to >= rows.length) return;
                                 setWant({id: `home-${row.id}`, control: c});
                                 move(i, by);
                             }}/>
            ))}
        </Group>
    );
}

export default function Customize() {
    const {isLoading} = usePreferences();
    const [want, setWant] = useState<Want>(null);
    return (
        <SectionPage>
            {isLoading ? <Loading/> : (
                <>
                    <Libraries want={want} setWant={setWant}/>
                    <Note>Pinned libraries sit first in the top bar. Saved to your account, so the web and the phone change too.</Note>
                    <HomeRows want={want} setWant={setWant}/>
                    <Note>Home's Customize button arranges the rows too.</Note>
                </>
            )}
        </SectionPage>
    );
}
