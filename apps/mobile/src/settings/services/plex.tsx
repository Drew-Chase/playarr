// Settings › Plex, as the web's PlexServerSettings: the connection to Plex,
// then every server setting Plex lets owners change, a tab per Plex group,
// with remote access's state on its tab.
import {useMemo, useState} from "react";
import {Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type PlexServerSetting, serverSettingsApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Chip, Icon, Tabs, toast} from "@playarr/ui-native";
import {ConnectionForm} from "./connection";
import {errorText, Group, humanize, Loading, plexSettingField, plexSettingValue, Problem, SaveBar, Screen, SettingRow, ToggleRow, useDraft} from "./kit";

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

function RemoteAccessStatus() {
    const {data, isLoading, isError} = useQuery({
        queryKey: ["plex", "remote-access"],
        queryFn: serverSettingsApi.plexRemoteAccess,
        refetchInterval: 30_000,
        retry: false,
    });
    if (isLoading) return <Text className="text-default-500 text-sm px-4 py-3">Checking remote access…</Text>;
    if (isError || !data) return <Text className="text-default-500 text-sm px-4 py-3">Plex didn't say whether it is reachable from outside.</Text>;
    const reachable = data.mapping_state === "mapped";
    const failed = data.mapping_state === "failed" || !!data.mapping_error;
    const address = data.public_address ? `${data.public_address}${data.public_port ? `:${data.public_port}` : ""}` : null;
    const tint = reachable ? colors.success.DEFAULT : failed ? colors.danger.DEFAULT : colors.default[500];
    return (
        <View className="flex-row items-start gap-3 px-4 py-3">
            <Icon icon={reachable ? "mdi:earth" : failed ? "mdi:earth-off" : "mdi:earth-minus"} size={22} color={tint}/>
            <View className="flex-1 gap-1">
                <Text className="text-foreground text-sm font-medium">
                    {reachable ? "Reachable from outside your network" : failed ? "Not reachable from outside" : "Remote access isn't confirmed"}
                </Text>
                <Chip color={reachable ? "success" : failed ? "danger" : "default"}>{data.mapping_state}</Chip>
                <Text className="text-default-500 text-xs">
                    {!data.signed_in ? "The server isn't signed in to a Plex account. " : ""}
                    {address ? `Public ${address}` : "No public address known"}
                    {data.private_address ? ` · private ${data.private_address}${data.private_port ? `:${data.private_port}` : ""}` : ""}
                </Text>
                {data.mapping_error ? <Text className="text-danger text-xs">{data.mapping_error}</Text> : null}
            </View>
        </View>
    );
}

export function PlexSection() {
    const qc = useQueryClient();
    const [tab, setTab] = useState("connection");
    const [advanced, setAdvanced] = useState(false);
    const {data, isLoading, isError, error, refetch, isRefetching} = useQuery({
        queryKey: ["plex", "server-settings"], queryFn: serverSettingsApi.plex, retry: false,
    });
    const source = useMemo(() => data && Object.fromEntries(data.map(s => [s.id, plexSettingValue(s)])), [data]);
    const {draft, set, changes, reset} = useDraft(source);
    const save = useMutation({
        mutationFn: serverSettingsApi.savePlex,
        onSuccess: () => {
            toast.success("Plex settings saved");
            void qc.invalidateQueries({queryKey: ["plex", "server-settings"]});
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

    const tabs = [{key: "connection", title: "Connection"}, ...groups.map(([g]) => ({key: g, title: GROUPS[g]?.title ?? humanize(g)}))];
    const current = groups.find(([g]) => g === tab);
    const list = current?.[1] ?? [];
    const ids = new Set(list.map(s => s.id));
    const groupChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => ids.has(k)));
    const dirty = Object.keys(groupChanges).length > 0;

    return (
        <View className="flex-1">
            <View className="px-3 pb-2"><Tabs tabs={tabs} selected={tabs.some(t => t.key === tab) ? tab : "connection"} onChange={setTab}/></View>
            <Screen refreshing={isRefetching} onRefresh={() => {
                void refetch();
                void qc.invalidateQueries({queryKey: ["settings"]});
                void qc.invalidateQueries({queryKey: ["plex", "remote-access"]});
            }}>
                {tab === "connection" || !current ? (
                    <>
                        <ConnectionForm service="plex"/>
                        {isLoading ? <Loading/> : isError ? <Problem text={`Couldn't read the server's settings: ${errorText(error)}`}/> : (
                            <Group title="Server settings">
                                <ToggleRow title="Show advanced settings" detail="Plex's settings for experts, in every tab" value={advanced} onChange={setAdvanced}/>
                            </Group>
                        )}
                    </>
                ) : (
                    <>
                        <Text className="text-default-500 text-sm px-5">{GROUPS[tab]?.description ?? ""}</Text>
                        {tab === "remote" ? <Group title="Status"><RemoteAccessStatus/></Group> : null}
                        {list.length > 0 ? (
                            <Group title={GROUPS[tab]?.title ?? humanize(tab)}>
                                {list.map(s => (
                                    <SettingRow key={s.id} field={plexSettingField(s)} value={draft?.[s.id]} onChange={v => set(s.id, v)}/>
                                ))}
                                <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(groupChanges)} onReset={reset}/>
                            </Group>
                        ) : null}
                        <Group title="Display">
                            <ToggleRow title="Show advanced settings" value={advanced} onChange={setAdvanced}/>
                        </Group>
                    </>
                )}
            </Screen>
        </View>
    );
}
