// What the Downloads screens share: the scrolling screen, a spinner, a tile
// of one figure, a single-choice sheet, the phone's version of the web's
// useUsenetAction (toast on failure, refresh the queue), and formatting.
import type {ReactNode} from "react";
import {ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {parseReleaseName} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon, Sheet, toast} from "@playarr/ui-native";
import {formatBytes} from "../../media";

export const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
export const formatSpeed = (bytes: number) => `${formatBytes(bytes)}/s`;
export const count = (n: number) => n.toLocaleString();

export function Screen({children, refreshing, onRefresh}: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
    return (
        <ScrollView contentContainerClassName="gap-5 pt-2 pb-12" keyboardShouldPersistTaps="handled"
                    refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary.DEFAULT}
                                                                colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/> : undefined}>
            {children}
        </ScrollView>
    );
}

export const Loading = () => <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;

/** One figure with its label, like the web's Stat tiles. */
export function Tile({label, value, icon, hint, accent}: { label: string; value: string; icon?: string; hint?: string; accent?: boolean }) {
    return (
        <View className="flex-1 min-w-[45%] bg-content1 rounded-large border border-divider px-4 py-3 gap-0.5">
            <View className="flex-row items-center gap-1.5">
                {icon ? <Icon icon={icon} size={14} color={colors.default[500]}/> : null}
                <Text className="text-default-500 text-xs" numberOfLines={1}>{label}</Text>
            </View>
            <Text className={`text-xl font-bold ${accent ? "text-primary" : "text-foreground"}`} numberOfLines={1}>{value}</Text>
            {hint ? <Text className="text-default-500 text-[11px]" numberOfLines={1}>{hint}</Text> : null}
        </View>
    );
}

export function Tiles({children}: { children: ReactNode }) {
    return <View className="flex-row flex-wrap gap-2 px-4">{children}</View>;
}

/** A notice across the screen, such as why nothing downloads. */
export function Notice({text, icon = "mdi:alert-outline", tone = "warning"}: { text: string; icon?: string; tone?: "warning" | "danger" }) {
    const color = tone === "danger" ? colors.danger.DEFAULT : colors.warning.DEFAULT;
    return (
        <View className={`mx-4 flex-row gap-2.5 rounded-large px-4 py-3 border ${tone === "danger" ? "bg-danger/10 border-danger/25" : "bg-warning/10 border-warning/25"}`}>
            <Icon icon={icon} size={18} color={color}/>
            <Text className="flex-1 text-foreground text-sm">{text}</Text>
        </View>
    );
}

export interface Option<K extends string = string> {
    key: K;
    label: string;
    detail?: string;
    icon?: string;
    danger?: boolean;
}

/** A sheet of choices, with a check by the current one; the phone's dropdown menu. */
export function OptionsSheet<K extends string>({isOpen, title, options, selected, onPick, onClose, children}: {
    isOpen: boolean; title: string; options: Option<K>[]; selected?: K | null; onPick: (key: K) => void; onClose: () => void; children?: ReactNode;
}) {
    const {height} = useWindowDimensions();
    return (
        <Sheet isOpen={isOpen} onClose={onClose} title={title}>
            <ScrollView style={{maxHeight: height * 0.6}} contentContainerClassName="gap-3">
                {children}
                <View className="bg-content2 rounded-large overflow-hidden">
                    {options.map((o, i) => (
                        <Pressable key={o.key} accessibilityRole="button" accessibilityLabel={o.label} accessibilityState={{selected: selected === o.key}}
                                   onPress={() => {
                                       onClose();
                                       onPick(o.key);
                                   }}
                                   className={`flex-row items-center gap-3 px-4 py-3 active:bg-default-200 ${i ? "border-t border-divider" : ""}`}>
                            {o.icon ? <Icon icon={o.icon} size={20} color={o.danger ? colors.danger.DEFAULT : colors.default[600]}/> : null}
                            <View className="flex-1">
                                <Text className="text-base" style={{color: o.danger ? colors.danger.DEFAULT : colors.foreground}}>{o.label}</Text>
                                {o.detail ? <Text className="text-default-500 text-xs">{o.detail}</Text> : null}
                            </View>
                            {selected === o.key ? <Icon icon="mdi:check" size={18} color={colors.primary.DEFAULT}/> : null}
                        </Pressable>
                    ))}
                </View>
            </ScrollView>
        </Sheet>
    );
}

