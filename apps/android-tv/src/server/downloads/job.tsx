// One job of the downloader's queue on the TV: the phone's job menu and
// JobSheet (apps/mobile/src/server/downloader/Downloader.tsx) as one panel.
// What can be done comes first (Pause or Resume, Move to top or bottom,
// Priority, Category, and Remove, which asks first); then the job's files and
// their articles, its par2 repair and its post-processing log, as lines the
// D-pad scrolls through. Changes need downloads.manage.
import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {formatEta, type JobDetail, PRIORITIES, type QueueJob, type UsenetPriority, usenetApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {count, errorText, formatBytes, formatSpeed, jobFileKind, useUsenetAction} from "@playarr/app-native";
import {ChoicePanel, type ConfirmOptions, Loading, type PanelAction} from "../kit";
import {afterPanel, Bar, LongPanel, PanelLine} from "../status/ui";
import {ReleaseHead} from "./release";

/** The par2 repair, the post-processing steps and the files of a job (or a finished one's log). */
export function PostLog({steps}: { steps: JobDetail["post_log"] }) {
    return (
        <>
            {steps.map((s, i) => (
                <PanelLine key={i} title={s.stage.charAt(0).toUpperCase() + s.stage.slice(1)} detail={[s.message, s.output].filter(Boolean).join("\n")}
                           icon={s.ok ? "mdi:check-circle-outline" : "mdi:close-circle-outline"} iconColor={s.ok ? colors.success.DEFAULT : colors.danger.DEFAULT}/>
            ))}
        </>
    );
}

function Detail({job}: { job: JobDetail }) {
    return (
        <>
            {job.fail_message ? <PanelLine title="Failed" detail={job.fail_message} icon="mdi:alert-circle-outline" iconColor={colors.danger.DEFAULT}/> : null}
            {job.par2 ? (
                <PanelLine title={`par2 · ${job.par2.stage}`} right={`${job.par2.damaged_blocks} damaged / ${job.par2.recovery_blocks} recovery`}
                           detail={job.par2.message || undefined}>
                    <Bar value={job.par2.progress} color="#7dd3fc"/>
                </PanelLine>
            ) : null}
            {job.post_log.length ? <PostLog steps={job.post_log}/> : null}
            {job.files.map(f => (
                <PanelLine key={f.index} title={f.name} right={formatBytes(f.size)} icon={f.deferred ? "mdi:pause-circle-outline" : "mdi:file-outline"}
                           detail={[`${f.done}/${f.segments} articles`, jobFileKind(f), f.deferred ? "held back" : null,
                               f.missing ? `${f.missing} missing` : null, f.crc_errors ? `${f.crc_errors} CRC errors` : null].filter(Boolean).join(" · ")}>
                    <Bar value={f.segments ? f.done / f.segments * 100 : 0}/>
                </PanelLine>
            ))}
            {job.files.some(f => f.kind.kind === "par2_volume")
                ? <PanelLine title="Recovery files are held back and only fetched when par2 needs them." icon="mdi:information-outline"/> : null}
        </>
    );
}

type Pick = "priority" | "category" | null;

/** The panel of one queued job; `job` is the queue's latest copy of it (null: closed). */
export function JobPanel({job, canManage, onClose, ask}: {
    job: QueueJob | null;
    canManage: boolean;
    onClose: () => void;
    ask: (o: ConfirmOptions) => void;
}) {
    const [pick, setPick] = useState<{ kind: Pick; job: QueueJob } | null>(null);
    const id = job?.id ?? null;
    const detail = useQuery<JobDetail>({queryKey: ["usenet", "job", id], queryFn: () => usenetApi.job(id!), enabled: !!id, refetchInterval: 1500, retry: false});
    const {data: categories} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000, enabled: !!job || !!pick});
    const toggle = useUsenetAction((j: QueueJob) => usenetApi.jobAction(j.id, j.status === "paused" ? "resume" : "pause"));
    const update = useUsenetAction((b: { id: string; priority?: UsenetPriority; category?: string }) => usenetApi.updateJob(b.id, {priority: b.priority, category: b.category}));
    const move = useUsenetAction((b: { id: string; index: number }) => usenetApi.moveJob(b.id, b.index));
    const remove = useUsenetAction((j: QueueJob) => usenetApi.deleteJob(j.id, true), j => `Removed ${j.name}`);

    const d = detail.data;
    const missing = d?.files.reduce((n, f) => n + f.missing, 0) ?? 0;
    const close = (then?: () => void) => {
        onClose();
        if (then) afterPanel(then);
    };
    const actions: PanelAction[] = job && canManage ? [
        {label: job.status === "paused" ? "Resume" : "Pause", icon: job.status === "paused" ? "mdi:play" : "mdi:pause", onPress: () => toggle.mutate(job)},
        {label: "Move to top", icon: "mdi:arrow-collapse-up", onPress: () => close(() => move.mutate({id: job.id, index: 0}))},
        {label: "Move to bottom", icon: "mdi:arrow-collapse-down", onPress: () => close(() => move.mutate({id: job.id, index: 1_000_000}))},
        {label: "Priority", icon: "mdi:flag-outline", detail: PRIORITIES.find(p => p.key === job.priority)?.label, onPress: () => close(() => setPick({kind: "priority", job}))},
        {label: "Category", icon: "mdi:tag-outline", detail: job.category || "Default", onPress: () => close(() => setPick({kind: "category", job}))},
        {
            label: "Remove and delete files", icon: "mdi:trash-can-outline", danger: true, onPress: () => close(() => ask({
                title: "Remove this download?", message: `${job.name}\n\nIts downloaded files are deleted.`, confirmLabel: "Remove",
                onConfirm: () => remove.mutate(job),
            })),
        },
    ] : [];

    return (
        <>
            <LongPanel isOpen={!!job} onClose={() => close()} title="Download" head={job ? <ReleaseHead name={job.name}/> : undefined}
                       facts={job ? [
                           {label: "Status", value: d?.status ?? job.status},
                           {label: "Progress", value: `${formatBytes(d?.downloaded ?? job.downloaded)} / ${formatBytes(d?.size ?? job.size)}`},
                           {label: "Speed", value: job.speed ? `${formatSpeed(job.speed)} · ${formatEta(job.eta) ?? "–"} left` : "–"},
                           {label: "Category", value: job.category || "Default"},
                           {label: "Priority", value: PRIORITIES.find(p => p.key === job.priority)?.label ?? job.priority},
                           ...d ? [
                               {label: "Added", value: new Date(d.added_at * 1000).toLocaleString()},
                               {label: "Missing articles", value: count(missing)},
                               {label: "Source", value: d.source},
                           ] : [],
                           ...job.has_password ? [{label: "Password", value: "Has an archive password"}] : [],
                       ] : []}
                       actions={actions}>
                {detail.isLoading ? <Loading/> : detail.error ? <PanelLine title="Couldn't read the details" detail={errorText(detail.error)}/> : d ? <Detail job={d}/> : null}
            </LongPanel>
            {pick?.kind === "priority" ? (
                <ChoicePanel isOpen title="Priority" value={pick.job.priority} onClose={() => setPick(null)}
                             options={PRIORITIES.map(p => ({value: p.key, label: p.label}))}
                             onPick={p => update.mutate({id: pick.job.id, priority: p})}/>
            ) : null}
            {pick?.kind === "category" ? (
                <ChoicePanel isOpen title="Category" value={pick.job.category} onClose={() => setPick(null)}
                             options={(categories ?? []).map(c => ({value: c.name, label: c.name}))}
                             onPick={c => update.mutate({id: pick.job.id, category: c})}/>
            ) : null}
        </>
    );
}
