import {Button, Chip, Input, Pagination, Select, SelectItem, Switch, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {formatDistanceToNowStrict} from "date-fns";
import {type ReactNode, useState} from "react";
import {useDebounce} from "../../hooks/useDebounce.ts";
import {useHeaderIndex, useHeaderIndexActions, useHeaderReleases} from "../../hooks/useHeaderIndex.ts";
import {usePlayarrTasks, useRunPlayarrTask} from "../../hooks/usePlayarrTasks.ts";
import {categoryName, type HeaderGroup, headerIndexApi, type HeaderIndexSettings, type HeaderRelease} from "../../lib/headerIndex.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {Loading, Problem, SettingsCard, SettingsList} from "../settings/SettingsKit.tsx";

const ago = (t: number | null) => t ? `${formatDistanceToNowStrict(t * 1000)} ago` : "never";
const count = (n: number) => n.toLocaleString();

function Row({label, help, children}: { label: string; help: string; children: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-default-500">{help}</p>
            </div>
            {children}
        </div>
    );
}

function Choice({label, value, options, format, onPick, disabled}: {
    label: string; value: number; options: number[]; format: (n: number) => string; onPick: (n: number) => void; disabled?: boolean;
}) {
    return (
        <Select aria-label={label} size="sm" className="w-48" isDisabled={disabled} disallowEmptySelection selectedKeys={[String(value)]}
                onSelectionChange={keys => onPick(Number(Array.from(keys)[0]))}>
            {[...new Set([...options, value])].sort((a, b) => a - b).map(n => <SelectItem key={String(n)}>{format(n)}</SelectItem>)}
        </Select>
    );
}

function Tile({label, value, hint}: { label: string; value: string; hint?: string }) {
    return (
        <div className="rounded-xl bg-content1/60 border border-white/5 px-4 py-3 min-w-0">
            <p className="text-xs text-default-500">{label}</p>
            <p className="text-xl font-semibold tabular-nums truncate">{value}</p>
            {hint && <p className="text-xs text-default-400 truncate">{hint}</p>}
        </div>
    );
}

function Settings({settings, servers}: { settings: HeaderIndexSettings; servers: { id: string; name: string }[] }) {
    const {saveSettings} = useHeaderIndexActions();
    const save = (change: Partial<HeaderIndexSettings>) => saveSettings.mutate({...settings, ...change});
    const busy = saveSettings.isPending;
    const off = !settings.enabled || busy;
    return (
        <SettingsCard id="settings" title="Settings" description="How the newsgroups are read and when a post becomes a release">
            <SettingsList>
                <Row label="Index Usenet headers" help="Read the newsgroups below on a schedule. The releases are searched with your indexers, as “Playarr headers”">
                    <Switch size="sm" aria-label="Index Usenet headers" isSelected={settings.enabled} isDisabled={busy} onValueChange={enabled => save({enabled})}/>
                </Row>
                <Row label="News server" help="One connection, besides the downloader's own">
                    <Select aria-label="News server" size="sm" className="w-48" isDisabled={off || servers.length === 0} disallowEmptySelection
                            selectedKeys={[settings.server_id || "_first"]}
                            onSelectionChange={keys => {
                                const id = String(Array.from(keys)[0]);
                                save({server_id: id === "_first" ? "" : id});
                            }}>
                        {[{id: "_first", name: "The first one that is on"}, ...servers].map(s => <SelectItem key={s.id}>{s.name}</SelectItem>)}
                    </Select>
                </Row>
                <Row label="How often" help="Each run reads what was posted since the last one">
                    <Choice label="How often" value={settings.every_minutes} disabled={off} options={[5, 15, 30, 60, 180, 360]}
                            format={n => n < 60 ? `Every ${n} minutes` : n === 60 ? "Every hour" : `Every ${n / 60} hours`}
                            onPick={every_minutes => save({every_minutes})}/>
                </Row>
                <Row label="A new newsgroup starts with" help="Its newest articles; more reads further back at the first run">
                    <Choice label="A new newsgroup starts with" value={settings.initial_articles} disabled={off} options={[5_000, 20_000, 100_000, 500_000]}
                            format={n => `${count(n)} articles`} onPick={initial_articles => save({initial_articles})}/>
                </Row>
                <Row label="Go back" help="Older posts are read a part at a time, each run, until this far back">
                    <Choice label="Go back" value={settings.backfill_days} disabled={off} options={[0, 1, 7, 30, 90, 365]}
                            format={n => n === 0 ? "Not at all" : n === 1 ? "1 day" : `${n} days`} onPick={backfill_days => save({backfill_days})}/>
                </Row>
                <Row label="Release a post when" help="Posts nobody adds to for 2 hours; complete ones are released at once">
                    <Choice label="Release a post when" value={settings.min_completion} disabled={off} options={[90, 95, 98, 100]}
                            format={n => n === 100 ? "All of it is there" : `${n}% is there`} onPick={min_completion => save({min_completion})}/>
                </Row>
                <Row label="Skip posts smaller than" help="Leaves out samples, pictures and loose files">
                    <Choice label="Skip posts smaller than" value={settings.min_size_mb} disabled={off} options={[0, 20, 100, 500]}
                            format={n => n === 0 ? "Keep everything" : `${n} MB`} onPick={min_size_mb => save({min_size_mb})}/>
                </Row>
            </SettingsList>
        </SettingsCard>
    );
}

function GroupRow({group}: { group: HeaderGroup }) {
    const {setGroup, removeGroup} = useHeaderIndexActions();
    const status = group.last_error
        ? <Chip size="sm" variant="flat" color="danger" startContent={<Icon icon="mdi:alert-circle-outline" width="14" className="ml-1"/>}>Failed</Chip>
        : !group.enabled ? <Chip size="sm" variant="flat">Paused</Chip>
            : group.last_article === null ? <Chip size="sm" variant="flat" color="warning">Not read yet</Chip>
                : <Chip size="sm" variant="flat" color="success">Reading</Chip>;
    const detail = group.last_article === null
        ? "Read at the next run"
        : `Articles ${count(group.first_article ?? 0)}–${count(group.last_article)} · ${count(group.headers)} headers · read ${ago(group.last_run_at)}`
        + (group.oldest_post ? ` · back to ${new Date(group.oldest_post * 1000).toLocaleDateString()}` : "");
    return (
        <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="w-10 h-10 rounded-lg bg-default-100 flex items-center justify-center shrink-0">
                <Icon icon="mdi:forum-outline" width="20" className="text-default-500"/>
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium break-all">{group.name}</p>
                    {status}
                </div>
                <p className="text-xs text-default-500">{detail}</p>
                {group.last_error && <p className="text-xs text-danger mt-0.5 break-words">{group.last_error}</p>}
            </div>
            <Switch size="sm" aria-label={`Read ${group.name}`} isSelected={group.enabled}
                    onValueChange={enabled => setGroup.mutate({name: group.name, enabled})}/>
            <Tooltip content="Stop reading it; its releases stay">
                <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Remove ${group.name}`}
                        isLoading={removeGroup.isPending && removeGroup.variables === group.name}
                        onPress={() => removeGroup.mutate(group.name)}>
                    <Icon icon="mdi:trash-can-outline" width="18"/>
                </Button>
            </Tooltip>
        </div>
    );
}

function Groups({groups}: { groups: HeaderGroup[] }) {
    const {addGroup} = useHeaderIndexActions();
    const [name, setName] = useState("");
    const add = () => name.trim() && addGroup.mutate(name.trim(), {onSuccess: () => setName("")});
    return (
        <SettingsCard id="groups" title="Newsgroups" description="Where the headers come from">
            <SettingsList>
                {groups.map(g => <GroupRow key={g.name} group={g}/>)}
                <form className="flex flex-wrap items-center gap-3 py-3" onSubmit={e => {
                    e.preventDefault();
                    add();
                }}>
                    <div className="w-10 h-10 rounded-lg border border-dashed border-default-300 flex items-center justify-center shrink-0">
                        <Icon icon="mdi:plus" width="20" className="text-default-400"/>
                    </div>
                    <Input size="sm" className="flex-1 min-w-48" aria-label="Newsgroup name" placeholder="alt.binaries.example"
                           value={name} onValueChange={setName}/>
                    <Button size="sm" variant="flat" type="submit" isLoading={addGroup.isPending} isDisabled={!name.trim()}>Add newsgroup</Button>
                </form>
            </SettingsList>
        </SettingsCard>
    );
}

const FILTERS: { key: string; label: string; category: number | null }[] = [
    {key: "all", label: "All", category: null},
    {key: "tv", label: "TV", category: 5000},
    {key: "movies", label: "Movies", category: 2000},
    {key: "other", label: "Other", category: 8000},
];

function ReleaseRow({release, canGrab, canDelete}: { release: HeaderRelease; canGrab: boolean; canDelete: boolean }) {
    const {grab, removeRelease} = useHeaderIndexActions();
    return (
        <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium break-all">{release.name}</p>
                <p className="text-xs text-default-500">
                    {formatFileSize(release.size)} · {release.files} files · posted {ago(release.posted)} · {release.group}
                    {release.completion < 100 && ` · ${release.completion.toFixed(1)}% found`}
                    {release.grabs > 0 && ` · grabbed ${release.grabs}×`}
                </p>
            </div>
            <Chip size="sm" variant="flat">{categoryName(release.category)}</Chip>
            <div className="flex items-center gap-1">
                <Tooltip content="Download the NZB">
                    <Button isIconOnly size="sm" variant="light" aria-label={`NZB of ${release.name}`} as="a" href={headerIndexApi.nzbUrl(release.id)} download>
                        <Icon icon="mdi:file-download-outline" width="18"/>
                    </Button>
                </Tooltip>
                {canGrab && (
                    <Button size="sm" variant="flat" color="primary" isLoading={grab.isPending && grab.variables === release.id}
                            startContent={!(grab.isPending && grab.variables === release.id) && <Icon icon="mdi:download" width="16"/>}
                            onPress={() => grab.mutate(release.id)}>Download</Button>
                )}
                {canDelete && (
                    <Tooltip content="Delete">
                        <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${release.name}`}
                                onPress={() => removeRelease.mutate(release.id)}>
                            <Icon icon="mdi:trash-can-outline" width="18"/>
                        </Button>
                    </Tooltip>
                )}
            </div>
        </div>
    );
}

