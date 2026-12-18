// Building blocks of the phone's service settings (download clients, the
// downloader, notifications, indexers and RSS), in the web's SettingsKit
// look: titled card groups of rows, switches on the right, a save bar that
// shows once something changed, and full-screen editors for one item.
import {type ReactNode, useState} from "react";
import {
    ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Share, Switch, Text, View,
} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useMutation} from "@tanstack/react-query";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, type InputProps, Sheet, toast, Toaster} from "@playarr/ui-native";
import {Line} from "../../server/ui";

export {Divided, Line, Section} from "../../server/ui";

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A new id for an item the server keeps by id (crypto.randomUUID isn't on every phone). */
export function randomId(): string {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
        const r = Math.random() * 16 | 0;
        return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}

export const Loading = () => <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;

/** A warning in a red-tinted box. */
export function Problem({text}: { text: string }) {
    return (
        <View className="flex-row gap-2 mx-4 px-3 py-2.5 rounded-medium bg-danger/10">
            <Icon icon="mdi:alert-circle-outline" size={16} color={colors.danger.DEFAULT}/>
            <Text className="flex-1 text-danger text-xs">{text}</Text>
        </View>
    );
}

/** Small print under a group. */
export function Note({children, tone = "default"}: { children: ReactNode; tone?: "default" | "warning" }) {
    return <Text className={`px-5 text-xs ${tone === "warning" ? "text-warning" : "text-default-500"}`}>{children}</Text>;
}

/** A section's scrolling screen, with pull to refresh and a save bar pinned under it. */
export function Screen({children, refreshing, onRefresh, footer}: {
    children: ReactNode; refreshing?: boolean; onRefresh?: () => void; footer?: ReactNode;
}) {
    return (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerClassName="gap-5 pt-2 pb-16" keyboardShouldPersistTaps="handled"
                        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary.DEFAULT}
                                                                    colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/> : undefined}>
                {children}
            </ScrollView>
            {footer}
        </KeyboardAvoidingView>
    );
}

/** Save and Undo, at the bottom of the screen while there are changes. */
export function SaveBar({dirty, saving, onSave, onReset, label = "Save changes"}: {
    dirty: boolean; saving: boolean; onSave: () => void; onReset: () => void; label?: string;
}) {
    const insets = useSafeAreaInsets();
    if (!dirty && !saving) return null;
    return (
        <View className="flex-row items-center gap-2 px-4 pt-3 bg-content1 border-t border-divider" style={{paddingBottom: Math.max(12, insets.bottom)}}>
            <Text className="flex-1 text-default-500 text-xs">Unsaved changes</Text>
            <Button size="sm" variant="light" isDisabled={saving} onPress={onReset}>Undo</Button>
            <Button size="sm" color="primary" isLoading={saving} onPress={onSave}>{label}</Button>
        </View>
    );
}

/** Edits of a saved object, kept apart from it until saved or thrown away. */
export function useDraft<T extends object>(source: T | undefined) {
    const [draft, setDraft] = useState<T | null>(null);
    const value = draft ?? source;
    return {
        draft: value,
        dirty: draft !== null,
        set: <K extends keyof T>(k: K, v: T[K]) => setDraft(d => ({...(d ?? source as T), [k]: v})),
        replace: (next: T) => setDraft(next),
        reset: () => setDraft(null),
    };
}

/** A row with a switch, like HeroUI's Switch in a settings list. */
export function Toggle({title, detail, value, onChange, disabled}: {
    title: string; detail?: string | null; value: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
    return (
        <Line title={title} detail={detail}
              right={<Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={title}
                             trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}} thumbColor={colors.foreground}/>}/>
    );
}

/** Text fields in a card group, spaced like a form. */
export function Fields({children}: { children: ReactNode }) {
    return <View className="px-4 py-3 gap-3">{children}</View>;
}

/** A text field for a secret the server doesn't send back: saved, or not set. */
export function SecretInput({saved, ...props}: InputProps & { saved?: boolean }) {
    return <Input secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" {...props}
                  placeholder={saved ? "Saved; type to change" : props.placeholder}/>;
}

/**
 * A number field. What was typed is kept as text, so "0." on the way to
 * "0.5" stays; an empty field is null when `optional`, else 0.
 */
