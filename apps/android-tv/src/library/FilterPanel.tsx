// The library's filters on a TV, in two panes as TV apps lay them out: the
// fields Plex reports for the library down the left (moving onto one shows
// it), their values on the right. A value is a check: OK adds "Genre is
// Comedy" or takes it away again, with "is / is not" above the list. Yes-or-no
// fields are two choices; text, numbers and dates are typed in the typing
// dialog, and the ones added are listed in their field's pane. "In use" lists every filter so far, with All or Any of them.
// Nothing changes until Show; Back leaves the library as it was. The same
// rules as the phone's FilterSheet and the web's LibraryFilters.
import {useMemo, useRef, useState} from "react";
import {ActivityIndicator, FlatList, type LayoutChangeEvent, ScrollView, type ScrollViewInstance, Text, View} from "react-native";
import {useQuery} from "@tanstack/react-query";
import {browseApi, type FilterCatalog, type FilterField, type LibraryView, type SmartItemType, type SmartRule} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Button, Focusable, Icon, toast} from "@playarr/ui-native";
import {CATEGORY_MOST, hasValues, opsFor, opTitle, useDebounced, useFilterCatalog, useFilterValues, useRuleLabel} from "@playarr/app-native";
import {textStyle} from "../Page";
import {FocusRow} from "../tv";
import {TextDialog} from "../server/kit";
import {Check, Choice, Group, Row, TypeDialog, useSticky, WidePanel} from "./ui";

/** The left pane's entry for every filter in use. */
const IN_USE = "\u0000in-use";
/** Past this many values a Find button narrows them. */
/** Room beside the values for a focused row's ring and lift (a wide row grows by about this much each side). */
const SIDE_ROOM = 24;
const FIND_FROM = 40;

const ruleKey = (r: SmartRule) => `${r.field}\u0000${r.op}\u0000${r.value}`;
const sameRule = (a: SmartRule, b: SmartRule) => ruleKey(a) === ruleKey(b);

type SetRules = (update: (rules: SmartRule[]) => SmartRule[]) => void;

/** An entry of the left pane; moving onto it shows it on the right. */
function Entry({title, count, selected, onSelect, hasTVPreferredFocus, onLayout}: {
    title: string; count: number; selected: boolean; onSelect: () => void; hasTVPreferredFocus?: boolean;
    onLayout?: (e: LayoutChangeEvent) => void;
}) {
    return (
        <Focusable rounded={radius.medium} look="soft" onLayout={onLayout} onFocus={() => !selected && onSelect()} onPress={onSelect} hasTVPreferredFocus={hasTVPreferredFocus}
                   accessibilityRole="tab" accessibilityState={{selected}} accessibilityLabel={count ? `${title}, ${count} in use` : title}>
            {({focused}) => (
                <View className="flex-row items-center gap-2 px-3 rounded-medium"
                      key={focused ? "focused" : "rest"} style={{height: 44, backgroundColor: focused ? "transparent" : selected ? colors.content2 + "99" : "transparent"}}>
                    <Text className="flex-1" numberOfLines={1}
                          style={[textStyle("body"), {color: focused || selected ? colors.foreground : colors.default[500], fontWeight: selected ? "600" : "400"}]}>
                        {title}
                    </Text>
                    {count ? (
                        <View className="rounded-full bg-primary items-center justify-center px-2" style={{minWidth: 24, height: 24}}>
                            <Text className="font-semibold" style={[textStyle("meta"), {color: colors.primary.foreground}]}>{count}</Text>
                        </View>
                    ) : null}
                </View>
            )}
        </Focusable>
    );
}

/** A rule as a check row, in words ("Genre is Comedy"). */
function RuleCheck({rule, on, catalog, sectionId, itemType, onPress}: {
    rule: SmartRule; on: boolean; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType; onPress: () => void;
}) {
    const label = useRuleLabel(rule, catalog, sectionId, itemType);
    return <Check title={label} on={on} onPress={onPress}/>;
}

