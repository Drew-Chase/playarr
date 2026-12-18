// Background tasks and optimized versions on the TV, the phone's Tasks and
// Optimized (apps/mobile/src/server/status.tsx): what Plex is working on (with
// Cancel), Playarr's own tasks and Plex's scheduled ones (with Run now), and
// the queue and list of optimized versions. Both need libraries.manage.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {optimizeApi, type OptimizedVersion, type PlayarrTask, type PlexActivity, plexApi, type QueuedConversion, tasksApi} from "@playarr/core";
import {Button, toast} from "@playarr/ui-native";
import {ago, errorText} from "@playarr/app-native";
import {DetailsPanel, Empty, Failed, Group, ListRow, Loading, SectionPage, useConfirm} from "../kit";
import {afterPanel, fresh, useShown} from "./ui";

type Shown = { kind: "activity"; a: PlexActivity } | { kind: "task"; t: PlayarrTask } | { kind: "butler"; name: string; title: string; description?: string; enabled: boolean };

export function Tasks() {
    const qc = useQueryClient();
    const panel = useShown<Shown>();
    const playarr = useQuery({queryKey: ["playarr", "tasks"], queryFn: tasksApi.list, refetchInterval: 5000});
    const activities = useQuery({
        queryKey: ["plex", "activities"], queryFn: plexApi.activities, retry: false,
        refetchInterval: q => (q.state.data?.length ? 2000 : 10_000),
    });
    const butler = useQuery({queryKey: ["plex", "butler"], queryFn: plexApi.butler, retry: false});
    const run = useMutation({
        mutationFn: (t: { run: () => Promise<unknown>; name: string }) => t.run(),
        onSuccess: (_, t) => {
            toast.success(`Started ${t.name}`);
            setTimeout(() => void qc.invalidateQueries({queryKey: ["playarr", "tasks"]}), 800);
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    const cancel = useMutation({
        mutationFn: (a: PlexActivity) => plexApi.cancelActivity(a.uuid),
        onSuccess: (_, a) => {
            toast.success(`Cancelled ${a.title}`);
            void qc.invalidateQueries({queryKey: ["plex", "activities"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    // Read from the latest lists, so an open panel's "Last ran" and Run now keep up
    const opened = panel.shown;
    const s: Shown | null = opened?.kind === "activity" ? {kind: "activity", a: fresh(opened.a, activities.data, (x, y) => x.uuid === y.uuid)!}
        : opened?.kind === "task" ? {kind: "task", t: fresh(opened.t, playarr.data, (x, y) => x.key === y.key)!} : opened;
    const confirm = useConfirm();
    const taskLine = (t: PlayarrTask) => [t.running_since ? "Running now" : `Last ran ${ago(t.last_finished ?? t.last_started)}`,
        t.next_at && !t.off ? `next ${ago(t.next_at)}` : t.off ? "Turned off" : null];

    return (
        <SectionPage>
            <Group title="Plex is working on">
                {activities.isLoading ? <Loading/> : activities.data?.length ? activities.data.map(a => (
                    <ListRow key={a.uuid} title={a.title} subtitle={a.subtitle ?? undefined} icon="mdi:cog-sync-outline"
                             progress={a.progress >= 0 ? a.progress / 100 : undefined}
                             onPress={a.cancellable ? () => panel.open({kind: "activity", a}) : undefined}/>
                )) : <ListRow title="Nothing right now" subtitle="Scans, analysis and downloads Plex runs show here." icon="mdi:check-circle-outline"/>}
            </Group>
            <Group title="Playarr">
                {playarr.isLoading ? <Loading/> : playarr.error ? <Failed error={playarr.error} onRetry={() => void playarr.refetch()}/> : (playarr.data ?? []).map(t => (
                    <ListRow key={t.key} title={t.name} subtitle={t.description ?? undefined} meta={taskLine(t)} icon="mdi:cog-outline"
                             status={t.running_since ? {label: "Running", tone: "primary"} : t.last_error ? {label: "Failed", tone: "danger"} : undefined}
                             onPress={() => panel.open({kind: "task", t})}/>
                ))}
            </Group>
            <Group title={butler.data?.start_hour != null ? `Plex's schedule · ${butler.data.start_hour}:00 to ${butler.data.end_hour}:00` : "Plex's schedule"}>
                {butler.isLoading ? <Loading/> : butler.error ? (
                    <ListRow title="Can't read Plex's tasks" subtitle={errorText(butler.error)} icon="mdi:alert-circle-outline"/>
                ) : (butler.data?.tasks ?? []).map(t => (
                    <ListRow key={t.name} title={t.title} subtitle={t.description ?? undefined} meta={[t.enabled ? null : "Turned off"]} icon="mdi:calendar-clock"
                             onPress={() => panel.open({kind: "butler", name: t.name, title: t.title, description: t.description ?? undefined, enabled: t.enabled})}/>
                ))}
            </Group>

            <DetailsPanel isOpen={!!s} onClose={panel.close}
                          title={s?.kind === "activity" ? s.a.title : s?.kind === "task" ? s.t.name : s?.title ?? ""}
                          facts={s?.kind === "activity" ? [
                              ...s.a.subtitle ? [{label: "Doing", value: s.a.subtitle}] : [],
                              ...s.a.progress >= 0 ? [{label: "Progress", value: `${Math.round(s.a.progress)}%`}] : [],
                          ] : s?.kind === "task" ? [
                              ...s.t.description ? [{label: "What it does", value: s.t.description}] : [],
                              {label: "Last ran", value: s.t.running_since ? "Running now" : ago(s.t.last_finished ?? s.t.last_started)},
                              {label: "Next", value: s.t.off ? "Turned off" : s.t.next_at ? ago(s.t.next_at) : "Not scheduled"},
                              ...s.t.last_error ? [{label: "Failed", value: s.t.last_error}] : [],
                          ] : s ? [
                              ...s.description ? [{label: "What it does", value: s.description}] : [],
                              {label: "On the schedule", value: s.enabled ? "Yes" : "Turned off"},
                          ] : []}
                          // Each asks first (Cancel focused): the panel opens with its first action focused, so a double OK on a row mustn't act
                          actions={s?.kind === "activity" ? [{
                              label: "Cancel", icon: "mdi:close", danger: true, onPress: () => {
                                  const a = s.a;
                                  panel.close();
                                  afterPanel(() => confirm.ask({
                                      title: `Cancel ${a.title}?`, message: "Plex stops working on it.", confirmLabel: "Cancel it",
                                      onConfirm: () => cancel.mutate(a),
                                  }));
                              },
                          }] : s?.kind === "task" ? (s.t.runnable ? [{
                              label: "Run now", icon: "mdi:play", disabled: !!s.t.running_since, detail: s.t.running_since ? "It's running" : undefined,
                              onPress: () => {
                                  const {key, name} = s.t;
                                  panel.close();
                                  afterPanel(() => confirm.ask({
                                      title: `Run ${name} now?`, confirmLabel: "Run now", danger: false,
                                      onConfirm: () => run.mutate({name, run: () => tasksApi.run(key)}),
                                  }));
                              },
                          }] : []) : s ? [{
                              label: "Run now", icon: "mdi:play", onPress: () => {
                                  const {name, title} = s;
                                  panel.close();
                                  afterPanel(() => confirm.ask({
                                      title: `Run ${title} now?`, message: "Plex starts it now, outside its schedule.", confirmLabel: "Run now", danger: false,
                                      onConfirm: () => run.mutate({name: title, run: () => plexApi.runButlerTask(name)}),
                                  }));
                              },
                          }] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}

export function Optimized() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const job = useShown<QueuedConversion>();
    const item = useShown<OptimizedVersion>();
    const {data, isLoading, error, refetch} = useQuery({queryKey: ["plex", "optimize"], queryFn: optimizeApi.get, refetchInterval: 5000});
    const act = useMutation({
        mutationFn: (run: () => Promise<unknown>) => run(),
        onSuccess: () => void qc.invalidateQueries({queryKey: ["plex", "optimize"]}),
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Couldn't read the optimized versions" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const j = fresh(job.shown, data.queue, (a, b) => a.id === b.id);
    const v = fresh(item.shown, data.items, (a, b) => a.id === b.id);
    const index = j ? data.queue.findIndex(q => q.id === j.id) : -1;
    return (
        <SectionPage>
            <Group title={`Converting · ${data.queue.length}`}>
                {data.queue.length ? data.queue.map(q => (
                    <ListRow key={q.id} title={q.title} subtitle={[q.subtitle, q.target].filter(Boolean).join(" · ") || undefined} icon="mdi:movie-cog-outline"
                             progress={q.progress != null ? q.progress / 100 : undefined} onPress={() => job.open(q)}/>
                )) : <ListRow title={data.paused ? "Paused" : "Nothing waiting"} subtitle="Make versions from a title's menu → Optimize." icon="mdi:tray"/>}
                {/* Under the queue, not beside the heading: the first row has focus as the section opens */}
                <ListRow title={data.paused ? "Resume converting" : "Pause converting"} icon={data.paused ? "mdi:play" : "mdi:pause"}
                         subtitle={data.paused ? "Plex goes on with the queue" : "Plex stops after the one it's on"} chevron={false}
                         onPress={() => !act.isPending && act.mutate(() => optimizeApi.pause(!data.paused))}/>
            </Group>
            <Group title="Versions">
                {data.items.length ? data.items.map(o => (
                    <ListRow key={o.id} title={o.title} meta={[o.target, `${o.done} of ${o.total}`, o.error]} icon="mdi:filmstrip-box-multiple"
                             status={o.error ? {label: "Failed", tone: "danger"} : undefined}
                             progress={o.total ? o.done / o.total : undefined} onPress={() => item.open(o)}/>
                )) : <Empty icon="mdi:movie-cog-outline" title="No optimized versions"/>}
            </Group>

            <DetailsPanel isOpen={!!j} onClose={job.close} title={j?.title ?? ""}
                          facts={j ? [
                              ...j.subtitle ? [{label: "Item", value: j.subtitle}] : [],
                              ...j.target ? [{label: "Making", value: j.target}] : [],
                              ...j.progress != null ? [{label: "Progress", value: `${Math.round(j.progress)}%`}] : [],
                          ] : []}
                          actions={j ? [
                              ...index > 0 ? [{label: "Convert first", icon: "mdi:arrow-collapse-up", onPress: () => {
                                  job.close();
                                  act.mutate(() => optimizeApi.first(j));
                              }}] : [],
                              {label: "Cancel", icon: "mdi:close", danger: true, onPress: () => {
                                  job.close();
                                  afterPanel(() => confirm.ask({
                                      title: `Stop converting ${j.title}?`, message: "It leaves the queue; what was converted so far is dropped.", confirmLabel: "Stop",
                                      onConfirm: () => act.mutate(() => optimizeApi.cancel(j)),
                                  }));
                              }},
                          ] : []}/>
            <DetailsPanel isOpen={!!v} onClose={item.close} title={v?.title ?? ""}
                          facts={v ? [
                              ...v.target ? [{label: "Version", value: v.target}] : [],
                              {label: "Done", value: `${v.done} of ${v.total}`},
                              ...v.error ? [{label: "Failed", value: v.error}] : [],
                          ] : []}
                          actions={v ? [{
                              label: "Delete", icon: "mdi:trash-can-outline", danger: true, onPress: () => {
                                  item.close();
                                  afterPanel(() => confirm.ask({
                                      title: `Delete ${v.title}?`, message: "Its converted files are deleted. The originals stay.", confirmLabel: "Delete",
                                      onConfirm: () => act.mutate(() => optimizeApi.remove(v.id)),
                                  }));
                              },
                          }] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}
