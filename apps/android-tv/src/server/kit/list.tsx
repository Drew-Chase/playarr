// Tables on the TV: each line is one focusable ListRow (title, a line of
// facts, a status chip, a progress bar), and OK opens a DetailsPanel at the
// right with every column as a Fact and what can be done as action rows.
// Not the browse screens' ListRow in src/ui (an episode with its still).
import {type ReactNode, type Ref, useEffect, useRef} from "react";
import {Text, View} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable, type FocusableHandle, focusFill, Icon, SidePanel, useOnFill} from "@playarr/ui-native";
import {textStyle} from "../../Page";

export type Tone = "default" | "primary" | "success" | "warning" | "danger";

const TONE: Record<Tone, string> = {
    default: colors.default[500],
    primary: colors.primary.DEFAULT,
    success: colors.success.DEFAULT,
    warning: colors.warning.DEFAULT,
    danger: colors.danger.DEFAULT,
};

/** A small coloured label, such as "Downloading" or "This TV". */
export function StatusChip({label, tone = "default", onFill}: {
    label: string;
    tone?: Tone;
    /** Drawn on a focused row's light fill: dark text, so the tone's light colors stay readable. Found by itself inside a Focusable look="fill" (a settings Row's `right`). */
    onFill?: boolean;
}) {
    const insideFill = useOnFill();
    const color = (onFill ?? insideFill) ? focusFill.ink : TONE[tone];
    return (
        <View className="rounded-full px-2.5 py-0.5" style={{backgroundColor: `${color}26`}}>
            <Text style={[textStyle("meta"), {color, fontWeight: "600"}]} numberOfLines={1}>{label}</Text>
        </View>
    );
}

/** A line of a table: icon, title, facts joined by dots, a status and a progress bar; OK usually opens a DetailsPanel. */
export function ListRow({title, subtitle, meta, icon, iconColor, status, progress, right, onPress, onLongPress, onFocus, ref, chevron}: {
    title: string;
    /** A line under the title. */
    subtitle?: string;
    /** Short facts under it, joined with dots ("1.2 GB", "2 h ago"). */
    meta?: (string | null | undefined | false)[];
    icon?: string;
    iconColor?: string;
    status?: { label: string; tone?: Tone };
    /** 0–1: a bar under the row. */
    progress?: number;
    /** More at the right, before the chevron. */
    right?: ReactNode;
    onPress?: () => void;
    onLongPress?: () => void;
    onFocus?: () => void;
    ref?: Ref<FocusableHandle>;
    /** On by default when the row opens something. */
    chevron?: boolean;
}) {
    const facts = (meta ?? []).filter((m): m is string => !!m);
    return (
        <Focusable ref={ref} onPress={onPress} onLongPress={onLongPress} onFocus={onFocus} scale={1} rounded={radius.medium} look="fill"
                   accessibilityRole="button" accessibilityLabel={[title, status?.label].filter(Boolean).join(", ")}>
            {({focused}) => (
                <View className="px-3 rounded-medium gap-1.5" style={{paddingVertical: 10}}>
                    <View className="flex-row items-center gap-3">
                        {icon ? <Icon icon={icon} size={24} color={focused ? focusFill.ink : iconColor ?? colors.default[500]}/> : null}
                        <View className="flex-1 gap-0.5">
                            <Text style={[textStyle("body"), {color: focused ? focusFill.ink : colors.default[800]}]} numberOfLines={1}>{title}</Text>
                            {subtitle ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{subtitle}</Text> : null}
                            {facts.length ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{facts.join("  ·  ")}</Text> : null}
                        </View>
                        {status ? <StatusChip label={status.label} tone={status.tone} onFill={focused}/> : null}
                        {right}
                        {chevron ?? !!onPress ? <Icon icon="mdi:chevron-right" size={22} color={focused ? focusFill.ink : colors.default[400]}/> : null}
                    </View>
                    {progress !== undefined ? (
                        <View className="h-1 rounded-full bg-default-200 overflow-hidden">
                            <View className="h-full rounded-full bg-primary" style={{width: `${Math.max(0, Math.min(100, progress * 100))}%`}}/>
                        </View>
                    ) : null}
                </View>
            )}
        </Focusable>
    );
}

/** A label and its value, one line of a DetailsPanel. */
export function Fact({label, value}: { label: string; value: ReactNode }) {
    return (
        <View className="flex-row gap-3 px-1 py-1.5 border-b border-divider">
            <Text className="text-default-500" style={[textStyle("meta"), {width: 120}]}>{label}</Text>
            {typeof value === "string" || typeof value === "number"
                ? <Text className="flex-1 text-foreground" style={textStyle("meta")} selectable>{value}</Text>
                : <View className="flex-1">{value}</View>}
        </View>
    );
}

/** Something a DetailsPanel can do: drawn as a row; the first one has focus as the panel opens. */
export interface PanelAction {
    label: string;
    icon?: string;
    detail?: string;
    onPress: () => void;
    danger?: boolean;
    disabled?: boolean;
}

/**
 * OK on an action this soon after the panel opened is the second press of a
 * quick double OK on the line (the first opened the panel, and its first
 * action has focus): ignored, so nothing runs that wasn't seen.
 */
const SETTLE_MS = 450;

function ActionRow({action, first, openedAt}: { action: PanelAction; first: boolean; openedAt: { current: number } }) {
    const ink = action.danger ? colors.danger.DEFAULT : colors.foreground;
    return (
        <Focusable onPress={() => {
            if (Date.now() - openedAt.current < SETTLE_MS) return;
            action.onPress();
        }} disabled={action.disabled} scale={1} rounded={radius.medium} look="fill" hasTVPreferredFocus={first}
                   accessibilityRole="button" accessibilityLabel={action.label} style={{opacity: action.disabled ? 0.45 : 1}}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="flex-row items-center gap-3 px-3 rounded-medium"
                      style={{minHeight: 48, paddingVertical: 8, backgroundColor: focused ? "transparent" : colors.content1}}>
                    {action.icon ? <Icon icon={action.icon} size={22} color={action.danger ? ink : focused ? focusFill.ink : colors.default[500]}/> : null}
                    <View className="flex-1">
                        <Text style={[textStyle("body"), {color: focused && !action.danger ? focusFill.ink : ink}]}>{action.label}</Text>
                        {action.detail ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]}>{action.detail}</Text> : null}
                    </View>
                </View>
            )}
        </Focusable>
    );
}

/**
 * The details of one line, in a SidePanel: Facts (or anything) on top, the
 * actions as rows under them, focused first (OK on one right as the panel
 * opens is ignored). Back closes it.
 */
export function DetailsPanel({isOpen, onClose, title, facts, actions, children}: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    facts?: { label: string; value: ReactNode }[];
    actions?: PanelAction[];
    children?: ReactNode;
}) {
    const firstEnabled = actions?.findIndex(a => !a.disabled) ?? -1;
    const openedAt = useRef(0);
    useEffect(() => {
        if (isOpen) openedAt.current = Date.now();
    }, [isOpen]);
    return (
        <SidePanel isOpen={isOpen} onClose={onClose} title={title}>
            {facts?.length ? <View>{facts.map(f => <Fact key={f.label} label={f.label} value={f.value}/>)}</View> : null}
            {children}
            {actions?.length ? (
                <View style={{gap: 6, paddingTop: 8}}>
                    {actions.map((a, i) => <ActionRow key={a.label} action={a} first={i === firstEnabled} openedAt={openedAt}/>)}
                </View>
            ) : null}
        </SidePanel>
    );
}
