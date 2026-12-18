// The phone's take on the web's SettingsKit (apps/web/src/components/settings/SettingsKit.tsx):
// one row per setting in titled groups, label on the left and the control on
// the right (or under it, for text), choices in a sheet, edit buffers, and a
// full-screen editor for what the web shows in a modal.
import {Children, isValidElement, type ReactNode, useEffect, useState} from "react";
import {
    ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Switch, Text,
    useWindowDimensions, View,
} from "react-native";
import {SafeAreaProvider, SafeAreaView} from "react-native-safe-area-context";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, Toaster} from "@playarr/ui-native";
import {Section} from "../../server/ui";

/* Values ─────────────────────────────────────────────────────────────────── */

// The field descriptions and the edit buffer have no UI: they are in @playarr/app-native, shared with the TV.
import {type Field, type FieldOption as Option, sentence} from "@playarr/app-native";
export {type Field, humanize, inferField, type Kind, type FieldOption as Option, plexSettingField, plexSettingValue, sentence, useDraft} from "@playarr/app-native";

export const errorText = (e: unknown) => (e instanceof Error ? e.message : e == null ? "No answer" : String(e));

export function useDebounce<T>(value: T, ms: number): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setSettled(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return settled;
}

/** Ask before something goes; `go` runs on the destructive button. */
export function ask(title: string, message: string, confirm: string, go: () => void) {
    Alert.alert(title, message, [{text: "Cancel", style: "cancel"}, {text: confirm, style: "destructive", onPress: go}]);
}

/* Layout ─────────────────────────────────────────────────────────────────── */

export const Loading = () => <ActivityIndicator className="py-10" color={colors.primary.DEFAULT}/>;

export function Problem({text}: { text: string }) {
    return (
        <View className="flex-row items-center gap-2 px-4 py-3">
            <Icon icon="mdi:alert-circle-outline" size={18} color={colors.warning.DEFAULT}/>
            <Text className="flex-1 text-warning text-sm">{text}</Text>
        </View>
    );
}

export function Note({children}: { children: string }) {
    return <Text className="text-default-500 text-sm px-4 py-3">{children}</Text>;
}

/** A scrolling section body, with pull to refresh when given. */
export function Screen({children, refreshing, onRefresh}: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
    return (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerClassName="gap-5 pt-2 pb-16" keyboardShouldPersistTaps="handled"
                        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary.DEFAULT}
                                                                    colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/> : undefined}>
                {children}
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

/** A titled card of rows split by hairlines, like the web's SettingsCard. Nulls are left out. */
export function Group({title, right, children}: { title: string; right?: ReactNode; children?: ReactNode }) {
    const rows = Children.toArray(children);
    return (
        <Section title={title} right={right}>
            {rows.length ? rows.map((c, i) => <View key={isValidElement(c) && c.key != null ? c.key : i} className={i ? "border-t border-divider" : ""}>{c}</View>) : <View/>}
        </Section>
    );
}

/** The "Unsaved changes" row at the foot of a group. */
export function SaveBar({dirty, saving, onSave, onReset}: { dirty: boolean; saving?: boolean; onSave: () => void; onReset: () => void }) {
    if (!dirty && !saving) return null;
    return (
        <View className="flex-row items-center gap-2 px-4 py-3 bg-content2">
            <Text className="flex-1 text-warning text-xs">Unsaved changes</Text>
            <Button size="sm" variant="light" onPress={onReset}>Discard</Button>
            <Button size="sm" color="primary" icon="mdi:content-save-outline" isLoading={saving} onPress={onSave}>Save</Button>
        </View>
    );
}

/** A switch in the app's green. */
export function Toggle({value, onChange, disabled, label}: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
    return (
        <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label}
                trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}} thumbColor={colors.foreground}/>
    );
}

/** A row with a switch on the right, for flags that aren't settings fields. */
export function ToggleRow({title, detail, value, onChange}: { title: string; detail?: string; value: boolean; onChange: (v: boolean) => void }) {
    return (
        <View className="flex-row items-center gap-4 px-4 py-3">
            <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-sm font-medium">{title}</Text>
                {detail ? <Text className="text-default-500 text-xs leading-4">{detail}</Text> : null}
            </View>
            <Toggle value={value} onChange={onChange} label={title}/>
        </View>
    );
}

