// Small controls the Users screens share: a scrolling sheet body, switches,
// a checkbox row, a three-way choice and an avatar.
import {type ReactNode} from "react";
import {Image, Pressable, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {colors} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {Empty} from "../../Page";
import type {PermissionInfo} from "@playarr/core";

/** A sheet's content, scrolling when it is taller than the screen allows. */
export function Body({children}: { children: ReactNode }) {
    const {height} = useWindowDimensions();
    return (
        <ScrollView style={{maxHeight: height * 0.62}} contentContainerClassName="gap-4 pb-2" keyboardShouldPersistTaps="handled">
            {children}
        </ScrollView>
    );
}

export const Toggle = ({value, onChange, disabled}: { value: boolean; onChange: (on: boolean) => void; disabled?: boolean }) => (
    <Switch value={value} onValueChange={onChange} disabled={disabled}
            trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}}/>
);

/** A row that ticks on and off, with an optional line under it. */
export function Check({label, detail, icon, on, onChange}: { label: string; detail?: string; icon?: string; on: boolean; onChange: (on: boolean) => void }) {
    return (
        <Pressable onPress={() => onChange(!on)} accessibilityRole="checkbox" accessibilityState={{checked: on}} className="flex-row items-center gap-3 py-2">
            <View className={`w-5 h-5 rounded-small items-center justify-center ${on ? "bg-primary" : "border-2 border-default-300"}`}>
                {on ? <Icon icon="mdi:check" size={14} color={colors.primary.foreground}/> : null}
            </View>
            {icon ? <Icon icon={icon} size={18} color={colors.default[500]}/> : null}
            <View className="flex-1">
                <Text className="text-foreground text-sm">{label}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
        </Pressable>
    );
}

/** One choice out of a few, as pills in a row that wraps. */
export function Choices<T extends string>({options, value, onChange}: { options: { key: T; label: string }[]; value: T; onChange: (key: T) => void }) {
    return (
        <View className="flex-row flex-wrap gap-2">
            {options.map(o => (
                <Pressable key={o.key} onPress={() => onChange(o.key)} accessibilityRole="radio" accessibilityState={{selected: o.key === value}}
                           className={`h-8 px-3 rounded-full items-center justify-center ${o.key === value ? "bg-primary" : "bg-default-100"}`}>
                    <Text className={`text-xs font-medium ${o.key === value ? "text-primary-foreground" : "text-foreground"}`}>{o.label}</Text>
                </Pressable>
            ))}
        </View>
    );
}

export function Avatar({uri, name, size = 40}: { uri?: string | null; name: string; size?: number }) {
    return (
        <View className="bg-content3 items-center justify-center overflow-hidden" style={{width: size, height: size, borderRadius: size / 2}}>
            {uri ? <Image source={{uri}} style={{width: size, height: size}}/>
                : <Text className="text-default-600 font-semibold" style={{fontSize: size * 0.4}}>{(name.trim()[0] ?? "?").toUpperCase()}</Text>}
        </View>
    );
}

/** The permission catalog grouped by its `group`, in the order the server lists them. */
export function groups(catalog: PermissionInfo[]): [string, PermissionInfo[]][] {
    const out = new Map<string, PermissionInfo[]>();
    for (const p of catalog) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
}

/** A load that failed, with a way to try again (there is nothing to pull down). */
export function Retry({title, onRetry}: { title: string; onRetry: () => void }) {
    return (
        <View className="items-center">
            <Empty icon={<Icon icon="mdi:cloud-alert-outline" size={40} color={colors.default[400]}/>} title={title} text="Playarr didn't answer."/>
            <Button variant="flat" icon="mdi:refresh" onPress={onRetry}>Try again</Button>
        </View>
    );
}

export const GroupTitle = ({children}: { children: string }) => <Text className="text-default-500 text-xs font-semibold uppercase">{children}</Text>;
