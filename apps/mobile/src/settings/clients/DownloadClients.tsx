// Settings → Download clients on the phone, as on the web: the SABnzbd,
// NZBGet, qBittorrent and Transmission connections Playarr shows downloads
// from (saved together), then each enabled client's own settings, one group
// at a time. Keys and passwords aren't sent back by the server: they show as
// saved, and only what is typed replaces them.
import {useMemo, useState} from "react";
import {Pressable, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    api, type ClientSetting, type ClientSettings, type ConnectionTestResult, type DownloadClientConfig, type RedactedSettings, serverSettingsApi,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, toast} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {
    Choice, confirmRemove, Divided, Editor, errorText, Fields, Line, Loading, Note, NumberInput, SaveBar, Screen, SecretInput, Section,
    TestButton, Toggle,
} from "./kit";

type ClientType = DownloadClientConfig["type"];
type Saved = RedactedSettings["download_clients"][number];

/** A client being edited, with what the server says is saved for it. */
interface Row extends DownloadClientConfig {
    key: string;
    has_api_key?: boolean;
    has_credentials?: boolean;
}

const TYPES: { value: ClientType; label: string; icon: string }[] = [
    {value: "sabnzbd", label: "SABnzbd", icon: "mdi:newspaper-variant-outline"},
    {value: "nzbget", label: "NZBGet", icon: "mdi:newspaper-variant-multiple-outline"},
    {value: "qbittorrent", label: "qBittorrent", icon: "mdi:magnet"},
    {value: "transmission", label: "Transmission", icon: "mdi:transmission-tower"},
];
const typeOf = (t: string) => TYPES.find(x => x.value === t);
const needsCredentials = (t: string) => t === "nzbget" || t === "transmission";

let counter = 0;
const rowOf = (c: Saved): Row => ({
    key: `saved-${counter++}`, name: c.name, type: c.type as ClientType, url: c.url, api_key: "", username: "", password: "",
    enabled: c.enabled, has_api_key: c.has_api_key, has_credentials: c.has_credentials,
});
const emptyRow = (): Row => ({key: `new-${counter++}`, name: "", type: "sabnzbd", url: "", api_key: "", username: "", password: "", enabled: true});

function ClientEditor({row, isNew, onClose, onDone}: { row: Row; isNew: boolean; onClose: () => void; onDone: (r: Row) => void }) {
    const [c, setC] = useState(row);
    const set = <K extends keyof Row>(k: K, v: Row[K]) => setC(x => ({...x, [k]: v}));
    const valid = c.name.trim() !== "" && /^https?:\/\/\S+$/i.test(c.url.trim());
    return (
        <Editor open title={isNew ? "New client" : c.name || "Download client"} onClose={onClose} canSave={valid}
                onSave={() => onDone({...c, name: c.name.trim(), url: c.url.trim()})}
                footer={<TestButton isDisabled={!c.url.trim()} run={() => api.post<ConnectionTestResult>("/settings/test/download-client", {
                    url: c.url.trim(), type: c.type, api_key: c.api_key, username: c.username, password: c.password,
                }).catch(() => ({success: false, message: "Request failed"}))}/>}>
            <Section title="Client">
                <Divided>{[
                    <Choice key="type" title="Type" value={c.type} options={TYPES} onChange={v => set("type", v)}/>,
                    <Toggle key="on" title="Use this client" detail="Show its downloads in Playarr" value={c.enabled} onChange={v => set("enabled", v)}/>,
                ]}</Divided>
            </Section>
            <Section title="Connection">
                <Fields>
                    <Input label="Name" value={c.name} onChangeText={v => set("name", v)} placeholder={`My ${typeOf(c.type)?.label ?? "client"}`}/>
                    <Input label="URL" value={c.url} onChangeText={v => set("url", v)} placeholder="http://localhost:8080"
                           autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
                    <SecretInput label="API key" value={c.api_key} onChangeText={v => set("api_key", v.trim())} saved={c.has_api_key}
                                 placeholder="Enter API key"/>
                    {needsCredentials(c.type) ? (
                        <>
                            <SecretInput label="Username" secureTextEntry={false} value={c.username} onChangeText={v => set("username", v)}
                                         saved={c.has_credentials} placeholder="Enter username"/>
                            <SecretInput label="Password" value={c.password} onChangeText={v => set("password", v)} saved={c.has_credentials}
                                         placeholder="Enter password"/>
                        </>
                    ) : null}
                </Fields>
            </Section>
        </Editor>
    );
}

