// Making a smart playlist or smart collection, or changing one's rules, the
// TV's version of the web's SmartListModal: a wide panel at the right with
// one row per setting (name, library, what it holds, rules, sort, order,
// limit), how many titles match with the first of them, and Create or Save
// rules at the bottom. The rules open the library's own two-pane filter
// editor (FilterPanel), so they are picked as the library's filters are.
// Name and limit are typed with the TV's dialogs; choices are radio cards.
// The first row has focus when it opens; Back closes it without saving,
// asking first when something was changed.
import {useState} from "react";
import {Image, ScrollView, Text, View} from "react-native";
import type {SmartItemType, SmartRule} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {art, SMART_LIMIT_MAX, SMART_RULES_MAX, type SmartExisting, type SmartKind, smartSorts, useSmartListDraft} from "@playarr/app-native";
import {textStyle} from "../Page";
import {useTvNav} from "../ui";
import {ChoiceRow, InfoRow, Note, NumberRow, Row, TextDialog} from "../server/kit";
import {FilterPanel, RulesLine} from "../library/FilterPanel";
import {WidePanel} from "../library/ui";
import {useDiscardGuard} from "./edit";

const POSTER = 72;

export function SmartListPanel({kind, sectionId, existing, initial, onClose}: {
    kind: SmartKind;
    /** The library it is made from: fixed for a collection, where a playlist starts. */
    sectionId?: string;
    /** A saved smart list whose rules change (its name and library stay). */
    existing?: SmartExisting;
    /** Start from the library's current filters. */
    initial?: { itemType?: SmartItemType; rules?: SmartRule[]; matchAny?: boolean; sort?: string };
    onClose: () => void;
}) {
    const nav = useTvNav();
    const draft = useSmartListDraft({
        kind, sectionId, existing, initial,
        onSaved: (id, title, created) => {
            onClose();
            if (created) (kind === "playlist" ? nav.playlist : nav.collection)(id, title);
        },
    });
    const [naming, setNaming] = useState(false);
    const [filtering, setFiltering] = useState(false);
    const noun = kind === "playlist" ? "smart playlist" : "smart collection";
    const {preview, catalog} = draft;
    const unit = draft.types.find(t => t.key === draft.itemType)?.label.toLowerCase().replace(/s$/, "") ?? "title";
    const matches = preview.isError ? "Plex couldn't run these rules"
        : preview.data ? `${preview.data.total.toLocaleString()} ${preview.data.total === 1 ? "item matches" : "items match"}` : "Counting…";
    const sorts = smartSorts(catalog);
    const sortTitle = sorts.find(s => s.key === draft.sortKey)?.title;
    const view = {itemType: draft.itemType, rules: draft.rules, matchAny: draft.matchAny, sort: ""};
    // Back, Cancel or a tap outside with changes made asks first; saving closes it directly
    const guard = useDiscardGuard(draft.dirty && !draft.save.isSuccess, onClose);

    return (
        <>
            <WidePanel isOpen onClose={guard.close} title={existing ? `Rules of "${existing.title}"` : `New ${noun}`}
                       aside={<Text className="text-right" numberOfLines={1}
                                    style={[textStyle("meta"), {color: preview.isError ? colors.danger.DEFAULT : colors.default[500]}]}>{matches}</Text>}
                       actions={<>
                           <Button variant="flat" onPress={guard.close}>Cancel</Button>
                           <Button color="primary" icon={existing ? "mdi:content-save-outline" : "mdi:plus"} isDisabled={!draft.canSave}
                                   isLoading={draft.save.isPending} onPress={() => draft.canSave && draft.save.mutate()}>
                               {existing ? "Save rules" : "Create"}
                           </Button>
                       </>}>
                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 4, padding: 6}}>
                    <Text className="text-default-500 px-3 pb-1" style={textStyle("meta")}>Plex keeps it up to date as your library changes.</Text>
                    {existing && !existing.filter ? (
                        <Note tone="warning">Playarr can't read this list's rules. Saving replaces them with the ones set here.</Note>
                    ) : null}
                    {!existing ? (
                        <Row label="Name" icon="mdi:form-textbox" value={draft.title || "Not set"} hasTVPreferredFocus onPress={() => setNaming(true)}/>
                    ) : null}
                    {draft.libraryFixed || draft.usable.length < 2 ? (
                        <InfoRow label="Library" icon="mdi:bookshelf" value={draft.library?.title ?? "…"}/>
                    ) : (
                        <ChoiceRow label="Library" icon="mdi:bookshelf" value={draft.sectionId} panelTitle="Library"
                                   note="Another library starts the rules and sort over."
                                   options={draft.usable.map(l => ({value: l.key, label: l.title}))} onChange={draft.setSectionId}/>
                    )}
                    {draft.types.length > 1 ? (
                        <ChoiceRow label="Contains" icon="mdi:shape-outline" value={draft.itemType} note="Another kind of item starts the rules and sort over."
                                   options={draft.types.map(t => ({value: t.key, label: t.label}))} onChange={draft.setItemType}/>
                    ) : (
                        <InfoRow label="Contains" icon="mdi:shape-outline" value={draft.types[0].label}/>
                    )}
                    <Row label="Rules" icon="mdi:filter-variant" hasTVPreferredFocus={!!existing}
                         value={draft.rules.length ? `${draft.rules.length} · ${draft.matchAny && draft.rules.length > 1 ? "match any" : "match all"}` : "None"}
                         detail={draft.rules.length ? undefined : `No rules yet, so every ${unit} in the library matches.`}
                         // Never disabled: focus starts here when changing a saved list's rules
                         onPress={() => draft.sectionId && !draft.catalogLoading ? setFiltering(true) : toast("Reading the library's fields…")}/>
                    {draft.rules.length ? (
                        <View className="px-3 pb-2">
                            <RulesLine view={view} catalog={catalog} sectionId={draft.sectionId}/>
                        </View>
                    ) : null}
                    <ChoiceRow label="Sort by" icon="mdi:sort" value={draft.sortKey} panelTitle="Sort by"
                               options={[{value: "", label: "Plex's default"}, ...sorts.map(s => ({value: s.key, label: s.title}))]}
                               placeholder="Plex's default" onChange={draft.sortBy}/>
                    {draft.sortKey && draft.sortKey !== "random" ? (
                        <Row label="Order" icon={draft.sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"} chevron={false}
                             value={draft.sortDir === "asc" ? "Ascending" : "Descending"} detail={`OK turns ${sortTitle ?? "it"} around`}
                             onPress={draft.flipSort}/>
                    ) : null}
                    <NumberRow label="Limit" icon="mdi:counter" value={draft.limit} onChange={draft.setLimit} min={1} max={SMART_LIMIT_MAX} optional
                               empty="No limit" unit={draft.limit === 1 ? unit : `${unit}s`} detail="Keep only the first ones, in the sort's order"/>
                    {preview.data?.items.length ? (
                        <View className="gap-2 pt-3 px-3">
                            <Text className="text-default-500 font-semibold" style={textStyle("meta")}>First matches</Text>
                            {/* A picture of what matches, not a place for focus */}
                            <View className="flex-row gap-2" focusable={false}>
                                {preview.data.items.slice(0, 7).map(item => (
                                    <View key={item.ratingKey} style={{width: POSTER}}>
                                        <View className="bg-content2 overflow-hidden" style={{width: POSTER, aspectRatio: 2 / 3, borderRadius: radius.small}}>
                                            {item.thumb ? <Image source={art(item.thumb, 144, 216)} style={{width: "100%", height: "100%"}}/> : null}
                                        </View>
                                        <Text className="text-default-500 pt-1" style={textStyle("meta")} numberOfLines={1}>{item.title}</Text>
                                    </View>
                                ))}
                            </View>
                        </View>
                    ) : null}
                </ScrollView>
            </WidePanel>
            {naming ? (
                <TextDialog title={`Name the ${noun}`} value={draft.title} maxLength={200} canBeEmpty={false} doneLabel="Done"
                            placeholder={kind === "playlist" ? "Unwatched 90s sci-fi" : "Added this month"}
                            onDone={v => {
                                draft.setTitle(v);
                                setNaming(false);
                            }}
                            onClose={() => setNaming(false)}/>
            ) : null}
            {filtering ? (
                <FilterPanel view={view} sectionId={draft.sectionId} onClose={() => setFiltering(false)}
                             onApply={v => {
                                 const rules = v.rules ?? [];
                                 if (rules.length > SMART_RULES_MAX) toast(`A smart list keeps up to ${SMART_RULES_MAX} rules; the rest were left out`);
                                 draft.setRules(rules.slice(0, SMART_RULES_MAX));
                                 draft.setMatchAny(!!v.matchAny);
                             }}/>
            ) : null}
            {guard.dialog}
        </>
    );
}
