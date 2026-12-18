// What the Sonarr and Radarr settings screens share, as at the top of the
// web's ArrSettingsPage: reading and changing the allowlisted settings proxy
// (`/{svc}/settings/{path}`) under the web's query keys, and turning the
// arrs' config objects and provider fields into rows. The parts without UI
// are in @playarr/app-native (serviceSettings.ts), shared with the TV.
import {type ReactNode, useMemo} from "react";
import {Text, View} from "react-native";
import {type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {type Choices, configFields, type Json, type Tag, useArr, useArrMutation} from "@playarr/app-native";
import {errorText, type Field, Group, Loading, MultiSelectRow, Problem, SaveBar, SettingRow, useDraft} from "./kit";

export {
    arrField, type Choices, configFields, fieldValue, FORMAT, gb, HELP, type Json, type Tag, tagName, toFieldValue, UNITS, useArr, useArrMutation,
} from "@playarr/app-native";

/** A group that edits one of the arr's `config/*` objects. */
export function ConfigGroup({svc, resource, title, description, skip, choices, decorate, header}: {
    svc: ArrService; resource: string; title: string; description?: string; skip?: string[];
    /** Choices known only at run time, like tags. */
    choices?: Choices;
    /** Change a field before it shows, given the draft and a setter. */
    decorate?: (f: Field, draft: Json, set: (k: string, v: unknown) => void) => Field;
    /** Shown above the rows, given the draft. */
    header?: (draft: Json) => ReactNode;
}) {
    const {data, isLoading, error} = useArr<Json>(svc, `config/${resource}`);
    const {draft, set, dirty, reset} = useDraft(data);
    const save = useArrMutation(svc, (body: Json) => sapi.arrPut(svc, `config/${resource}/${body.id}`, body), `${title} saved`);
    const fields = useMemo(() => (data ? configFields(svc, data, skip, choices) : []), [svc, data, skip, choices]);
    return (
        <>
            {description ? <Text className="text-default-500 text-sm px-5 -mb-3">{description}</Text> : null}
            <Group title={title}>
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : null}
                {data && draft && header ? header(draft) : null}
                {data ? fields.map(f => decorate && draft ? decorate(f, draft, set) : f)
                    .map(f => <SettingRow key={f.key} field={f} value={draft?.[f.key]} onChange={v => set(f.key, v)}/>) : null}
                {data ? <SaveBar dirty={dirty} saving={save.isPending} onSave={() => draft && save.mutate(draft)} onReset={reset}/> : null}
            </Group>
        </>
    );
}


/** Which tags a provider or profile applies to; none means all. */
export function TagRow({tags, value, onChange}: { tags: Tag[]; value: number[]; onChange: (v: number[]) => void }) {
    if (!tags.length) return null;
    return (
        <MultiSelectRow title="Tags" help="Only use this for series or movies with at least one of these tags; none means all"
                        options={tags.map(t => ({value: String(t.id), label: t.label}))} value={value.map(String)}
                        onChange={v => onChange(v.map(Number))}/>
    );
}

export function Chips({children}: { children: ReactNode }) {
    return <View className="flex-row flex-wrap gap-1">{children}</View>;
}