export function NumberInput({value, onChange, optional, unit, label, ...props}: Omit<InputProps, "value" | "onChangeText" | "onChange"> & {
    value: number | null; onChange: (v: number | null) => void; optional?: boolean; unit?: string;
}) {
    const [text, setText] = useState(value == null ? "" : String(value));
    const parsed = text.trim() === "" ? (optional ? null : 0) : Number(text.replace(",", "."));
    const shown = parsed === value || (parsed ?? 0) === (value ?? 0) ? text : value == null ? "" : String(value);
    return (
        <Input keyboardType="decimal-pad" label={unit && label ? `${label} (${unit})` : label} value={shown}
               onChangeText={t => {
                   setText(t);
                   const n = t.trim() === "" ? (optional ? null : 0) : Number(t.replace(",", "."));
                   if (n === null || Number.isFinite(n)) onChange(n);
               }} {...props}/>
    );
}

export interface Option<T extends string> { value: T; label: string }

/** A row showing the chosen option; tapping it opens a list to pick another. */
export function Choice<T extends string>({title, detail, value, options, onChange}: {
    title: string; detail?: string | null; value: T; options: Option<T>[]; onChange: (v: T) => void;
}) {
    const [open, setOpen] = useState(false);
    const current = options.find(o => o.value === value)?.label ?? value;
    return (
        <>
            <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${title}: ${current}`}
                       android_ripple={{color: colors.default[200]}}>
                <Line title={title} detail={detail} right={
                    <View className="flex-row items-center gap-1 max-w-[55%]">
                        <Text className="text-default-500 text-sm" numberOfLines={1}>{current}</Text>
                        <Icon icon="mdi:unfold-more-horizontal" size={18} color={colors.default[400]}/>
                    </View>
                }/>
            </Pressable>
            <Sheet isOpen={open} onClose={() => setOpen(false)} title={title}>
                <ScrollView style={{maxHeight: 420}}>
                    {options.map(o => (
                        <Pressable key={o.value} className="flex-row items-center gap-3 py-3" accessibilityRole="radio"
                                   accessibilityState={{selected: o.value === value}}
                                   onPress={() => {
                                       onChange(o.value);
                                       setOpen(false);
                                   }}>
                            <Text className={`flex-1 text-base ${o.value === value ? "text-primary font-semibold" : "text-foreground"}`}>{o.label}</Text>
                            {o.value === value ? <Icon icon="mdi:check" size={20} color={colors.primary.DEFAULT}/> : null}
                        </Pressable>
                    ))}
                </ScrollView>
            </Sheet>
        </>
    );
}

/** Pills that each turn on or off, for categories and days. */
export function Pills<T extends string | number>({options, chosen, onToggle}: {
    options: { value: T; label: string }[]; chosen: (v: T) => boolean; onToggle: (v: T) => void;
}) {
    return (
        <View className="flex-row flex-wrap gap-2">
            {options.map(o => {
                const on = chosen(o.value);
                return (
                    <Pressable key={String(o.value)} onPress={() => onToggle(o.value)} accessibilityRole="checkbox" accessibilityState={{checked: on}}
                               accessibilityLabel={o.label}
                               className={`flex-row items-center gap-1 h-8 px-3 rounded-full ${on ? "bg-primary/20" : "bg-default-100"}`}>
                        {on ? <Icon icon="mdi:check" size={14} color={colors.primary.DEFAULT}/> : null}
                        <Text className={`text-xs font-medium ${on ? "text-primary" : "text-default-600"}`}>{o.label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

/**
 * One item's editor over the whole screen: Cancel, its title and Save on
 * top, the form scrolling under it, and more actions (Test) at the bottom.
 */
export function Editor({open, title, onClose, onSave, canSave = true, saving, saveLabel = "Done", children, footer}: {
    open: boolean; title: string; onClose: () => void; onSave: () => void; canSave?: boolean; saving?: boolean; saveLabel?: string;
    children: ReactNode; footer?: ReactNode;
}) {
    const insets = useSafeAreaInsets();
    return (
        <Modal visible={open} animationType="slide" onRequestClose={onClose} statusBarTranslucent presentationStyle="fullScreen">
            <View className="flex-1 bg-background" style={{paddingTop: insets.top}}>
                <View className="flex-row items-center gap-2 px-2 h-14 border-b border-divider">
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Text className="flex-1 text-center text-foreground text-base font-semibold" numberOfLines={1}>{title}</Text>
                    <Button color="primary" size="sm" isDisabled={!canSave} isLoading={saving} onPress={onSave}>{saveLabel}</Button>
                </View>
                <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : "height"}>
                    <ScrollView contentContainerClassName="gap-5 pt-4" contentContainerStyle={{paddingBottom: insets.bottom + 32}}
                                keyboardShouldPersistTaps="handled">
                        {children}
                        {footer ? <View className="flex-row flex-wrap gap-2 px-4">{footer}</View> : null}
                    </ScrollView>
                </KeyboardAvoidingView>
                {/* A Modal is its own window: the app's Toaster can't show over it, so test results and save errors would go unseen. */}
                <Toaster/>
            </View>
        </Modal>
    );
}

/** A button that tests a connection and shows what came back. */
export function TestButton({label = "Test", run, isDisabled}: {
    label?: string; run: () => Promise<{ success: boolean; message: string }>; isDisabled?: boolean;
}) {
    const test = useMutation({mutationFn: run});
    const result = test.data ?? (test.error ? {success: false, message: errorText(test.error)} : null);
    return (
        <View className="gap-2 flex-1">
            <View className="self-start">
                <Button variant="flat" icon="mdi:lan-connect" isLoading={test.isPending} isDisabled={isDisabled} onPress={() => test.mutate()}>{label}</Button>
            </View>
            {result ? (
                <View className="flex-row items-start gap-1.5">
                    <Icon icon={result.success ? "mdi:check-circle" : "mdi:close-circle"} size={16}
                          color={result.success ? colors.success.DEFAULT : colors.danger.DEFAULT}/>
                    <Text className={`flex-1 text-xs ${result.success ? "text-success" : "text-danger"}`}>{result.message}</Text>
                </View>
            ) : null}
        </View>
    );
}

/** A label and a value to copy by hand, such as an address for Sonarr. */
export function Fact({label, value}: { label: string; value: string }) {
    return (
        <View className="gap-0.5">
            <Text className="text-default-500 text-xs">{label}</Text>
            <Text selectable className="text-foreground text-sm" style={{fontFamily: "monospace"}}>{value}</Text>
        </View>
    );
}

type KeyReply = { api_key: string };

/**
 * An API key other apps use for Playarr: hidden until asked for, then
 * selectable and shareable; making a new one asks first, since every app
 * using the old one stops working.
 */
export function ApiKey({reveal: read, regenerate, onRegenerated, what}: {
    reveal: () => Promise<KeyReply>; regenerate: () => Promise<KeyReply>; onRegenerated: () => void; what: string;
}) {
    const [key, setKey] = useState<string | null>(null);
    const onError = (e: Error) => toast.error(e.message);
    const reveal = useMutation({mutationFn: read, onSuccess: r => setKey(r.api_key), onError});
    const regen = useMutation({
        mutationFn: regenerate,
        onSuccess: r => {
            setKey(r.api_key);
            onRegenerated();
        },
        onError,
    });
    return (
        <View className="gap-2">
            <Text className="text-default-500 text-xs">API key</Text>
            <View className="bg-default-100 rounded-medium px-3 py-2.5">
                <Text selectable className="text-foreground text-sm" style={{fontFamily: "monospace"}}>{key ?? "••••••••••••••••••••••••••••••••"}</Text>
            </View>
            <View className="flex-row flex-wrap gap-2">
                {key ? <Button size="sm" variant="flat" icon="mdi:share-variant-outline"
                               onPress={() => void Share.share({message: key})}>Share</Button>
                    : <Button size="sm" variant="flat" isLoading={reveal.isPending} onPress={() => reveal.mutate()}>Show</Button>}
                <Button size="sm" variant="light" color="danger" isLoading={regen.isPending}
                        onPress={() => Alert.alert("Make a new API key?", `${what} using the current key stop working until they get the new one.`, [
                            {text: "Cancel", style: "cancel"},
                            {text: "Make a new key", style: "destructive", onPress: () => regen.mutate()},
                        ])}>Make a new key</Button>
            </View>
        </View>
    );
}

/** Asks before removing something; `then` runs on yes. */
export function confirmRemove(title: string, text: string, then: () => void, action = "Delete") {
    Alert.alert(title, text, [
        {text: "Cancel", style: "cancel"},
        {text: action, style: "destructive", onPress: then},
    ]);
}
