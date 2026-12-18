// Sonarr's and Radarr's providers (indexers, download clients, import
// lists, connections and metadata), as the web's ProviderCard: a list of
// them, a picker of kinds to add from the arr's schema, and an editor with
// the provider's own fields, test and delete.
import {useState} from "react";
import {Pressable, Text, View} from "react-native";
import {type ArrProvider, type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, toast} from "@playarr/ui-native";
import {arrField, Chips, fieldValue, HELP, type Tag, TagRow, tagName, toFieldValue, UNITS, useArr, useArrMutation} from "./arrKit";
import {ask, Editor, EditorField, errorText, type Field, Group, humanize, inferField, Loading, Note, Problem, SettingRow, ToggleRow} from "./kit";

/** Provider-level switches and numbers worth showing, beside the fields. */
const PROVIDER_SKIP = /^(id|implementation|implementationName|configContract|infoLink|message|presets|fields|tags|protocol|supports.*|name|privacy)$/;

function providerFields(p: ArrProvider): Field[] {
    return Object.entries(p)
        .filter(([k, v]) => !PROVIDER_SKIP.test(k) && (typeof v === "boolean" || typeof v === "number"))
        .map(([k, v]) => inferField(k, v, {help: HELP[k], unit: UNITS[k]}));
}

/** Flags that say whether a provider is in use, per kind. */
function enabledFlags(p: ArrProvider): string[] {
    const on: string[] = [];
    if (p.enable === true) on.push("Enabled");
    if (p.enableRss === true) on.push("RSS");
    if (p.enableAutomaticSearch === true) on.push("Automatic search");
    if (p.enableInteractiveSearch === true) on.push("Interactive search");
    if (p.enableAuto === true || p.enableAutomaticAdd === true) on.push("Adds automatically");
    for (const [k, v] of Object.entries(p)) {
        if (k.startsWith("on") && v === true && !k.startsWith("onHealth")) on.push(humanize(k.slice(2)));
    }
    return on.slice(0, 6);
}

function ProviderEditor({svc, kind, noun, initial, tags, onClose}: {
    svc: ArrService; kind: string; noun: string; initial: ArrProvider; tags: Tag[]; onClose: () => void;
}) {
    const [p, setP] = useState<ArrProvider>(initial);
    const [advanced, setAdvanced] = useState(false);
    const [testing, setTesting] = useState(false);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: ArrProvider) =>
        isNew ? sapi.arrPost(svc, kind, body) : sapi.arrPut(svc, `${kind}/${body.id}`, body), `${noun} saved`);
    const remove = useArrMutation(svc, () => sapi.arrDelete(svc, `${kind}/${initial.id}`), `${noun} deleted`);
    const setField = (name: string, value: unknown) =>
        setP(cur => ({...cur, fields: cur.fields.map(f => (f.name === name ? {...f, value} : f))}));
    const visible = p.fields
        .filter(f => f.hidden !== "hidden" && !(f.hidden === "hiddenIfNotSet" && (f.value == null || f.value === "")))
        .filter(f => advanced || !f.advanced)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const hasAdvanced = p.fields.some(f => f.advanced && f.hidden !== "hidden");

    const test = async () => {
        setTesting(true);
        try {
            await sapi.arrPost(svc, `${kind}/test`, p);
            toast.success(`${p.name || noun} works`);
        } catch (e) {
            toast.error(errorText(e));
        } finally {
            setTesting(false);
        }
    };

    return (
        <Editor isOpen onClose={onClose} title={isNew ? `Add ${noun.toLowerCase()}` : p.name} subtitle={p.implementationName ?? p.implementation}
                action={<Button size="sm" color="primary" isLoading={save.isPending} isDisabled={!p.name.trim()}
                                onPress={() => save.mutate(p, {onSuccess: onClose})}>Save</Button>}
                footer={<>
                    {!isNew ? <Button variant="light" color="danger" icon="mdi:trash-can-outline" isLoading={remove.isPending}
                                      onPress={() => ask(`Delete ${p.name}?`, `${noun} settings are removed from ${svc === "sonarr" ? "Sonarr" : "Radarr"}.`, "Delete",
                                          () => remove.mutate(undefined, {onSuccess: onClose}))}>Delete</Button> : null}
                    <View className="flex-1"/>
                    <Button variant="flat" icon="mdi:connection" isLoading={testing} onPress={test}>Test</Button>
                </>}>
            <EditorField><Input label="Name" value={p.name} onChangeText={name => setP({...p, name})}/></EditorField>
            <Group title="Use">
                {providerFields(p).map(f => (
                    <SettingRow key={f.key} field={f} value={p[f.key]} onChange={v => setP({...p, [f.key]: v})}/>
                ))}
                {Array.isArray(p.tags) ? <TagRow tags={tags} value={p.tags} onChange={t => setP({...p, tags: t})}/> : null}
            </Group>
            <Group title="Settings">
                {visible.map(f => f.type === "info" ? (
                    <Text key={f.name} className="text-default-500 text-sm px-4 py-3">{f.helpText ?? f.label}</Text>
                ) : (
                    <SettingRow key={f.name} field={arrField(f)} value={fieldValue(f)} onChange={v => setField(f.name, toFieldValue(f, v))}/>
                ))}
                {hasAdvanced ? <ToggleRow title="Show advanced settings" value={advanced} onChange={setAdvanced}/> : null}
            </Group>
        </Editor>
    );
}

