// Pieces the phone's Sonarr and Radarr screens share: which arrs are set up and
// a TV / Movies switch, posters, checkboxes, choice fields that open in place
// (so they work inside sheets too), switch rows, a scrolling sheet and the bar
// that floats over a list while things are selected.
import {type ReactNode, useEffect, useState} from "react";
import {ActivityIndicator, Image, Pressable, ScrollView, Switch, Text, TextInput, useWindowDimensions, View} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {type ArrService, useServiceUrls} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon, Input, Sheet, Tabs} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {useCan} from "@playarr/app-native";

export type Source = "all" | ArrService;

export const Loading = () => <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;

export const episodeCode = (season?: number, episode?: number) =>
    `S${String(season ?? 0).padStart(2, "0")}E${String(episode ?? 0).padStart(2, "0")}`;

export function when(iso?: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});
}

export function day(iso?: string | null): string | undefined {
    if (!iso) return undefined;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? undefined : d.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

/** Which arrs are connected, as the web's Activity page works it out. */
export function useArrSources() {
    const {data: urls, isLoading} = useServiceUrls();
    const sources = [urls?.sonarr_url && "sonarr", urls?.radarr_url && "radarr"].filter(Boolean) as ArrService[];
    return {sources, isLoading, urls: {sonarr: urls?.sonarr_url || undefined, radarr: urls?.radarr_url || undefined} as Partial<Record<ArrService, string>>};
}

/** Shown when neither Sonarr nor Radarr is connected. */
export function NoArr() {
    const can = useCan();
    return <Empty icon={<Icon icon="mdi:connection" size={40} color={colors.default[400]}/>} title="Sonarr and Radarr aren't set up"
                  text={can("settings.manage") ? "Add them under Settings to see their downloads here." : "The server owner hasn't connected Sonarr or Radarr yet."}/>;
}

/**
 * The connected arrs and a TV / Movies switch (with All when `all`), shown
 * only when there is a choice. Renders the content for the chosen one.
 */
export function BySource({all, children}: { all?: boolean; children: (source: Source, sources: ArrService[]) => ReactNode }) {
    const {sources, isLoading} = useArrSources();
    const [picked, setPicked] = useState<Source | null>(null);
    if (isLoading) return <Loading/>;
    if (!sources.length) return <NoArr/>;
    const source: Source = picked && (picked === "all" ? all && sources.length > 1 : sources.includes(picked)) ? picked
        : all && sources.length > 1 ? "all" : sources[0];
    const tabs = [
        ...(all && sources.length > 1 ? [{key: "all", title: "All"}] : []),
        ...(sources.includes("sonarr") ? [{key: "sonarr", title: "TV"}] : []),
        ...(sources.includes("radarr") ? [{key: "radarr", title: "Movies"}] : []),
    ];
    return (
        <View className="flex-1">
            {tabs.length > 1 ? <View className="px-3 pt-1 pb-2"><Tabs tabs={tabs} selected={source} onChange={k => setPicked(k as Source)}/></View> : null}
            {children(source, sources)}
        </View>
    );
}

/** An arr's poster (a remote URL, no sign-in needed), or a placeholder. */
export function Poster({uri, width = 40}: { uri?: string; width?: number }) {
    return (
        <View className="rounded-small overflow-hidden bg-content2 items-center justify-center" style={{width, aspectRatio: 2 / 3}}>
            {uri ? <Image source={{uri}} style={{width: "100%", height: "100%"}}/> : <Icon icon="mdi:filmstrip" size={16} color={colors.default[400]}/>}
        </View>
    );
}

export function Check({on, partial, onPress, label, disabled}: { on: boolean; partial?: boolean; onPress: () => void; label: string; disabled?: boolean }) {
    return (
        <Pressable onPress={onPress} disabled={disabled} hitSlop={8} accessibilityRole="checkbox" accessibilityLabel={label}
                   accessibilityState={{checked: partial && !on ? "mixed" : on, disabled}} style={{opacity: disabled ? 0.35 : 1}}>
            <Icon icon={on ? "mdi:checkbox-marked" : partial ? "mdi:minus-box" : "mdi:checkbox-blank-outline"} size={24}
                  color={on || partial ? colors.primary.DEFAULT : colors.default[400]}/>
        </Pressable>
    );
}

/** A label and a switch, with a line under the label. */
export function Toggle({title, detail, value, onChange, danger, disabled}: {
    title: string; detail?: string; value: boolean; onChange: (v: boolean) => void; danger?: boolean; disabled?: boolean;
}) {
    return (
        <View className="flex-row items-center gap-3 py-1.5">
            <View className="flex-1">
                <Text className="text-foreground text-sm">{title}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
            <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={title}
                    trackColor={{true: danger ? colors.danger.DEFAULT : colors.primary.DEFAULT}}/>
        </View>
    );
}

export type Choice = { key: string; label: string; detail?: string };

/**
 * A choice field like HeroUI's Select: shows the chosen value and opens its
 * options in place. `multiple` keeps it open and ticks several; `searchable`
 * adds a filter for long lists.
 */
export function Choose({label, choices, value, onChange, placeholder = "Choose", searchable, disabled}: {
    label: string; choices: Choice[]; value: string; onChange: (v: string) => void; placeholder?: string; searchable?: boolean; disabled?: boolean;
}) {
    return <ChoiceField label={label} choices={choices} values={value ? [value] : []} placeholder={placeholder} searchable={searchable} disabled={disabled}
                        onPick={(k, close) => {
                            onChange(k);
                            close();
                        }}/>;
}

export function ChooseMany({label, choices, values, onChange, placeholder = "None", searchable, disabled}: {
    label: string; choices: Choice[]; values: string[]; onChange: (v: string[]) => void; placeholder?: string; searchable?: boolean; disabled?: boolean;
}) {
    return <ChoiceField label={label} choices={choices} values={values} placeholder={placeholder} searchable={searchable} disabled={disabled}
                        onPick={k => onChange(values.includes(k) ? values.filter(v => v !== k) : [...values, k])} multiple/>;
}

function ChoiceField({label, choices, values, onPick, placeholder, searchable, multiple, disabled}: {
    label: string; choices: Choice[]; values: string[]; onPick: (key: string, close: () => void) => void; placeholder: string;
    searchable?: boolean; multiple?: boolean; disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [term, setTerm] = useState("");
    const matching = choices.filter(c => c.key === "" || !term.trim() || c.label.toLowerCase().includes(term.trim().toLowerCase()));
    // Long searchable lists show the first 60 and say a search finds the rest; short ones show everything
    const shown = searchable ? matching.slice(0, 60) : matching;
    const hidden = matching.length - shown.length;
    const summary = values.map(v => choices.find(c => c.key === v)?.label).filter(Boolean).join(", ")
        || choices.find(c => c.key === "" && values.length === 0)?.label || placeholder;
    return (
        <View className="gap-1.5">
            <Text className="text-default-600 text-xs font-medium">{label}</Text>
            <Pressable onPress={() => setOpen(o => !o)} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label}: ${summary}`}
                       accessibilityState={{expanded: open, disabled}}
                       className="flex-row items-center gap-2 bg-default-100 rounded-medium px-3 h-11" style={{opacity: disabled ? 0.4 : 1}}>
                <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>{summary}</Text>
                <Icon icon={open ? "mdi:chevron-up" : "mdi:chevron-down"} size={20} color={colors.default[500]}/>
            </Pressable>
            {open ? (
                <View className="rounded-medium border border-divider overflow-hidden">
                    {searchable ? <View className="p-2"><Input placeholder={`Search ${label.toLowerCase()}`} value={term} onChangeText={setTerm} autoCorrect={false}/></View> : null}
                    <ScrollView style={{maxHeight: 260}} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                        {shown.map(c => {
                            const on = c.key === "" ? values.length === 0 : values.includes(c.key);
                            return (
                                <Pressable key={c.key} onPress={() => onPick(c.key, () => setOpen(false))} accessibilityRole={multiple ? "checkbox" : "radio"}
                                           accessibilityState={{checked: on}} className="flex-row items-center gap-3 px-3 py-2.5 active:bg-content2">
                                    <View className="flex-1">
                                        <Text className={`text-sm ${on ? "text-primary font-medium" : "text-foreground"}`} numberOfLines={2}>{c.label}</Text>
                                        {c.detail ? <Text className="text-default-500 text-xs" numberOfLines={2}>{c.detail}</Text> : null}
                                    </View>
                                    {on ? <Icon icon="mdi:check" size={18} color={colors.primary.DEFAULT}/> : null}
                                </Pressable>
                            );
                        })}
                        {shown.length === 0 ? <Text className="text-default-500 text-sm p-3">Nothing matches.</Text> : null}
                        {hidden > 0 ? <Text className="text-default-500 text-xs p-3">{hidden} more. Search to find them.</Text> : null}
                    </ScrollView>
                    {multiple ? (
                        <Pressable onPress={() => setOpen(false)} className="items-center py-2.5 border-t border-divider active:bg-content2" accessibilityRole="button">
                            <Text className="text-primary text-sm font-semibold">Done</Text>
                        </Pressable>
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

/** A Sheet whose body scrolls, for forms and lists taller than a phone. */
export function ScrollSheet({title, onClose, children, actions}: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
    const {height} = useWindowDimensions();
    return (
        <Sheet isOpen onClose={onClose} title={title} actions={actions}>
            <ScrollView style={{maxHeight: height * 0.62}} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-3 pb-1">
                {children}
            </ScrollView>
        </Sheet>
    );
}

/** A tappable row in an action sheet. */
export function Action({icon, title, detail, onPress, danger, disabled}: {
    icon: string; title: string; detail?: string; onPress: () => void; danger?: boolean; disabled?: boolean;
}) {
    const ink = danger ? colors.danger.DEFAULT : colors.foreground;
    return (
        <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={title}
                   className="flex-row items-center gap-3 py-3 px-1 rounded-medium active:bg-content2" style={{opacity: disabled ? 0.4 : 1}}>
            <Icon icon={icon} size={22} color={danger ? colors.danger.DEFAULT : colors.default[500]}/>
            <View className="flex-1">
                <Text className="text-base" style={{color: ink}}>{title}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
        </Pressable>
    );
}

/** The bar that floats at the bottom of a list while something is selected. */
export function SelectionBar({count, label, children}: { count: number; label?: string; children: ReactNode }) {
    const insets = useSafeAreaInsets();
    if (!count) return null;
    return (
        <View className="absolute inset-x-0 items-center px-4" style={{bottom: insets.bottom + 12}} pointerEvents="box-none">
            <View className="flex-row flex-wrap items-center gap-2 rounded-large bg-content2 border border-divider pl-4 pr-2 py-2"
                  style={{elevation: 8, shadowColor: "#000", shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: {width: 0, height: 4}}}
                  accessibilityRole="toolbar">
                <Text className="text-foreground text-sm font-medium mr-1">{label ?? `${count} selected`}</Text>
                {children}
            </View>
        </View>
    );
}

/** A value that settles a moment after the last change (for searches as you type). */
export function useDebounced<T>(value: T, ms = 400): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setSettled(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return settled;
}

/** Previous and next page buttons with "Page 2 of 5". */
export function Pager({page, pages, onChange}: { page: number; pages: number; onChange: (p: number) => void }) {
    if (pages <= 1) return null;
    return (
        <View className="flex-row items-center justify-center gap-4 py-3">
            <Pressable onPress={() => onChange(page - 1)} disabled={page <= 1} hitSlop={8} accessibilityLabel="Previous page" style={{opacity: page <= 1 ? 0.3 : 1}}>
                <Icon icon="mdi:chevron-left" size={28} color={colors.foreground}/>
            </Pressable>
            <Text className="text-default-500 text-sm">Page {page} of {pages}</Text>
            <Pressable onPress={() => onChange(page + 1)} disabled={page >= pages} hitSlop={8} accessibilityLabel="Next page" style={{opacity: page >= pages ? 0.3 : 1}}>
                <Icon icon="mdi:chevron-right" size={28} color={colors.foreground}/>
            </Pressable>
        </View>
    );
}

/** A search field over a list, with a clear button. */
export function SearchField({value, onChange, placeholder}: { value: string; onChange: (v: string) => void; placeholder: string }) {
    return (
        <View className="flex-row items-center gap-2 bg-default-100 rounded-medium px-3 h-11">
            <Icon icon="mdi:magnify" size={18} color={colors.default[500]}/>
            <TextInput placeholder={placeholder} value={value} onChangeText={onChange} autoCorrect={false} accessibilityLabel={placeholder}
                       placeholderTextColor={colors.default[400]} selectionColor={colors.primary.DEFAULT} className="flex-1 text-foreground text-sm h-11"/>
            {value ? (
                <Pressable onPress={() => onChange("")} hitSlop={8} accessibilityLabel="Clear search">
                    <Icon icon="mdi:close-circle" size={18} color={colors.default[500]}/>
                </Pressable>
            ) : null}
        </View>
    );
}