/** One control of a client's own setting. */
function SettingRow({s, value, onChange}: { s: ClientSetting; value: unknown; onChange: (v: unknown) => void }) {
    if (s.kind === "bool") return <Toggle title={s.label} value={!!value} onChange={onChange}/>;
    if (s.kind === "select") {
        return <Choice title={s.label} value={String(value ?? "")} options={(s.options ?? []).map(([v, label]) => ({value: v, label}))}
                       onChange={v => onChange(typeof value === "number" ? Number(v) : v)}/>;
    }
    return (
        <Fields>
            {s.kind === "number"
                ? <NumberInput label={s.label} value={value == null || value === "" ? null : Number(value)} optional onChange={onChange}/>
                : <Input label={s.label} value={String(value ?? "")} onChangeText={onChange} autoCapitalize="none" autoCorrect={false}/>}
        </Fields>
    );
}

/** One group of a client's own settings, saved on its own. */
function ClientSectionEditor({index, client, section, onClose}: {
    index: number; client: Saved; section: ClientSettings["sections"][number]; onClose: () => void;
}) {
    const qc = useQueryClient();
    const [changes, setChanges] = useState<Record<string, unknown>>({});
    const save = useMutation({
        mutationFn: () => serverSettingsApi.saveClient(index, changes),
        onSuccess: () => {
            toast.success(`${client.name} settings saved`);
            void qc.invalidateQueries({queryKey: ["downloads", "client-settings", index]});
            onClose();
        },
        onError: e => toast.error(errorText(e)),
    });
    return (
        <Editor open title={section.title} onClose={onClose} saveLabel="Save" canSave={Object.keys(changes).length > 0} saving={save.isPending}
                onSave={() => save.mutate()}>
            {client.type === "nzbget" ? <Text className="px-5 text-default-500 text-xs">NZBGet reloads to apply a change.</Text> : null}
            <Section title={client.name}>
                <Divided>{section.settings.map(s => (
                    <SettingRow key={s.key} s={s} value={s.key in changes ? changes[s.key] : s.value}
                                onChange={v => setChanges(c => ({...c, [s.key]: v}))}/>
                ))}</Divided>
            </Section>
        </Editor>
    );
}

/** A saved, enabled client's own settings, listed by group. */
function ClientSettingsGroup({index, client}: { index: number; client: Saved }) {
    const {data, isLoading, error} = useQuery({
        queryKey: ["downloads", "client-settings", index], queryFn: () => serverSettingsApi.client(index), retry: false,
    });
    const [open, setOpen] = useState<string | null>(null);
    const section = data?.sections.find(s => s.title === open);
    return (
        <Section title={`${client.name} · ${typeOf(client.type)?.label ?? client.type}`}>
            {isLoading ? <Loading/> : error || !data ? (
                <Line title={`Couldn't read ${client.name}'s settings`} detail={error ? errorText(error) : "No answer"}/>
            ) : (
                <Divided>{data.sections.map(s => (
                    <Pressable key={s.title} onPress={() => setOpen(s.title)} accessibilityRole="button" android_ripple={{color: colors.default[200]}}>
                        <Line title={s.title} detail={`${s.settings.length} ${s.settings.length === 1 ? "setting" : "settings"}`}
                              right={<Icon icon="mdi:chevron-right" color={colors.default[400]}/>}/>
                    </Pressable>
                ))}</Divided>
            )}
            {section ? <ClientSectionEditor key={section.title} index={index} client={client} section={section} onClose={() => setOpen(null)}/> : null}
        </Section>
    );
}

