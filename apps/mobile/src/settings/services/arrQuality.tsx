// Sonarr's and Radarr's quality settings, as on the web's ArrSettingsPage:
// quality profiles, quality sizes, custom formats, delay profiles and
// (Sonarr's) release profiles.
import {useEffect, useState} from "react";
import {Pressable, Share, Text, View} from "react-native";
import {type ArrField, type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, toast} from "@playarr/ui-native";
import {Chips, configFields, type Json, type Tag, TagRow, tagName, useArr, useArrMutation} from "./arrKit";
import {
    ask, Editor, EditorField, errorText, type Field, Group, humanize, Loading, Note, NumberInput, OptionSheet, Problem, SaveBar, SelectRow,
    SettingRow, Toggle, ToggleRow,
} from "./kit";

/* Quality profiles ───────────────────────────────────────────────────────── */

type QualityItem = { id?: number; name?: string; quality?: { id: number; name: string }; items: QualityItem[]; allowed: boolean };
type Profile = {
    id?: number; name: string; upgradeAllowed: boolean; cutoff: number; items: QualityItem[];
    minFormatScore?: number; cutoffFormatScore?: number; minUpgradeFormatScore?: number;
    formatItems?: { format: number; name: string; score: number }[];
    [key: string]: unknown;
};

const itemId = (q: QualityItem) => q.quality?.id ?? q.id ?? 0;
const itemName = (q: QualityItem) => q.quality?.name ?? q.name ?? "?";

function ProfileEditor({svc, initial, onClose}: { svc: ArrService; initial: Profile; onClose: () => void }) {
    const [p, setP] = useState<Profile>(initial);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: Profile) => (isNew ? sapi.arrPost(svc, "qualityprofile", body) : sapi.arrPut(svc, `qualityprofile/${body.id}`, body)), "Profile saved");
    const remove = useArrMutation(svc, () => sapi.arrDelete(svc, `qualityprofile/${initial.id}`), "Profile deleted");
    // The arrs list qualities lowest first; show the best first, as they do.
    const items = [...p.items].reverse();
    const allowed = items.filter(q => q.allowed);
    const toggle = (target: QualityItem) => setP({...p, items: p.items.map(q => (q === target ? {...q, allowed: !q.allowed} : q))});
    return (
        <Editor isOpen onClose={onClose} title={isNew ? "New quality profile" : p.name}
                action={<Button size="sm" color="primary" isLoading={save.isPending} isDisabled={!p.name.trim() || allowed.length === 0}
                                onPress={() => save.mutate(p, {onSuccess: onClose})}>Save</Button>}
                footer={!isNew ? <Button variant="light" color="danger" icon="mdi:trash-can-outline" isLoading={remove.isPending}
                                         onPress={() => ask(`Delete ${p.name}?`, "Series or movies using it must be moved to another profile first.", "Delete",
                                             () => remove.mutate(undefined, {onSuccess: onClose}))}>Delete</Button> : undefined}>
            <EditorField><Input label="Name" value={p.name} onChangeText={name => setP({...p, name})}/></EditorField>
            <Group title="Upgrades">
                <SelectRow title="Upgrade until" options={allowed.map(q => ({value: String(itemId(q)), label: itemName(q)}))}
                           value={String(p.cutoff)} onChange={v => setP({...p, cutoff: Number(v)})}/>
                <SettingRow field={{key: "upgradeAllowed", label: "Upgrades allowed", kind: "bool", help: "Keep looking for better releases until the cutoff is met"}}
                            value={p.upgradeAllowed} onChange={v => setP({...p, upgradeAllowed: !!v})}/>
                {typeof p.minFormatScore === "number" ? (
                    <SettingRow field={{key: "minFormatScore", label: "Minimum custom format score", kind: "number"}}
                                value={p.minFormatScore} onChange={v => setP({...p, minFormatScore: Number(v ?? 0)})}/>
                ) : null}
                {typeof p.cutoffFormatScore === "number" ? (
                    <SettingRow field={{key: "cutoffFormatScore", label: "Upgrade until custom format score", kind: "number"}}
                                value={p.cutoffFormatScore} onChange={v => setP({...p, cutoffFormatScore: Number(v ?? 0)})}/>
                ) : null}
            </Group>
            <Group title="Qualities">
                {items.map(q => (
                    <Pressable key={`${itemId(q)}-${itemName(q)}`} accessibilityRole="checkbox" accessibilityState={{checked: q.allowed}}
                               onPress={() => toggle(q)} className="flex-row items-center gap-3 px-4 py-3">
                        <Icon icon={q.allowed ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} size={20}
                              color={q.allowed ? colors.primary.DEFAULT : colors.default[400]}/>
                        <View className="flex-1">
                            <Text className="text-foreground text-sm">{itemName(q)}</Text>
                            {q.items.length > 0 ? <Text className="text-default-500 text-xs">{q.items.map(itemName).join(", ")}</Text> : null}
                        </View>
                    </Pressable>
                ))}
            </Group>
            {(p.formatItems?.length ?? 0) > 0 ? (
                <Group title="Custom format scores">
                    {p.formatItems!.map((f, i) => (
                        <View key={f.format} className="flex-row items-center gap-3 px-4 py-2">
                            <Text className="flex-1 text-foreground text-sm" numberOfLines={2}>{f.name}</Text>
                            <View className="w-24">
                                <NumberInput label={`${f.name} score`} value={f.score}
                                             onChange={v => setP({...p, formatItems: p.formatItems!.map((x, j) => (j === i ? {...x, score: v ?? 0} : x))})}/>
                            </View>
                        </View>
                    ))}
                </Group>
            ) : null}
        </Editor>
    );
}

