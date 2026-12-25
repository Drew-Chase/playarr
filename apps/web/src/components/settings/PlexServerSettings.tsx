import {Chip, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useMemo, useState} from "react";
import {toast} from "sonner";
import {serverSettingsApi, type PlexServerSetting} from "@playarr/core";
import type {RedactedSettings} from "@playarr/core";
import PlexSettings from "./PlexSettings.tsx";
import {Loading, Problem, SaveBar, SettingControl, SettingsCard, SettingsList, SettingsPage, humanize, plexSettingField, plexSettingValue, useDraft} from "./SettingsKit.tsx";

/** Plex's setting groups, in the order Plex Web shows them. */
const GROUPS: Record<string, { title: string; description: string }> = {
    general: {title: "General", description: "The server's name, updates and what it shares with Plex"},
    library: {title: "Library", description: "Scanning, refreshing and what happens to removed files"},
    network: {title: "Network", description: "How players reach the server, and its bandwidth limits"},
    remote: {title: "Remote access", description: "Streaming to players outside your network, and its limits"},
    transcoder: {title: "Transcoder", description: "Quality, hardware acceleration and where temporary files go"},
    dlna: {title: "DLNA", description: "Streaming to DLNA players on your network"},
    extras: {title: "Extras", description: "Trailers, extras and cinema trailers"},
    butler: {title: "Scheduled tasks", description: "Maintenance Plex runs in its nightly window"},
    channels: {title: "Plugins", description: "Legacy plugins and channels"},
};
const ORDER = Object.keys(GROUPS);

/** Plex's mapping state, as a coloured chip and a sentence. */
function RemoteAccessStatus() {
    const {data, isLoading, isError} = useQuery({
        queryKey: ["plex", "remote-access"],
        queryFn: serverSettingsApi.plexRemoteAccess,
        refetchInterval: 30_000,
        retry: false,
    });
    if (isLoading) return <p className="text-sm text-default-500">Checking remote access…</p>;
    if (isError || !data) return <p className="text-sm text-default-500">Plex didn't say whether it is reachable from outside.</p>;
    const reachable = data.mapping_state === "mapped";
    const failed = data.mapping_state === "failed" || !!data.mapping_error;
    const address = data.public_address ? `${data.public_address}${data.public_port ? `:${data.public_port}` : ""}` : null;
    return (
        <div className="flex items-start gap-3 rounded-medium bg-content2/40 p-3">
            <Icon icon={reachable ? "mdi:earth" : failed ? "mdi:earth-off" : "mdi:earth-minus"} width="22"
                  className={reachable ? "text-success" : failed ? "text-danger" : "text-default-500"}/>
            <div className="flex-1 min-w-0 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                    {reachable ? "Reachable from outside your network" : failed ? "Not reachable from outside" : "Remote access isn't confirmed"}
                    <Chip size="sm" variant="flat" color={reachable ? "success" : failed ? "danger" : "default"} className="h-5">{data.mapping_state}</Chip>
                </p>
                <p className="text-xs text-default-500 mt-0.5">
                    {!data.signed_in ? "The server isn't signed in to a Plex account. " : ""}
                    {address ? `Public ${address}` : "No public address known"}
                    {data.private_address ? ` · private ${data.private_address}${data.private_port ? `:${data.private_port}` : ""}` : ""}
                </p>
                {data.mapping_error && <p className="text-xs text-danger mt-0.5">{data.mapping_error}</p>}
            </div>
        </div>
    );
}

/** The connection to Plex, then every server setting Plex lets owners change. */
export default function PlexServerSettings({connection, onSaved}: { connection?: RedactedSettings["plex"]; onSaved: () => void }) {
    const queryClient = useQueryClient();
    const [advanced, setAdvanced] = useState(false);
    const {data, isLoading, isError, error} = useQuery({queryKey: ["plex", "server-settings"], queryFn: serverSettingsApi.plex, retry: false});
    const source = useMemo(() => data && Object.fromEntries(data.map(s => [s.id, plexSettingValue(s)])), [data]);
    const {draft, set, changes, reset, commit} = useDraft(source);
    const save = useMutation({
        mutationFn: serverSettingsApi.savePlex,
        onSuccess: (_, saved) => {
            commit(saved);
            toast.success("Plex settings saved");
            void queryClient.invalidateQueries({queryKey: ["plex", "server-settings"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });

    const groups = useMemo(() => {
        const byGroup = new Map<string, PlexServerSetting[]>();
        for (const s of data ?? []) {
            if (!s.group || (s.advanced && !advanced)) continue;
            byGroup.set(s.group, [...(byGroup.get(s.group) ?? []), s]);
        }
        // Remote access has a status even when Plex lists none of its settings.
        if (data && !byGroup.has("remote")) byGroup.set("remote", []);
        return [...byGroup.entries()].sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
    }, [data, advanced]);

    const sections = [{id: "connection", title: "Connection"}, ...groups.map(([g]) => ({id: `plex-${g}`, title: GROUPS[g]?.title ?? humanize(g)}))];

    return (
        <SettingsPage sections={sections}>
            <SettingsCard id="connection" title="Connection" description="The Plex server Playarr reads from and the token it uses">
                <PlexSettings current={connection} onSaved={onSaved}/>
            </SettingsCard>
            {isLoading ? <Loading/> : isError ? (
                <Problem text={`Couldn't read the server's settings: ${(error as Error).message}`}/>
            ) : (
                <>
                    <div className="flex items-center justify-end gap-2 -mb-2">
                        <span className="text-sm text-default-500">Show advanced settings</span>
                        <Switch size="sm" aria-label="Show advanced settings" isSelected={advanced} onValueChange={setAdvanced}/>
                    </div>
                    {groups.map(([group, list]) => {
                        const ids = new Set(list.map(s => s.id));
                        const groupChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => ids.has(k)));
                        const dirty = Object.keys(groupChanges).length > 0;
                        return (
                            <SettingsCard key={group} id={`plex-${group}`} title={GROUPS[group]?.title ?? humanize(group)}
                                          description={GROUPS[group]?.description}
                                          actions={<SaveBar dirty={dirty} saving={save.isPending}
                                                            onSave={() => save.mutate(groupChanges)} onReset={reset}/>}>
                                {group === "remote" && <RemoteAccessStatus/>}
                                {list.length > 0 && (
                                    <SettingsList>
                                        {list.map(s => (
                                            <SettingControl key={s.id} field={plexSettingField(s)} value={draft?.[s.id]} onChange={v => set(s.id, v)}/>
                                        ))}
                                    </SettingsList>
                                )}
                            </SettingsCard>
                        );
                    })}
                </>
            )}
        </SettingsPage>
    );
}
