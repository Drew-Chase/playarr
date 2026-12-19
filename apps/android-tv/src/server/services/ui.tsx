// What the TV's service and client settings sections share on top of the
// hub's kit (src/server/kit): an editor for one item (a library, a provider,
// a news server…) in a wide panel at the right, with Cancel and Save at its
// foot and a question before unsaved edits are thrown away; a row for a
// settings field of any kind; a row with a checkbox; a test's answer; and a
// way for several save bars in one section to tell the hub about their
// edits together.
import {type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState} from "react";
import {Modal, Pressable, Text, useWindowDimensions, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Dialog, FocusLayer, Focusable, focusFill, Icon, Toaster} from "@playarr/ui-native";
import {type Field, sentence} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {RevealScroll} from "../../library/ui";
import {FocusGuide} from "../../tv";
import {HubSectionContext, useHubSection} from "../context";
import {ChoiceRow, NumberRow, type TextKind, TextRow, ToggleRow} from "../kit";

/* Dirty scopes ───────────────────────────────────────────────────────────── */

/** The scopes of each section that have unsaved edits, by the hub's setDirty. */
const dirtyScopes = new WeakMap<(dirty: boolean) => void, Set<string>>();

/**
 * Wrap each part of a section that has its own SaveBar: the hub then hears
 * "unsaved" while any of them has edits, not only the one that spoke last.
 */
export function DirtyScope({children}: { children: ReactNode }) {
    const hub = useHubSection();
    const id = useId();
    const parent = hub?.setDirty;
    const setDirty = useCallback((dirty: boolean) => {
        if (!parent) return;
        let scopes = dirtyScopes.get(parent);
        if (!scopes) dirtyScopes.set(parent, (scopes = new Set()));
        if (dirty) scopes.add(id);
        else scopes.delete(id);
        parent(scopes.size > 0);
    }, [parent, id]);
    const value = useMemo(() => (hub ? {...hub, setDirty} : null), [hub, setDirty]);
    return <HubSectionContext.Provider value={value}>{children}</HubSectionContext.Provider>;
}

/* Editor ─────────────────────────────────────────────────────────────────── */

/**
 * One item's editor, the TV's take on the phone's full-screen editors: a
 * wide panel at the right with its title, rows that scroll with focus, and
 * buttons at the foot (more actions such as Test or Delete at the left,
 * Cancel and Save at the right). Back or Cancel closes it; with unsaved
 * edits (`dirty`) it asks first, Keep editing focused. Mount it only while
 * open. First focus goes to the first row.
 */
export function Editor({title, subtitle, onClose, dirty, onSave, saveLabel = "Save", canSave = true, saving, problem, extra, children}: {
    title: string;
    subtitle?: string;
    onClose: () => void;
    /** Edits not saved yet: closing asks first. */
    dirty?: boolean;
    /** The main action; without it the editor only has Close. */
    onSave?: () => void;
    saveLabel?: string;
    canSave?: boolean;
    saving?: boolean;
    /** Why it can't be saved yet, shown at the foot. */
    problem?: string | null;
    /** Buttons at the foot's left: Test, Delete. */
    extra?: ReactNode;
    children?: ReactNode;
}) {
    const {width} = useWindowDimensions();
    const [asking, setAsking] = useState(false);
    const close = () => (dirty ? setAsking(true) : onClose());
    const panel = Math.max(520, Math.min(720, width * 0.62));
    // First focus on Cancel, never Save: one stray OK would write the unchanged form. The
    // form's guide sends focus coming up from the foot to its first row (or the last focused).
    const opening = useRef(true);
    useEffect(() => {
        opening.current = false;
    }, []);
    return (
        <Modal visible transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 flex-row justify-end">
                    <Pressable className="absolute inset-0 bg-black/60" onPress={close} accessibilityLabel="Close" focusable={false}/>
                    <View className="h-full bg-content1 border-l border-divider" accessibilityViewIsModal
                          style={{width: panel, paddingVertical: tv.safe.vertical, paddingLeft: 24, paddingRight: tv.safe.horizontal, gap: 14}}>
                        <View className="gap-1" style={{paddingHorizontal: 6}}>
                            <Text className="text-foreground font-bold" style={textStyle("h1")} numberOfLines={1}>{title}</Text>
                            {subtitle ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={2}>{subtitle}</Text> : null}
                        </View>
                        <FocusGuide autoFocus style={{flex: 1}}>
                            <RevealScroll gap={16}>{children}</RevealScroll>
                        </FocusGuide>
                        <View className="flex-row items-center gap-3">
                            {extra}
                            <View className="flex-1">
                                {problem ? <Text style={[textStyle("meta"), {color: colors.warning.DEFAULT, textAlign: "right"}]} numberOfLines={2}>{problem}</Text> : null}
                            </View>
                            <Button variant="flat" hasTVPreferredFocus={opening.current} onPress={close}>{onSave ? "Cancel" : "Close"}</Button>
                            {onSave ? (
                                // Not isLoading: a focused button that turns disabled drops focus
                                <Button color="primary" icon="mdi:content-save-outline" isDisabled={!canSave} onPress={() => !saving && onSave()}>
                                    {saving ? "Saving…" : saveLabel}
                                </Button>
                            ) : null}
                        </View>
                    </View>
                </View>
                <Dialog isOpen={asking} onClose={() => setAsking(false)} title="Discard your changes?"
                        message="What you changed here hasn't been saved."
                        actions={[
                            {label: "Keep editing", onPress: () => setAsking(false), focusFirst: true},
                            {label: "Discard", primary: true, danger: true, onPress: () => {
                                setAsking(false);
                                onClose();
                            }},
                        ]}/>
                {/* A Modal is its own window: the app's Toaster can't show over it, so a test's answer would go unseen */}
                <Toaster/>
            </FocusLayer>
        </Modal>
    );
}

