// Sonarr's and Radarr's quality settings on the TV, the phone's
// (apps/mobile/src/settings/services/arrQuality.tsx): quality profiles,
// quality sizes, custom formats, delay profiles and (Sonarr's) release
// profiles. Each list opens an editor; quality sizes are edited in place and
// saved with their SaveBar.
import {useEffect, useState} from "react";
import {type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {Button, toast} from "@playarr/ui-native";
import {
    configFields, type CustomFormat, customFormatExport, customFormatFromPaste, type DelayProfile, errorText, type FormatSpec, humanize,
    QUALITY_SIZES, type QualityDefinition, type QualityItem, qualityItemId, qualityItemName, type QualityProfile, type ReleaseProfile, releaseTerms,
    specField, specValue, splitTerms, type Tag, tagName, toSpecValue, useArr, useArrMutation,
} from "@playarr/app-native";
import {
    ChoicePanel, ChoiceRow, EditOnPhoneRow, Failed, Group, ListRow, Loading, Note, NumberRow, Row, SaveBar, TextDialog, TextRow, ToggleRow, useConfirm,
} from "../kit";
import {TagsRow} from "./arrConfig";
import {CheckRow, DirtyScope, Editor, FieldRow} from "./ui";

/* Quality profiles ───────────────────────────────────────────────────────── */

function ProfileEditor({svc, initial, onClose}: { svc: ArrService; initial: QualityProfile; onClose: () => void }) {
    const confirm = useConfirm();
    const [p, setP] = useState<QualityProfile>(initial);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: QualityProfile) => (isNew ? sapi.arrPost(svc, "qualityprofile", body) : sapi.arrPut(svc, `qualityprofile/${body.id}`, body)), "Profile saved");
    const remove = useArrMutation(svc, () => sapi.arrDelete(svc, `qualityprofile/${initial.id}`), "Profile deleted");
    // The arrs list qualities lowest first; show the best first, as they do.
    const items = [...p.items].reverse();
    const allowed = items.filter(q => q.allowed);
    const toggle = (target: QualityItem) => setP({...p, items: p.items.map(q => (q === target ? {...q, allowed: !q.allowed} : q))});
    const problem = !p.name.trim() ? "Give the profile a name" : allowed.length === 0 ? "Allow at least one quality" : null;
    return (
        <Editor title={isNew ? "New quality profile" : p.name} onClose={onClose} dirty={isNew || JSON.stringify(p) !== JSON.stringify(initial)}
                onSave={() => save.mutate(p, {onSuccess: onClose})} saving={save.isPending} canSave={!problem} problem={problem}
                extra={!isNew ? (
                    <Button variant="flat" color="danger" icon="mdi:trash-can-outline"
                            onPress={() => confirm.ask({
                                title: `Delete ${p.name}?`, message: "Series or movies using it must be moved to another profile first.", confirmLabel: "Delete",
                                onConfirm: () => remove.mutate(undefined, {onSuccess: onClose}),
                            })}>Delete</Button>
                ) : undefined}>
            <Group title="Upgrades">
                <TextRow label="Name" value={p.name} canBeEmpty={false} onChange={name => setP({...p, name})}/>
                <ChoiceRow label="Upgrade until" value={p.cutoff} options={allowed.map(q => ({value: qualityItemId(q), label: qualityItemName(q)}))}
                           onChange={cutoff => setP({...p, cutoff})}/>
                <ToggleRow label="Upgrades allowed" detail="Keep looking for better releases until the cutoff is met" value={p.upgradeAllowed}
                           onChange={upgradeAllowed => setP({...p, upgradeAllowed})}/>
                {typeof p.minFormatScore === "number" ? (
                    <NumberRow label="Minimum custom format score" value={p.minFormatScore} onChange={v => setP({...p, minFormatScore: v ?? 0})}/>
                ) : null}
                {typeof p.cutoffFormatScore === "number" ? (
                    <NumberRow label="Upgrade until custom format score" value={p.cutoffFormatScore} onChange={v => setP({...p, cutoffFormatScore: v ?? 0})}/>
                ) : null}
            </Group>
            <Group title="Qualities" detail="Best first. OK allows or refuses one.">
                {items.map(q => (
                    <CheckRow key={`${qualityItemId(q)}-${qualityItemName(q)}`} label={qualityItemName(q)} on={q.allowed} onPress={() => toggle(q)}
                              detail={q.items.length > 0 ? q.items.map(qualityItemName).join(", ") : undefined}/>
                ))}
            </Group>
            {(p.formatItems?.length ?? 0) > 0 ? (
                <Group title="Custom format scores">
                    {p.formatItems!.map((f, i) => (
                        <NumberRow key={f.format} label={f.name} value={f.score}
                                   onChange={v => setP({...p, formatItems: p.formatItems!.map((x, j) => (j === i ? {...x, score: v ?? 0} : x))})}/>
                    ))}
                </Group>
            ) : null}
            {confirm.dialog}
        </Editor>
    );
}

