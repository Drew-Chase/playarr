import {Button, Chip, Progress, Spinner, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useButler, useCancelActivity, usePlexActivities, useRunButlerTask} from "../../hooks/useArr.ts";
import {SettingsCard} from "../settings/SettingsKit.tsx";
import {useState} from "react";
import {usePlayarrTasks, useRunPlayarrTask} from "../../hooks/usePlayarrTasks.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";

const errText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** What Plex is doing now, with progress, and Cancel where Plex allows it. */
export function RunningActivities({emptyText = "Plex is idle."}: { emptyText?: string }) {
    const {data: activities, isLoading, isError, error} = usePlexActivities();
    const cancel = useCancelActivity();
    if (isLoading) return <div className="flex justify-center py-4"><Spinner size="sm"/></div>;
    if (isError) return <p className="text-sm text-danger">{errText(error)}</p>;
    if (!activities?.length) return <p className="text-sm text-default-500">{emptyText}</p>;
    return (
        <ul className="flex flex-col gap-4">
            {activities.map(a => (
                <li key={a.uuid} className="flex items-center gap-3">
                    <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                            <span className="font-medium truncate">{a.title}</span>
                            <span className="text-xs text-default-500 tabular-nums shrink-0">{a.progress >= 0 ? `${a.progress}%` : ""}</span>
                        </div>
                        {a.subtitle && <p className="text-xs text-default-500 truncate -mt-1">{a.subtitle}</p>}
                        <Progress size="sm" color="primary" aria-label={a.title}
                                  isIndeterminate={a.progress < 0} value={Math.max(0, a.progress)}/>
                    </div>
                    {a.cancellable && (
                        <Tooltip content="Cancel">
                            <Button isIconOnly size="sm" variant="light" aria-label={`Cancel ${a.title}`}
                                    isLoading={cancel.isPending && cancel.variables?.uuid === a.uuid}
                                    onPress={() => cancel.mutate(a)}>
                                <Icon icon="mdi:close" width="18"/>
                            </Button>
                        </Tooltip>
                    )}
                </li>
            ))}
        </ul>
    );
}

const hourName = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, {hour: "numeric"});
const every = (days: number) => days <= 0 ? "When needed" : days === 1 ? "Every day" : days === 7 ? "Every week" : `Every ${days} days`;

