import {Button, Chip, Progress, Spinner, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useButler, useCancelActivity, usePlexActivities, useRunButlerTask} from "../../hooks/useArr.ts";
import {SettingsCard} from "../settings/SettingsKit.tsx";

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
        <SettingsCard id="scheduled" title="Scheduled tasks" description={window}>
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

/** The Background tasks section: Plex's activities and its Butler tasks. */
export default function PlexTasks() {
    return (
        <div className="flex flex-col gap-5">
            <SettingsCard id="running" title="Running now" description="Scans, metadata refreshes, previews, intro and credits detection and more">
                <RunningActivities emptyText="Plex is idle. Scans and other background work show up here while they run."/>
            </SettingsCard>
            <ScheduledTasks/>
        </div>
    );
}