export function QualityProfiles({svc}: { svc: ArrService }) {
    const {data, isLoading, error, refetch} = useArr<QualityProfile[]>(svc, "qualityprofile");
    const [editing, setEditing] = useState<QualityProfile | null>(null);
    const [open, setOpen] = useState<QualityProfile | null>(null);
    return (
        <Group title="Quality profiles" detail="Which qualities to grab, and when to stop upgrading">
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.map(p => {
                const allowed = [...p.items].reverse().filter(q => q.allowed);
                const cutoff = allowed.find(q => qualityItemId(q) === p.cutoff);
                return (
                    <ListRow key={p.id} title={p.name}
                             subtitle={allowed.map(qualityItemName).join(", ")}
                             meta={[p.upgradeAllowed ? `Upgrades until ${cutoff ? qualityItemName(cutoff) : "the cutoff"}` : "No upgrades"]}
                             onPress={() => setOpen(p)}/>
                );
            })}
            {open ? (
                <ProfileChoice profile={open} onClose={() => setOpen(null)}
                               onPick={copy => {
                                   const p = open;
                                   setOpen(null);
                                   setTimeout(() => setEditing(copy ? {...p, id: undefined, name: `${p.name} (copy)`} : p), 200);
                               }}/>
            ) : null}
            {editing ? <ProfileEditor svc={svc} initial={editing} onClose={() => setEditing(null)}/> : null}
        </Group>
    );
}

/** Edit a profile, or start a new one from a copy of it. */
function ProfileChoice({profile, onPick, onClose}: { profile: QualityProfile; onPick: (copy: boolean) => void; onClose: () => void }) {
    return (
        <ChoicePanel isOpen title={profile.name} value={-1} onClose={onClose} onPick={v => onPick(v === 1)}
                     options={[{value: 0, label: "Edit", detail: "Its qualities, cutoff and scores"}, {value: 1, label: "Copy", detail: "A new profile that starts as this one"}]}/>
    );
}

/* Quality sizes ──────────────────────────────────────────────────────────── */

export function QualityDefinitions({svc}: { svc: ArrService }) {
    return <DirtyScope><Definitions svc={svc}/></DirtyScope>;
}

function Definitions({svc}: { svc: ArrService }) {
    const {data, isLoading, error, refetch} = useArr<QualityDefinition[]>(svc, "qualitydefinition");
    const [rows, setRows] = useState<QualityDefinition[]>([]);
    const [open, setOpen] = useState<number | null>(null);
    useEffect(() => setRows(data ?? []), [data]);
    const dirty = JSON.stringify(rows) !== JSON.stringify(data ?? []);
    const save = useArrMutation(svc, (list: QualityDefinition[]) => sapi.arrPut(svc, "qualitydefinition/update", list), "Quality sizes saved");
    const edit = (id: number, key: typeof QUALITY_SIZES[number][0], v: number | null) =>
        setRows(rs => rs.map(r => (r.id === id ? {...r, [key]: v == null ? (key === "minSize" ? 0 : null) : v} : r)));
    const size = (v: number | null) => (v == null ? "∞" : String(v));
    const current = rows.find(r => r.id === open);
    return (
        <>
            <Group title="Quality sizes" detail="Size limits per quality, in megabytes per minute of runtime. Empty means unlimited.">
                {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : [...rows].sort((a, b) => b.weight - a.weight).map(r => (
                    <Row key={r.id} label={r.title} value={`${size(r.minSize)} · ${size(r.preferredSize)} · ${size(r.maxSize)}`}
                         onPress={() => setOpen(r.id)}/>
                ))}
            </Group>
            {data ? <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(rows)} onDiscard={() => setRows(data ?? [])}/> : null}
            {current ? (
                <Editor title={current.title} subtitle="Megabytes per minute of runtime. Empty means unlimited; saved with the list." onClose={() => setOpen(null)}>
                    <Group>
                        {QUALITY_SIZES.map(([k, label]) => (
                            <NumberRow key={k} label={label} unit="MB/min" value={current[k]} optional={k !== "minSize"} min={0}
                                       empty={k === "minSize" ? "0" : "Unlimited"} onChange={v => edit(current.id, k, v)}/>
                        ))}
                    </Group>
                </Editor>
            ) : null}
        </>
    );
}