/* Rows ───────────────────────────────────────────────────────────────────── */

/** The keyboard's symbols for a field, from its key: addresses, paths and secrets. */
export function textKindOf(key: string): TextKind {
    const k = key.toLowerCase();
    if (/email/.test(k)) return "email";
    if (/url|host|address|server/.test(k)) return "url";
    if (/path|folder|dir|script|file/.test(k)) return "path";
    if (/key|token|secret|password|hash/.test(k)) return "key";
    return "text";
}

/**
 * A settings field of any kind (from @playarr/app-native's Field): a switch,
 * a choice, a number or text. Text that is long or secret offers Edit on
 * your phone with the section's web page.
 */
export function FieldRow({field, value, onChange}: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
    const disabled = field.readOnly;
    if (field.kind === "bool") {
        return <ToggleRow label={field.label} detail={field.help} value={!!value} onChange={onChange} disabled={disabled}/>;
    }
    if (field.kind === "select") {
        return (
            <ChoiceRow label={field.label} detail={field.help} disabled={disabled} value={value == null ? "" : String(value)}
                       options={(field.options ?? []).map(o => ({value: o.value, label: sentence(o.label)}))}
                       onChange={raw => onChange(typeof value === "number" && raw.trim() !== "" && !isNaN(Number(raw)) ? Number(raw) : raw)}/>
        );
    }
    if (field.kind === "number") {
        const n = value == null || value === "" ? null : Number(value);
        return <NumberRow label={field.label} detail={field.help} unit={field.unit} value={Number.isFinite(n) ? n : null} optional={n == null}
                          disabled={disabled} onChange={onChange}/>;
    }
    const kind = field.kind === "password" ? "key" : textKindOf(field.key);
    const long = field.kind === "longtext" || field.kind === "password";
    return (
        <TextRow label={field.unit ? `${field.label} (${field.unit})` : field.label} detail={field.help} kind={kind}
                 secret={field.kind === "password"} value={value == null ? "" : String(value)} onChange={onChange} disabled={disabled}
                 webPath={long ? "section" : undefined} raw={field.kind === "longtext"}/>
    );
}

/** A row with a checkbox at the left; OK ticks it. `partly` for a group with some of its items ticked. */
export function CheckRow({label, detail, on, partly, indent, onPress, disabled}: {
    label: string;
    detail?: string;
    on: boolean;
    partly?: boolean;
    indent?: boolean;
    onPress: () => void;
    disabled?: boolean;
}) {
    const icon = partly ? "mdi:minus-box" : on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline";
    return (
        <Focusable onPress={onPress} disabled={disabled} scale={1} rounded={radius.medium} look="fill" accessibilityRole="checkbox"
                   accessibilityState={{checked: partly ? "mixed" : on, disabled}} accessibilityLabel={label} style={{opacity: disabled ? 0.45 : 1}}>
            {({focused}) => (
                <View className="flex-row items-center gap-3 pr-3 rounded-medium"
                      style={{minHeight: 48, paddingVertical: 6, paddingLeft: indent ? 40 : 12}}>
                    <Icon icon={icon} size={22} color={focused ? focusFill.ink : on || partly ? colors.primary.DEFAULT : colors.default[400]}/>
                    <View className="flex-1">
                        <Text style={[textStyle("body"), {color: focused ? focusFill.ink : colors.default[800]}]} numberOfLines={2}>{label}</Text>
                        {detail ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={2}>{detail}</Text> : null}
                    </View>
                </View>
            )}
        </Focusable>
    );
}

/** A test's answer under its button: a tick or a cross and what came back. */
export function TestResult({result}: { result: { success: boolean; message: string } | null | undefined }) {
    if (!result) return null;
    const color = result.success ? colors.success.DEFAULT : colors.danger.DEFAULT;
    return (
        <View className="flex-row items-start gap-2 px-3 py-2">
            <Icon icon={result.success ? "mdi:check-circle" : "mdi:close-circle"} size={20} color={color}/>
            <Text style={[textStyle("meta"), {color, flex: 1}]}>{result.message}</Text>
        </View>
    );
}

/** Text that can't be focused, inside a group: a value to copy by hand, in a fixed-width face. */
export function Copyable({label, value}: { label: string; value: string }) {
    return (
        <View className="gap-0.5 px-3 py-2">
            <Text className="text-default-500" style={textStyle("meta")}>{label}</Text>
            <Text className="text-foreground" style={[textStyle("body"), {fontFamily: "monospace"}]} selectable>{value}</Text>
        </View>
    );
}
