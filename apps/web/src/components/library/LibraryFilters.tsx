import {useState} from "react";
import {
    Button, Checkbox, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Input, Modal, ModalBody, ModalContent, ModalFooter,
    ModalHeader, Select, SelectItem, Spinner, Tab, Tabs,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {browseApi, type LibraryView} from "../../lib/browse.ts";
import {usePreferences, useSavePreference, type SavedView} from "../../lib/preferences.ts";
import {smartApi, type FilterCatalog, type SmartItemType, type SmartRule} from "../../lib/smart.ts";
import RuleRow, {DATE_OPS, hasValues, useDebounced, useFilterValues} from "../media/RuleRow.tsx";

export const TOOL_BUTTON = "h-9 px-4 bg-content2/80 ring-1 ring-white/5 font-semibold";

export function useFilterCatalog(sectionId: string, itemType: SmartItemType, enabled = true) {
    return useQuery({
        queryKey: ["plex", "filter-catalog", sectionId, itemType],
        queryFn: () => smartApi.catalog(sectionId, itemType),
        enabled: enabled && !!sectionId,
        staleTime: 300_000,
    });
}

function useRuleLabel(rule: SmartRule, catalog: FilterCatalog | undefined, sectionId: string, itemType: SmartItemType) {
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

function RuleChip({rule, catalog, sectionId, itemType, onOpen, onRemove}: {
    rule: SmartRule;
    catalog?: FilterCatalog;
    sectionId: string;
    itemType: SmartItemType;
    onOpen: () => void;
    onRemove: () => void;
}) {
    const label = useRuleLabel(rule, catalog, sectionId, itemType);
    return (
        <span className="inline-flex items-center h-8 rounded-full bg-primary/15 ring-1 ring-primary/30 text-sm">
            <button type="button" className="pl-3 pr-1 h-full max-w-72 truncate rounded-l-full hover:text-primary" onClick={onOpen}>{label}</button>
            <button type="button" aria-label={`Remove ${label}`} onClick={onRemove}
                    className="w-7 h-full flex items-center justify-center rounded-r-full text-default-500 hover:text-foreground">
                <Icon icon="mdi:close" width="14"/>
            </button>
        </span>
    );
}

/** The filters in use, each removable. */
export function ActiveFilters({view, catalog, sectionId, onChange, onOpen}: {
    view: LibraryView;
    catalog?: FilterCatalog;
    sectionId: string;
    onChange: (v: Partial<LibraryView>) => void;
    onOpen: () => void;
}) {
    if (!view.rules.length) return null;
    return (
        <div className="flex flex-wrap items-center gap-2">
            {view.matchAny && view.rules.length > 1 && <span className="text-sm text-default-500">Any of</span>}
            {view.rules.map((r, i) => (
                <RuleChip key={`${i}-${r.field}${r.op}${r.value}`} rule={r} catalog={catalog} sectionId={sectionId} itemType={view.itemType} onOpen={onOpen}
                          onRemove={() => onChange({rules: view.rules.filter((_, j) => j !== i)})}/>
            ))}
            <Button size="sm" radius="full" variant="light" className="text-default-500" onPress={() => onChange({rules: [], matchAny: false})}>
                Clear filters
            </Button>
        </div>
    );
}

/** Edit every filter at once, with a count of what they match. */
export function FiltersModal({view, sectionId, types, onApply, onClose}: {
    view: LibraryView;
    sectionId: string;
    types: { key: SmartItemType; label: string }[];
    onApply: (v: Partial<LibraryView>) => void;
    onClose: () => void;
}) {
    const [itemType, setItemType] = useState(view.itemType);
    const [matchAny, setMatchAny] = useState(view.matchAny);
    const {data: catalog, isLoading} = useFilterCatalog(sectionId, itemType);
    const [rules, setRules] = useState(view.rules);
    const complete = rules.filter(r => r.field && r.op && r.value !== "");
    const add = () => {
        const first = catalog?.fields.find(f => /(^|\.)genre$/.test(f.key)) ?? catalog?.fields[0];
        setRules(rs => [...rs, {field: first?.key ?? "", op: (catalog?.operators[first?.type ?? ""] ?? [{key: "="}])[0].key, value: ""}]);
    };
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
        <Modal isOpen onClose={onClose} size="3xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>Filters</ModalHeader>
                <ModalBody className="gap-4">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                        {types.length > 1 && (
                            <Select label="Show" labelPlacement="outside-left" size="sm" className="w-auto min-w-48 items-center" selectedKeys={[itemType]}
                                    onSelectionChange={k => {
                                        const next = String([...k][0] ?? "") as SmartItemType;
                                        if (!next || next === itemType) return;
                                        setItemType(next);
                                        setRules([]);
                                    }}>
                                {types.map(t => <SelectItem key={t.key}>{t.label}</SelectItem>)}
                            </Select>
                        )}
                        <div className="flex items-center gap-2 text-sm">
                            <span>Match</span>
                            <Tabs size="sm" radius="full" aria-label="Match" selectedKey={matchAny ? "any" : "all"} onSelectionChange={k => setMatchAny(k === "any")}>
                                <Tab key="all" title="all"/>
                                <Tab key="any" title="any"/>
                            </Tabs>
                            <span>of these filters</span>
                        </div>
                    </div>
                    {isLoading ? <Spinner size="sm" className="self-start"/> : rules.length === 0 ? (
                        <p className="text-sm text-default-500">No filters yet. Add one for genre, year, resolution, cast and more.</p>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {rules.map((rule, i) => (
                                <RuleRow key={i} rule={rule} fields={catalog?.fields ?? []} operators={catalog?.operators ?? {}} sectionId={sectionId} itemType={itemType}
                                         onChange={r => setRules(rs => rs.map((x, j) => j === i ? r : x))}
                                         onRemove={() => setRules(rs => rs.filter((_, j) => j !== i))}/>
                            ))}
                        </div>
                    )}
                    <Button size="sm" variant="flat" className="self-start" isDisabled={!catalog || rules.length >= 30} onPress={add}
                            startContent={<Icon icon="mdi:plus" width="16"/>}>
                        Add filter
                    </Button>
                    {isError && <p role="alert" className="text-sm text-danger">Plex couldn't use these filters. Check the values.</p>}
                </ModalBody>
                <ModalFooter className="justify-between">
                    <Button variant="light" isDisabled={!rules.length} onPress={() => setRules([])}>Clear all</Button>
                    <div className="flex gap-2">
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button color="primary" onPress={apply} isDisabled={isError}>
                            {count === undefined || isFetching ? "Show" : `Show ${count.toLocaleString()}`}
                        </Button>
                    </div>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** Saved views of one library: open, pin to the navigation, delete, and save the current one. */
export function SavedViews({sectionId, query, onOpen}: { sectionId: string; query: string; onOpen: (query: string) => void }) {
    const {views} = usePreferences();
    const save = useSavePreference("views");
    const [naming, setNaming] = useState(false);
    const [name, setName] = useState("");
    const [pin, setPin] = useState(true);
    const mine = views.filter(v => v.sectionId === sectionId);
    const current = mine.find(v => v.query === query);
    const store = (items: SavedView[]) => save.mutate({items});
    if (!mine.length && !query) return null;

    const saveView = () => {
        const title = name.trim();
        if (!title) return;
        store([...views, {id: crypto.randomUUID?.() ?? String(Date.now()), name: title, sectionId, query, pinned: pin}]);
        setNaming(false);
        setName("");
    };

    return (
        <>
            <Dropdown>
                <DropdownTrigger>
                    <Button size="sm" radius="full" variant="flat" className={TOOL_BUTTON}
                            startContent={<Icon icon={current ? "mdi:bookmark" : "mdi:bookmark-outline"} width="16" className={current ? "text-primary" : "text-default-500"}/>}
                            endContent={<Icon icon="mdi:chevron-down" width="16" className="text-default-500"/>}>
                        <span className="max-w-40 truncate">{current?.name ?? "Views"}</span>
                    </Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="Saved views">
                    {[
                        mine.length > 0 && (
                            <DropdownSection key="views" title="Saved views" showDivider={!!query}>
                                {mine.map(v => (
                                    <DropdownItem key={v.id} onPress={() => onOpen(v.query)}
                                                  startContent={<Icon icon={v.pinned ? "mdi:pin" : "mdi:bookmark-outline"} width="16" className="text-default-500"/>}
                                                  endContent={v.id === current?.id ? <Icon icon="mdi:check" width="16" className="text-primary"/> : null}>
                                        {v.name}
                                    </DropdownItem>
                                ))}
                            </DropdownSection>
                        ),
                        ...(current ? [
                            <DropdownItem key="pin" startContent={<Icon icon={current.pinned ? "mdi:pin-off-outline" : "mdi:pin-outline"} width="16"/>}
                                          onPress={() => store(views.map(v => v.id === current.id ? {...v, pinned: !v.pinned} : v))}>
                                {current.pinned ? "Unpin from the navigation" : "Pin to the navigation"}
                            </DropdownItem>,
                            <DropdownItem key="delete" color="danger" className="text-danger" startContent={<Icon icon="mdi:trash-can-outline" width="16"/>}
                                          onPress={() => store(views.filter(v => v.id !== current.id))}>
                                Delete this view
                            </DropdownItem>,
                        ] : query ? [
                            <DropdownItem key="save" startContent={<Icon icon="mdi:bookmark-plus-outline" width="16"/>} onPress={() => setNaming(true)}>
                                Save this view…
                            </DropdownItem>,
                        ] : []),
                    ].filter((x): x is React.ReactElement<any> => !!x)}
                </DropdownMenu>
            </Dropdown>
            <Modal isOpen={naming} onClose={() => setNaming(false)} size="sm" backdrop="blur">
                <ModalContent>
                    <ModalHeader>Save this view</ModalHeader>
                    <ModalBody className="gap-4">
                        <Input id="view-name" label="Name" labelPlacement="outside" placeholder="Unwatched 4K" value={name} onValueChange={setName} maxLength={40}
                               autoFocus onKeyDown={e => e.key === "Enter" && saveView()}/>
                        <Checkbox isSelected={pin} onValueChange={setPin} size="sm">Pin to the navigation</Checkbox>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setNaming(false)}>Cancel</Button>
                        <Button color="primary" isDisabled={!name.trim()} onPress={saveView}>Save</Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </>
    );
}