/* Custom formats ─────────────────────────────────────────────────────────── */

function CustomFormatEditor({svc, initial, schema, onClose}: { svc: ArrService; initial: CustomFormat; schema: FormatSpec[]; onClose: () => void }) {
    const [cf, setCf] = useState<CustomFormat>(initial);
    const [pasting, setPasting] = useState(false);
    const [adding, setAdding] = useState(false);
    const isNew = !initial.id;
    const save = useArrMutation(svc, (body: CustomFormat) =>
        isNew ? sapi.arrPost(svc, "customformat", body) : sapi.arrPut(svc, `customformat/${body.id}`, body), "Custom format saved");
    const setSpec = (i: number, change: Partial<FormatSpec>) => setCf(c => ({...c, specifications: c.specifications.map((s, j) => (j === i ? {...s, ...change} : s))}));
    const setField = (i: number, name: string, value: unknown) =>
        setCf(c => ({...c, specifications: c.specifications.map((s, j) => (j === i ? {...s, fields: s.fields.map(f => (f.name === name ? {...f, value} : f))} : s))}));
    const add = (implementation: string) => {
        const base = schema.find(s => s.implementation === implementation);
        if (base) setCf(c => ({...c, specifications: [...c.specifications, {...base, name: "", negate: false, required: false}]}));
    };
    const problem = !cf.name.trim() ? "Give the format a name" : cf.specifications.length === 0 ? "Add a condition"
        : cf.specifications.some(s => !s.name.trim()) ? "Every condition needs a name" : null;
    const applyPaste = (text: string) => {
        try {
            const parsed = customFormatFromPaste(text, schema);
            setCf(c => ({...parsed, id: c.id}));
        } catch (e) {
            toast.error(errorText(e));
        }
    };

    return (
        <Editor title={isNew ? "New custom format" : cf.name} onClose={onClose} dirty={isNew || JSON.stringify(cf) !== JSON.stringify(initial)}
                onSave={() => save.mutate(cf, {onSuccess: onClose})} saving={save.isPending} canSave={!problem} problem={problem}
                extra={<Button variant="flat" icon="mdi:code-json" onPress={() => setPasting(true)}>Paste JSON</Button>}>
            <Group title="Format">
                <TextRow label="Name" value={cf.name} canBeEmpty={false} onChange={name => setCf({...cf, name})}/>
                <ToggleRow label="Use in file names" value={!!cf.includeCustomFormatWhenRenaming} onChange={v => setCf({...cf, includeCustomFormatWhenRenaming: v})}/>
            </Group>
            <Note>A release has this format when every required condition matches and, of each kind, at least one other does.</Note>
            {cf.specifications.map((s, i) => (
                <Group key={i} title={s.implementationName ?? s.implementation}>
                    <TextRow label="Condition name" value={s.name} canBeEmpty={false} empty="Needs a name" onChange={name => setSpec(i, {name})}/>
                    <ToggleRow label="Must not match" value={s.negate} onChange={negate => setSpec(i, {negate})}/>
                    <ToggleRow label="Required" value={s.required} onChange={required => setSpec(i, {required})}/>
                    {s.fields.filter(f => f.hidden !== "hidden").map(f => (
                        <FieldRow key={f.name} field={specField(f)} value={specValue(f)} onChange={v => setField(i, f.name, toSpecValue(f, v))}/>
                    ))}
                    <Row label="Remove this condition" icon="mdi:trash-can-outline" danger chevron={false}
                         onPress={() => setCf(c => ({...c, specifications: c.specifications.filter((_, j) => j !== i)}))}/>
                </Group>
            ))}
            {cf.specifications.length === 0 ? <Note>No conditions yet.</Note> : null}
            <Group>
                <Row label="Add a condition" icon="mdi:plus" onPress={() => setAdding(true)}/>
                {cf.specifications.length > 0 ? (
                    <EditOnPhoneRow label="Copy its JSON on your phone" what="the custom format"
                                    detail="The web's page of this section can copy and share a custom format's JSON"/>
                ) : null}
            </Group>
            {adding ? (
                <ChoicePanel isOpen title="Add a condition" value="" onClose={() => setAdding(false)} onPick={add}
                             options={schema.map(s => ({value: s.implementation, label: s.implementationName ?? s.implementation}))}/>
            ) : null}
            {pasting ? (
                <TextDialog title="Custom format JSON" detail="The arr's export or a guide's. Long: pasting it on your phone is easiest." kind="text" raw
                            value={cf.specifications.length ? customFormatExport(cf) : ""} webPath="section" what="the JSON" doneLabel="Use this"
                            onClose={() => setPasting(false)} onDone={applyPaste}/>
            ) : null}
        </Editor>
    );
}

