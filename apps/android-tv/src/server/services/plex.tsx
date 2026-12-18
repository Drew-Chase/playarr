// Settings › Plex on the TV, the phone's PlexSection (apps/mobile/src/settings/services/plex.tsx):
// the connection to Plex, then every server setting Plex lets owners change,
// a tab per Plex group (moving along the tabs shows each), saved per group
// with the SaveBar, and remote access's state on its tab.
import {useMemo, useState} from "react";
import {View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type PlexServerSetting, serverSettingsApi} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {humanize, plexSettingField, plexSettingValue} from "@playarr/app-native";
import {TabStrip} from "../../ui";
import {Failed, Group, InfoRow, Loading, Note, SaveBar, SectionPage, StatusChip, ToggleRow, useReportDirty} from "../kit";
import {ConnectionGroup} from "./connection";
import {DirtyScope, FieldRow} from "./ui";

/** Tells the hub about edits in any tab, not only the one on screen, so leaving the section asks first. */
function ReportDirty({dirty}: { dirty: boolean }) {
    useReportDirty(dirty);
    return null;
}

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
    if (isLoading) return <InfoRow label="Remote access" value="Checking…"/>;
    if (isError || !data) return <InfoRow label="Remote access" value="Unknown" detail="Plex didn't say whether it is reachable from outside."/>;
    const reachable = data.mapping_state === "mapped";
    const failed = data.mapping_state === "failed" || !!data.mapping_error;
    const address = data.public_address ? `${data.public_address}${data.public_port ? `:${data.public_port}` : ""}` : null;
    const detail = [
        !data.signed_in ? "The server isn't signed in to a Plex account." : null,
        address ? `Public ${address}` : "No public address known",
        data.private_address ? `private ${data.private_address}${data.private_port ? `:${data.private_port}` : ""}` : null,
        data.mapping_error,
    ].filter(Boolean).join(" · ");
    return (
        <InfoRow icon={reachable ? "mdi:earth" : failed ? "mdi:earth-off" : "mdi:earth-minus"} detail={detail} value=""
                 label={reachable ? "Reachable from outside your network" : failed ? "Not reachable from outside" : "Remote access isn't confirmed"}/>
    );
}

/**
 * One of Plex's groups: its settings, saved together. The edits live in the
 * section (as on the phone), so moving along the tabs or showing advanced
 * settings keeps them; Save sends only this group's.
 */
function PlexGroup({group, list, advanced, setAdvanced, draft, set, changes, discard, save}: {
    group: string;
    list: PlexServerSetting[];
    advanced: boolean;
    setAdvanced: (on: boolean) => void;
    draft: Record<string, unknown> | undefined;
    set: (id: string, value: unknown) => void;
    changes: Record<string, unknown>;
    discard: () => void;
    save: { isPending: boolean; mutate: (changes: Record<string, unknown>) => void };
}) {
    const shown = list.filter(s => advanced || !s.advanced);
    const dirty = Object.keys(changes).length > 0;
    const meta = GROUPS[group];
    return (
        <>
            {group === "remote" ? (
                <Group title="Status" right={<StatusChip label="Checked every 30 s"/>}>
                    <RemoteAccessStatus/>
                </Group>
            ) : null}
            {shown.length ? (
                <Group title={meta?.title ?? humanize(group)} detail={meta?.description}>
                    {shown.map(s => <FieldRow key={s.id} field={plexSettingField(s)} value={draft?.[s.id]} onChange={v => set(s.id, v)}/>)}
                </Group>
            ) : <Note>Plex lists no settings here{advanced ? "" : " unless advanced ones are shown"}.</Note>}
            <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(changes)} onDiscard={discard}/>
            <Group>
                <ToggleRow label="Show advanced settings" detail="Plex's settings for experts, in every tab" value={advanced} onChange={setAdvanced}/>
            </Group>
        </>
    );
}

