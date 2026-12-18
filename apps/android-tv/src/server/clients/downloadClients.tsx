// Settings › Download clients on the TV, the phone's DownloadClients
// (apps/mobile/src/settings/clients/DownloadClients.tsx): the SABnzbd,
// NZBGet, qBittorrent and Transmission connections Playarr shows downloads
// from (edited in a panel, saved together with the SaveBar), then each
// enabled client's own settings, a group at a time. Keys and passwords
// aren't sent back by the server: they show as saved, and only what is
// typed replaces them.
import {useMemo, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type ClientSetting, type ClientSettings, type ConnectionTestResult, type RedactedSettings, serverSettingsApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {
    CLIENT_TYPES, clientConfigOf, clientNeedsCredentials, clientRowOf, clientTypeOf, type DownloadClientRow, emptyClientRow, errorText,
    type SavedDownloadClient, validHttpUrl,
} from "@playarr/app-native";
import {
    ChoiceRow, Empty, Failed, Group, ListRow, Loading, Note, NumberRow, Row, SaveBar, SectionPage, TextRow, ToggleRow, useConfirm,
} from "../kit";
import {Editor, TestResult, textKindOf} from "../services/ui";

function ClientEditor({row, isNew, onClose, onDone, onRemove}: {
    row: DownloadClientRow; isNew: boolean; onClose: () => void; onDone: (r: DownloadClientRow) => void; onRemove: () => void;
}) {
    const confirm = useConfirm();
    const [c, setC] = useState(row);
    const set = <K extends keyof DownloadClientRow>(k: K, v: DownloadClientRow[K]) => setC(x => ({...x, [k]: v}));
    const test = useMutation({
        mutationFn: () => api.post<ConnectionTestResult>("/settings/test/download-client", {
            url: c.url.trim(), type: c.type, api_key: c.api_key, username: c.username, password: c.password,
        }).catch(() => ({success: false, message: "Request failed"})),
    });
    const problem = !c.name.trim() ? "Give it a name" : !validHttpUrl(c.url) ? "The URL starts with http:// or https://" : null;
    return (
        <Editor title={isNew ? "New client" : c.name || "Download client"} subtitle="Saved with the list, with Save under it" onClose={onClose}
                dirty={JSON.stringify(c) !== JSON.stringify(row)} saveLabel="Done" canSave={!problem} problem={problem}
                onSave={() => onDone({...c, name: c.name.trim(), url: c.url.trim()})}
                extra={<>
                    {!isNew ? (
                        <Button variant="flat" color="danger" icon="mdi:trash-can-outline"
                                onPress={() => confirm.ask({
                                    title: `Remove ${c.name || "this client"}?`, confirmLabel: "Remove",
                                    message: "Playarr stops showing its downloads once you save. The client itself is left alone.",
                                    onConfirm: onRemove,
                                })}>Remove</Button>
                    ) : null}
                    <Button variant="flat" icon="mdi:lan-connect" isDisabled={!c.url.trim()} onPress={() => !test.isPending && test.mutate()}>
                        {test.isPending ? "Testing…" : "Test"}
                    </Button>
                </>}>
            <TestResult result={test.data ?? (test.error ? {success: false, message: errorText(test.error)} : null)}/>
            <Group title="Client">
                <ChoiceRow label="Type" value={c.type} options={CLIENT_TYPES.map(t => ({value: t.value, label: t.label}))} onChange={v => set("type", v)}/>
                <ToggleRow label="Use this client" detail="Show its downloads in Playarr" value={c.enabled} onChange={v => set("enabled", v)}/>
            </Group>
            <Group title="Connection">
                <TextRow label="Name" value={c.name} placeholder={`My ${clientTypeOf(c.type)?.label ?? "client"}`} onChange={v => set("name", v)}/>
                <TextRow label="URL" kind="url" value={c.url} placeholder="http://localhost:8080" onChange={v => set("url", v)} what="the client's address"/>
                <TextRow label="API key" kind="key" secret saved={c.has_api_key} value={c.api_key} onChange={v => set("api_key", v.trim())}
                         placeholder="Enter API key" what="the API key"/>
                {clientNeedsCredentials(c.type) ? (
                    <>
                        <TextRow label="Username" value={c.username} saved={c.has_credentials} onChange={v => set("username", v)} placeholder="Enter username"/>
                        <TextRow label="Password" kind="key" secret saved={c.has_credentials} value={c.password} onChange={v => set("password", v)}
                                 placeholder="Enter password" what="the password"/>
                    </>
                ) : null}
            </Group>
            {confirm.dialog}
        </Editor>
    );
}

/** One control of a client's own setting. */
function ClientSettingRow({s, value, onChange}: { s: ClientSetting; value: unknown; onChange: (v: unknown) => void }) {
    if (s.kind === "bool") return <ToggleRow label={s.label} value={!!value} onChange={onChange}/>;
    if (s.kind === "select") {
        return <ChoiceRow label={s.label} value={String(value ?? "")} options={(s.options ?? []).map(([v, label]) => ({value: v, label}))}
                          onChange={v => onChange(typeof value === "number" ? Number(v) : v)}/>;
    }
    if (s.kind === "number") {
        return <NumberRow label={s.label} value={value == null || value === "" ? null : Number(value)} optional onChange={onChange}/>;
    }
    return <TextRow label={s.label} kind={textKindOf(s.key)} value={String(value ?? "")} onChange={onChange}/>;
}

/** One group of a client's own settings, saved on its own. */
function ClientSectionEditor({index, client, section, onClose}: {
    index: number; client: SavedDownloadClient; section: ClientSettings["sections"][number]; onClose: () => void;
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
    const dirty = Object.keys(changes).length > 0;
    return (
        <Editor title={section.title} subtitle={client.type === "nzbget" ? `${client.name}. NZBGet reloads to apply a change.` : client.name}
                onClose={onClose} dirty={dirty} canSave={dirty} saving={save.isPending} onSave={() => save.mutate()}>
            <Group>
                {section.settings.map(s => (
                    <ClientSettingRow key={s.key} s={s} value={s.key in changes ? changes[s.key] : s.value}
                                      onChange={v => setChanges(c => {
                                          // Set back to the saved value: no change
                                          const {[s.key]: _, ...rest} = c;
                                          return v === s.value ? rest : {...rest, [s.key]: v};
                                      })}/>
                ))}
            </Group>
        </Editor>
    );
}

/** A saved, enabled client's own settings, listed by group. */
function ClientSettingsGroup({index, client}: { index: number; client: SavedDownloadClient }) {
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["downloads", "client-settings", index], queryFn: () => serverSettingsApi.client(index), retry: false,
    });
    const [open, setOpen] = useState<string | null>(null);
    const section = data?.sections.find(s => s.title === open);
    return (
        <Group title={`${client.name} · ${clientTypeOf(client.type)?.label ?? client.type}`} detail="The client's own settings">
            {isLoading ? <Loading/> : error || !data ? (
                <Failed title={`Couldn't read ${client.name}'s settings`} error={error ?? "No answer"} onRetry={() => void refetch()}/>
            ) : data.sections.map(s => (
                <Row key={s.title} label={s.title} value={`${s.settings.length} ${s.settings.length === 1 ? "setting" : "settings"}`} onPress={() => setOpen(s.title)}/>
            ))}
            {section ? <ClientSectionEditor key={section.title} index={index} client={client} section={section} onClose={() => setOpen(null)}/> : null}
        </Group>
    );
}