/** Every filter so far, each a check to take it out (or put it back), and All or Any of them. */
function InUsePane({rules, setRules, matchAny, setMatchAny, catalog, sectionId, itemType}: {
    rules: SmartRule[]; setRules: SetRules; matchAny: boolean; setMatchAny: (any: boolean) => void;
    catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType;
}) {
    const shown = useSticky(rules, ruleKey);
    if (!shown.length) {
        return (
            <View className="flex-1 items-center justify-center gap-2 px-6">
                <Icon icon="mdi:filter-variant" size={40} color={colors.default[400]}/>
                <Text className="text-foreground font-semibold text-center" style={textStyle("h2")}>No filters yet</Text>
                <Text className="text-default-500 text-center" style={textStyle("body")}>Choose a field on the left, such as Genre or Year.</Text>
            </View>
        );
    }
    return (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 4, padding: 6}}>
            {rules.length > 1 ? (
                <>
                    <Group title="Show titles that match"/>
                    <Choice title="All of these" on={!matchAny} onPress={() => setMatchAny(false)}/>
                    <Choice title="Any of these" on={matchAny} onPress={() => setMatchAny(true)}/>
                    <Group title="Filters"/>
                </>
            ) : null}
            {shown.map(r => {
                const on = rules.some(x => sameRule(x, r));
                return <RuleCheck key={ruleKey(r)} rule={r} on={on} catalog={catalog} sectionId={sectionId} itemType={itemType}
                                  onPress={() => setRules(rs => on ? rs.filter(x => !sameRule(x, r)) : [...rs, r])}/>;
            })}
        </ScrollView>
    );
}

/** The operators of a field as a row of small choices. */
function Operators({ops, op, type, onChange}: {
    ops: { key: string; title: string }[]; op: string; type: string; onChange: (op: string) => void;
}) {
    if (ops.length < 2) return null;
    return (
        <FocusRow style={{flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 6, paddingVertical: 4}}>
            {ops.map(o => (
                <Button key={o.key} pill variant={o.key === op ? "solid" : "flat"} color={o.key === op ? "primary" : "default"}
                        onPress={() => o.key !== op && onChange(o.key)}>{opTitle(type, o)}</Button>
            ))}
        </FocusRow>
    );
}