export default function PlexSection() {
    const [tab, setTab] = useState("connection");
    const [advanced, setAdvanced] = useState(false);
    const {data, isLoading, isError, error, refetch} = useQuery({
        queryKey: ["plex", "server-settings"], queryFn: serverSettingsApi.plex, retry: false,
    });
    const qc = useQueryClient();
    // Over every setting of every group, advanced or not, so tabs and the advanced switch keep the edits.
    // The edits are kept apart from what Plex sent (not a useDraft, which starts over from each refetch):
    // saving one group refetches every setting, and the other groups' unsaved edits must survive that.
    const source = useMemo(() => data && Object.fromEntries(data.map(s => [s.id, plexSettingValue(s)])), [data]);
    const [edits, setEdits] = useState<Record<string, unknown>>({});
    const draft = useMemo(() => source && {...source, ...edits}, [source, edits]);
    const changes = useMemo(() => Object.fromEntries(Object.entries(edits).filter(([k, v]) =>
        source && k in source && JSON.stringify(v) !== JSON.stringify(source[k]))), [source, edits]);
    const set = (id: string, value: unknown) => setEdits(e => ({...e, [id]: value}));
    const save = useMutation({
        mutationFn: serverSettingsApi.savePlex,
        onSuccess: async (_, saved) => {
            toast.success("Plex settings saved");
            await qc.invalidateQueries({queryKey: ["plex", "server-settings"]});
            // Once Plex's new values are in, forget the saved edits (unless changed again since); the rest stay
            setEdits(e => Object.fromEntries(Object.entries(e).filter(([k, v]) => !(k in saved) || JSON.stringify(v) !== JSON.stringify(saved[k]))));
        },
        onError: (e: Error) => toast.error(e.message),
    });

    const groups = useMemo(() => {
        const byGroup = new Map<string, PlexServerSetting[]>();
        for (const s of data ?? []) {
            if (!s.group) continue;
            byGroup.set(s.group, [...(byGroup.get(s.group) ?? []), s]);
        }
        // Remote access has a status even when Plex lists none of its settings.
        if (data && !byGroup.has("remote")) byGroup.set("remote", []);
        return [...byGroup.entries()].filter(([g, l]) => g === "remote" || advanced || l.some(s => !s.advanced)).sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
    }, [data, advanced]);

    const tabs = [{key: "connection", title: "Connection"}, ...groups.map(([g]) => ({key: g, title: GROUPS[g]?.title ?? humanize(g)}))];
    const current = groups.find(([g]) => g === tab);
    const shown = current ? tab : "connection";
    const ids = new Set((current?.[1] ?? []).map(s => s.id));
    const groupChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => ids.has(k)));
    const discardGroup = () => setEdits(e => Object.fromEntries(Object.entries(e).filter(([k]) => !ids.has(k))));

    return (
        <SectionPage>
            <DirtyScope><ReportDirty dirty={Object.keys(changes).length > 0}/></DirtyScope>
            <TabStrip tabs={tabs} selected={shown} onChange={setTab} inset={12}/>
            {/* Connection stays mounted, hidden, on the other tabs: moving along the tabs (which chooses them) keeps a typed URL or token, and the hub still hears of it */}
            <View style={current ? {display: "none"} : {gap: 20}}>
                <ConnectionGroup service="plex"/>
            </View>
            {!current ? (
                <>
                    {isLoading ? <Loading label="Reading the server's settings"/> : isError ? (
                        <Failed title="Couldn't read the server's settings" error={error} onRetry={() => void refetch()}/>
                    ) : (
                        <>
                            <Group title="Server settings">
                                <ToggleRow label="Show advanced settings" detail="Plex's settings for experts, in every tab" value={advanced} onChange={setAdvanced}/>
                            </Group>
                            <Note>Move along the tabs above for each part of Plex's settings.</Note>
                        </>
                    )}
                </>
            ) : (
                <DirtyScope><PlexGroup group={current[0]} list={current[1]} advanced={advanced} setAdvanced={setAdvanced}
                           draft={draft} set={set} changes={groupChanges} discard={discardGroup} save={save}/></DirtyScope>
            )}
        </SectionPage>
    );
}
