import {Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {useState} from "react";
import {toast} from "sonner";
import {hostApi, type HostThresholds, type HostVolume} from "../../lib/host.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {Card, LineChart, mbps, Readout, S1, S2, type Series} from "./ServerStats.tsx";

const SPANS = [{key: "10", label: "10 min"}, {key: "60", label: "1 hour"}];

const isLow = (v: HostVolume, t: HostThresholds) =>
    v.free < Math.max(t.disk_free_gb * 1024 ** 3, ((v.total ?? 0) / 100) * t.disk_free_percent);

function Disks({volumes, thresholds}: { volumes: HostVolume[]; thresholds: HostThresholds }) {
    if (!volumes.length) return <p className="text-sm text-default-500">No disks measured yet.</p>;
    return (
        <ul className="divide-y divide-white/[0.06] -my-3">
            {volumes.map(v => {
                const used = v.total ? 1 - v.free / v.total : null;
                const low = isLow(v, thresholds);
                return (
                    <li key={v.folders[0].path} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_16rem] gap-x-6 gap-y-2 py-3 sm:items-center">
                        <ul className="min-w-0 flex flex-col gap-0.5">
                            {v.folders.map(f => (
                                <li key={f.label + f.path} className="flex items-baseline gap-2 min-w-0 text-sm">
                                    <span className="shrink-0">{f.label}</span>
                                    <span className="text-xs font-mono text-default-500 truncate" title={f.path}>{f.path}</span>
                                </li>
                            ))}
                        </ul>
                        <div>
                            {used != null && (
                                <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden" role="img" aria-label={`${Math.round(used * 100)}% used`}>
                                    <div className={`h-full rounded-full ${low ? "bg-danger" : "bg-primary"}`} style={{width: `${used * 100}%`}}/>
                                </div>
                            )}
                            <p className={`flex items-center gap-1 text-xs mt-1 tabular-nums ${low ? "text-danger" : "text-default-500"}`}>
                                {low && <Icon icon="mdi:alert" width="14" aria-label="Low"/>}
                                {formatFileSize(v.free)} free{v.total ? ` of ${formatFileSize(v.total)}` : ""}
                            </p>
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}

const FIELDS: { key: keyof HostThresholds; label: string; unit: string; max: number }[] = [
    {key: "disk_free_gb", label: "Free disk space below", unit: "GB", max: 100_000},
    {key: "disk_free_percent", label: "or below this share of the disk", unit: "%", max: 90},
    {key: "memory_percent", label: "Memory use above", unit: "%", max: 100},
    {key: "cpu_percent", label: "Processor use above", unit: "%", max: 100},
    {key: "minutes", label: "Averaged over", unit: "minutes", max: 60},
];

function AlertsModal({initial, onClose}: { initial: HostThresholds; onClose: () => void }) {
    const [draft, setDraft] = useState(() => Object.fromEntries(FIELDS.map(f => [f.key, String(initial[f.key])])) as Record<keyof HostThresholds, string>);
    const queryClient = useQueryClient();
    const save = useMutation({
        mutationFn: () => hostApi.setThresholds(Object.fromEntries(FIELDS.map(f => [f.key, Math.min(f.max, Math.max(0, parseInt(draft[f.key], 10) || 0))])) as unknown as HostThresholds),
        onSuccess: () => {
            void queryClient.invalidateQueries({queryKey: ["host"]});
            onClose();
        },
        onError: (e: Error) => toast.error(e.message),
    });
    return (
        <Modal isOpen onClose={onClose} backdrop="blur">
            <ModalContent>
                <ModalHeader>Alerts</ModalHeader>
                <ModalBody>
                    <p className="text-sm text-default-500">Shown on this page when the machine runs short, and sent to the notification targets that want them. Set 0 to turn one off.</p>
                    {FIELDS.map(f => (
                        <Input key={f.key} type="number" min={0} max={f.max} size="sm" label={f.label} value={draft[f.key]}
                               onValueChange={v => setDraft(d => ({...d, [f.key]: v}))} endContent={<span className="text-xs text-default-400">{f.unit}</span>}/>
                    ))}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** The machine Playarr runs on: load, network and free disk space. */
export default function HostStats() {
    const {can} = useAuth();
    const [span, setSpan] = useState("10");
    const [editing, setEditing] = useState(false);
    const {data, isLoading, error} = useQuery({
        queryKey: ["host", span],
        queryFn: () => hostApi.get(Number(span)),
        refetchInterval: span === "10" ? 5000 : 20_000,
        placeholderData: keepPreviousData,
    });
    if (isLoading) return <div className="flex justify-center py-12"><Spinner/></div>;
    if (!data) return <p className="text-sm text-default-500 py-8 text-center">Couldn't read this machine's statistics: {(error as Error | null)?.message}</p>;
    const {samples, machine, volumes, alerts, thresholds} = data;
    const times = samples.map(s => s.at);
    const pair = (a: number[], b: number[], names = ["Playarr", "Whole machine"]): Series[] => [
        {name: names[0], color: S1, values: a},
        {name: names[1], color: S2, values: b},
    ];
    const cpu = pair(samples.map(s => s.process_cpu), samples.map(s => s.cpu));
    const memory = pair(samples.map(s => s.process_memory), samples.map(s => s.memory));
    const toMbps = (bytes: number) => (bytes * 8) / 1e6;
    const network = pair(samples.map(s => toMbps(s.received)), samples.map(s => toMbps(s.sent)), ["Received", "Sent"]);
    const about = [machine.name, machine.os, machine.processor, `${machine.cores} threads`, `${formatFileSize(machine.memory)} memory`].filter(Boolean).join(" · ");
    return (
        <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-lg font-semibold">Playarr's machine</h2>
                    <p className="text-xs text-default-500">{about}</p>
                </div>
                <div className="flex items-center gap-2">
                    <Tabs aria-label="Time shown" size="sm" radius="full" selectedKey={span} onSelectionChange={k => setSpan(String(k))}>
                        {SPANS.map(s => <Tab key={s.key} title={s.label}/>)}
                    </Tabs>
                    {can("settings.manage") && <Button size="sm" variant="flat" startContent={<Icon icon="mdi:bell-cog-outline" width="16"/>} onPress={() => setEditing(true)}>Alerts</Button>}
                </div>
            </div>
            {alerts.map(a => (
                <div key={a.key} role="alert" className="flex items-start gap-3 rounded-large bg-danger/10 ring-1 ring-danger/30 px-4 py-3 text-sm">
                    <Icon icon="mdi:alert" width="20" className="text-danger shrink-0"/>
                    <p className="min-w-0"><span className="font-semibold">{a.title}.</span> <span className="break-words">{a.message}</span>
                        <span className="text-default-500"> · for {formatDistanceToNowStrict(new Date(a.since * 1000))}</span></p>
                </div>
            ))}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
                <Card title="CPU"><Readout series={cpu}/><LineChart max={100} times={times} series={cpu} label="Processor use of Playarr and the whole machine, in percent"/></Card>
                <Card title="Memory"><Readout series={memory}/><LineChart max={100} times={times} series={memory} label="Memory use of Playarr and the whole machine, in percent"/></Card>
                <Card title="Network"><Readout series={network} format={mbps}/><LineChart times={times} series={network} format={mbps} label="Data the machine receives and sends, in megabits per second"/></Card>
            </div>
            <Card title="Disks"><Disks volumes={volumes} thresholds={thresholds}/></Card>
            {editing && <AlertsModal initial={thresholds} onClose={() => setEditing(false)}/>}
        </section>
    );
}
