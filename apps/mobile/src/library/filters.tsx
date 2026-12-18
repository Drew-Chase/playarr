// Filters, the phone's versions of the web's LibraryFilters and RuleRow: every
// field and operator of the filter catalog Plex reports for a library, a value
// control that fits each field, the filters in use as chips, and the sheet
// that edits them all at once with a count of what they match. The rule editor
// is shared with the smart list sheet.
import {type ReactNode, useEffect, useMemo, useState} from "react";
import {ActivityIndicator, FlatList, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useQuery} from "@tanstack/react-query";
import {browseApi, type FilterCatalog, type FilterField, type LibraryView, smartApi, type SmartItemType, type SmartRule} from "@playarr/core";
import {ScrollView as SideScroll} from "react-native-gesture-handler";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, Tabs} from "@playarr/ui-native";

/**
 * The scrolling body of a sheet. A list of choices (`picking`) scrolls on its
 * own, and a virtualized list can't sit inside a ScrollView, so it gets a plain View.
 */
export function SheetBody({picking, max, children}: { picking: boolean; max: number; children: ReactNode }) {
    return picking ? <View className="gap-4">{children}</View> : (
        <ScrollView style={{maxHeight: max}} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4">{children}</ScrollView>
    );
}

/** Tags and Plex's own choice types (resolution, languages) have a list of values. */
export const hasValues = (type: string) => !["string", "integer", "date", "boolean"].includes(type);

/** Plex's operators read as words when the field is a date. */
export const DATE_OPS: Record<string, string> = {"<<=": "is before", ">>=": "is after", "=": "is", "!=": "is not"};

const FALLBACK_OPS = [{key: "=", title: "is"}, {key: "!=", title: "is not"}];

export function useFilterCatalog(sectionId: string, itemType: SmartItemType, enabled = true) {
    return useQuery({
        queryKey: ["plex", "filter-catalog", sectionId, itemType],
        queryFn: () => smartApi.catalog(sectionId, itemType),
        enabled: enabled && !!sectionId,
        staleTime: 300_000,
    });
}

/** The values a library has for a tag field; pass an empty field to skip. */
export function useFilterValues(sectionId: string, itemType: SmartItemType, field: string) {
    return useQuery({
        queryKey: ["plex", "filter-values", sectionId, itemType, field],
        queryFn: () => smartApi.values(sectionId, itemType, field),
        enabled: !!field && !!sectionId,
        retry: false,
        staleTime: 300_000,
    });
}

/** Waits until `value` stops changing for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
    const [out, setOut] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setOut(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return out;
}

/** A new rule on the first field (genre when there is one). */
export function blankRule(catalog: FilterCatalog | undefined, preferGenre = false): SmartRule {
    const first = (preferGenre ? catalog?.fields.find(f => /(^|\.)genre$/.test(f.key)) : undefined) ?? catalog?.fields[0];
    return {field: first?.key ?? "", op: (catalog?.operators[first?.type ?? ""] ?? FALLBACK_OPS)[0].key, value: ""};
}

const opsFor = (catalog: FilterCatalog | undefined, type: string) => catalog?.operators[type] ?? FALLBACK_OPS;
const opTitle = (type: string, o: { key: string; title: string }) => (type === "date" ? DATE_OPS[o.key] : undefined) ?? o.title;

/** A rule in words: "Genre is Comedy", "Not watched". */
export function useRuleLabel(rule: SmartRule, catalog: FilterCatalog | undefined, sectionId: string, itemType: SmartItemType) {
    const field = catalog?.fields.find(f => f.key === rule.field);
    const type = field?.type ?? "";
    const {data: values} = useFilterValues(sectionId, itemType, field && hasValues(type) ? rule.field : "");
    const name = field?.title ?? rule.field;
    if (type === "boolean") return (rule.op === "=") === (rule.value === "1") ? name : `Not ${name.toLowerCase()}`;
    const op = (type === "date" ? DATE_OPS[rule.op] : undefined) ?? catalog?.operators[type]?.find(o => o.key === rule.op)?.title ?? rule.op;
    let value = rule.value;
    // Plex hands out some values escaped, studios even twice
    try {
        value = decodeURIComponent(decodeURIComponent(value));
    } catch { /* show it as it is */ }
    value = values?.find(v => v.value === rule.value)?.title ?? value;
    return `${name} ${op} ${value}`;
}

/* The filters in use ─────────────────────────────────────────────────────── */