function Releases() {
    const {can} = useAuth();
    const [term, setTerm] = useState("");
    const [filter, setFilter] = useState("all");
    const [page, setPage] = useState(1);
    const q = useDebounce(term, 400);
    const category = FILTERS.find(f => f.key === filter)?.category ?? null;
    const {data, isLoading, error} = useHeaderReleases(q, category, page);
    const pages = data ? Math.max(1, Math.ceil(data.total / 25)) : 1;
    return (
        <SettingsCard id="releases" title="Releases" description={data ? `${count(data.total)} found` : "What the posts became"}>
            <div className="flex flex-wrap items-center gap-3">
                <Input size="sm" className="flex-1 min-w-56" placeholder="Search the names" aria-label="Search the releases" isClearable
                       startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}
                       value={term} onValueChange={v => {
                    setTerm(v);
                    setPage(1);
                }}/>
                <Tabs size="sm" aria-label="Kind" selectedKey={filter} onSelectionChange={k => {
                    setFilter(String(k));
                    setPage(1);
                }}>
                    {FILTERS.map(f => <Tab key={f.key} title={f.label}/>)}
                </Tabs>
            </div>
            {isLoading ? <Loading/> : !data ? <Problem text={(error as Error)?.message ?? "Couldn't read the releases."}/>
                : data.releases.length === 0 ? (
                    <div className="flex flex-col items-center text-center gap-2 py-8 text-default-500">
                        <Icon icon="mdi:package-variant" width="36"/>
                        <p className="text-sm">{q || category ? "Nothing matches" : "No releases yet. They appear once posts are complete"}</p>
                    </div>
                ) : (
                    <SettingsList>
                        {data.releases.map(r => <ReleaseRow key={r.id} release={r} canGrab={can("downloads.manage")} canDelete={can("settings.manage")}/>)}
                    </SettingsList>
                )}
            {pages > 1 && <Pagination size="sm" className="self-center" total={pages} page={page} onChange={setPage}/>}
        </SettingsCard>
    );
}