/* Controls ───────────────────────────────────────────────────────────────── */

/** A list of choices in a sheet; with `multiple`, a checklist that stays open. */
export function OptionSheet({isOpen, title, options, value, onPick, onClose, multiple}: {
    isOpen: boolean; title: string; options: Option[]; value: string | string[]; onPick: (v: string) => void; onClose: () => void; multiple?: boolean;
}) {
    const {height} = useWindowDimensions();
    const chosen = new Set(Array.isArray(value) ? value : [value]);
    return (
        <Sheet isOpen={isOpen} onClose={onClose} title={title}
               actions={multiple ? <Button color="primary" onPress={onClose}>Done</Button> : undefined}>
            <ScrollView style={{maxHeight: height * 0.6}}>
                {options.length === 0 ? <Text className="text-default-500 text-sm py-4">Nothing to choose from.</Text> : options.map(o => {
                    const on = chosen.has(o.value);
                    return (
                        <Pressable key={o.value} accessibilityRole={multiple ? "checkbox" : "radio"} accessibilityState={{checked: on}}
                                   onPress={() => {
                                       onPick(o.value);
                                       if (!multiple) onClose();
                                   }}
                                   className="flex-row items-center gap-3 py-3 border-b border-divider">
                            <Text className={`flex-1 text-sm ${on ? "text-primary font-semibold" : "text-foreground"}`}>{sentence(o.label)}</Text>
                            {on ? <Icon icon={multiple ? "mdi:checkbox-marked" : "mdi:check"} size={20} color={colors.primary.DEFAULT}/>
                                : multiple ? <Icon icon="mdi:checkbox-blank-outline" size={20} color={colors.default[400]}/> : null}
                        </Pressable>
                    );
                })}
            </ScrollView>
        </Sheet>
    );
}

