// Status on the TV, the phone's Status tab (apps/mobile/app/server.tsx): the
// host's alerts, whether Plex, Sonarr, Radarr and the download clients answer,
// Playarr's machine over 10 minutes or an hour (processor, memory, network)
// and its disks. Needs dashboard.view, as on the phone and the web's
// Resources page.
import {useState} from "react";
import {keepPreviousData, useQuery} from "@tanstack/react-query";
import {hostApi, type HostSample, serverApi} from "@playarr/core";
import {series} from "@playarr/theme";
import {
    bytesToMbps, DOWNLOAD_CLIENT_NAMES, formatBytes, formatMbps, HOST_SPANS, hostRefetch, serviceState, type StatusColor,
} from "@playarr/app-native";
import {Failed, Group, ListRow, Loading, Row, SectionPage, StatusChip, type Tone} from "../kit";
import {ChartCard, Notice, Segments} from "./ui";

const TONE_OF: Record<StatusColor, Tone> = {success: "success", danger: "danger", default: "default", warning: "warning"};

function Service({icon, name, detail, state}: { icon: string; name: string; detail?: string | null; state: ReturnType<typeof serviceState> }) {
    return <Row label={name} detail={detail ?? undefined} icon={icon} chevron={false} right={<StatusChip label={state.text} tone={TONE_OF[state.color]}/>}/>;
}

/** Processor, memory and network over the chosen span, like the web's "Playarr's machine". */
function MachineCharts({samples, span}: { samples: HostSample[]; span: string }) {
    const pair = (a: number[], b: number[], names = ["Playarr", "Whole machine"]) => [
        {name: names[0], color: series[0], values: a},
        {name: names[1], color: series[1], values: b},
    ];
    const since = span === "60" ? "1 hour ago" : "10 min ago";
    return (
        <>
            <ChartCard title="Processor" since={since} max={100} lines={pair(samples.map(s => s.process_cpu), samples.map(s => s.cpu))}/>
            <ChartCard title="Memory" since={since} max={100} lines={pair(samples.map(s => s.process_memory), samples.map(s => s.memory))}/>
            <ChartCard title="Network" since={since} format={formatMbps}
                       lines={pair(samples.map(s => bytesToMbps(s.received)), samples.map(s => bytesToMbps(s.sent)), ["Received", "Sent"])}/>
        </>
    );
}

export default function Status() {
    const status = useQuery({queryKey: ["server", "status"], queryFn: serverApi.status, refetchInterval: 15_000});
    const [span, setSpan] = useState("10");
    const host = useQuery({
        queryKey: ["server", "host", span], queryFn: () => hostApi.get(Number(span)), refetchInterval: hostRefetch(span), placeholderData: keepPreviousData,
    });
    const s = status.data?.services;
    const machine = host.data?.machine;
    return (
        <SectionPage>
            {(host.data?.alerts ?? []).map(a => <Notice key={a.key} title={a.title} text={a.message} icon="mdi:alert"/>)}

            {status.isLoading && host.isLoading ? <Loading/> : null}
            {status.isError && host.isError ? (
                <Failed title="Couldn't get the server's status" error={status.error} onRetry={() => {
                    void status.refetch();
                    void host.refetch();
                }}/>
            ) : null}

            {s ? (
                <Group title="Services">
                    <Service icon="mdi:plex" name="Plex" detail={s.plex.version} state={serviceState(s.plex)}/>
                    <Service icon="mdi:television-classic" name="Sonarr" detail={s.sonarr.version} state={serviceState(s.sonarr)}/>
                    <Service icon="mdi:movie-open" name="Radarr" detail={s.radarr.version} state={serviceState(s.radarr)}/>
                    {s.download_clients.map(c => (
                        <Service key={`dl${c.name}`} icon="mdi:download" name={c.name} detail={DOWNLOAD_CLIENT_NAMES[c.client_type] ?? c.client_type} state={serviceState(c)}/>
                    ))}
                </Group>
            ) : null}

            {host.data && machine ? (
                <Group title="This machine" detail={[machine.name, machine.os, `${machine.cores} threads`, status.data ? `Playarr ${status.data.version}` : null]
                    .filter(Boolean).join(" · ")}>
                    <Segments label="Show the last" options={HOST_SPANS} value={span} onChange={setSpan}/>
                </Group>
            ) : null}
            {host.data ? <MachineCharts samples={host.data.samples} span={span}/> : null}

            {host.data?.volumes.length ? (
                <Group title="Disks">
                    {host.data.volumes.map((v, i) => {
                        const used = v.total ? 100 - (v.free / v.total) * 100 : 0;
                        return (
                            <ListRow key={i} title={v.folders.map(f => f.label).join(", ") || "Disk"} icon="mdi:harddisk"
                                     subtitle={v.folders.map(f => f.path).join(", ") || undefined}
                                     meta={[`${formatBytes(v.free)} free${v.total ? ` of ${formatBytes(v.total)}` : ""}`]}
                                     status={used > 90 ? {label: "Almost full", tone: "danger"} : undefined}
                                     progress={v.total ? used / 100 : undefined}/>
                        );
                    })}
                </Group>
            ) : null}
        </SectionPage>
    );
}