function SchemaPicker({schema, noun, onPick, onClose}: { schema: ArrProvider[]; noun: string; onPick: (p: ArrProvider) => void; onClose: () => void }) {
    const [filter, setFilter] = useState("");
    const f = filter.toLowerCase();
    const list = schema
        .flatMap(s => [s, ...(s.presets ?? []).map(pr => ({...s, ...pr, fields: pr.fields ?? s.fields}))])
        .filter(s => (s.implementationName ?? s.implementation).toLowerCase().includes(f) || s.name?.toLowerCase().includes(f));
    return (
        <Editor isOpen onClose={onClose} title={`Add ${noun.toLowerCase()}`}>
            <EditorField><Input placeholder="Filter" value={filter} onChangeText={setFilter} autoCapitalize="none"/></EditorField>
            <Group title="Kinds">
                {list.map((s, i) => {
                    const named = !!s.name && s.name !== s.implementationName;
                    return (
                        <Pressable key={`${s.implementation}-${s.name}-${i}`} accessibilityRole="button" className="flex-row items-center gap-3 px-4 py-3"
                                   onPress={() => onPick({...s, id: undefined, name: s.name && s.name !== s.implementation ? s.name : (s.implementationName ?? s.implementation)})}>
                            <View className="flex-1 gap-0.5">
                                <Text className="text-foreground text-sm font-medium">{named ? s.name : (s.implementationName ?? s.implementation)}</Text>
                                {named ? <Text className="text-default-500 text-xs">{s.implementationName}</Text> : null}
                            </View>
                            <Icon icon="mdi:plus" size={20} color={colors.default[400]}/>
                        </Pressable>
                    );
                })}
            </Group>
        </Editor>
    );
}

export function ProviderGroup({svc, kind, title, noun, description, tags}: {
    svc: ArrService; kind: string; title: string; noun: string; description?: string; tags: Tag[];
}) {
    const {data, isLoading, error} = useArr<ArrProvider[]>(svc, kind);
    const [picking, setPicking] = useState(false);
    const [editing, setEditing] = useState<ArrProvider | null>(null);
    const schema = useArr<ArrProvider[]>(svc, `${kind}/schema`, picking);
    return (
        <>
            {description ? <Text className="text-default-500 text-sm px-5 -mb-3">{description}</Text> : null}
            <Group title={title} right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => {
                setPicking(true);
                if (schema.isError) void schema.refetch();
            }}>Add</Button>}>
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <Note>None yet.</Note> : data.map(p => {
                    const flags = enabledFlags(p);
                    const off = flags.length === 0;
                    return (
                        <Pressable key={p.id} onPress={() => setEditing(p)} accessibilityRole="button" className="px-4 py-3 gap-1.5">
                            <View className="flex-row items-center gap-2">
                                <View className={`w-2 h-2 rounded-full ${off ? "bg-default-400" : "bg-primary"}`}/>
                                <Text className="flex-1 text-foreground text-sm font-medium" numberOfLines={1}>{p.name}</Text>
                                <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
                            </View>
                            <Text className="text-default-500 text-xs">{p.implementationName ?? p.implementation}</Text>
                            <Chips>
                                {off ? <Chip>Off</Chip> : flags.map(f => <Chip key={f} color="primary">{f}</Chip>)}
                                {(p.tags ?? []).map(t => <Chip key={`t${t}`} icon="mdi:tag-outline">{tagName(tags, t)}</Chip>)}
                            </Chips>
                        </Pressable>
                    );
                })}
            </Group>
            {picking && schema.isLoading ? <Loading/> : null}
            {picking && schema.isError ? <Problem text={errorText(schema.error)}/> : null}
            {picking && schema.data ? (
                <SchemaPicker schema={schema.data} noun={noun} onClose={() => setPicking(false)}
                              onPick={p => {
                                  setPicking(false);
                                  setEditing(p);
                              }}/>
            ) : null}
            {editing ? <ProviderEditor svc={svc} kind={kind} noun={noun} initial={editing} tags={tags} onClose={() => setEditing(null)}/> : null}
        </>
    );
}
