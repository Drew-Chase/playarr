// Downloads on the TV, the phone's Downloads tab (apps/mobile/app/server.tsx),
// which the top bar's download button opens: what every download client is
// downloading (with Pause all / Resume all for downloads.manage), Sonarr's
// and Radarr's queues, and what finished lately. OK on a line shows its
// details. Needs activity.view.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type DownloadHistoryItem, type DownloadItem, type QueueItem, serverApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {arrQueueState, DOWNLOAD_CLIENT_NAMES, errorText, formatBytes, formatSpeed, useCan} from "@playarr/app-native";
import {DetailsPanel, Empty, Failed, Group, ListRow, Loading, Row, SectionPage} from "../kit";
import {fresh, useShown} from "../status/ui";

type Shown = { kind: "client"; item: DownloadItem } | { kind: "arr"; item: QueueItem; svc: string } | { kind: "done"; item: DownloadHistoryItem };

const failed = (status: string) => /fail/i.test(status);

export default function Downloads() {
    const can = useCan();
    const qc = useQueryClient();
    const panel = useShown<Shown>();
    const downloads = useQuery({queryKey: ["downloads"], queryFn: serverApi.downloads, refetchInterval: 3000});
    const status = useQuery({queryKey: ["server", "status"], queryFn: serverApi.status, staleTime: 60_000});
    const sonarrOn = !!status.data?.services.sonarr.configured;
    const radarrOn = !!status.data?.services.radarr.configured;
    const sonarr = useQuery({queryKey: ["sonarr", "queue", "app"], queryFn: () => serverApi.arrQueue("sonarr"), refetchInterval: 10_000, enabled: sonarrOn});
    const radarr = useQuery({queryKey: ["radarr", "queue", "app"], queryFn: () => serverApi.arrQueue("radarr"), refetchInterval: 10_000, enabled: radarrOn});
    const pause = useMutation({
        mutationFn: (p: boolean) => serverApi.pauseDownloads(p),
        onSuccess: (_d, p) => {
            toast.success(p ? "Paused every download" : "Resumed downloading");
            return qc.invalidateQueries({queryKey: ["downloads"]});
        },
        onError: e => toast.error(errorText(e)),
    });

    const d = downloads.data;
    const arr = [
        ...(sonarr.data?.records ?? []).map(item => ({item, svc: "Sonarr"})),
        ...(radarr.data?.records ?? []).map(item => ({item, svc: "Radarr"})),
    ];
    const summary = d ? [
        `${d.queue.length} ${d.queue.length === 1 ? "download" : "downloads"}`,
        d.paused ? "Paused" : d.total_speed ? formatSpeed(d.total_speed) : null,
    ].filter(Boolean).join(" · ") : null;
    // Read from the latest lists, so an open panel's progress keeps up
    const opened = panel.shown;
    const s: Shown | null = opened?.kind === "client"
        ? {kind: "client", item: fresh(opened.item, d?.queue, (a, b) => a.id === b.id && a.client_name === b.client_name)!}
        : opened?.kind === "arr" ? {...opened, item: fresh(opened.item, arr.filter(x => x.svc === opened.svc).map(x => x.item), (a, b) => a.id === b.id)!}
            : opened;

    return (
        <SectionPage>
            {downloads.isLoading ? <Loading/> : downloads.error && !d ? (
                <Failed title="Couldn't get the downloads" error={downloads.error} onRetry={() => void downloads.refetch()}/>
            ) : null}
            {d ? (
                <Group>
                    <Row label={summary ?? "Downloads"} icon={d.paused ? "mdi:pause-circle-outline" : "mdi:download"}
                         value={can("downloads.manage") ? (d.paused ? "Resume all" : "Pause all") : undefined}
                         detail={can("downloads.manage") ? "Every download client and Playarr's downloader" : undefined}
                         chevron={false}
                         // Not disabled while it works: a disabled row drops the focus on it
                         onPress={can("downloads.manage") ? () => !pause.isPending && pause.mutate(!d.paused) : undefined}/>
                </Group>
            ) : null}

            {d?.queue.length ? (
                <Group title="Downloading">
                    {d.queue.map(item => {
                        const paused = item.status === "paused";
                        return (
                            <ListRow key={`${item.client_name}${item.id}`} title={item.name} icon="mdi:download"
                                     iconColor={paused ? colors.warning.DEFAULT : undefined}
                                     meta={[`${Math.round(item.progress)}%`, item.size ? `${formatBytes(item.downloaded)} of ${formatBytes(item.size)}` : null,
                                         paused ? "Paused" : item.speed ? formatSpeed(item.speed) : item.status, !paused && item.eta ? `${item.eta} left` : null, item.client_name]}
                                     progress={item.progress / 100} onPress={() => panel.open({kind: "client", item})}/>
                        );
                    })}
                </Group>
            ) : d ? <Empty icon="mdi:download-off" title="Nothing downloading"/> : null}

            {arr.length ? (
                <Group title="Sonarr and Radarr">
                    {arr.map(({item, svc}) => {
                        const {done, warn, state} = arrQueueState(item);
                        return (
                            <ListRow key={`${svc}${item.id}`} title={item.title} icon={svc === "Sonarr" ? "mdi:television-classic" : "mdi:movie-open"}
                                     meta={[`${Math.round(done)}%`, warn ? null : state, item.quality?.quality?.name ?? svc]}
                                     status={warn ? {label: state, tone: "warning"} : undefined}
                                     progress={done / 100} onPress={() => panel.open({kind: "arr", item, svc})}/>
                        );
                    })}
                </Group>
            ) : null}

            {d?.history.length ? (
                <Group title="Finished">
                    {d.history.slice(0, 15).map((h, i) => (
                        <ListRow key={i} title={h.name} icon={failed(h.status) ? "mdi:alert-circle" : "mdi:check-circle"}
                                 iconColor={failed(h.status) ? colors.danger.DEFAULT : colors.success.DEFAULT}
                                 meta={[formatBytes(h.size), h.client_name]} onPress={() => panel.open({kind: "done", item: h})}/>
                    ))}
                </Group>
            ) : null}

            <DetailsPanel isOpen={!!s} onClose={panel.close}
                          title={s?.kind === "arr" ? s.item.title : s?.item.name ?? ""}
                          facts={s?.kind === "client" ? [
                              {label: "Status", value: s.item.status},
                              {label: "Progress", value: `${Math.round(s.item.progress)}%${s.item.size ? ` · ${formatBytes(s.item.downloaded)} of ${formatBytes(s.item.size)}` : ""}`},
                              ...s.item.speed ? [{label: "Speed", value: formatSpeed(s.item.speed)}] : [],
                              ...s.item.eta ? [{label: "Time left", value: s.item.eta}] : [],
                              {label: "Client", value: `${s.item.client_name} (${DOWNLOAD_CLIENT_NAMES[s.item.client_type] ?? s.item.client_type})`},
                          ] : s?.kind === "arr" ? [
                              {label: "From", value: s.svc},
                              {label: "State", value: arrQueueState(s.item).state},
                              {label: "Progress", value: `${Math.round(arrQueueState(s.item).done)}% of ${formatBytes(s.item.size)}`},
                              ...s.item.quality?.quality?.name ? [{label: "Quality", value: s.item.quality.quality.name}] : [],
                              ...s.item.downloadClient ? [{label: "Client", value: s.item.downloadClient}] : [],
                              ...s.item.indexer ? [{label: "Indexer", value: s.item.indexer}] : [],
                              {label: "Protocol", value: s.item.protocol},
                          ] : s ? [
                              {label: "Status", value: s.item.status},
                              {label: "Size", value: formatBytes(s.item.size)},
                              ...s.item.completed_at ? [{label: "Finished", value: new Date(s.item.completed_at).toLocaleString()}] : [],
                              {label: "Client", value: s.item.client_name},
                          ] : []}/>
        </SectionPage>
    );
}