/** A tag field (genre, actor, resolution…): its values as checks, "is" or "is not" above them. */
function ValuesPane({field, rules, setRules, catalog, sectionId, itemType}: {
    field: FilterField; rules: SmartRule[]; setRules: SetRules; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType;
}) {
    const ops = opsFor(catalog, field.type);
    const mine = rules.filter(r => r.field === field.key);
    const op = mine[0]?.op ?? ops[0].key;
    const {data: values, isLoading, error, refetch} = useFilterValues(sectionId, itemType, field.key);
    const [search, setSearch] = useState("");
    const valuesList = useRef<FlatList<NonNullable<typeof values>[number]>>(null);
    const [finding, setFinding] = useState(false);
    const [typed, setTyped] = useState("");
    const found = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (values ?? []).filter(v => !q || v.title?.toLowerCase().includes(q));
    }, [values, search]);
    const shown = found.slice(0, CATEGORY_MOST);
    const chosen = new Set(mine.map(r => r.value));
    const toggle = (value: string) => setRules(rs => chosen.has(value)
        ? rs.filter(r => !(r.field === field.key && r.value === value))
        : [...rs, {field: field.key, op, value}]);
    // Every value of this field takes the new operator, so "is not" reads the same for all of them
    const setOp = (next: string) => setRules(rs => rs.map(r => r.field === field.key ? {...r, op: next} : r));

    if (isLoading) return <ActivityIndicator className="py-12" color={colors.primary.DEFAULT}/>;
    if (error) {
        return (
            <View className="items-center gap-3 py-12">
                <Text className="text-default-500 text-center" style={textStyle("body")}>Plex didn't list the values.</Text>
                <Button variant="flat" icon="mdi:refresh" onPress={() => void refetch()}>Try again</Button>
            </View>
        );
    }
    return (
        <View className="flex-1 gap-2">
            <View className="flex-row items-center gap-2">
                <View className="flex-1"><Operators ops={ops} op={op} type={field.type} onChange={setOp}/></View>
                {(values?.length ?? 0) > FIND_FROM ? (
                    <Button variant={search ? "solid" : "flat"} color={search ? "primary" : "default"} pill icon="mdi:magnify"
                            onPress={() => {
                                setTyped(search);
                                setFinding(true);
                            }}>{search ? `"${search}"` : "Find"}</Button>
                ) : null}
            </View>
            <FlatList ref={valuesList} data={shown} keyExtractor={v => v.value} showsVerticalScrollIndicator={false}
                      contentContainerStyle={{gap: 2, padding: 6}}
                      initialNumToRender={12}
                      ListEmptyComponent={<Text className="text-default-500 text-center py-8" style={textStyle("body")}>
                          {search ? `Nothing matches "${search}".` : "Nothing to choose from."}
                      </Text>}
                      ListFooterComponent={found.length > CATEGORY_MOST ? (
                          <Text className="text-default-500 text-center py-3" style={textStyle("meta")}>
                              {(found.length - CATEGORY_MOST).toLocaleString()} more; use Find to reach them
                          </Text>
                      ) : undefined}
                      // Android moves focus onto a row that is only partly in sight without scrolling to it: keep the focused row in the middle
                      renderItem={({item: v, index}) => (
                          <View onFocusCapture={() => valuesList.current?.scrollToIndex({index, viewPosition: 0.5, animated: true})}>
                              <Check title={v.title} on={chosen.has(v.value)} onPress={() => toggle(v.value)}/>
                          </View>
                      )}/>
            <TypeDialog isOpen={finding} title={`Find a ${field.title.toLowerCase()}`} value={typed} onChange={setTyped}
                        onClose={() => setFinding(false)} doneLabel="Find"
                        onDone={() => {
                            setSearch(typed.trim());
                            setFinding(false);
                        }}/>
        </View>
    );
}

/** A yes-or-no field: Yes or No, or neither (OK on the chosen one takes it away). */
function BooleanPane({field, rules, setRules}: { field: FilterField; rules: SmartRule[]; setRules: SetRules }) {
    const rule = rules.find(r => r.field === field.key);
    // "is not 1" means No, as useRuleLabel reads it
    const value = rule ? ((rule.op === "=") === (rule.value === "1") ? "1" : "0") : "";
    const set = (v: "1" | "0") => setRules(rs => {
        const rest = rs.filter(r => r.field !== field.key);
        return v === value ? rest : [...rest, {field: field.key, op: "=", value: v}];
    });
    return (
        <View className="gap-1 p-1.5">
            <Choice title="Yes" on={value === "1"} onPress={() => set("1")}/>
            <Choice title="No" on={value === "0"} onPress={() => set("0")}/>
            <Text className="text-default-500 px-3 pt-2" style={textStyle("meta")}>OK on the chosen one takes the filter away.</Text>
        </View>
    );
}

/**
 * Text, a number or a date: the ones added so far are checks at the top (OK
 * takes one away), then the operator, then a row that opens the typing
 * dialog. The dialog's Add puts the value in. A keyboard drawn in the pane
 * itself was taller than the panel, so typing on its lower rows scrolled the
 * value, and the values added, out of sight.
 */
