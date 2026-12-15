import {Switch} from "@heroui/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useMemo, useState} from "react";
import {toast} from "sonner";
import {serverSettingsApi, type PlexServerSetting} from "../../lib/serverSettings.ts";
import type {RedactedSettings} from "../../lib/types.ts";
import PlexSettings from "./PlexSettings.tsx";
import {type Field, Loading, Problem, SaveBar, SettingControl, SettingsCard, SettingsList, SettingsPage, humanize, useDraft} from "./SettingsKit.tsx";

/** Plex's setting groups, in the order Plex Web shows them. */
const GROUPS: Record<string, { title: string; description: string }> = {
    general: {title: "General", description: "The server's name, updates and what it shares with Plex"},
    library: {title: "Library", description: "Scanning, refreshing and what happens to removed files"},
    network: {title: "Network", description: "How players reach the server, and its bandwidth limits"},
    transcoder: {title: "Transcoder", description: "Quality, hardware acceleration and where temporary files go"},
    dlna: {title: "DLNA", description: "Streaming to DLNA players on your network"},
    extras: {title: "Extras", description: "Trailers, extras and cinema trailers"},
    butler: {title: "Scheduled tasks", description: "Maintenance Plex runs in its nightly window"},
    channels: {title: "Plugins", description: "Legacy plugins and channels"},
};
const ORDER = Object.keys(GROUPS);

function field(s: PlexServerSetting): Field {
    return {
        key: s.id,
        label: s.label || humanize(s.id),
        help: s.summary || undefined,
        kind: s.options.length ? "select" : s.type === "bool" ? "bool" : s.type === "text" ? "text" : "number",
        options: s.options,
    };
}

/** Plex's values for a draft: choices as strings, flags as booleans. */
function normalise(s: PlexServerSetting): unknown {
    if (s.options.length) return s.value == null ? "" : String(s.value);
    if (s.type === "bool") return s.value === true || s.value === "1" || s.value === "true";
    return s.value;
}

/** The connection to Plex, then every server setting Plex lets owners change. */
export default function PlexServerSettings({connection, onSaved}: { connection?: RedactedSettings["plex"]; onSaved: () => void }) {
    const queryClient = useQueryClient();
    const [advanced, setAdvanced] = useState(false);
    const {data, isLoading, isError, error} = useQuery({queryKey: ["plex", "server-settings"], queryFn: serverSettingsApi.plex, retry: false});
    const source = useMemo(() => data && Object.fromEntries(data.map(s => [s.id, normalise(s)])), [data]);
    const {draft, set, changes, reset} = useDraft(source);
    const save = useMutation({
        mutationFn: serverSettingsApi.savePlex,
        onSuccess: () => {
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
                                <SettingsList>
                                    {list.map(s => (
                                        <SettingControl key={s.id} field={field(s)} value={draft?.[s.id]} onChange={v => set(s.id, v)}/>
                                    ))}
                                </SettingsList>
                            </SettingsCard>
                        );
                    })}
                </>
            )}
        </SettingsPage>
    );
}