export default function DownloadClients() {
    const qc = useQueryClient();
    const {data: settings, isLoading, error, refetch, isRefetching} = useQuery({
        queryKey: ["settings"], queryFn: () => api.get<RedactedSettings>("/settings"),
    });
    const saved = settings?.download_clients;
    const fromSaved = useMemo(() => (saved ?? []).map(rowOf), [saved]);
    const [draft, setDraft] = useState<Row[] | null>(null);
    const [editing, setEditing] = useState<{ row: Row; isNew: boolean } | null>(null);
    const list = draft ?? fromSaved;
    const save = useMutation({
        mutationFn: (rows: Row[]) => api.put("/settings/download-clients",
            rows.map(({name, type, url, api_key, username, password, enabled}): DownloadClientConfig => ({name, type, url, api_key, username, password, enabled}))),
        onSuccess: async () => {
            toast.success("Download clients saved");
            await qc.invalidateQueries({queryKey: ["settings"]});
            void qc.invalidateQueries({queryKey: ["downloads"]});
            setDraft(null);
        },
        onError: e => toast.error(`Failed to save: ${errorText(e)}`),
    });

    if (isLoading) return <Loading/>;
    if (!settings) return <Empty title="Can't read the settings" text={error ? errorText(error) : undefined}/>;
    const put = (r: Row) => {
        setDraft(list.some(x => x.key === r.key) ? list.map(x => (x.key === r.key ? r : x)) : [...list, r]);
        setEditing(null);
    };
    const enabled = (saved ?? []).map((c, index) => ({c, index})).filter(({c}) => c.enabled);

    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}
                footer={<SaveBar dirty={!!draft} saving={save.isPending} onSave={() => save.mutate(list)} onReset={() => setDraft(null)}/>}>
            <Section title="Clients" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus"
                                                     onPress={() => setEditing({row: emptyRow(), isNew: true})}>Add</Button>}>
                {list.length ? (
                    <Divided>{list.map(c => (
                        <Pressable key={c.key} onPress={() => setEditing({row: c, isNew: false})} accessibilityRole="button"
                                   accessibilityLabel={`Edit ${c.name}`} android_ripple={{color: colors.default[200]}}>
                            <View className={`flex-row items-center gap-3 pl-4 ${c.enabled ? "" : "opacity-60"}`}>
                                <Icon icon={typeOf(c.type)?.icon ?? "mdi:download"} size={22} color={colors.default[500]}/>
                                <View className="flex-1">
                                    <Line title={c.name || "Unnamed"} detail={`${typeOf(c.type)?.label ?? c.type} · ${c.url}`}
                                          right={<View className="flex-row items-center gap-1">
                                              {!c.enabled ? <Chip>Off</Chip> : null}
                                              <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline"
                                                      accessibilityLabel={`Remove ${c.name}`}
                                                      onPress={() => confirmRemove(`Remove ${c.name || "this client"}?`,
                                                          "Playarr stops showing its downloads once you save. The client itself is left alone.",
                                                          () => setDraft(list.filter(x => x.key !== c.key)), "Remove")}/>
                                          </View>}/>
                                </View>
                            </View>
                        </Pressable>
                    ))}</Divided>
                ) : <Line title="No download clients" detail="Add SABnzbd, NZBGet, qBittorrent or Transmission to see their downloads here."/>}
            </Section>
            {draft ? <Note>Save the clients to see the settings of new or changed ones.</Note> : null}
            {enabled.map(({c, index}) => <ClientSettingsGroup key={`${index}-${c.name}`} index={index} client={c}/>)}
            {editing ? <ClientEditor row={editing.row} isNew={editing.isNew} onClose={() => setEditing(null)} onDone={put}/> : null}
        </Screen>
    );
}