function TypedPane({field, rules, setRules, catalog, sectionId, itemType}: {
    field: FilterField; rules: SmartRule[]; setRules: SetRules; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType;
}) {
    const ops = opsFor(catalog, field.type);
    const [op, setOp] = useState(ops[0].key);
    const [typing, setTyping] = useState(false);
    const mine = rules.filter(r => r.field === field.key);
    const shown = useSticky(mine, ruleKey);
    const date = field.type === "date";
    const integer = field.type === "integer";
    const opName = opTitle(field.type, ops.find(o => o.key === op) ?? ops[0]);
    const add = (typed: string) => {
        const value = typed.trim();
        if (!value) return;
        if (integer && !/^-?\d+$/.test(value)) {
            toast.error(`"${value}" isn't a whole number`);
            return;
        }
        const rule = {field: field.key, op, value};
        setRules(rs => rs.some(r => sameRule(r, rule)) ? rs : [...rs, rule]);
    };
    return (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 4, padding: 6}}>
            {shown.length ? (
                <>
                    <Group title={`${field.title} filters (OK takes one away)`}/>
                    {shown.map(r => {
                        const on = mine.some(x => sameRule(x, r));
                        return <RuleCheck key={ruleKey(r)} rule={r} on={on} catalog={catalog} sectionId={sectionId} itemType={itemType}
                                          onPress={() => setRules(rs => on ? rs.filter(x => !sameRule(x, r)) : [...rs, r])}/>;
                    })}
                    <Group title="Add another"/>
                </>
            ) : null}
            <Operators ops={ops} op={op} type={field.type} onChange={setOp}/>
            <Row icon="mdi:plus" title={`${field.title} ${opName}…`}
                 detail={date ? "Type a date such as 2020-01-31, or -30d for the last 30 days" : integer ? "Type a whole number" : "Type the text to look for"}
                 onPress={() => setTyping(true)}/>
            {typing ? (
                <TextDialog title={`${field.title} ${opName}`} value="" canBeEmpty={false} doneLabel="Add filter" maxLength={60}
                            placeholder={integer ? "A number" : date ? "2020-01-31 or -30d" : "Some text"}
                            detail={date ? "As 2020-01-31, or -30d for the last 30 days." : integer ? "A whole number." : undefined}
                            onDone={add} onClose={() => setTyping(false)}/>
            ) : null}
        </ScrollView>
    );
}

