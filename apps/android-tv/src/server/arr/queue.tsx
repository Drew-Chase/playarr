// The queue of Sonarr and Radarr on the TV, the phone's Queue (the web's
// Activity page): what each arr has grabbed, how far it is and what blocks
// it. OK on a line shows its details; people with arr.manage can grab a
// delayed one now, import one by hand, or remove it (from the client too,
// blocklisted or not), after a confirm. Seeing needs activity.view.
import {useMemo, useState} from "react";
import {View} from "react-native";
import {ARR_NAME, type ArrService} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, SidePanel} from "@playarr/ui-native";
import {
    formatBytes, type QueueEntry, queueMessages, queuePercent, queueStatus, queueStuck, queueTitle, timeLeft, useArrQueue, useCan, useQueueActions,
} from "@playarr/app-native";
import {ChoicePanel, DetailsPanel, Empty, Group, Loading, Note, type PanelAction, SectionPage, ToggleRow, useConfirm} from "../kit";
import {ManualImport} from "./manualImport";
import {Line, type Source, usePage, useArrSource} from "./ui";

/** After a panel has faded: its window still holds the keys while it goes. */
const AFTER_PANEL = 200;

const BAR = {danger: colors.danger.DEFAULT, warning: colors.warning.DEFAULT} as Record<string, string>;

function facts({svc, item}: QueueEntry) {
    const done = queuePercent(item);
    return [
        {label: "Status", value: queueStatus(item).label},
        {label: "Done", value: `${Math.round(done)}%`},
        ...item.size > 0 ? [{label: "Size", value: `${formatBytes(item.size - item.sizeleft)} of ${formatBytes(item.size)}`}] : [],
        ...item.timeleft && item.timeleft !== "00:00:00" ? [{label: "Time left", value: timeLeft(item.timeleft)}] : [],
        ...item.quality?.quality?.name ? [{label: "Quality", value: item.quality.quality.name}] : [],
        {label: "Client", value: item.downloadClient ?? item.protocol ?? "–"},
        {label: "Release", value: item.title},
        {label: "From", value: ARR_NAME[svc]},
    ];
}

/** Remove from the queue: from the client too, blocklisted, with a replacement searched for; then a confirm. */
function RemovePanel({entry, onClose, onRemove}: {
    entry: QueueEntry | null;
    onClose: () => void;
    onRemove: (entry: QueueEntry, opts: { fromClient: boolean; blocklist: boolean; replace: boolean }) => void;
}) {
    const [fromClient, setFromClient] = useState(true);
    const [blocklist, setBlocklist] = useState(false);
    const [replace, setReplace] = useState(true);
    const name = entry ? ARR_NAME[entry.svc] : "";
    const client = entry?.item.downloadClient ?? "the client";
    return (
        <SidePanel isOpen={!!entry} onClose={onClose} title="Remove from the queue?"
                   actions={<>
                       <Button variant="flat" onPress={onClose}>Cancel</Button>
                       <Button color="danger" icon="mdi:close-circle-outline" onPress={() => entry && onRemove(entry, {fromClient, blocklist, replace})}>Remove</Button>
                   </>}>
            {entry ? <Note>{`${queueTitle(entry).title} · ${queueTitle(entry).sub}`}</Note> : null}
            <ToggleRow label="Remove from download client" detail={`Deletes the download and its data from ${client}.`} value={fromClient} onChange={setFromClient}/>
            <ToggleRow label="Blocklist the release" detail={`${name} won't grab this release again.`} value={blocklist} onChange={setBlocklist}/>
            {blocklist ? (
                <ToggleRow label="Search for a replacement" detail={`${name} looks for another release right away.`} value={replace} onChange={setReplace}/>
            ) : null}
        </SidePanel>
    );
}

type Importing = ReturnType<typeof usePage<{ svc: ArrService; downloadId?: string; title?: string }>>;