export function QualityProfiles({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<Profile[]>(svc, "qualityprofile");
    const [editing, setEditing] = useState<Profile | null>(null);
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">Which qualities to grab, and when to stop upgrading</Text>
            <Group title="Quality profiles">
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.map(p => {
                    const allowed = [...p.items].reverse().filter(q => q.allowed);
                    const cutoff = allowed.find(q => itemId(q) === p.cutoff);
                    return (
                        <Pressable key={p.id} onPress={() => setEditing(p)} accessibilityRole="button" className="pl-4 pr-2 py-3 gap-2">
                            <View className="flex-row items-center gap-1">
                                <Text className="flex-1 text-foreground text-sm font-medium" numberOfLines={1}>{p.name}</Text>
                                <Button size="sm" variant="light" pill icon="mdi:content-copy" accessibilityLabel={`Copy ${p.name}`}
                                        onPress={() => setEditing({...p, id: undefined, name: `${p.name} (copy)`})}/>
                            </View>
                            <Chips>
                                {allowed.slice(0, 6).map(q => (
                                    <Chip key={`${itemId(q)}-${itemName(q)}`} color={q === cutoff ? "primary" : "default"}>{itemName(q)}</Chip>
                                ))}
                                {allowed.length > 6 ? <Chip>{`+${allowed.length - 6}`}</Chip> : null}
                            </Chips>
                            <Text className="text-default-500 text-xs">{p.upgradeAllowed ? `Upgrades until ${cutoff ? itemName(cutoff) : "the cutoff"}` : "No upgrades"}</Text>
                        </Pressable>
                    );
                })}
            </Group>
            {editing ? <ProfileEditor svc={svc} initial={editing} onClose={() => setEditing(null)}/> : null}
        </>
    );
}

/* Quality sizes ──────────────────────────────────────────────────────────── */

type Definition = { id: number; quality: { id: number; name: string }; title: string; weight: number; minSize: number; maxSize: number | null; preferredSize: number | null };
const SIZES = [["minSize", "Min"], ["preferredSize", "Preferred"], ["maxSize", "Max"]] as const;

export function QualityDefinitions({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<Definition[]>(svc, "qualitydefinition");
    const [rows, setRows] = useState<Definition[]>([]);
    useEffect(() => setRows(data ?? []), [data]);
    const dirty = JSON.stringify(rows) !== JSON.stringify(data ?? []);
    const save = useArrMutation(svc, (list: Definition[]) => sapi.arrPut(svc, "qualitydefinition/update", list), "Quality sizes saved");
    const edit = (id: number, key: typeof SIZES[number][0], v: number | null) =>
        setRows(rs => rs.map(r => (r.id === id ? {...r, [key]: v == null ? (key === "minSize" ? 0 : null) : v} : r)));
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">Size limits per quality, in megabytes per minute of runtime. Empty means unlimited.</Text>
            <Group title="Quality sizes">
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : [...rows].sort((a, b) => b.weight - a.weight).map(r => (
                    <View key={r.id} className="px-4 py-3 gap-2">
                        <Text className="text-foreground text-sm font-medium">{r.title}</Text>
                        <View className="flex-row gap-2">
                            {SIZES.map(([k, label]) => (
                                <View key={k} className="flex-1 gap-1">
                                    <Text className="text-default-500 text-[11px]">{label}</Text>
                                    <NumberInput label={`${r.title} ${humanize(k)}`} value={r[k]} placeholder={k === "minSize" ? "0" : "∞"} onChange={v => edit(r.id, k, v)}/>
                                </View>
                            ))}
                        </View>
                    </View>
                ))}
                {data ? <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(rows)} onReset={() => setRows(data ?? [])}/> : null}
            </Group>
        </>
    );
}

