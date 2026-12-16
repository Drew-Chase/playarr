// Short messages at the bottom of the screen, called like the web's sonner:
// toast.success("Signed out"). Put <Toaster/> once at the root of the app.
import {useEffect, useState} from "react";
import {Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Icon} from "./Icon.tsx";

type Kind = "info" | "success" | "error";
interface Item {
    id: number;
    kind: Kind;
    text: string;
}

let next = 0;
const listeners = new Set<(items: Item[]) => void>();
let items: Item[] = [];

function publish(list: Item[]) {
    items = list;
    listeners.forEach(l => l(items));
}

function show(kind: Kind, text: string, ms = 3500) {
    const id = ++next;
    publish([...items.slice(-2), {id, kind, text}]);
    setTimeout(() => publish(items.filter(i => i.id !== id)), ms);
}

export const toast = Object.assign((text: string) => show("info", text), {
    success: (text: string) => show("success", text),
    error: (text: string) => show("error", text, 5000),
});

const LOOK: Record<Kind, { icon: string; color: string }> = {
    info: {icon: "mdi:information-outline", color: colors.default[600]},
    success: {icon: "mdi:check-circle", color: colors.primary.DEFAULT},
    error: {icon: "mdi:alert-circle", color: colors.danger.DEFAULT},
};

export function Toaster() {
    const [list, setList] = useState(items);
    useEffect(() => {
        listeners.add(setList);
        return () => void listeners.delete(setList);
    }, []);
    return (
        <View pointerEvents="none" className="absolute left-4 right-4 bottom-10 gap-2 items-center">
            {list.map(i => (
                <View key={i.id} className="flex-row items-center gap-2 bg-content3 border border-divider rounded-medium px-4 py-3 max-w-md">
                    <Icon icon={LOOK[i.kind].icon} size={18} color={LOOK[i.kind].color}/>
                    <Text className="text-foreground text-sm">{i.text}</Text>
                </View>
            ))}
        </View>
    );
}