/** Playarr's own Usenet index: settings, newsgroups and the releases found. */
export default function HeaderIndexPage() {
    const {data, isLoading, error} = useHeaderIndex();
    const {data: tasks} = usePlayarrTasks();
    const run = useRunPlayarrTask();
    const task = tasks?.find(t => t.key === "header-index");
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={(error as Error)?.message ?? "Couldn't read the header index."}/>;
    const {settings, stats} = data;
    const running = !!task?.running_since;
    const lastNote = task?.log.filter(l => l.level === "info").slice(-1)[0]?.message;
    return (
        <div className="flex flex-col gap-6 max-w-5xl">
            {settings.enabled && data.problem && <Problem text={data.problem}/>}
            <div className="flex flex-wrap items-center gap-3 justify-between">
                <div className="text-sm text-default-500 min-w-0">
                    {!settings.enabled ? "Off" : running ? "Reading the newsgroups now…"
                        : task?.last_error ? <span className="text-danger">Last run failed: {task.last_error}</span>
                            : task?.last_finished ? `Last run ${ago(task.last_finished)}${lastNote ? `: ${lastNote}` : ""}` : "Not run yet"}
                </div>
                <Button size="sm" color="primary" isDisabled={!settings.enabled || !!data.problem || running || !task}
                        isLoading={running || run.isPending} onPress={() => task && run.mutate(task)}
                        startContent={!running && <Icon icon="mdi:refresh" width="16"/>}>Read now</Button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Tile label="Newsgroups" value={count(data.groups.filter(g => g.enabled).length)} hint={`${count(data.groups.length)} on the list`}/>
                <Tile label="Headers read" value={count(data.groups.reduce((n, g) => n + g.headers, 0))}/>
                <Tile label="Posts being put together" value={count(stats.collections)} hint={`${count(stats.parts)} articles`}/>
                <Tile label="Releases" value={count(stats.releases)} hint={formatFileSize(stats.release_bytes)}/>
            </div>
            <Groups groups={data.groups}/>
            <Releases/>
            <Settings settings={settings} servers={data.servers}/>
        </div>
    );
}