function RuleChip({rule, catalog, sectionId, itemType, onOpen, onRemove}: {
    rule: SmartRule; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType; onOpen: () => void; onRemove: () => void;
}) {
    const label = useRuleLabel(rule, catalog, sectionId, itemType);
    return (
        <View className="flex-row items-center h-8 rounded-full bg-primary/15 border border-primary/30">
            <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Edit filters, ${label}`} className="pl-3 pr-1 h-full justify-center">
                <Text className="text-foreground text-xs font-medium" numberOfLines={1} style={{maxWidth: 220}}>{label}</Text>
            </Pressable>
            <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove ${label}`} hitSlop={6}
                       className="w-7 h-full items-center justify-center">
                <Icon icon="mdi:close" size={14} color={colors.default[500]}/>
            </Pressable>
        </View>
    );
}

/** The filters in use as chips, each removable, and Clear. */
export function ActiveFilters({view, catalog, sectionId, onChange, onOpen}: {
    view: LibraryView; catalog?: FilterCatalog; sectionId: string; onChange: (v: Partial<LibraryView>) => void; onOpen: () => void;
}) {
    if (!view.rules.length) return null;
    return (
        <SideScroll horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8, paddingHorizontal: 12, alignItems: "center"}}>
            {view.matchAny && view.rules.length > 1 ? <Text className="text-default-500 text-xs">Any of</Text> : null}
            {view.rules.map((r, i) => (
                <RuleChip key={`${i}-${r.field}${r.op}${r.value}`} rule={r} catalog={catalog} sectionId={sectionId} itemType={view.itemType}
                          onOpen={onOpen} onRemove={() => onChange({rules: view.rules.filter((_, j) => j !== i)})}/>
            ))}
            <Button size="sm" variant="light" pill onPress={() => onChange({rules: [], matchAny: false})}>Clear</Button>
        </SideScroll>
    );
}

/* The rule editor ────────────────────────────────────────────────────────── */

/** Which list a rule's field, operator or value is being chosen from. */
export interface Picking {
    index: number;
    what: "field" | "op" | "value";
}

