import {useEffect, useMemo, useState} from "react";
import {
    Autocomplete,
    AutocompleteItem,
    Button,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Select,
    SelectItem,
    Spinner,
    Tab,
    Tabs,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "react-router-dom";
import {toast} from "sonner";
import {useLibraries} from "../../hooks/usePlex.ts";
import {itemTypesFor, smartApi, type FilterField, type SmartFilter, type SmartItemType, type SmartRule} from "../../lib/smart.ts";
import {plexImage} from "../../lib/utils.ts";

type Kind = "playlist" | "collection";

/** Waits until `value` stops changing for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
    const [out, setOut] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setOut(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return out;
}

/** Plex's operators read as words when the field is a date. */
const DATE_OPS: Record<string, string> = {"<<=": "is before", ">>=": "is after", "=": "is", "!=": "is not"};

function RuleRow({rule, fields, operators, sectionId, itemType, onChange, onRemove}: {
    rule: SmartRule;
    fields: FilterField[];
    operators: Record<string, { key: string; title: string }[]>;
    sectionId: string;
    itemType: SmartItemType;
    onChange: (r: SmartRule) => void;
    onRemove: () => void;
}) {
    const field = fields.find(f => f.key === rule.field);
    const type = field?.type ?? "string";
    const ops = operators[type] ?? [{key: "=", title: "is"}, {key: "!=", title: "is not"}];
    const listed = !["string", "integer", "date", "boolean"].includes(type);
    const {data: values, isLoading: valuesLoading} = useQuery({
        queryKey: ["plex", "filter-values", sectionId, itemType, rule.field],
        queryFn: () => smartApi.values(sectionId, itemType, rule.field),
        // Tags and Plex's own choice types (resolution, languages) have a list of values.
        enabled: listed && !!rule.field,
        retry: false,
        staleTime: 300_000,
    });

    const valueControl = (() => {
        if (listed && (valuesLoading || values?.length)) {
            return (
                <Autocomplete aria-label="Value" size="sm" placeholder="Choose…" className="flex-1 min-w-40"
                              isLoading={valuesLoading} defaultItems={values ?? []}
                              selectedKey={rule.value || null}
                              onSelectionChange={k => onChange({...rule, value: k == null ? "" : String(k)})}>
                    {v => <AutocompleteItem key={v.value}>{v.title}</AutocompleteItem>}
                </Autocomplete>
            );
        }
        if (type === "boolean") {
            return (
                <Select aria-label="Value" size="sm" className="flex-1 min-w-40" selectedKeys={rule.value ? [rule.value] : []}
                        onSelectionChange={k => onChange({...rule, value: String([...k][0] ?? "")})}>
                    <SelectItem key="1">Yes</SelectItem>
                    <SelectItem key="0">No</SelectItem>
                </Select>
            );
        }
        return (
            <Input aria-label="Value" size="sm" className="flex-1 min-w-40" value={rule.value}
                   placeholder={type === "date" ? "2020-01-31, or -30d for the last 30 days" : type === "integer" ? "Number" : "Text"}
                   onValueChange={v => onChange({...rule, value: v})}/>
        );
    })();

    return (
        <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Field" size="sm" className="w-full sm:w-44" selectedKeys={rule.field ? [rule.field] : []}
                    onSelectionChange={k => {
                        const key = String([...k][0] ?? "");
                        const next = fields.find(f => f.key === key);
                        const firstOp = (operators[next?.type ?? ""] ?? [{key: "="}])[0].key;
                        onChange({field: key, op: firstOp, value: ""});
                    }}>
                {fields.map(f => <SelectItem key={f.key}>{f.title}</SelectItem>)}
            </Select>
            <Select aria-label="Operator" size="sm" className="w-36" selectedKeys={[rule.op]}
                    onSelectionChange={k => onChange({...rule, op: String([...k][0] ?? "=")})}>
                {ops.map(o => <SelectItem key={o.key}>{type === "date" ? DATE_OPS[o.key] ?? o.title : o.title}</SelectItem>)}
            </Select>
            {valueControl}
            <Button isIconOnly size="sm" variant="light" aria-label="Remove rule" onPress={onRemove}>
                <Icon icon="mdi:trash-can-outline" width="18" className="text-default-500"/>
            </Button>
        </div>
    );
}

/**
 * Build or change a smart playlist or smart collection: rules on library
 * fields, match all or any, sort and limit, with a live count of matches.
 * Pass `existing` to edit a saved list's filter; its name stays as it is.
 */
export default function SmartListModal({kind, onClose, sectionId: fixedSection, existing}: {
    kind: Kind;
    onClose: () => void;
    /** Collections live in one library; playlists may pick any. */
    sectionId?: string;
    existing?: { id: string; title: string; filter: SmartFilter | null };
}) {
    const navigate = useNavigate();
    const qc = useQueryClient();
    const {data: libraries} = useLibraries();
    const usable = (libraries ?? []).filter(l => ["movie", "show", "artist"].includes(l.type));

    const initial = existing?.filter;
    const [title, setTitle] = useState(existing?.title ?? "");
    const [sectionId, setSectionId] = useState(initial?.sectionId ?? fixedSection ?? "");
    const library = usable.find(l => l.key === sectionId);
    const types = itemTypesFor(library?.type);
    const [itemType, setItemType] = useState<SmartItemType>(initial?.itemType ?? types[0].key);
    const [rules, setRules] = useState<SmartRule[]>(initial?.rules ?? []);
    const [matchAny, setMatchAny] = useState(initial?.matchAny ?? false);
    const [sort, setSort] = useState(initial?.sort ?? "");
    const [limit, setLimit] = useState(initial?.limit ? String(initial.limit) : "");

    useEffect(() => {
        if (!sectionId && usable.length) setSectionId(usable[0].key);
    }, [sectionId, usable]);
    useEffect(() => {
        if (library && !types.some(t => t.key === itemType)) setItemType(types[0].key);
    }, [library, types, itemType]);

    const {data: catalog, isLoading: catalogLoading} = useQuery({
        queryKey: ["plex", "filter-catalog", sectionId, itemType],
        queryFn: () => smartApi.catalog(sectionId, itemType),
        enabled: !!sectionId,
        staleTime: 300_000,
    });

    const complete = rules.filter(r => r.field && r.op && r.value !== "");
    const filter: SmartFilter = useMemo(() => ({
        sectionId,
        itemType,
        rules: complete,
        matchAny,
        sort: sort || undefined,
        limit: limit ? Math.max(1, Math.min(10000, Number(limit) || 0)) || undefined : undefined,
    }), [sectionId, itemType, JSON.stringify(complete), matchAny, sort, limit]); // eslint-disable-line react-hooks/exhaustive-deps
    const debounced = useDebounced(filter, 400);
    const {data: preview, isFetching: previewing, isError: previewFailed} = useQuery({
        queryKey: ["plex", "filter-preview", debounced],
        queryFn: () => smartApi.preview(debounced),
        enabled: !!debounced.sectionId,
        staleTime: 30_000,
    });

    const save = useMutation({
        mutationFn: async () => {
            if (existing) {
                if (kind === "playlist") await smartApi.editPlaylist(existing.id, filter);
                else await smartApi.editCollection(existing.id, filter);
                return existing.id;
            }
            const made = kind === "playlist"
                ? await smartApi.createPlaylist(title.trim(), filter)
                : await smartApi.createCollection(title.trim(), filter);
            return made.ratingKey;
        },
        onSuccess: (id) => {
            qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(existing ? "Rules saved" : `Created ${kind === "playlist" ? "smart playlist" : "smart collection"} "${title.trim()}"`);
            onClose();
            if (!existing && id) navigate(kind === "playlist" ? `/playlist/${id}` : `/collection/${id}`);
        },
        onError: (err) => toast.error(`Could not save: ${err instanceof Error ? err.message : String(err)}`),
    });

    const noun = kind === "playlist" ? "smart playlist" : "smart collection";
    const sortKey = sort.split(":")[0];
    const sortDir = sort.includes(":") ? sort.split(":")[1] : "asc";

    return (
        <Modal isOpen onClose={onClose} size="3xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <form className="contents" onSubmit={(e) => {
                    e.preventDefault();
                    save.mutate();
                }}>
                    <ModalHeader className="flex flex-col gap-0.5">
                        <span>{existing ? `Edit rules for "${existing.title}"` : `New ${noun}`}</span>
                        <span className="text-sm font-normal text-default-500">
                            Plex keeps it up to date as your library changes.
                        </span>
                    </ModalHeader>
                    <ModalBody className="gap-5">
                        {!existing && (
                            <Input label="Name" labelPlacement="outside" placeholder={kind === "playlist" ? "Unwatched 90s sci-fi" : "Added this month"}
                                   value={title} onValueChange={setTitle} maxLength={200} isRequired autoFocus/>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <Select label="Library" labelPlacement="outside" placeholder="Choose a library"
                                    selectedKeys={sectionId ? [sectionId] : []} isDisabled={!!fixedSection || !!existing}
                                    onSelectionChange={k => {
                                        setSectionId(String([...k][0] ?? ""));
                                        setRules([]);
                                        setSort("");
                                    }}>
                                {usable.map(l => <SelectItem key={l.key}>{l.title}</SelectItem>)}
                            </Select>
                            <Select label="Contains" labelPlacement="outside" selectedKeys={[itemType]}
                                    isDisabled={types.length < 2}
                                    onSelectionChange={k => {
                                        setItemType(String([...k][0] ?? types[0].key) as SmartItemType);
                                        setRules([]);
                                        setSort("");
                                    }}>
                                {types.map(t => <SelectItem key={t.key}>{t.label}</SelectItem>)}
                            </Select>
                        </div>

                        <section className="rounded-large bg-content2/50 ring-1 ring-white/5 p-4 flex flex-col gap-3">
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span>Match</span>
                                <Tabs size="sm" radius="full" aria-label="Match" selectedKey={matchAny ? "any" : "all"}
                                      onSelectionChange={k => setMatchAny(k === "any")}>
                                    <Tab key="all" title="all"/>
                                    <Tab key="any" title="any"/>
                                </Tabs>
                                <span>of these rules</span>
                            </div>
                            {catalogLoading ? (
                                <Spinner size="sm" className="self-start"/>
                            ) : rules.length === 0 ? (
                                <p className="text-sm text-default-500">No rules yet, so every {types.find(t => t.key === itemType)?.label.toLowerCase().replace(/s$/, "")} in the library matches.</p>
                            ) : rules.map((rule, i) => (
                                <RuleRow key={i} rule={rule} fields={catalog?.fields ?? []} operators={catalog?.operators ?? {}}
                                         sectionId={sectionId} itemType={itemType}
                                         onChange={r => setRules(rs => rs.map((x, j) => j === i ? r : x))}
                                         onRemove={() => setRules(rs => rs.filter((_, j) => j !== i))}/>
                            ))}
                            <Button size="sm" variant="flat" className="self-start" isDisabled={!catalog || rules.length >= 30}
                                    startContent={<Icon icon="mdi:plus" width="16"/>}
                                    onPress={() => {
                                        const first = catalog?.fields[0];
                                        setRules(rs => [...rs, {field: first?.key ?? "", op: (catalog?.operators[first?.type ?? ""] ?? [{key: "="}])[0].key, value: ""}]);
                                    }}>
                                Add rule
                            </Button>
                        </section>

                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_10rem] gap-3 items-end">
                            <Select label="Sort by" labelPlacement="outside" placeholder="Plex's default"
                                    selectedKeys={sortKey ? [sortKey] : []}
                                    onSelectionChange={k => {
                                        const key = String([...k][0] ?? "");
                                        if (!key) return setSort("");
                                        if (key === "random") return setSort("random");
                                        const dir = catalog?.sorts.find(s => s.key === key)?.defaultDirection ?? "asc";
                                        setSort(`${key}:${dir}`);
                                    }}>
                                {[...(catalog?.sorts ?? []), {key: "random", title: "Randomly"}].map(s => <SelectItem key={s.key}>{s.title}</SelectItem>)}
                            </Select>
                            <Button isIconOnly variant="flat" aria-label={sortDir === "asc" ? "Ascending" : "Descending"}
                                    isDisabled={!sortKey || sortKey === "random"}
                                    onPress={() => setSort(`${sortKey}:${sortDir === "asc" ? "desc" : "asc"}`)}>
                                <Icon icon={sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"} width="18"/>
                            </Button>
                            <Input label="Limit" labelPlacement="outside" placeholder="No limit" type="number" min={1} max={10000}
                                   value={limit} onValueChange={setLimit}/>
                        </div>

                        <section aria-live="polite" className="flex flex-col gap-2">
                            <div className="text-sm flex items-center gap-2">
                                {previewFailed ? (
                                    <span className="text-danger">Plex couldn't run these rules. Check the values.</span>
                                ) : preview ? (
                                    <><span className="font-semibold tabular-nums">{preview.total.toLocaleString()}</span> {preview.total === 1 ? "item matches" : "items match"}</>
                                ) : "Counting…"}
                                {previewing && <Spinner size="sm"/>}
                            </div>
                            {!!preview?.items.length && (
                                <div className="flex gap-2 overflow-x-auto pb-1">
                                    {preview.items.map(item => {
                                        const src = plexImage(item.thumb, 120, 180);
                                        return (
                                            <div key={item.ratingKey} className="shrink-0 w-[72px]" title={item.title}>
                                                <div className="aspect-[2/3] rounded-md overflow-hidden bg-content2">
                                                    {src && <img src={src} alt="" loading="lazy" className="w-full h-full object-cover"/>}
                                                </div>
                                                <p className="mt-1 text-[11px] text-default-500 truncate">{item.title}</p>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button type="submit" color="primary" isLoading={save.isPending}
                                isDisabled={!sectionId || (!existing && !title.trim()) || previewFailed}>
                            {existing ? "Save rules" : "Create"}
                        </Button>
                    </ModalFooter>
                </form>
            </ModalContent>
        </Modal>
    );
}