/* Custom formats ─────────────────────────────────────────────────────────── */

type Spec = { id?: number; name: string; implementation: string; implementationName?: string; negate: boolean; required: boolean; fields: ArrField[]; infoLink?: string };
type CustomFormat = { id?: number; name: string; includeCustomFormatWhenRenaming?: boolean; specifications: Spec[] };

/**
 * Turn a pasted custom format (the arr's own export, or a TRaSH guide's,
 * whose fields are `{"value": …}`) into one the arr takes, using the
 * schema's fields for anything the paste leaves out.
 */
function fromPaste(text: string, schema: Spec[]): CustomFormat {
    const raw = JSON.parse(text) as Json;
    if (typeof raw.name !== "string" || !Array.isArray(raw.specifications)) throw new Error("That isn't a custom format: it needs a name and specifications");
    const specifications = (raw.specifications as Json[]).map(s => {
        const base = schema.find(x => x.implementation === s.implementation);
        if (!base) throw new Error(`Unknown condition kind ${String(s.implementation)}`);
        const given = Array.isArray(s.fields)
            ? Object.fromEntries((s.fields as { name: string; value: unknown }[]).map(f => [f.name, f.value]))
            : (s.fields as Json | undefined) ?? {};
        return {
            ...base, name: String(s.name ?? base.implementationName), negate: !!s.negate, required: !!s.required,
            fields: base.fields.map(f => (f.name in given ? {...f, value: given[f.name]} : f)),
        };
    });
    return {name: raw.name, includeCustomFormatWhenRenaming: !!raw.includeCustomFormatWhenRenaming, specifications};
}

/** What the arr's own export looks like, for copying elsewhere. */
const toExport = (cf: CustomFormat) => JSON.stringify({
    name: cf.name, includeCustomFormatWhenRenaming: !!cf.includeCustomFormatWhenRenaming,
    specifications: cf.specifications.map(s => ({
        name: s.name, implementation: s.implementation, negate: s.negate, required: s.required,
        fields: Object.fromEntries(s.fields.map(f => [f.name, f.value])),
    })),
}, null, 2);

/** One field of a condition as a settings row. */
function specField(f: ArrField): Field {
    const label = f.label || humanize(f.name);
    if (f.type === "checkbox") return {key: f.name, label, kind: "bool"};
    if (f.type === "select" && f.selectOptions?.length) {
        return {key: f.name, label, kind: "select", options: f.selectOptions.map(o => ({value: String(o.value), label: o.name}))};
    }
    if (f.type === "number") return {key: f.name, label, kind: "number", unit: f.unit};
    return {key: f.name, label, kind: "text"};
}