/** Edit every filter at once; Show applies them, with how many titles they match. */
export function FilterPanel({view, sectionId, onApply, onClose}: {
    view: LibraryView;
    sectionId: string;
    onApply: (v: Partial<LibraryView>) => void;
    onClose: () => void;
}) {
    const [rules, setRulesState] = useState(view.rules);
    const [matchAny, setMatchAny] = useState(view.matchAny);
    const setRules: SetRules = update => setRulesState(rs => update(rs));
    const {data: catalog, isLoading} = useFilterCatalog(sectionId, view.itemType);
    const fields = useMemo(() => catalog?.fields ?? [], [catalog]);
    const [entry, setEntry] = useState<string | null>(null);
    const list = useRef<ScrollViewInstance>(null);
    const genre = fields.find(f => /(^|\.)genre$/.test(f.key))?.key;
    const selected = entry ?? (view.rules.length ? IN_USE : genre ?? fields[0]?.key ?? IN_USE);
    const field = fields.find(f => f.key === selected);

    const complete = rules.filter(r => r.field && r.op && r.value !== "");
    const draft = useDebounced(JSON.stringify({itemType: view.itemType, matchAny, rules: complete}), 400);
    const {data: count, isFetching, isError} = useQuery({
        queryKey: ["plex", "library", sectionId, "count", draft, view.watch],
        queryFn: async () => (await browseApi.page(sectionId, {...JSON.parse(draft), watch: view.watch, sort: ""}, 0, 1)).total,
        staleTime: 30_000,
    });
    const apply = () => {
        onApply({matchAny: matchAny && complete.length > 1, rules: complete});
        onClose();
    };
    const used = (key: string) => rules.filter(r => r.field === key).length;
    const pane = {rules, setRules, catalog, sectionId, itemType: view.itemType};

    return (
        <WidePanel isOpen onClose={onClose} title="Filters"
                   aside={<Text className="text-default-500 text-right" style={textStyle("meta")}>
                       {isError ? "Plex couldn't use these filters" : count === undefined || isFetching ? " " : `${count.toLocaleString()} ${count === 1 ? "title matches" : "titles match"}`}
                   </Text>}
                   actions={<>
                       {/* Not disabled when empty: Clear all keeps focus after it clears */}
                       <Button variant="flat" icon="mdi:filter-remove-outline" onPress={() => setRules(() => [])}>Clear all</Button>
                       <Button color="primary" isDisabled={isError} onPress={apply}>
                           {count === undefined || isFetching ? "Show" : `Show ${count.toLocaleString()}`}
                       </Button>
                   </>}>
            {isLoading ? <ActivityIndicator className="py-12" color={colors.primary.DEFAULT}/> : (
                <View className="flex-1 flex-row gap-4">
                    <View style={{width: 220}}>
                        <FocusRow style={{flex: 1}}>
                            <ScrollView ref={list} showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 2, padding: 6}}>
                                <Entry title="In use" count={rules.length} selected={selected === IN_USE} onSelect={() => setEntry(IN_USE)}
                                       hasTVPreferredFocus={entry === null && selected === IN_USE}/>
                                {fields.map(f => (
                                    <Entry key={f.key} title={f.title} count={used(f.key)} selected={selected === f.key}
                                           onSelect={() => setEntry(f.key)} hasTVPreferredFocus={entry === null && selected === f.key}
                                           // The field focused first (Genre) is far down the list: show it, or focus starts out of sight
                                           onLayout={entry === null && selected === f.key ? e => list.current?.scrollTo({y: Math.max(0, e.nativeEvent.layout.y - 100), animated: false}) : undefined}/>
                                ))}
                            </ScrollView>
                        </FocusRow>
                    </View>
                    <View className="w-px bg-divider"/>
                    {/* Clipped top and bottom, or a long list of values runs on under Clear all and Show; the
                        margin keeps room at the sides for a focused row's ring and lift */}
                    <View style={{flex: 1, overflow: "hidden", marginHorizontal: -SIDE_ROOM, paddingHorizontal: SIDE_ROOM}}>
                    <FocusRow style={{flex: 1}}>
                        {selected === IN_USE || !field ? (
                            <InUsePane {...pane} matchAny={matchAny} setMatchAny={setMatchAny}/>
                        ) : hasValues(field.type) ? (
                            <ValuesPane key={field.key} field={field} {...pane}/>
                        ) : field.type === "boolean" ? (
                            <BooleanPane key={field.key} field={field} rules={rules} setRules={setRules}/>
                        ) : (
                            <TypedPane key={field.key} field={field} {...pane}/>
                        )}
                    </FocusRow>
                    </View>
                </View>
            )}
        </WidePanel>
    );
}

/** The filters in use, in words, for the line under the grid's buttons. */
export function RulesLine({view, catalog, sectionId}: { view: LibraryView; catalog?: FilterCatalog; sectionId: string }) {
    if (!view.rules.length) return null;
    return (
        <View className="flex-row flex-wrap items-center gap-2 flex-shrink">
            <Text className="text-default-500" style={textStyle("meta")}>{view.matchAny && view.rules.length > 1 ? "Any of" : "Filtered by"}</Text>
            {view.rules.map((r, i) => <RuleChip key={`${i}-${ruleKey(r)}`} rule={r} catalog={catalog} sectionId={sectionId} itemType={view.itemType}/>)}
        </View>
    );
}

function RuleChip({rule, catalog, sectionId, itemType}: { rule: SmartRule; catalog?: FilterCatalog; sectionId: string; itemType: SmartItemType }) {
    const label = useRuleLabel(rule, catalog, sectionId, itemType);
    return (
        <View className="rounded-full bg-primary/15 border border-primary/30 px-3 justify-center" style={{height: 28}}>
            <Text className="text-foreground" style={textStyle("meta")} numberOfLines={1}>{label}</Text>
        </View>
    );
}