/** A control that opens a list, shaped like a select. */
function Select({label, value, placeholder, onPress, grow}: { label: string; value?: string; placeholder?: string; onPress: () => void; grow?: boolean }) {
    return (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value || placeholder || "not set"}`}
                   className={`h-10 flex-row items-center gap-1 px-3 rounded-medium bg-default-100 active:bg-default-200 ${grow ? "flex-1" : ""}`}>
            <Text className={`${grow ? "flex-1" : ""} text-sm ${value ? "text-foreground" : "text-default-400"}`} numberOfLines={1}>{value || placeholder}</Text>
            <Icon icon="mdi:chevron-down" size={16} color={colors.default[500]}/>
        </Pressable>
    );
}

function ValueTitle({rule, sectionId, itemType}: { rule: SmartRule; sectionId: string; itemType: SmartItemType }) {
    const {data} = useFilterValues(sectionId, itemType, rule.field);
    return <>{data?.find(v => v.value === rule.value)?.title ?? rule.value}</>;
}

/** One rule: field, operator and a value control that fits the field. */
function RuleCard({rule, fields, catalog, sectionId, itemType, onChange, onRemove, onPick}: {
    rule: SmartRule; fields: FilterField[]; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType;
    onChange: (r: SmartRule) => void; onRemove: () => void; onPick: (what: Picking["what"]) => void;
}) {
    const field = fields.find(f => f.key === rule.field);
    const type = field?.type ?? "string";
    const op = opsFor(catalog, type).find(o => o.key === rule.op);
    const listed = hasValues(type);
    const {data: values, isLoading} = useFilterValues(sectionId, itemType, listed ? rule.field : "");
    return (
        <View className="gap-2 p-3 rounded-large bg-content2/60 border border-divider">
            <View className="flex-row gap-2 items-center">
                <Select label="Field" value={field?.title ?? rule.field} placeholder="Field" grow onPress={() => onPick("field")}/>
                <Select label="Operator" value={op ? opTitle(type, op) : rule.op} onPress={() => onPick("op")}/>
                <Button variant="light" pill icon="mdi:trash-can-outline" accessibilityLabel="Remove filter" onPress={onRemove}/>
            </View>
            {listed && (isLoading || values?.length) ? (
                <Pressable onPress={() => onPick("value")} accessibilityRole="button" accessibilityLabel="Value"
                           className="h-10 flex-row items-center gap-1 px-3 rounded-medium bg-default-100 active:bg-default-200">
                    <Text className={`flex-1 text-sm ${rule.value ? "text-foreground" : "text-default-400"}`} numberOfLines={1}>
                        {rule.value ? <ValueTitle rule={rule} sectionId={sectionId} itemType={itemType}/> : isLoading ? "Loading…" : "Choose…"}
                    </Text>
                    <Icon icon="mdi:chevron-down" size={16} color={colors.default[500]}/>
                </Pressable>
            ) : type === "boolean" ? (
                <Tabs tabs={[{key: "1", title: "Yes"}, {key: "0", title: "No"}]} selected={rule.value} onChange={v => onChange({...rule, value: v})}/>
            ) : (
                <Input value={rule.value} onChangeText={v => onChange({...rule, value: v})} autoCapitalize="none" autoCorrect={false}
                       keyboardType={type === "integer" ? "number-pad" : "default"}
                       placeholder={type === "date" ? "2020-01-31, or -30d for the last 30 days" : type === "integer" ? "Number" : "Text"}/>
            )}
        </View>
    );
}

/** The list a field, an operator or a value is chosen from, searchable when long. */
function RulePicker({picking, rules, catalog, sectionId, itemType, onChange, onClose}: {
    picking: Picking; rules: SmartRule[]; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType;
    onChange: (r: SmartRule) => void; onClose: () => void;
}) {
    const {height} = useWindowDimensions();
    const [search, setSearch] = useState("");
    const rule = rules[picking.index];
    const field = catalog?.fields.find(f => f.key === rule?.field);
    const type = field?.type ?? "string";
    const {data: values, isLoading} = useFilterValues(sectionId, itemType, picking.what === "value" ? rule?.field ?? "" : "");
    const options: { key: string; title: string }[] = useMemo(() => {
        if (picking.what === "field") return (catalog?.fields ?? []).map(f => ({key: f.key, title: f.title}));
        if (picking.what === "op") return opsFor(catalog, type).map(o => ({key: o.key, title: opTitle(type, o)}));
        return (values ?? []).map(v => ({key: v.value, title: v.title}));
    }, [picking.what, catalog, type, values]);
    if (!rule) return null;
    const q = search.trim().toLowerCase();
    const shown = (q ? options.filter(o => o.title.toLowerCase().includes(q)) : options).slice(0, 500);
    const selected = picking.what === "field" ? rule.field : picking.what === "op" ? rule.op : rule.value;
    const choose = (key: string) => {
        if (picking.what === "field") {
            const next = catalog?.fields.find(f => f.key === key);
            onChange({field: key, op: opsFor(catalog, next?.type ?? "")[0].key, value: ""});
        } else if (picking.what === "op") onChange({...rule, op: key});
        else onChange({...rule, value: key});
        onClose();
    };
    const title = picking.what === "field" ? "Field" : picking.what === "op" ? field?.title ?? "Operator" : field?.title ?? "Value";
    return (
        <View className="gap-3">
            <View className="flex-row items-center gap-2">
                <Button variant="light" pill icon="mdi:arrow-left" accessibilityLabel="Back" onPress={onClose}/>
                <Text className="text-foreground text-base font-semibold flex-1" numberOfLines={1}>{title}</Text>
            </View>
            {options.length > 12 ? <Input placeholder="Search" value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="none"/> : null}
            {isLoading ? <ActivityIndicator className="py-8" color={colors.primary.DEFAULT}/> : (
                <FlatList style={{maxHeight: height * 0.5}} data={shown} keyExtractor={o => o.key} keyboardShouldPersistTaps="handled"
                          ListEmptyComponent={<Text className="text-default-500 text-sm text-center py-6">Nothing to choose from.</Text>}
                          renderItem={({item: o}) => (
                              <Pressable className="flex-row items-center justify-between py-3 px-1" accessibilityRole="button"
                                         accessibilityState={{selected: o.key === selected}} onPress={() => choose(o.key)}>
                                  <Text className={o.key === selected ? "text-primary text-base font-medium flex-1" : "text-foreground text-base flex-1"}
                                        numberOfLines={1}>{o.title}</Text>
                                  {o.key === selected ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                              </Pressable>
                          )}/>
            )}
        </View>
    );
}

/**
 * Rules with an Add button; while a list is open (`picking`) it shows that
 * list instead, and the owner hides everything else in its sheet.
 */
export function RuleEditor({rules, setRules, catalog, catalogLoading, sectionId, itemType, picking, setPicking, addTitle = "Add filter", empty}: {
    rules: SmartRule[];
    setRules: (update: (rules: SmartRule[]) => SmartRule[]) => void;
    catalog?: FilterCatalog;
    catalogLoading?: boolean;
    sectionId: string;
    itemType: SmartItemType;
    picking: Picking | null;
    setPicking: (p: Picking | null) => void;
    addTitle?: string;
    empty?: string;
}) {
    const change = (i: number) => (r: SmartRule) => setRules(rs => rs.map((x, j) => j === i ? r : x));
    if (picking) {
        return <RulePicker picking={picking} rules={rules} catalog={catalog} sectionId={sectionId} itemType={itemType}
                           onChange={change(picking.index)} onClose={() => setPicking(null)}/>;
    }
    return (
        <View className="gap-3">
            {catalogLoading ? <ActivityIndicator className="self-start" color={colors.primary.DEFAULT}/> : rules.length === 0 ? (
                <Text className="text-default-500 text-sm">{empty ?? "No filters yet. Add one for genre, year, resolution, cast and more."}</Text>
            ) : rules.map((rule, i) => (
                <RuleCard key={i} rule={rule} fields={catalog?.fields ?? []} catalog={catalog} sectionId={sectionId} itemType={itemType}
                          onChange={change(i)} onRemove={() => setRules(rs => rs.filter((_, j) => j !== i))}
                          onPick={what => setPicking({index: i, what})}/>
            ))}
            <View className="self-start">
                <Button size="sm" variant="flat" icon="mdi:plus" isDisabled={!catalog || rules.length >= 30}
                        onPress={() => setRules(rs => [...rs, blankRule(catalog, addTitle === "Add filter")])}>{addTitle}</Button>
            </View>
        </View>
    );
}

/** A row of labelled choices, as the web's inline Tabs. */
export function Choice({label, children}: { label: string; children: ReactNode }) {
    return (
        <View className="gap-1.5">
            <Text className="text-default-500 text-xs font-semibold uppercase">{label}</Text>
            {children}
        </View>
    );
}

/* The filters sheet ──────────────────────────────────────────────────────── */

/** Edit every filter at once, with a count of what they match. */
export function FilterSheet({view, sectionId, types, onApply, onClose}: {
    view: LibraryView;
    sectionId: string;
    types: { key: SmartItemType; label: string }[];
    onApply: (v: Partial<LibraryView>) => void;
    onClose: () => void;
}) {
    const {height} = useWindowDimensions();
    const [itemType, setItemType] = useState(view.itemType);
    const [matchAny, setMatchAny] = useState(view.matchAny);
    const [rules, setRules] = useState(view.rules);
    const [picking, setPicking] = useState<Picking | null>(null);
    const {data: catalog, isLoading} = useFilterCatalog(sectionId, itemType);
    const complete = rules.filter(r => r.field && r.op && r.value !== "");
    const draft = useDebounced(JSON.stringify({itemType, matchAny, rules: complete}), 400);
    const {data: count, isFetching, isError} = useQuery({
        queryKey: ["plex", "library", sectionId, "count", draft, view.watch],
        queryFn: async () => (await browseApi.page(sectionId, {...JSON.parse(draft), watch: view.watch, sort: ""}, 0, 1)).total,
        staleTime: 30_000,
    });
    const apply = () => {
        onApply({
            itemType, matchAny, rules: complete,
            // Another kind of item has other sorts
            ...(itemType !== view.itemType ? {sort: undefined} : {}),
        });
        onClose();
    };
    return (
        <Sheet isOpen onClose={onClose} title={picking ? undefined : "Filters"}
               actions={picking ? undefined : (
                   <>
                       <Button variant="light" isDisabled={!rules.length} onPress={() => setRules(() => [])}>Clear all</Button>
                       <Button color="primary" isDisabled={isError} onPress={apply}>
                           {count === undefined || isFetching ? "Show" : `Show ${count.toLocaleString()}`}
                       </Button>
                   </>
               )}>
            <SheetBody picking={!!picking} max={height * 0.62}>
                {!picking && types.length > 1 ? (
                    <Choice label="Show">
                        <Tabs tabs={types.map(t => ({key: t.key, title: t.label}))} selected={itemType} onChange={k => {
                            if (k === itemType) return;
                            setItemType(k as SmartItemType);
                            setRules([]);
                        }}/>
                    </Choice>
                ) : null}
                {!picking && rules.length > 1 ? (
                    <Choice label="Match">
                        <Tabs tabs={[{key: "all", title: "All of these"}, {key: "any", title: "Any of these"}]} selected={matchAny ? "any" : "all"}
                              onChange={k => setMatchAny(k === "any")}/>
                    </Choice>
                ) : null}
                <RuleEditor rules={rules} setRules={setRules} catalog={catalog} catalogLoading={isLoading} sectionId={sectionId} itemType={itemType}
                            picking={picking} setPicking={setPicking}/>
                {!picking && isError ? <Text accessibilityRole="alert" className="text-danger text-sm">Plex couldn't use these filters. Check the values.</Text> : null}
            </SheetBody>
        </Sheet>
    );
}
