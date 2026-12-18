// Sonarr's and Radarr's providers on the TV (indexers, download clients,
// import lists, connections and metadata), the phone's ProviderGroup
// (apps/mobile/src/settings/services/arrProviders.tsx): a list of them, a
// panel of kinds to add from the arr's schema, and an editor with the
// provider's own fields (secrets as the arr returns them, masked), Test and
// Delete.
import {useState} from "react";
import {type ArrProvider, ARR_NAME, type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, SidePanel, toast} from "@playarr/ui-native";
import {
    arrField, enabledFlags, errorText, fieldValue, providerFields, providerFromKind, providerKinds, type Tag, tagName, toFieldValue, useArr,
    useArrMutation, visibleProviderFields,
} from "@playarr/app-native";
import {Failed, Group, ListRow, Loading, Note, Row, TextRow, ToggleRow, useConfirm} from "../kit";
import {TagsRow} from "./arrConfig";
import {Editor, FieldRow} from "./ui";

function ProviderEditor({svc, kind, noun, initial, tags, onClose}: {
    svc: ArrService; kind: string; noun: string; initial: ArrProvider; tags: Tag[]; onClose: () => void;
}) {
    const confirm = useConfirm();
    const [p, setP] = useState<ArrProvider>(initial);
    const [advanced, setAdvanced] = useState(false);
    const [testing, setTesting] = useState(false);
    const isNew = !initial.id;
    const dirty = isNew || JSON.stringify(p) !== JSON.stringify(initial);
    const save = useArrMutation(svc, (body: ArrProvider) =>
        isNew ? sapi.arrPost(svc, kind, body) : sapi.arrPut(svc, `${kind}/${body.id}`, body), `${noun} saved`);
    const remove = useArrMutation(svc, () => sapi.arrDelete(svc, `${kind}/${initial.id}`), `${noun} deleted`);
    const setField = (name: string, value: unknown) =>
        setP(cur => ({...cur, fields: cur.fields.map(f => (f.name === name ? {...f, value} : f))}));
    const visible = visibleProviderFields(p, advanced);
    const hasAdvanced = p.fields.some(f => f.advanced && f.hidden !== "hidden");

    const test = async () => {
        if (testing) return;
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
        <Editor title={isNew ? `Add ${noun.toLowerCase()}` : p.name} subtitle={p.implementationName ?? p.implementation} onClose={onClose}
                dirty={dirty} onSave={() => save.mutate(p, {onSuccess: onClose})} saving={save.isPending} canSave={!!p.name.trim()}
                problem={!p.name.trim() ? "Give it a name" : null}
                extra={<>
                    {!isNew ? (
                        <Button variant="flat" color="danger" icon="mdi:trash-can-outline"
                                onPress={() => confirm.ask({
                                    title: `Delete ${p.name}?`, message: `${noun} settings are removed from ${ARR_NAME[svc]}.`, confirmLabel: "Delete",
                                    onConfirm: () => remove.mutate(undefined, {onSuccess: onClose}),
                                })}>Delete</Button>
                    ) : null}
                    <Button variant="flat" icon="mdi:connection" onPress={() => void test()}>{testing ? "Testing…" : "Test"}</Button>
                </>}>
            <Group title="Use">
                <TextRow label="Name" value={p.name} canBeEmpty={false} onChange={name => setP({...p, name})}/>
                {providerFields(p).map(f => <FieldRow key={f.key} field={f} value={p[f.key]} onChange={v => setP({...p, [f.key]: v})}/>)}
                {Array.isArray(p.tags) ? <TagsRow tags={tags} value={p.tags} onChange={t => setP({...p, tags: t})}/> : null}
            </Group>
            <Group title="Settings">
                {visible.map(f => f.type === "info" ? (
                    <Note key={f.name}>{f.helpText ?? f.label}</Note>
                ) : (
                    <FieldRow key={f.name} field={arrField(f)} value={fieldValue(f)} onChange={v => setField(f.name, toFieldValue(f, v))}/>
                ))}
                {hasAdvanced ? <ToggleRow label="Show advanced settings" value={advanced} onChange={setAdvanced}/> : null}
            </Group>
            {confirm.dialog}
        </Editor>
    );
}

/** The kinds of provider the arr can add, presets included, in a panel. */
function KindPanel({schema, noun, onPick, onClose}: { schema: ArrProvider[]; noun: string; onPick: (p: ArrProvider) => void; onClose: () => void }) {
    const [filter, setFilter] = useState("");
    const list = providerKinds(schema, filter);
    return (
        <SidePanel isOpen onClose={onClose} title={`Add ${noun.toLowerCase()}`}>
            <TextRow label="Filter" value={filter} empty="All kinds" webPath={false} onChange={setFilter}/>
            {list.length ? list.map((s, i) => {
                const named = !!s.name && s.name !== s.implementationName;
                return (
                    <Row key={`${s.implementation}-${s.name}-${i}`} label={named ? s.name! : (s.implementationName ?? s.implementation)}
                         detail={named ? s.implementationName : undefined} icon="mdi:plus" chevron={false} hasTVPreferredFocus={i === 0 && !filter}
                         onPress={() => onPick(providerFromKind(s))}/>
                );
            }) : <Note>Nothing matches.</Note>}
        </SidePanel>
    );
}

export function ProviderGroup({svc, kind, title, noun, description, tags}: {
    svc: ArrService; kind: string; title: string; noun: string; description?: string; tags: Tag[];
}) {
    const {data, isLoading, error, refetch} = useArr<ArrProvider[]>(svc, kind);
    const [picking, setPicking] = useState(false);
    const [editing, setEditing] = useState<ArrProvider | null>(null);
    const schema = useArr<ArrProvider[]>(svc, `${kind}/schema`, picking);
    return (
        <Group title={title} detail={description}>
            <Row label={`Add ${noun.toLowerCase()}`} icon="mdi:plus" onPress={() => {
                setPicking(true);
                if (schema.isError) void schema.refetch();
            }}/>
            {picking && schema.isLoading ? <Loading label="Reading the kinds"/> : null}
            {picking && schema.isError ? <Note tone="danger">{errorText(schema.error)}</Note> : null}
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.length === 0 ? <Note>None yet.</Note> : data.map(p => {
                const flags = enabledFlags(p);
                const off = flags.length === 0;
                return (
                    <ListRow key={p.id} title={p.name} subtitle={p.implementationName ?? p.implementation} icon="mdi:circle-medium"
                             iconColor={off ? colors.default[400] : colors.primary.DEFAULT}
                             meta={[off ? "Off" : flags.join(", "), (p.tags ?? []).length ? `Tags: ${(p.tags ?? []).map(t => tagName(tags, t)).join(", ")}` : null]}
                             onPress={() => setEditing(p)}/>
                );
            })}
            {picking && schema.data ? (
                <KindPanel schema={schema.data} noun={noun} onClose={() => setPicking(false)}
                           onPick={p => {
                               setPicking(false);
                               // After the panel has faded: its window still holds the keys while it goes
                               setTimeout(() => setEditing(p), 200);
                           }}/>
            ) : null}
            {editing ? <ProviderEditor svc={svc} kind={kind} noun={noun} initial={editing} tags={tags} onClose={() => setEditing(null)}/> : null}
        </Group>
    );
}