export function CustomFormats({svc}: { svc: ArrService }) {
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useArr<CustomFormat[]>(svc, "customformat");
    const {data: schema = []} = useArr<FormatSpec[]>(svc, "customformat/schema");
    const [editing, setEditing] = useState<CustomFormat | null>(null);
    const [open, setOpen] = useState<CustomFormat | null>(null);
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `customformat/${id}`), "Custom format deleted");
    return (
        <Group title="Custom formats" detail="Release traits that quality profiles score, such as HDR, a release group or a language. Give each a score in a quality profile.">
            <Row label="Add a custom format" icon="mdi:plus" disabled={!schema.length}
                 onPress={() => setEditing({name: "", includeCustomFormatWhenRenaming: false, specifications: []})}/>
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.length === 0 ? <Note>None yet.</Note> : data.map(f => (
                <ListRow key={f.id} title={f.name} onPress={() => setOpen(f)}
                         meta={[`${f.specifications.length} ${f.specifications.length === 1 ? "condition" : "conditions"}`,
                             f.includeCustomFormatWhenRenaming ? "in file names" : null]}/>
            ))}
            {open ? (
                <ChoicePanel isOpen title={open.name} value={-1} onClose={() => setOpen(null)}
                             options={[{value: 0, label: "Edit", detail: "Its name and conditions"},
                                 {value: 1, label: "Delete", detail: "Quality profiles lose the score they give it"}]}
                             onPick={v => {
                                 const f = open;
                                 setOpen(null);
                                 setTimeout(() => (v === 0 ? setEditing(f) : confirm.ask({
                                     title: `Delete ${f.name}?`, message: "Quality profiles lose the score they give it, and releases stop being matched against it.",
                                     confirmLabel: "Delete", onConfirm: () => remove.mutate(f.id!),
                                 })), 200);
                             }}/>
            ) : null}
            {editing ? <CustomFormatEditor svc={svc} initial={editing} schema={schema} onClose={() => setEditing(null)}/> : null}
            {confirm.dialog}
        </Group>
    );
}

/* Delay profiles ─────────────────────────────────────────────────────────── */

function DelayProfileEditor({svc, initial, tags, onClose}: { svc: ArrService; initial: DelayProfile; tags: Tag[]; onClose: () => void }) {
    const [p, setP] = useState<DelayProfile>(initial);
    const save = useArrMutation(svc, (body: DelayProfile) => sapi.arrPut(svc, `delayprofile/${body.id}`, body), "Delay profile saved");
    return (
        <Editor title="Delay profile" onClose={onClose} dirty={JSON.stringify(p) !== JSON.stringify(initial)}
                onSave={() => save.mutate(p, {onSuccess: onClose})} saving={save.isPending}>
            <Group title="Delay">
                {configFields(svc, p, ["order"]).map(f => <FieldRow key={f.key} field={f} value={p[f.key]} onChange={v => setP({...p, [f.key]: v})}/>)}
                {p.id !== 1 ? <TagsRow tags={tags} value={p.tags ?? []} onChange={t => setP({...p, tags: t})}/> : null}
            </Group>
        </Editor>
    );
}