/** A row that opens a choice: its label on the left, the current value and a chevron on the right. */
export function ChoiceRow({label, help, value, onPress, disabled}: { label: string; help?: string; value: string; onPress: () => void; disabled?: boolean }) {
    return (
        <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} disabled={disabled} onPress={onPress}
                   className="flex-row items-center gap-3 px-4 py-3 active:bg-content2" style={{opacity: disabled ? 0.4 : 1}}>
            <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-sm font-medium">{label}</Text>
                {help ? <Text className="text-default-500 text-xs">{help}</Text> : null}
            </View>
            <Text className="text-default-500 text-sm" numberOfLines={1}>{value}</Text>
            <Icon icon="mdi:chevron-right" size={18} color={colors.default[400]}/>
        </Pressable>
    );
}

/**
 * Run a downloader change, toast its failure and refresh the queue (and the
 * aggregated downloads list, which includes the downloader), as the web does.
 */
export function useUsenetAction<A>(fn: (arg: A) => Promise<unknown>, success?: (arg: A) => string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: (_d, arg) => {
            if (success) toast.success(success(arg));
        },
        onError: e => toast.error(errorText(e)),
        onSettled: () => {
            void qc.invalidateQueries({queryKey: ["usenet"]});
            void qc.invalidateQueries({queryKey: ["downloads"]});
        },
    });
}

/** "Mar 4, 14:05" (or "14:05" today) for Unix seconds. */
export function when(at: number): string {
    const d = new Date(at * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString(undefined, today ? {hour: "numeric", minute: "2-digit"} : {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
}

/* Status tones, as the web's TONE_STYLE (components/downloads/DownloadsModal.tsx) */

export type Tone = "active" | "paused" | "waiting" | "processing" | "done" | "failed";

export const TONE: Record<Tone, { icon: string; color: string }> = {
    active: {icon: "mdi:arrow-down-bold", color: colors.primary.DEFAULT},
    paused: {icon: "mdi:pause", color: "#fcd34d"},
    waiting: {icon: "mdi:clock-outline", color: colors.default[500]},
    processing: {icon: "mdi:cog-sync-outline", color: "#7dd3fc"},
    done: {icon: "mdi:check-bold", color: "#6ee7b7"},
    failed: {icon: "mdi:close-thick", color: "#fda4af"},
};

export function toneOf(status: string): Tone {
    const s = status.toLowerCase();
    if (/(fail|error|missing)/.test(s)) return "failed";
    if (/(complete|success|finished)/.test(s)) return "done";
    if (/pause|stopped/.test(s)) return "paused";
    if (/(extract|verif|repair|check|mov|unpack|post|script|rename)/.test(s)) return "processing";
    if (/(queue|stalled|wait|idle)/.test(s)) return "waiting";
    return "active";
}

/** The tone's icon on a tinted tile. */
export function ToneTile({tone, size = 40}: { tone: Tone; size?: number }) {
    const t = TONE[tone];
    return (
        <View className="items-center justify-center rounded-medium" style={{width: size, height: size, backgroundColor: `${t.color}26`}}>
            <Icon icon={t.icon} size={size / 2} color={t.color}/>
        </View>
    );
}

/** A release name read as title, episode or year, and quality, with the raw name under it. */
export function ReleaseTitle({name}: { name: string }) {
    const r = parseReleaseName(name);
    return (
        <View className="gap-0.5">
            <View className="flex-row items-center gap-2">
                <Text className="text-foreground text-sm font-bold shrink" numberOfLines={1}>{r.title}</Text>
                {r.episode || r.year ? <Text className="text-default-500 text-xs font-semibold">{r.episode ?? r.year}</Text> : null}
                {r.quality ? (
                    <View className="px-1.5 h-5 justify-center rounded-small bg-default-100">
                        <Text className="text-default-600 text-[10px] font-bold">{r.quality}</Text>
                    </View>
                ) : null}
            </View>
            <Text className="text-default-400 text-[11px]" numberOfLines={1}>{name}</Text>
        </View>
    );
}
