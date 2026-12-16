import {Button, Chip, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Pagination, Progress, Select, SelectItem, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {useSearchParams} from "react-router-dom";
import {useArrBackups, useArrDisks, useArrHealth, useArrLogs, useArrStatus, useArrSystemCommand, useArrTasks, useArrUpdates} from "../../hooks/useArrSystem.ts";
import {ARR_NAME, arrApi, type ArrService} from "../../lib/arr.ts";
import type {ArrHealthCheck, ArrLogEntry, ArrSystemStatus, ArrUpdate} from "../../lib/types.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

type Part = "tasks" | "backups" | "updates" | "logs";

const CARD = "rounded-2xl bg-content1 ring-1 ring-white/[0.07]";
const LEVEL: Record<ArrHealthCheck["type"], { icon: string; tone: string; chip: "danger" | "warning" | "default" | "success" }> = {
    error: {icon: "mdi:alert-octagon-outline", tone: "text-danger", chip: "danger"},
    warning: {icon: "mdi:alert-outline", tone: "text-warning", chip: "warning"},
    notice: {icon: "mdi:information-outline", tone: "text-default-500", chip: "default"},
    ok: {icon: "mdi:check-circle-outline", tone: "text-success", chip: "success"},
};
const LOG_LEVELS = [{key: "error", label: "Errors"}, {key: "warn", label: "Warnings and worse"}, {key: "info", label: "Info and worse"},
    {key: "debug", label: "Debug and worse"}, {key: "trace", label: "Everything"}];

const errText = (e: unknown, svc: ArrService) => (e as Error | null)?.message ?? `${ARR_NAME[svc]} doesn't answer`;

function when(iso?: string): string {
    if (!iso) return "–";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return "Never";
    return d.toLocaleString(undefined, {month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric", hour: "numeric", minute: "2-digit"});
}

/** "in 3 hours", "5 minutes ago" */
function relative(iso?: string): string {
    if (!iso) return "";
    const ms = new Date(iso).getTime() - Date.now();
    if (Number.isNaN(ms)) return "";
    const fmt = new Intl.RelativeTimeFormat(undefined, {numeric: "auto"});
    const abs = Math.abs(ms) / 1000;
    for (const [unit, secs] of [["day", 86400], ["hour", 3600], ["minute", 60]] as const) {
        if (abs >= secs) return fmt.format(Math.round(ms / 1000 / secs), unit);
    }
    return fmt.format(Math.round(ms / 1000), "second");
}

function every(minutes: number): string {
    if (minutes <= 0) return "Never";
    if (minutes % 1440 === 0) return minutes === 1440 ? "Daily" : `Every ${minutes / 1440} days`;
    if (minutes % 60 === 0) return minutes === 60 ? "Hourly" : `Every ${minutes / 60} hours`;
    return `Every ${minutes} min`;
}

/** "00:00:41.0251672" → "41 s" */
function took(span?: string): string {
    const m = span?.match(/^(?:(\d+)\.)?(\d+):(\d+):(\d+(?:\.\d+)?)$/);
    if (!m) return "";
    const secs = Number(m[1] ?? 0) * 86400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
    if (secs < 1) return "under a second";
    if (secs < 60) return `${Math.round(secs)} s`;
    if (secs < 3600) return `${Math.round(secs / 60)} min`;
    return `${(secs / 3600).toFixed(1)} h`;
}

const selfUpdating = (s?: ArrSystemStatus) => ["builtIn", "script"].includes(s?.packageUpdateMechanism || s?.updateMechanism || "builtIn");

function Overview({svc}: { svc: ArrService }) {
    const status = useArrStatus(svc);
    const health = useArrHealth(svc);
    const disks = useArrDisks(svc);
    const command = useArrSystemCommand(svc);
    if (status.isLoading) return <div className="flex justify-center py-10"><Spinner/></div>;
    if (status.isError || !status.data) return <Problem text={errText(status.error, svc)}/>;
    const s = status.data;
    const issues = (health.data ?? []).filter(c => c.type !== "ok");
    return (
        <div className="flex flex-col gap-4">
            <div className={`${CARD} p-4 flex flex-wrap items-center gap-x-6 gap-y-2`}>
                <div className="flex items-center gap-3 min-w-0">
                    <Icon icon={svc === "sonarr" ? "mdi:television-classic" : "mdi:movie-open-outline"} width="28" className="text-primary shrink-0"/>
                    <div className="min-w-0">
                        <p className="font-semibold">{s.instanceName || s.appName} <span className="text-default-500 font-normal">v{s.version}</span></p>
                        <p className="text-xs text-default-500">
                            {[s.branch && `${s.branch} branch`, s.isDocker ? "Docker" : null, s.osName && `${s.osName} ${s.osVersion ?? ""}`.trim(),
                                s.runtimeName && `${s.runtimeName} ${s.runtimeVersion ?? ""}`.trim()].filter(Boolean).join(" · ")}
                        </p>
                    </div>
                </div>
                {s.startTime && <p className="text-xs text-default-500">Running since {when(s.startTime)}</p>}
                <Button size="sm" variant="flat" className="ml-auto" isLoading={command.isPending} startContent={!command.isPending && <Icon icon="mdi:stethoscope" width="16"/>}
                        onPress={() => command.mutate({run: () => arrApi.system.checkHealth(svc), label: "Checking health", refresh: ["health"]})}>
                    Check health
                </Button>
            </div>

            <section className="flex flex-col gap-2" aria-label="Health">
                {health.isError ? <Problem text={errText(health.error, svc)}/> : issues.length === 0 ? (
                    <div className={`${CARD} p-4 flex items-center gap-3 text-sm`}>
                        <Icon icon="mdi:check-circle-outline" width="20" className="text-success"/> All of {ARR_NAME[svc]}'s health checks pass.
                    </div>
                ) : issues.map((c, i) => (
                    <div key={`${c.source}-${i}`} className={`rounded-2xl p-4 flex gap-3 items-start ring-1 ${c.type === "error" ? "bg-danger/10 ring-danger/25" : c.type === "warning" ? "bg-warning/10 ring-warning/25" : "bg-content1 ring-white/[0.07]"}`}>
                        <Icon icon={LEVEL[c.type].icon} width="20" className={`${LEVEL[c.type].tone} shrink-0 mt-0.5`}/>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm">{c.message}</p>
                            <p className="text-xs text-default-500 mt-0.5">{c.source.replace(/Check$/, "").replace(/([a-z])([A-Z])/g, "$1 $2")}</p>
                        </div>
                        {c.wikiUrl && (
                            <a href={c.wikiUrl} target="_blank" rel="noreferrer noopener" className="text-xs text-primary hover:underline shrink-0 flex items-center gap-1 mt-0.5">
                                What to do <Icon icon="mdi:open-in-new" width="12"/>
                            </a>
                        )}
                    </div>
                ))}
            </section>

            <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3" aria-label="Disk space">
                {disks.isError && <Problem text={errText(disks.error, svc)}/>}
                {disks.data?.filter(d => d.totalSpace > 0).map(d => {
                    const used = 1 - d.freeSpace / d.totalSpace;
                    return (
                        <div key={d.path} className={`${CARD} p-4 flex flex-col gap-2`}>
                            <div className="flex items-center gap-2 min-w-0">
                                <Icon icon="mdi:harddisk" width="18" className="text-default-400 shrink-0"/>
                                <p className="font-medium truncate text-sm" title={d.path}>{d.label || d.path}</p>
                                {d.label && <p className="text-xs text-default-500 truncate">{d.path}</p>}
                            </div>
                            <Progress size="sm" aria-label={`${d.path} used`} value={used * 100} color={used > 0.95 ? "danger" : used > 0.85 ? "warning" : "primary"}/>
                            <p className="text-xs text-default-500 tabular-nums">{formatFileSize(d.freeSpace)} free of {formatFileSize(d.totalSpace)}</p>
                        </div>
                    );
                })}
            </section>
        </div>
    );
}

function Tasks({svc}: { svc: ArrService }) {
    const {data, isLoading, isError, error} = useArrTasks(svc);
    const command = useArrSystemCommand(svc);
    const [running, setRunning] = useState<string | null>(null);
    if (isLoading) return <div className="flex justify-center py-10"><Spinner/></div>;
    if (isError || !data) return <Problem text={errText(error, svc)}/>;
    return (
        <div className={`${CARD} overflow-x-auto`}>
            <table className="w-full text-sm">
                <thead>
                    <tr className="text-xs text-default-500 text-left [&>th]:font-medium [&>th]:px-3 [&>th]:py-3 whitespace-nowrap border-b border-white/[0.06]">
                        <th className="!pl-4">Task</th>
                        <th className="hidden md:table-cell">Runs</th>
                        <th>Last run</th>
                        <th className="hidden sm:table-cell">Next run</th>
                        <th className="!pr-4"/>
                    </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                    {[...data].sort((a, b) => a.name.localeCompare(b.name)).map(t => (
                        <tr key={t.id} className="[&>td]:px-3 [&>td]:py-2.5">
                            <td className="!pl-4 font-medium">{t.name}</td>
                            <td className="hidden md:table-cell text-default-500 whitespace-nowrap">{every(t.interval)}</td>
                            <td className="whitespace-nowrap">
                                <p title={when(t.lastExecution)}>{relative(t.lastExecution) || "Never"}</p>
                                {took(t.lastDuration) && <p className="text-xs text-default-500">took {took(t.lastDuration)}</p>}
                            </td>
                            <td className="hidden sm:table-cell whitespace-nowrap text-default-500" title={when(t.nextExecution)}>{t.interval > 0 ? relative(t.nextExecution) : "–"}</td>
                            <td className="!pr-4 text-right">
                                <Button size="sm" variant="flat" isLoading={command.isPending && running === t.taskName} isDisabled={command.isPending && running !== t.taskName}
                                        startContent={!(command.isPending && running === t.taskName) && <Icon icon="mdi:play" width="16"/>}
                                        onPress={() => {
                                            setRunning(t.taskName);
                                            command.mutate({run: () => arrApi.system.runTask(svc, t.taskName), label: `Started ${t.name}`, refresh: ["tasks"]});
                                        }}>
                                    Run now
                                </Button>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Backups({svc}: { svc: ArrService }) {
    const {data, isLoading, isError, error} = useArrBackups(svc);
    const command = useArrSystemCommand(svc);
    if (isLoading) return <div className="flex justify-center py-10"><Spinner/></div>;
    if (isError || !data) return <Problem text={errText(error, svc)}/>;
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
                <p className="text-sm text-default-500">Copies of {ARR_NAME[svc]}'s database and settings, kept by {ARR_NAME[svc]}. Restore one from {ARR_NAME[svc]} itself.</p>
                <Button size="sm" color="primary" className="ml-auto shrink-0" isLoading={command.isPending} startContent={!command.isPending && <Icon icon="mdi:backup-restore" width="16"/>}
                        onPress={() => command.mutate({run: () => arrApi.system.backUp(svc), label: "Backing up", refresh: ["backups", "tasks"]})}>
                    Back up now
                </Button>
            </div>
            {data.length === 0 ? <EmptyState icon="mdi:archive-off-outline" title="No backups yet" body={`${ARR_NAME[svc]} makes one every week.`}/> : (
                <ul className={`${CARD} divide-y divide-white/[0.04]`}>
                    {[...data].sort((a, b) => b.time.localeCompare(a.time)).map(b => (
                        <li key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                            <Icon icon="mdi:folder-zip-outline" width="18" className="text-default-400 shrink-0"/>
                            <div className="min-w-0 flex-1">
                                <p className="truncate" title={b.path}>{b.name}</p>
                                <p className="text-xs text-default-500">{when(b.time)} · {formatFileSize(b.size)}</p>
                            </div>
                            <Chip size="sm" variant="flat" className="capitalize">{b.type}</Chip>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function Changes({u}: { u: ArrUpdate }) {
    const groups = [["New", u.changes?.new ?? []], ["Fixed", u.changes?.fixed ?? []]] as const;
    if (groups.every(([, items]) => items.length === 0)) return <p className="text-xs text-default-500">No changes listed.</p>;
    return (
        <div className="grid gap-2 sm:grid-cols-2">
            {groups.filter(([, items]) => items.length).map(([title, items]) => (
                <div key={title}>
                    <p className="text-xs font-medium text-default-500 mb-1">{title}</p>
                    <ul className="list-disc pl-4 text-xs text-default-600 space-y-0.5">{items.map(c => <li key={c}>{c}</li>)}</ul>
                </div>
            ))}
        </div>
    );
}

function Updates({svc}: { svc: ArrService }) {
    const {data, isLoading, isError, error} = useArrUpdates(svc);
    const {data: status} = useArrStatus(svc);
    const command = useArrSystemCommand(svc);
    const [confirm, setConfirm] = useState(false);
    if (isLoading) return <div className="flex justify-center py-10"><Spinner/></div>;
    if (isError || !data) return <Problem text={errText(error, svc)}/>;
    const latest = data.find(u => u.latest);
    const pending = latest && !latest.installed;
    const self = selfUpdating(status);
    const mechanism = status?.packageUpdateMechanism || status?.updateMechanism;
    return (
        <div className="flex flex-col gap-3">
            {pending && (
                <div className={`${CARD} p-4 flex flex-wrap items-center gap-3`}>
                    <Icon icon="mdi:arrow-up-circle-outline" width="22" className="text-primary"/>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Version {latest.version} is out</p>
                        <p className="text-xs text-default-500">
                            {self ? `${ARR_NAME[svc]} downloads it, installs it and restarts.`
                                : `${ARR_NAME[svc]} is updated through ${mechanism === "docker" ? "its Docker image: pull the new image and recreate the container" : mechanism}.`}
                        </p>
                    </div>
                    {self && latest.installable && <Button size="sm" color="primary" onPress={() => setConfirm(true)}>Install</Button>}
                </div>
            )}
            <ul className={`${CARD} divide-y divide-white/[0.04]`}>
                {data.map(u => (
                    <li key={u.version} className="px-4 py-3 flex flex-col gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-medium text-sm">{u.version}</p>
                            <p className="text-xs text-default-500">{when(u.releaseDate)} · {u.branch}</p>
                            {u.installed && <Chip size="sm" color="success" variant="flat">Installed</Chip>}
                            {u.latest && !u.installed && <Chip size="sm" color="primary" variant="flat">Latest</Chip>}
                        </div>
                        <Changes u={u}/>
                    </li>
                ))}
            </ul>
            <Modal isOpen={confirm} onClose={() => setConfirm(false)} backdrop="blur">
                <ModalContent>
                    <ModalHeader>Update {ARR_NAME[svc]} to {latest?.version}?</ModalHeader>
                    <ModalBody><p className="text-sm text-default-500">{ARR_NAME[svc]} restarts when it's done and is unavailable for a minute or two.</p></ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setConfirm(false)}>Cancel</Button>
                        <Button color="primary" isLoading={command.isPending}
                                onPress={() => command.mutate({run: () => arrApi.system.installUpdate(svc), label: "Updating", refresh: ["updates", "status"]},
                                    {onSuccess: () => setConfirm(false)})}>Install and restart</Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}

const LOG_PAGE = 50;

function LogRow({e}: { e: ArrLogEntry }) {
    const [open, setOpen] = useState(false);
    const tone = e.level === "error" || e.level === "fatal" ? "danger" : e.level === "warn" ? "warning" : "default";
    return (
        <li className="px-4 py-2 text-sm">
            <button type="button" className="w-full text-left flex gap-3 items-start" onClick={() => e.exception && setOpen(o => !o)} aria-expanded={e.exception ? open : undefined}>
                <span className="text-xs text-default-500 tabular-nums whitespace-nowrap w-32 shrink-0 pt-0.5">{when(e.time)}</span>
                <Chip size="sm" variant="flat" color={tone} className="shrink-0 capitalize h-5">{e.level}</Chip>
                <span className="min-w-0 flex-1">
                    <span className="text-xs text-default-500 mr-2">{e.logger}</span>
                    <span className="break-words">{e.message}</span>
                </span>
                {e.exception && <Icon icon={open ? "mdi:chevron-up" : "mdi:chevron-down"} width="18" className="text-default-400 shrink-0"/>}
            </button>
            {open && e.exception && <pre className="mt-2 ml-[8.75rem] text-xs text-default-500 whitespace-pre-wrap break-all bg-content2/60 rounded-lg p-2 max-h-64 overflow-auto">{e.exception}</pre>}
        </li>
    );
}

function Logs({svc}: { svc: ArrService }) {
    const [level, setLevel] = useState("info");
    const [page, setPage] = useState(1);
    const {data, isLoading, isError, error, isPlaceholderData} = useArrLogs(svc, page, LOG_PAGE, level);
    const pages = Math.max(1, Math.ceil((data?.totalRecords ?? 0) / LOG_PAGE));
    return (
        <div className="flex flex-col gap-3">
            <Select size="sm" aria-label="Level" className="w-56" selectedKeys={[level]} onSelectionChange={k => {
                setLevel(String(Array.from(k)[0] ?? "info"));
                setPage(1);
            }}>
                {LOG_LEVELS.map(l => <SelectItem key={l.key}>{l.label}</SelectItem>)}
            </Select>
            {isLoading ? <div className="flex justify-center py-10"><Spinner/></div> : isError || !data ? <Problem text={errText(error, svc)}/> :
                data.records.length === 0 ? <EmptyState icon="mdi:text-box-check-outline" title="Nothing logged" body="Try a lower level."/> : (
                    <ul className={`${CARD} divide-y divide-white/[0.04] ${isPlaceholderData ? "opacity-60" : ""}`}>
                        {data.records.map(e => <LogRow key={e.id} e={e}/>)}
                    </ul>
                )}
            {pages > 1 && <Pagination className="self-center" showControls page={page} total={pages} onChange={setPage}/>}
        </div>
    );
}

function Instance({svc}: { svc: ArrService }) {
    const [params, setParams] = useSearchParams();
    const part = (["tasks", "backups", "updates", "logs"].includes(params.get("part") ?? "") ? params.get("part") : "tasks") as Part;
    return (
        <div className="flex flex-col gap-6">
            <Overview svc={svc}/>
            <div className="flex flex-col gap-3">
                <Tabs size="sm" aria-label="System" selectedKey={part} onSelectionChange={k => setParams(p => {
                    p.set("part", String(k));
                    return p;
                }, {replace: true})}>
                    <Tab key="tasks" title="Scheduled tasks"/>
                    <Tab key="backups" title="Backups"/>
                    <Tab key="updates" title="Updates"/>
                    <Tab key="logs" title="Logs"/>
                </Tabs>
                {part === "tasks" && <Tasks svc={svc}/>}
                {part === "backups" && <Backups svc={svc}/>}
                {part === "updates" && <Updates svc={svc}/>}
                {part === "logs" && <Logs svc={svc}/>}
            </div>
        </div>
    );
}

function TabTitle({svc}: { svc: ArrService }) {
    const {data} = useArrHealth(svc);
    const issues = (data ?? []).filter(c => c.type === "warning" || c.type === "error");
    const worst = issues.some(c => c.type === "error") ? "danger" : "warning";
    return (
        <span className="flex items-center gap-2">
            {ARR_NAME[svc]}
            {issues.length > 0 && <Chip size="sm" variant="flat" color={worst} className="h-5 min-w-5">{issues.length}</Chip>}
        </span>
    );
}

/** How Sonarr and Radarr are doing: health, disks, tasks, backups, updates and logs. */
export default function ArrSystem() {
    const [params, setParams] = useSearchParams();
    const svc: ArrService = params.get("source") === "radarr" ? "radarr" : "sonarr";
    return (
        <div className="flex flex-col gap-4">
            <Tabs variant="underlined" aria-label="Service" selectedKey={svc} onSelectionChange={k => setParams({source: String(k)}, {replace: true})}>
                <Tab key="sonarr" title={<TabTitle svc="sonarr"/>}/>
                <Tab key="radarr" title={<TabTitle svc="radarr"/>}/>
            </Tabs>
            <Instance key={svc} svc={svc}/>
        </div>
    );
}
