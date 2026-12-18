// Sonarr & Radarr's own health on the TV, the phone's ArrSystem
// (apps/mobile/src/server/status.tsx): each one's version and health checks
// (with Check now), its disks, and its scheduled tasks (with Run now). Only
// the ones set up are shown. Needs arr.manage.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {ARR_NAME, arrApi, type ArrService, serverApi} from "@playarr/core";
import {Button, toast} from "@playarr/ui-native";
import {ago, ARR_HEALTH_COLOR, errorText, formatBytes} from "@playarr/app-native";
import {DetailsPanel, Empty, Group, ListRow, Loading, SectionPage, type Tone, useConfirm} from "../kit";
import {afterPanel, fresh, useShown} from "./ui";

type ArrTask = Awaited<ReturnType<typeof arrApi.system.tasks>>[number];

function Service({svc}: { svc: ArrService }) {
    const qc = useQueryClient();
    const panel = useShown<ArrTask>();
    const confirm = useConfirm();
    const status = useQuery({queryKey: [svc, "system", "status"], queryFn: () => arrApi.system.status(svc), retry: false});
    const health = useQuery({queryKey: [svc, "system", "health"], queryFn: () => arrApi.system.health(svc), retry: false, refetchInterval: 60_000});
    const disks = useQuery({queryKey: [svc, "system", "disks"], queryFn: () => arrApi.system.disks(svc), retry: false});
    const tasks = useQuery({queryKey: [svc, "system", "tasks"], queryFn: () => arrApi.system.tasks(svc), retry: false, refetchInterval: 15_000});
    const command = useMutation({
        mutationFn: (c: { run: () => Promise<unknown>; label: string }) => c.run(),
        onSuccess: (_, c) => {
            toast.success(`${c.label}: ${ARR_NAME[svc]} is working on it`);
            const again = () => void qc.invalidateQueries({queryKey: [svc, "system"]});
            again();
            setTimeout(again, 4000);
        },
        onError: e => toast.error(errorText(e)),
    });
    const name = ARR_NAME[svc];
    if (status.error) {
        return <Group title={name}><ListRow title={`Can't reach ${name}`} subtitle={errorText(status.error)} icon="mdi:alert-circle-outline"/></Group>;
    }
    const t = fresh(panel.shown, tasks.data, (a, b) => a.id === b.id);
    return (
        <>
            <Group title={status.data ? `${name} ${status.data.version}` : name}
                   right={<Button size="sm" variant="flat" icon="mdi:refresh"
                                  onPress={() => !command.isPending && command.mutate({label: "Health check", run: () => arrApi.system.checkHealth(svc)})}>Check</Button>}>
                {health.isLoading ? <Loading/> : health.data?.length ? health.data.map((h, i) => (
                    <ListRow key={i} title={h.message} subtitle={h.source} icon="mdi:stethoscope"
                             status={{label: h.type, tone: ARR_HEALTH_COLOR[h.type] as Tone}}/>
                )) : <ListRow title="No problems" icon="mdi:check-circle" status={{label: "Healthy", tone: "success"}}/>}
            </Group>
            {disks.data?.length ? (
                <Group title={`${name} disks`}>
                    {disks.data.map(d => (
                        <ListRow key={d.path} title={d.label || d.path} subtitle={d.label ? d.path : undefined} icon="mdi:harddisk"
                                 meta={[`${formatBytes(d.freeSpace)} free of ${formatBytes(d.totalSpace)}`]}
                                 status={d.totalSpace && d.freeSpace / d.totalSpace < 0.1 ? {label: "Almost full", tone: "danger"} : undefined}
                                 progress={d.totalSpace ? 1 - d.freeSpace / d.totalSpace : 0}/>
                    ))}
                </Group>
            ) : null}
            {tasks.data?.length ? (
                <Group title={`${name} tasks`}>
                    {tasks.data.map(task => (
                        <ListRow key={task.id} title={task.name} icon="mdi:calendar-clock"
                                 meta={[`Last ran ${ago(task.lastExecution ?? null)}`, `next ${ago(task.nextExecution ?? null)}`]}
                                 onPress={() => panel.open(task)}/>
                    ))}
                </Group>
            ) : null}
            <DetailsPanel isOpen={!!t} onClose={panel.close} title={t?.name ?? ""}
                          facts={t ? [{label: "Last ran", value: ago(t.lastExecution ?? null)}, {label: "Next", value: ago(t.nextExecution ?? null)}] : []}
                          actions={t ? [{
                              // Asks first (Cancel focused): the panel opens with this row focused
                              label: "Run now", icon: "mdi:play", onPress: () => {
                                  panel.close();
                                  afterPanel(() => confirm.ask({
                                      title: `Run ${t.name} now?`, message: `${name} starts it now, outside its schedule.`, confirmLabel: "Run now", danger: false,
                                      onConfirm: () => command.mutate({label: t.name, run: () => arrApi.system.runTask(svc, t.taskName)}),
                                  }));
                              },
                          }] : []}/>
            {confirm.dialog}
        </>
    );
}

export default function ArrSystem() {
    const {data, isLoading} = useQuery({queryKey: ["status"], queryFn: serverApi.status, staleTime: 60_000});
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    const services = (["sonarr", "radarr"] as const).filter(s => data?.services[s].configured);
    return (
        <SectionPage>
            {services.length ? services.map(s => <Service key={s} svc={s}/>) : (
                <Empty icon="mdi:heart-pulse" title="Sonarr and Radarr aren't set up" text="Add them in Settings › Sonarr and Settings › Radarr."/>
            )}
        </SectionPage>
    );
}