export default function DownloadClients() {
    const qc = useQueryClient();
    const {data: settings, isLoading, error, refetch} = useQuery({
        queryKey: ["settings"], queryFn: () => api.get<RedactedSettings>("/settings"),
    });
    const saved = settings?.download_clients;
    const fromSaved = useMemo(() => (saved ?? []).map(clientRowOf), [saved]);
    const [draft, setDraft] = useState<DownloadClientRow[] | null>(null);
    const [editing, setEditing] = useState<{ row: DownloadClientRow; isNew: boolean } | null>(null);
    const list = draft ?? fromSaved;
    const save = useMutation({
        mutationFn: (rows: DownloadClientRow[]) => api.put("/settings/download-clients", rows.map(clientConfigOf)),
        onSuccess: async () => {
            toast.success("Download clients saved");
            await qc.invalidateQueries({queryKey: ["settings"]});
            void qc.invalidateQueries({queryKey: ["downloads"]});
            setDraft(null);
        },
        onError: e => toast.error(`Failed to save: ${errorText(e)}`),
    });

    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!settings) return <SectionPage><Failed title="Can't read the settings" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const put = (r: DownloadClientRow) => {
        setDraft(list.some(x => x.key === r.key) ? list.map(x => (x.key === r.key ? r : x)) : [...list, r]);
        setEditing(null);
    };
    const enabled = (saved ?? []).map((c, index) => ({c, index})).filter(({c}) => c.enabled);

    return (
        <SectionPage footer={<SaveBar dirty={!!draft} saving={save.isPending} onSave={() => save.mutate(list)} onDiscard={() => setDraft(null)}/>}>
            <Group title="Clients">
                <Row label="Add a download client" icon="mdi:plus" detail="SABnzbd, NZBGet, qBittorrent or Transmission"
                     onPress={() => setEditing({row: emptyClientRow(), isNew: true})}/>
                {list.length ? list.map(c => (
                    <ListRow key={c.key} title={c.name || "Unnamed"} icon={clientTypeOf(c.type)?.icon ?? "mdi:download"}
                             iconColor={c.enabled ? colors.primary.DEFAULT : colors.default[400]}
                             meta={[clientTypeOf(c.type)?.label ?? c.type, c.url]} status={!c.enabled ? {label: "Off"} : undefined}
                             onPress={() => setEditing({row: c, isNew: false})}/>
                )) : <Empty icon="mdi:download-network-outline" title="No download clients" text="Add one to see its downloads here."/>}
            </Group>
            {draft ? <Note tone="warning">Save the clients to see the settings of new or changed ones.</Note> : null}
            {enabled.map(({c, index}) => <ClientSettingsGroup key={`${index}-${c.name}`} index={index} client={c}/>)}
            {editing ? (
                <ClientEditor row={editing.row} isNew={editing.isNew} onClose={() => setEditing(null)} onDone={put}
                              onRemove={() => {
                                  const key = editing.row.key;
                                  setEditing(null);
                                  setDraft(list.filter(x => x.key !== key));
                              }}/>
            ) : null}
        </SectionPage>
    );
}