function CustomFormatEditor({svc, initial, schema, onClose}: { svc: ArrService; initial: CustomFormat; schema: Spec[]; onClose: () => void }) {
    const [cf, setCf] = useState<CustomFormat>(initial);
    const [pasting, setPasting] = useState(false);
    const [paste, setPaste] = useState("");
    const [adding, setAdding] = useState(false);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: CustomFormat) =>
        isNew ? sapi.arrPost(svc, "customformat", body) : sapi.arrPut(svc, `customformat/${body.id}`, body), "Custom format saved");
    const setSpec = (i: number, change: Partial<Spec>) => setCf(c => ({...c, specifications: c.specifications.map((s, j) => (j === i ? {...s, ...change} : s))}));
    const setField = (i: number, name: string, value: unknown) =>
        setCf(c => ({...c, specifications: c.specifications.map((s, j) => (j === i ? {...s, fields: s.fields.map(f => (f.name === name ? {...f, value} : f))} : s))}));
    const add = (implementation: string) => {
        const base = schema.find(s => s.implementation === implementation);
        if (base) setCf(c => ({...c, specifications: [...c.specifications, {...base, name: "", negate: false, required: false}]}));
    };
    const incomplete = !cf.name.trim() || cf.specifications.length === 0 || cf.specifications.some(s => !s.name.trim());
    const applyPaste = () => {
        try {
            const parsed = fromPaste(paste, schema);
            setCf(c => ({...parsed, id: c.id}));
            setPasting(false);
            setPaste("");
        } catch (e) {
            toast.error(errorText(e));
        }
    };

    return (
        <Editor isOpen onClose={onClose} title={isNew ? "New custom format" : cf.name}
                action={<Button size="sm" color="primary" isLoading={save.isPending} isDisabled={incomplete}
                                onPress={() => save.mutate(cf, {onSuccess: onClose})}>Save</Button>}
                footer={<>
                    <Button size="sm" variant="light" icon="mdi:code-json" onPress={() => setPasting(v => !v)}>Paste JSON</Button>
                    {cf.specifications.length > 0 ? (
                        <Button size="sm" variant="light" icon="mdi:share-variant-outline"
                                onPress={() => void Share.share({message: toExport(cf)}).catch(() => toast.error("Couldn't share"))}>Share JSON</Button>
                    ) : null}
                </>}>
            <EditorField><Input label="Name" value={cf.name} onChangeText={name => setCf({...cf, name})}/></EditorField>
            <Group title="Format">
                <ToggleRow title="Use in file names" value={!!cf.includeCustomFormatWhenRenaming} onChange={v => setCf({...cf, includeCustomFormatWhenRenaming: v})}/>
            </Group>
            {pasting ? (
                <EditorField>
                    <View className="gap-2">
                        <Input label="Custom format JSON" multiline value={paste} onChangeText={setPaste} autoCapitalize="none" autoCorrect={false}
                               placeholder='{"name": "…", "specifications": […]}'/>
                        <View className="flex-row justify-end gap-2">
                            <Button size="sm" variant="light" onPress={() => setPasting(false)}>Cancel</Button>
                            <Button size="sm" color="primary" isDisabled={!paste.trim()} onPress={applyPaste}>Use this</Button>
                        </View>
                    </View>
                </EditorField>
            ) : (
                <>
                    <Text className="text-default-500 text-xs px-5 -mb-3">
                        A release has this format when every required condition matches and, of each kind, at least one other does.
                    </Text>
                    {cf.specifications.map((s, i) => (
                        <Group key={i} title={s.implementationName ?? s.implementation}
                               right={<Button size="sm" variant="light" pill icon="mdi:trash-can-outline" accessibilityLabel={`Remove ${s.name || "condition"}`}
                                              onPress={() => setCf(c => ({...c, specifications: c.specifications.filter((_, j) => j !== i)}))}/>}>
                            <View className="px-4 py-3">
                                <Input label="Condition name" value={s.name} onChangeText={name => setSpec(i, {name})} error={!s.name.trim() ? "Needs a name" : undefined}/>
                            </View>
                            <ToggleRow title="Must not match" value={s.negate} onChange={negate => setSpec(i, {negate})}/>
                            <ToggleRow title="Required" value={s.required} onChange={required => setSpec(i, {required})}/>
                            {s.fields.filter(f => f.hidden !== "hidden").map(f => (
                                <SettingRow key={f.name} field={specField(f)}
                                            value={f.type === "select" && f.selectOptions?.length ? (f.value == null ? "" : String(f.value)) : f.value}
                                            onChange={v => setField(i, f.name, f.type === "select"
                                                ? (f.selectOptions?.find(o => String(o.value) === String(v))?.value ?? v)
                                                : f.type === "number" ? (v ?? 0) : v)}/>
                            ))}
                        </Group>
                    ))}
                    {cf.specifications.length === 0 ? <Note>No conditions yet.</Note> : null}
                    <View className="px-4 flex-row">
                        <Button variant="flat" icon="mdi:plus" onPress={() => setAdding(true)}>Add a condition</Button>
                    </View>
                    <OptionSheet isOpen={adding} title="Add a condition" value=""
                                 options={schema.map(s => ({value: s.implementation, label: s.implementationName ?? s.implementation}))}
                                 onPick={add} onClose={() => setAdding(false)}/>
                </>
            )}
        </Editor>
    );
}

