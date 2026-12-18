// Sonarr's and Radarr's config objects on the TV (media management, naming,
// indexer options, download handling, list sync, interface), the phone's
// ConfigGroup (apps/mobile/src/settings/services/arrKit.tsx): a group of rows
// worked out from the object, saved together with its own SaveBar; and the
// rows for the tags a provider or profile applies to.
import {type ReactNode, useMemo} from "react";
import {type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {type Choices, configFields, type Field, type Json, type Tag, useArr, useArrMutation, useDraft} from "@playarr/app-native";
import {Failed, Group, Loading, MultiChoiceRow, Note, SaveBar} from "../kit";
import {DirtyScope, FieldRow} from "./ui";

/** A group that edits one of the arr's `config/*` objects, saved with its SaveBar. */
export function ConfigGroup(props: {
    svc: ArrService;
    resource: string;
    title: string;
    description?: string;
    skip?: string[];
    /** Choices known only at run time, like tags. */
    choices?: Choices;
    /** Rows after a field's own, given the draft and a setter (a token picker for naming formats). */
    after?: (f: Field, draft: Json, set: (k: string, v: unknown) => void) => ReactNode;
    /** Shown above the rows, given the draft. */
    header?: (draft: Json) => ReactNode;
}) {
    return <DirtyScope><Config {...props}/></DirtyScope>;
}

function Config({svc, resource, title, description, skip, choices, after, header}: Parameters<typeof ConfigGroup>[0]) {
    const {data, isLoading, error, refetch} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), `${title} saved`);
    const fields = useMemo(() => (data ? configFields(svc, data, skip, choices) : []), [svc, data, skip, choices]);
    return (
        <>
            <Group title={title} detail={description}>
                {isLoading ? <Loading/> : !data ? <Failed title={`Couldn't read ${title.toLowerCase()}`} error={error} onRetry={() => void refetch()}/> : null}
                {data && draft && header ? header(draft) : null}
                {data && draft ? fields.map(f => (
                    <FieldWithAfter key={f.key} field={f} value={draft[f.key]} onChange={v => set(f.key, v)}
                                    after={after ? after(f, draft, (k, v) => set(k, v)) : null}/>
                )) : null}
                {data && !fields.length ? <Note>Nothing to change here.</Note> : null}
            </Group>
            <SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft)} onDiscard={reset}/>
        </>
    );
}

function FieldWithAfter({field, value, onChange, after}: { field: Field; value: unknown; onChange: (v: unknown) => void; after: ReactNode }) {
    return (
        <>
            <FieldRow field={field} value={value} onChange={onChange}/>
            {after}
        </>
    );
}

/** Which tags a provider or profile applies to; none means all. Nothing when the arr has no tags. */
export function TagsRow({tags, value, onChange}: { tags: Tag[]; value: number[]; onChange: (v: number[]) => void }) {
    if (!tags.length) return null;
    return (
        <MultiChoiceRow label="Tags" detail="Only use this for series or movies with at least one of these tags; none means all" none="All"
                        options={tags.map(t => ({value: t.id, label: t.label}))} value={value} onChange={onChange}/>
    );
}
