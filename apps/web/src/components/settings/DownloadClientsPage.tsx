import {Chip} from "@heroui/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useMemo} from "react";
import {toast} from "sonner";
import {serverSettingsApi, type ClientSetting} from "@playarr/core";
import type {RedactedSettings} from "@playarr/core";
import DownloadClientSettings from "./DownloadClientSettings.tsx";
import {type Field, Loading, Problem, SaveBar, SettingControl, SettingsCard, SettingsList, SettingsPage, useDraft} from "./SettingsKit.tsx";

type Client = RedactedSettings["download_clients"][number];

const TYPE_LABEL: Record<string, string> = {sabnzbd: "SABnzbd", nzbget: "NZBGet", qbittorrent: "qBittorrent", transmission: "Transmission"};

function field(s: ClientSetting): Field {
    return {
        key: s.key,
        label: s.label,
        kind: s.kind,
        options: s.options?.map(([value, label]) => ({value, label})),
    };
}

/** Every section of one client's own settings, each saved on its own. */
function ClientSections({index, client}: { index: number; client: Client }) {
    const queryClient = useQueryClient();
    const key = ["downloads", "client-settings", index];
    const {data, isLoading, isError, error} = useQuery({queryKey: key, queryFn: () => serverSettingsApi.client(index), retry: false});
    const source = useMemo(() => data && Object.fromEntries(data.sections.flatMap(s => s.settings.map(x => [x.key, x.value]))), [data]);
    const {draft, set, changes, reset, commit} = useDraft(source);
    const save = useMutation({
        mutationFn: (c: Record<string, unknown>) => serverSettingsApi.saveClient(index, c),
        onSuccess: (_, saved) => {
            commit(saved);
            toast.success(`${client.name} settings saved`);
            void queryClient.invalidateQueries({queryKey: key});
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const title = (s: string) => <span className="flex items-center gap-2">{client.name}<span className="text-default-400 font-normal">/</span>{s}</span>;

    if (isLoading) return <Loading/>;
    if (isError || !data) {
        return (
            <SettingsCard id={`client-${index}`} title={client.name}>
                <Problem text={`Couldn't read ${client.name}'s settings: ${(error as Error | null)?.message ?? "no answer"}`}/>
            </SettingsCard>
        );
    }
    return (
        <>
            {data.sections.map((section, i) => {
                const keys = new Set(section.settings.map(s => s.key));
                const sectionChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => keys.has(k)));
                return (
                    <SettingsCard key={section.title} id={i === 0 ? `client-${index}` : `client-${index}-${i}`}
                                  title={title(section.title)}
                                  description={i === 0 ? <span className="flex items-center gap-2">
                                      <Chip size="sm" variant="flat">{TYPE_LABEL[client.type] ?? client.type}</Chip>
                                      {client.type === "nzbget" && "NZBGet reloads to apply a change."}
                                  </span> : undefined}
                                  actions={<SaveBar dirty={Object.keys(sectionChanges).length > 0} saving={save.isPending}
                                                    onSave={() => save.mutate(sectionChanges)} onReset={reset}/>}>
                        <SettingsList>
                            {section.settings.map(s => (
                                <SettingControl key={s.key} field={field(s)} value={draft?.[s.key]} onChange={v => set(s.key, v)}/>
                            ))}
                        </SettingsList>
                    </SettingsCard>
                );
            })}
        </>
    );
}

/** The configured clients, then each enabled client's own settings. */
export default function DownloadClientsPage({clients, onSaved}: { clients?: Client[]; onSaved: () => void }) {
    const enabled = (clients ?? []).map((c, index) => ({c, index})).filter(({c}) => c.enabled);
    const sections = [{id: "clients", title: "Clients"}, ...enabled.map(({c, index}) => ({id: `client-${index}`, title: c.name}))];
    return (
        <SettingsPage sections={sections}>
            <SettingsCard id="clients" title="Clients" description="The download clients Playarr shows downloads from">
                <DownloadClientSettings current={clients} onSaved={onSaved}/>
            </SettingsCard>
            {enabled.map(({c, index}) => <ClientSections key={`${index}-${c.name}`} index={index} client={c}/>)}
        </SettingsPage>
    );
}