export function CustomFormats({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<CustomFormat[]>(svc, "customformat");
    const {data: schema = []} = useArr<Spec[]>(svc, "customformat/schema");
    const [editing, setEditing] = useState<CustomFormat | null>(null);
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `customformat/${id}`), "Custom format deleted");
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">
                Release traits that quality profiles score, such as HDR, a release group or a language. Give each a score in a quality profile.
            </Text>
            <Group title="Custom formats" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" isDisabled={!schema.length}
                                                         onPress={() => setEditing({name: "", includeCustomFormatWhenRenaming: false, specifications: []})}>Add</Button>}>
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <Note>None yet.</Note> : data.map(f => (
                    <Pressable key={f.id} onPress={() => setEditing(f)} accessibilityRole="button" className="flex-row items-center gap-2 pl-4 pr-2 py-3">
                        <View className="flex-1 gap-0.5">
                            <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{f.name}</Text>
                            <Text className="text-default-500 text-xs">
                                {f.specifications.length} {f.specifications.length === 1 ? "condition" : "conditions"}
                                {f.includeCustomFormatWhenRenaming ? " · in file names" : ""}
                            </Text>
                        </View>
                        <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${f.name}`}
                                onPress={() => ask(`Delete ${f.name}?`, "Quality profiles lose the score they give it, and releases stop being matched against it.",
                                    "Delete", () => remove.mutate(f.id!))}/>
                    </Pressable>
                ))}
            </Group>
            {editing ? <CustomFormatEditor svc={svc} initial={editing} schema={schema} onClose={() => setEditing(null)}/> : null}
        </>
    );
}

/* Delay profiles ─────────────────────────────────────────────────────────── */

type DelayProfile = Json & { id: number; order: number; tags: number[] };

function DelayProfileEditor({svc, initial, tags, onClose}: { svc: ArrService; initial: DelayProfile; tags: Tag[]; onClose: () => void }) {
    const [p, setP] = useState<DelayProfile>(initial);
    const save = useArrMutation(svc, (body: DelayProfile) => sapi.arrPut(svc, `delayprofile/${body.id}`, body), "Delay profile saved");
    return (
        <Editor isOpen onClose={onClose} title="Delay profile"
                action={<Button size="sm" color="primary" isLoading={save.isPending} onPress={() => save.mutate(p, {onSuccess: onClose})}>Save</Button>}>
            <Group title="Delay">
                {configFields(svc, p, ["order"]).map(f => <SettingRow key={f.key} field={f} value={p[f.key]} onChange={v => setP({...p, [f.key]: v})}/>)}
                {p.id !== 1 ? <TagRow tags={tags} value={p.tags ?? []} onChange={t => setP({...p, tags: t})}/> : null}
            </Group>
        </Editor>
    );
}

export function DelayProfiles({svc, tags}: { svc: ArrService; tags: Tag[] }) {
    const {data, isLoading, error} = useArr<DelayProfile[]>(svc, "delayprofile");
    const [editing, setEditing] = useState<DelayProfile | null>(null);
    const minutes = (m: unknown) => (Number(m) ? `${m} min` : "No delay");
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">Wait before grabbing, so a better release has time to appear</Text>
            <Group title="Delay profiles">
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : [...data].sort((a, b) => a.order - b.order).map(p => (
                    <Pressable key={p.id} onPress={() => setEditing(p)} accessibilityRole="button" className="px-4 py-3 gap-1.5">
                        <View className="flex-row items-center gap-2">
                            <Text className="flex-1 text-foreground text-sm font-medium">Prefers {humanize(String(p.preferredProtocol ?? ""))}</Text>
                            <Icon icon="mdi:pencil-outline" size={18} color={colors.default[400]}/>
                        </View>
                        <Text className="text-default-500 text-xs">
                            Usenet {p.enableUsenet ? minutes(p.usenetDelay) : "off"} · Torrent {p.enableTorrent ? minutes(p.torrentDelay) : "off"}
                        </Text>
                        <Chips>
                            {p.tags?.length ? p.tags.map(t => <Chip key={t} icon="mdi:tag-outline">{tagName(tags, t)}</Chip>) : <Chip>Everything</Chip>}
                        </Chips>
                    </Pressable>
                ))}
            </Group>
            {editing ? <DelayProfileEditor svc={svc} initial={editing} tags={tags} onClose={() => setEditing(null)}/> : null}
        </>
    );
}

/* Release profiles (Sonarr) ──────────────────────────────────────────────── */

type ReleaseProfile = { id?: number; name?: string; enabled: boolean; required: string[]; ignored: string[]; indexerId: number; tags: number[] };
const terms = (list: unknown) => (Array.isArray(list) ? list.map(t => (typeof t === "string" ? t : (t as { key?: string }).key ?? "")).filter(Boolean) : []);
const split = (v: string) => v.split(",").map(s => s.trim()).filter(Boolean);

/** A comma-separated list typed freely, split only when it leaves the field. */
function TermsInput({label, description, value, onChange}: { label: string; description: string; value: string[]; onChange: (v: string[]) => void }) {
    const [text, setText] = useState(value.join(", "));
    return <Input label={label} description={description} value={text} autoCapitalize="none" autoCorrect={false}
                  onChangeText={t => {
                      setText(t);
                      onChange(split(t));
                  }}/>;
}

export function ReleaseProfiles({svc, tags}: { svc: ArrService; tags: Tag[] }) {
    const {data, isLoading, error} = useArr<ReleaseProfile[]>(svc, "releaseprofile");
    const [editing, setEditing] = useState<ReleaseProfile | null>(null);
    const save = useArrMutation(svc, (p: ReleaseProfile) => (p.id ? sapi.arrPut(svc, `releaseprofile/${p.id}`, p) : sapi.arrPost(svc, "releaseprofile", p)), "Release profile saved");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `releaseprofile/${id}`), "Release profile deleted");
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">Words a release must have, or must not have, to be grabbed</Text>
            <Group title="Release profiles" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus"
                                                           onPress={() => setEditing({enabled: true, required: [], ignored: [], indexerId: 0, tags: [], name: ""})}>Add</Button>}>
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <Note>None yet.</Note> : data.map(p => (
                    <Pressable key={p.id} onPress={() => setEditing(p)} accessibilityRole="button" className="px-4 py-3 gap-1.5">
                        <Text className="text-foreground text-sm font-medium">{p.name || "Unnamed"}{!p.enabled ? <Text className="text-default-500 font-normal"> (off)</Text> : null}</Text>
                        <Chips>
                            {terms(p.required).map(t => <Chip key={`r-${t}`} color="success">{t}</Chip>)}
                            {terms(p.ignored).map(t => <Chip key={`i-${t}`} color="danger">{t}</Chip>)}
                        </Chips>
                    </Pressable>
                ))}
            </Group>
            {editing ? (
                <Editor isOpen onClose={() => setEditing(null)} title={editing.id ? editing.name || "Release profile" : "New release profile"}
                        action={<Button size="sm" color="primary" isLoading={save.isPending}
                                        onPress={() => save.mutate(editing, {onSuccess: () => setEditing(null)})}>Save</Button>}
                        footer={editing.id ? <Button variant="light" color="danger" icon="mdi:trash-can-outline" isLoading={remove.isPending}
                                                     onPress={() => ask(`Delete ${editing.name || "this release profile"}?`, "Releases stop being checked against its words.",
                                                         "Delete", () => remove.mutate(editing.id!, {onSuccess: () => setEditing(null)}))}>Delete</Button> : undefined}>
                    <EditorField><Input label="Name" value={editing.name ?? ""} onChangeText={name => setEditing({...editing, name})}/></EditorField>
                    <Group title="Profile">
                        <View className="flex-row items-center gap-4 px-4 py-3">
                            <Text className="flex-1 text-foreground text-sm font-medium">Enabled</Text>
                            <Toggle value={editing.enabled} onChange={enabled => setEditing({...editing, enabled})} label="Enabled"/>
                        </View>
                        <TagRow tags={tags} value={editing.tags ?? []} onChange={t => setEditing({...editing, tags: t})}/>
                    </Group>
                    <EditorField>
                        <View className="gap-4">
                            <TermsInput label="Must contain" description="Comma-separated; a release needs at least one"
                                        value={terms(editing.required)} onChange={required => setEditing(e => e && {...e, required})}/>
                            <TermsInput label="Must not contain" description="Comma-separated; a release with any of these is rejected"
                                        value={terms(editing.ignored)} onChange={ignored => setEditing(e => e && {...e, ignored})}/>
                        </View>
                    </EditorField>
                </Editor>
            ) : null}
        </>
    );
}