/** A row that shows a choice and opens the list of them. */
export function SelectRow({title, help, options, value, onChange, disabled}: {
    title: string; help?: string; options: Option[]; value: string; onChange: (v: string) => void; disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    // A value the list doesn't know still shows, as on the web.
    const all = options.some(o => o.value === value) || value === "" ? options : [{value, label: value}, ...options];
    const label = all.find(o => o.value === value)?.label ?? "";
    return (
        <>
            <Pressable disabled={disabled} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${title}: ${label || "none"}`}
                       className="flex-row items-center gap-3 px-4 py-3" style={{opacity: disabled ? 0.5 : 1}}>
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium">{title}</Text>
                    {help ? <Text className="text-default-500 text-xs leading-4">{help}</Text> : null}
                </View>
                <Text className="text-default-500 text-sm max-w-[45%] text-right" numberOfLines={2}>{label ? sentence(label) : "Choose"}</Text>
                <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
            </Pressable>
            <OptionSheet isOpen={open} title={title} options={all} value={value} onPick={onChange} onClose={() => setOpen(false)}/>
        </>
    );
}

/** Several choices, shown as a count and picked from a checklist. */
export function MultiSelectRow({title, help, options, value, onChange}: {
    title: string; help?: string; options: Option[]; value: string[]; onChange: (v: string[]) => void;
}) {
    const [open, setOpen] = useState(false);
    const names = options.filter(o => value.includes(o.value)).map(o => o.label);
    return (
        <>
            <Pressable onPress={() => setOpen(true)} accessibilityRole="button" className="flex-row items-center gap-3 px-4 py-3">
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium">{title}</Text>
                    {help ? <Text className="text-default-500 text-xs leading-4">{help}</Text> : null}
                </View>
                <Text className="text-default-500 text-sm max-w-[45%] text-right" numberOfLines={2}>{names.length ? names.join(", ") : "None"}</Text>
                <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
            </Pressable>
            <OptionSheet isOpen={open} multiple title={title} options={options} value={value} onClose={() => setOpen(false)}
                         onPick={v => onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v])}/>
        </>
    );
}

/** A number typed as text, so "1." and "-" survive until they're numbers. */
function NumberInput({value, onChange, readOnly, label, placeholder}: {
    value: unknown; onChange: (v: number | null) => void; readOnly?: boolean; label: string; placeholder?: string;
}) {
    const outside = value == null || value === "" ? "" : String(value);
    const [text, setText] = useState(outside);
    useEffect(() => {
        if ((text === "" ? "" : String(Number(text))) !== outside) setText(outside);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [outside]);
    return (
        <Input value={text} editable={!readOnly} keyboardType="numbers-and-punctuation" accessibilityLabel={label} placeholder={placeholder}
               onChangeText={t => {
                   setText(t);
                   if (t.trim() === "") onChange(null);
                   else if (!isNaN(Number(t))) onChange(Number(t));
               }}/>
    );
}
export {NumberInput};

/**
 * One setting: a switch or a choice on the right of its label, or a text
 * field under it.
 */
export function SettingRow({field, value, onChange}: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
    if (field.kind === "bool") {
        return (
            <View className="flex-row items-center gap-4 px-4 py-3">
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium">{field.label}</Text>
                    {field.help ? <Text className="text-default-500 text-xs leading-4">{field.help}</Text> : null}
                </View>
                <Toggle value={!!value} onChange={onChange} disabled={field.readOnly} label={field.label}/>
            </View>
        );
    }
    if (field.kind === "select") {
        return (
            <SelectRow title={field.label} help={field.help} options={field.options ?? []} disabled={field.readOnly}
                       value={value == null ? "" : String(value)}
                       onChange={raw => onChange(typeof value === "number" && raw.trim() !== "" && !isNaN(Number(raw)) ? Number(raw) : raw)}/>
        );
    }
    const label = field.unit ? `${field.label} (${field.unit})` : field.label;
    return (
        <View className="px-4 py-3 gap-2">
            <View className="gap-0.5">
                <Text className="text-foreground text-sm font-medium">{label}</Text>
                {field.help ? <Text className="text-default-500 text-xs leading-4">{field.help}</Text> : null}
            </View>
            <View className="flex-row items-center gap-2">
                <View className="flex-1">
                    {field.kind === "number" ? (
                        <NumberInput value={value} onChange={onChange} readOnly={field.readOnly} label={field.label}/>
                    ) : (
                        <Input value={value == null ? "" : String(value)} editable={!field.readOnly} accessibilityLabel={field.label}
                               multiline={field.kind === "longtext"} secureTextEntry={field.kind === "password"}
                               autoCapitalize="none" autoCorrect={false} onChangeText={onChange}/>
                    )}
                </View>
                {field.action}
            </View>
        </View>
    );
}

/* Editor ─────────────────────────────────────────────────────────────────── */

/**
 * A full-screen editor, the phone's stand-in for the web's settings modals:
 * close on the left, the title, and its main action on the right.
 */
export function Editor({isOpen, title, subtitle, onClose, action, footer, children}: {
    isOpen: boolean; title: string; subtitle?: string; onClose: () => void; action?: ReactNode; footer?: ReactNode; children?: ReactNode;
}) {
    return (
        <Modal visible={isOpen} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
            <SafeAreaProvider>
                <SafeAreaView edges={["top", "bottom"]} className="flex-1 bg-background">
                    <View className="flex-row items-center gap-2 px-2 min-h-14 border-b border-divider">
                        <Button variant="light" pill icon="mdi:close" accessibilityLabel="Close" onPress={onClose}/>
                        <View className="flex-1">
                            <Text className="text-foreground text-lg font-semibold" numberOfLines={1}>{title}</Text>
                            {subtitle ? <Text className="text-default-500 text-xs" numberOfLines={1}>{subtitle}</Text> : null}
                        </View>
                        <View className="pr-2">{action}</View>
                    </View>
                    <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : "height"}>
                        <ScrollView contentContainerClassName="gap-5 pt-4 pb-16" keyboardShouldPersistTaps="handled">{children}</ScrollView>
                        {footer ? <View className="flex-row items-center gap-2 px-4 py-3 border-t border-divider">{footer}</View> : null}
                    </KeyboardAvoidingView>
                    {/* A modal is its own window on Android and covers the app's
                        Toaster, so a test result or a failed save would show nowhere. */}
                    <Toaster/>
                </SafeAreaView>
            </SafeAreaProvider>
        </Modal>
    );
}

/** A labelled text field inside an editor, padded like a group. */
export function EditorField({children}: { children: ReactNode }) {
    return <View className="px-4">{children}</View>;
}