function ScheduledTasks() {
    const {data, isLoading, isError, error} = useButler();
    const run = useRunButlerTask();
    const window = data?.start_hour != null && data?.end_hour != null
        ? `Plex runs these between ${hourName(data.start_hour)} and ${hourName(data.end_hour)}, server time.`
        : "Plex runs these in its maintenance window.";
    return (
        <SettingsCard id="scheduled" title="Plex: scheduled tasks" description={window}>
            {isLoading ? <div className="flex justify-center py-6"><Spinner/></div> : isError ? (
                <p className="text-sm text-danger">{errText(error)}</p>
            ) : !data?.tasks.length ? (
                <p className="text-sm text-default-500">Plex reported no scheduled tasks.</p>
            ) : (
                <ul className="divide-y divide-white/5 -my-2">
                    {data.tasks.map(t => (
                        <li key={t.name} className="flex items-center gap-4 py-3">
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium flex items-center gap-2">
                                    <span className="truncate">{t.title}</span>
                                    {!t.enabled && <Chip size="sm" variant="flat" className="h-5">Off</Chip>}
                                </p>
                                {t.description && <p className="text-xs text-default-500">{t.description}</p>}
                                <p className="text-xs text-default-400 mt-0.5">{every(t.interval)}{t.randomized ? " · at a random time in the window" : ""}</p>
                            </div>
                            <Button size="sm" variant="flat" isLoading={run.isPending && run.variables?.name === t.name}
                                    onPress={() => run.mutate(t)}>
                                Run now
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </SettingsCard>
    );
}


const ago = (t: number | null) => {
    if (t == null) return "Never";
    const s = Math.round(Date.now() / 1000 - t);
    if (s < 60) return "Just now";
    const fmt = new Intl.RelativeTimeFormat(undefined, {numeric: "auto"});
    if (s < 3600) return fmt.format(-Math.round(s / 60), "minute");
    if (s < 86400) return fmt.format(-Math.round(s / 3600), "hour");
    return fmt.format(-Math.round(s / 86400), "day");
};
const until = (t: number | null) => {
    if (t == null) return "Not scheduled";
    const s = Math.round(t - Date.now() / 1000);
    if (s <= 5) return "Any moment";
    const fmt = new Intl.RelativeTimeFormat(undefined, {numeric: "auto"});
    if (s < 3600) return fmt.format(Math.max(1, Math.round(s / 60)), "minute");
    if (s < 86400) return fmt.format(Math.round(s / 3600), "hour");
    return fmt.format(Math.round(s / 86400), "day");
};
const took = (ms: number | null) => ms == null ? "" : ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
const clock = (t: number) => new Date(t * 1000).toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit"});

/** Playarr's own background jobs: last and next run, Run now, and a log. */
function PlayarrJobs() {
    const {data, isLoading, isError, error} = usePlayarrTasks();
    const run = useRunPlayarrTask();
    const [open, setOpen] = useState<string | null>(null);
    return (
        <SettingsCard id="playarr" title="Playarr" description="Playarr's own jobs: RSS sync, health checks, the download watcher and more">
            {isLoading ? <div className="flex justify-center py-6"><Spinner/></div> : isError ? (
                <p className="text-sm text-danger">{errText(error)}</p>
            ) : !data?.length ? (
                <p className="text-sm text-default-500">No jobs have started yet.</p>
            ) : (
                <ul className="divide-y divide-white/5 -my-2">
                    {data.map(t => {
                        const running = t.running_since != null;
                        const failed = !running && t.last_error != null;
                        const expanded = open === t.key;
                        return (
                            <li key={t.key} className="py-3 flex flex-col gap-2">
                                <div className="flex items-center gap-4">
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-medium flex items-center gap-2">
                                            <span className="truncate">{t.name}</span>
                                            {running && <Chip size="sm" color="primary" variant="flat" className="h-5" startContent={<Spinner size="sm" className="scale-50 -mx-1"/>}>Running</Chip>}
                                            {t.off && <Chip size="sm" variant="flat" className="h-5">Off</Chip>}
                                            {failed && <Tooltip content={t.last_error}><Chip size="sm" color="danger" variant="flat" className="h-5">Failed</Chip></Tooltip>}
                                        </p>
                                        <p className="text-xs text-default-500">{t.description}</p>
                                        <p className="text-xs text-default-400 mt-0.5 tabular-nums">
                                            Last run {ago(t.last_finished ?? t.last_started)}{t.last_ms != null && !running ? ` · took ${took(t.last_ms)}` : ""}
                                            {t.off ? " · Turned off in the settings" : ` · Next ${until(t.next_at)}`}
                                            {t.failures > 0 && ` · ${t.failures} of ${t.runs} runs failed`}
                                        </p>
                                    </div>
                                    {t.log.length > 0 && (
                                        <Tooltip content={expanded ? "Hide log" : "Show log"}>
                                            <Button isIconOnly size="sm" variant="light" aria-label={`${expanded ? "Hide" : "Show"} the log of ${t.name}`}
                                                    onPress={() => setOpen(expanded ? null : t.key)}>
                                                <Icon icon={expanded ? "mdi:chevron-up" : "mdi:text-box-outline"} width="18"/>
                                            </Button>
                                        </Tooltip>
                                    )}
                                    {t.runnable && (
                                        <Button size="sm" variant="flat" isDisabled={running || t.off} isLoading={run.isPending && run.variables?.key === t.key}
                                                onPress={() => run.mutate(t)}>
                                            Run now
                                        </Button>
                                    )}
                                </div>
                                {expanded && (
                                    <ol className="rounded-lg bg-content2/60 ring-1 ring-white/5 px-3 py-2 font-mono text-[11px] flex flex-col gap-1 max-h-48 overflow-y-auto">
                                        {[...t.log].reverse().map((l, i) => (
                                            <li key={i} className={`flex gap-3 ${l.level === "error" ? "text-danger" : "text-default-600"}`}>
                                                <span className="text-default-400 shrink-0 tabular-nums">{clock(l.at)}</span>
                                                <span className="break-words min-w-0">{l.message}</span>
                                            </li>
                                        ))}
                                    </ol>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </SettingsCard>
    );
}

/** The Background tasks section: Playarr's own jobs, Plex's activities and its Butler tasks. */
export default function PlexTasks() {
    const {can} = useAuth();
    return (
        <div className="flex flex-col gap-5">
            {can("settings.manage") && <PlayarrJobs/>}
            <SettingsCard id="running" title="Plex: running now" description="Scans, metadata refreshes, previews, intro and credits detection and more">
                <RunningActivities emptyText="Plex is idle. Scans and other background work show up here while they run."/>
            </SettingsCard>
            <ScheduledTasks/>
        </div>
    );
}