function QueueList({source, sources, importing}: { source: Source; sources: ArrService[]; importing: Importing }) {
    const can = useCan();
    const canManage = can("arr.manage");
    const sonarr = useArrQueue("sonarr", sources.includes("sonarr"));
    const radarr = useArrQueue("radarr", sources.includes("radarr"));
    const sonarrActions = useQueueActions("sonarr");
    const radarrActions = useQueueActions("radarr");
    const actions = (svc: ArrService) => (svc === "sonarr" ? sonarrActions : radarrActions);
    const confirm = useConfirm();
    const [details, setDetails] = useState<QueueEntry | null>(null);
    const [removing, setRemoving] = useState<QueueEntry | null>(null);
    const [pickImport, setPickImport] = useState(false);

    const entries: QueueEntry[] = useMemo(() => [
        ...(source !== "radarr" ? (sonarr.data?.records ?? []).map(item => ({svc: "sonarr" as const, item})) : []),
        ...(source !== "sonarr" ? (radarr.data?.records ?? []).map(item => ({svc: "radarr" as const, item})) : []),
    ], [sonarr.data, radarr.data, source]);
    const loading = (sources.includes("sonarr") && sonarr.isLoading) || (sources.includes("radarr") && radarr.isLoading);
    const failed = [sonarr.isError && "Sonarr", radarr.isError && "Radarr"].filter(Boolean);
    const importable = source === "all" ? sources : [source];
    const key = (e: QueueEntry) => `${e.svc}-${e.item.id}`;

    const later = (fn: () => void) => setTimeout(fn, AFTER_PANEL);
    const panelActions = (e: QueueEntry): PanelAction[] => {
        if (!canManage) return [];
        const {title} = queueTitle(e);
        return [
            ...e.item.status === "delay" ? [{
                label: "Grab now", icon: "mdi:download", detail: "Skip the delay profile and download now",
                onPress: () => {
                    setDetails(null);
                    actions(e.svc).grab.mutate({id: e.item.id, title});
                },
            }] : [],
            ...e.item.downloadId ? [{
                label: "Manual import…", icon: "mdi:file-import-outline",
                detail: queueStuck(e.item) ? "Choose what each file is and import it" : "Import finished files by hand",
                onPress: () => {
                    setDetails(null);
                    later(() => importing.open({svc: e.svc, downloadId: e.item.downloadId, title: e.item.title}, key(e)));
                },
            }] : [],
            {
                label: "Remove…", icon: "mdi:close-circle-outline", danger: true,
                onPress: () => {
                    setDetails(null);
                    later(() => setRemoving(e));
                },
            },
        ];
    };
    const remove = (e: QueueEntry, o: { fromClient: boolean; blocklist: boolean; replace: boolean }) => {
        const {title} = queueTitle(e);
        setRemoving(null);
        later(() => confirm.ask({
            title: `Remove ${title}?`,
            message: [
                o.fromClient ? `The download and its data are deleted from ${e.item.downloadClient ?? "the client"}.` : "The download stays in the client.",
                o.blocklist ? `${ARR_NAME[e.svc]} won't grab this release again.` : null,
            ].filter(Boolean).join(" "),
            confirmLabel: "Remove",
            onConfirm: () => actions(e.svc).remove.mutate({
                id: e.item.id, title, opts: {removeFromClient: o.fromClient, blocklist: o.blocklist, skipRedownload: !o.blocklist || !o.replace},
            }),
        }));
    };

    return (
        <>
            {canManage ? (
                <Group>
                    <Line title="Import from a folder" icon="mdi:folder-arrow-down-outline" subtitle="Import finished files by hand from a folder on the server"
                          hasTVPreferredFocus={importing.focusBack("folder")} chevron
                          onPress={() => (importable.length === 1 ? importing.open({svc: importable[0]}, "folder") : setPickImport(true))}/>
                </Group>
            ) : null}
            {failed.length ? <Note tone="danger">{`Could not reach ${failed.join(" or ")}.`}</Note> : null}
            {loading ? <Loading/> : !entries.length ? (
                <Empty icon="mdi:tray-arrow-down" title="Nothing downloading" text="Grabbed releases show up here until they are imported."/>
            ) : (
                <Group title={`Downloading · ${entries.length}`}>
                    {entries.map(e => {
                        const {item} = e;
                        const {title, sub, poster} = queueTitle(e);
                        const status = queueStatus(item);
                        const messages = queueMessages(item);
                        return (
                            <Line key={key(e)} title={title} subtitle={sub} thumb={{uri: poster}} hasTVPreferredFocus={importing.focusBack(key(e))}
                                  chips={[{label: status.label, tone: status.color}, item.quality?.quality?.name ? {label: item.quality.quality.name} : null]}
                                  meta={[`${Math.round(queuePercent(item))}%`, item.size > 0 ? `${formatBytes(item.size - item.sizeleft)} of ${formatBytes(item.size)}` : null,
                                      item.timeleft && item.timeleft !== "00:00:00" ? `${timeLeft(item.timeleft)} left` : null, item.downloadClient ?? item.protocol]}
                                  progress={queuePercent(item)} progressColor={BAR[status.color]}
                                  notes={messages.length ? {lines: messages, tone: status.color === "danger" ? "danger" : "warning"} : undefined}
                                  onPress={() => setDetails(e)}/>
                        );
                    })}
                </Group>
            )}
            {!canManage && entries.length ? <Note>Your role can't remove or grab downloads.</Note> : null}
            <DetailsPanel isOpen={!!details} onClose={() => setDetails(null)} title={details ? queueTitle(details).title : ""}
                          facts={details ? facts(details) : []} actions={details ? panelActions(details) : []}>
                {details && queueMessages(details.item).length ? (
                    <View style={{gap: 4}}>{queueMessages(details.item).map(m => <Note key={m} tone="warning">{m}</Note>)}</View>
                ) : null}
            </DetailsPanel>
            <RemovePanel key={removing ? key(removing) : "none"} entry={removing} onClose={() => setRemoving(null)} onRemove={remove}/>
            {pickImport ? (
                <ChoicePanel isOpen title="Import with" value={null as ArrService | null} onClose={() => setPickImport(false)}
                             options={sources.map(svc => ({value: svc as ArrService | null, label: svc === "sonarr" ? "TV episodes with Sonarr" : "Movies with Radarr"}))}
                             onPick={svc => svc && later(() => importing.open({svc}, "folder"))}/>
            ) : null}
            {confirm.dialog}
        </>
    );
}

export default function Queue() {
    const {source, sources, strip, gate} = useArrSource(true);
    const importing = usePage<{ svc: ArrService; downloadId?: string; title?: string }>();
    if (importing.page) {
        return <ManualImport svc={importing.page.svc} downloadId={importing.page.downloadId} title={importing.page.title} onClose={importing.close}/>;
    }
    return (
        <SectionPage>
            {strip}
            {gate ?? (source ? <QueueList key={source} source={source} sources={sources} importing={importing}/> : null)}
        </SectionPage>
    );
}