export function DelayProfiles({svc, tags}: { svc: ArrService; tags: Tag[] }) {
    const {data, isLoading, error, refetch} = useArr<DelayProfile[]>(svc, "delayprofile");
    const [editing, setEditing] = useState<DelayProfile | null>(null);
    const minutes = (m: unknown) => (Number(m) ? `${m} min` : "No delay");
    return (
        <Group title="Delay profiles" detail="Wait before grabbing, so a better release has time to appear">
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : [...data].sort((a, b) => a.order - b.order).map(p => (
                <ListRow key={p.id} title={`Prefers ${humanize(String(p.preferredProtocol ?? ""))}`} onPress={() => setEditing(p)}
                         meta={[`Usenet ${p.enableUsenet ? minutes(p.usenetDelay) : "off"}`, `Torrent ${p.enableTorrent ? minutes(p.torrentDelay) : "off"}`,
                             p.tags?.length ? `Tags: ${p.tags.map(t => tagName(tags, t)).join(", ")}` : "Everything"]}/>
            ))}
            {editing ? <DelayProfileEditor svc={svc} initial={editing} tags={tags} onClose={() => setEditing(null)}/> : null}
        </Group>
    );
}

/* Release profiles (Sonarr) ──────────────────────────────────────────────── */

function ReleaseProfileEditor({svc, initial, tags, onClose}: { svc: ArrService; initial: ReleaseProfile; tags: Tag[]; onClose: () => void }) {
    const confirm = useConfirm();
    const [p, setP] = useState(initial);
    const save = useArrMutation(svc, (r: ReleaseProfile) => (r.id ? sapi.arrPut(svc, `releaseprofile/${r.id}`, r) : sapi.arrPost(svc, "releaseprofile", r)), "Release profile saved");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `releaseprofile/${id}`), "Release profile deleted");
    return (
        <Editor title={p.id ? p.name || "Release profile" : "New release profile"} onClose={onClose}
                dirty={!p.id || JSON.stringify(p) !== JSON.stringify(initial)} onSave={() => save.mutate(p, {onSuccess: onClose})} saving={save.isPending}
                extra={p.id ? (
                    <Button variant="flat" color="danger" icon="mdi:trash-can-outline"
                            onPress={() => confirm.ask({
                                title: `Delete ${p.name || "this release profile"}?`, message: "Releases stop being checked against its words.", confirmLabel: "Delete",
                                onConfirm: () => remove.mutate(p.id!, {onSuccess: onClose}),
                            })}>Delete</Button>
                ) : undefined}>
            <Group title="Profile">
                <TextRow label="Name" value={p.name ?? ""} onChange={name => setP({...p, name})}/>
                <ToggleRow label="Enabled" value={p.enabled} onChange={enabled => setP({...p, enabled})}/>
                <TagsRow tags={tags} value={p.tags ?? []} onChange={t => setP({...p, tags: t})}/>
            </Group>
            <Group title="Words">
                <TextRow label="Must contain" detail="Comma-separated; a release needs at least one" value={releaseTerms(p.required).join(", ")}
                         empty="Anything" webPath="section" what="the words" onChange={v => setP({...p, required: splitTerms(v)})}/>
                <TextRow label="Must not contain" detail="Comma-separated; a release with any of these is rejected" value={releaseTerms(p.ignored).join(", ")}
                         empty="Nothing" webPath="section" what="the words" onChange={v => setP({...p, ignored: splitTerms(v)})}/>
            </Group>
            {confirm.dialog}
        </Editor>
    );
}

export function ReleaseProfiles({svc, tags}: { svc: ArrService; tags: Tag[] }) {
    const {data, isLoading, error, refetch} = useArr<ReleaseProfile[]>(svc, "releaseprofile");
    const [editing, setEditing] = useState<ReleaseProfile | null>(null);
    return (
        <Group title="Release profiles" detail="Words a release must have, or must not have, to be grabbed">
            <Row label="Add a release profile" icon="mdi:plus" onPress={() => setEditing({enabled: true, required: [], ignored: [], indexerId: 0, tags: [], name: ""})}/>
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.length === 0 ? <Note>None yet.</Note> : data.map(p => (
                <ListRow key={p.id} title={`${p.name || "Unnamed"}${p.enabled ? "" : " (off)"}`} onPress={() => setEditing(p)}
                         meta={[releaseTerms(p.required).length ? `Must: ${releaseTerms(p.required).join(", ")}` : null,
                             releaseTerms(p.ignored).length ? `Not: ${releaseTerms(p.ignored).join(", ")}` : null]}/>
            ))}
            {editing ? <ReleaseProfileEditor svc={svc} initial={editing} tags={tags} onClose={() => setEditing(null)}/> : null}
        </Group>
    );
}
