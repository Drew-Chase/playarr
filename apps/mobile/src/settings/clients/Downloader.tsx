// Settings → Downloader on the phone, as on the web: Playarr's own Usenet
// downloader, its folders and free space, news servers with quotas, speed
// limit and schedule, categories, post-processing, scripts and what Sonarr
// and Radarr need to use it. Everything but the folder tools and the API key
// is saved together with the bar at the bottom.
import {useState} from "react";
import {Pressable, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    type ArrFolder, limitLabel, type NewsServer, type PostProcessing, PRIORITIES, scheduleLabel, type ScheduleAction, type ScheduleEntry,
    type SpeedLimit, type UsenetCategory, type UsenetPriority, type UsenetSettings, usenetApi,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Bar} from "../../server/ui";
import {Button, Chip, Icon, Input, toast} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {useSession} from "../../session";
import {
    ApiKey, Choice, confirmRemove, Divided, Editor, errorText, Fact, Fields, Line, Loading, Note, NumberInput, type Option, Pills, Problem,
    randomId, SaveBar, Screen, SecretInput, Section, TestButton, Toggle, useDraft,
} from "./kit";

/** Monday first, as the server counts them. */
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const PRIORITY_OPTIONS: Option<UsenetPriority>[] = PRIORITIES.map(p => ({value: p.key, label: p.label}));
const UNITS: Option<SpeedLimit["unit"]>[] = [{value: "mbs", label: "MB/s"}, {value: "percent", label: "% of the line"}];
const ACTIONS: Option<ScheduleAction>[] = [{value: "limit", label: "Limit speed to"}, {value: "pause", label: "Pause"}, {value: "resume", label: "Resume"}];
const QUOTA_PERIODS: Option<NewsServer["quota_period"]>[] = [
    {value: "day", label: "Day"}, {value: "week", label: "Week"}, {value: "month", label: "Month"}, {value: "total", label: "In total (a block)"},
];
const UNWANTED: Option<PostProcessing["unwanted_action"]>[] = [
    {value: "fail", label: "Fail the download"}, {value: "delete", label: "Delete those files"}, {value: "off", label: "Allow them"},
];

const newServer = (): NewsServer => ({
    id: randomId(), name: "", host: "", port: 563, tls: true, username: "", password: "", connections: 8,
    priority: 0, retention_days: 0, optional: false, enabled: true, pipelining: 2,
    quota_gb: 0, quota_period: "month", quota_reset_day: 1,
});

const whole = (v: number | null, min = 0) => Math.max(min, Math.round(v ?? 0));

/* News servers ──────────────────────────────────────────────────────────── */

function ServerEditor({server, onClose, onDone}: { server: NewsServer; onClose: () => void; onDone: (s: NewsServer) => void }) {
    const [s, setS] = useState(server);
    const set = <K extends keyof NewsServer>(k: K, v: NewsServer[K]) => setS(x => ({...x, [k]: v}));
    return (
        <Editor open title={s.name || s.host || "News server"} onClose={onClose} canSave={!!s.host.trim()} onSave={() => onDone(s)}
                footer={<TestButton isDisabled={!s.host.trim()} run={() => usenetApi.testServer(s)}/>}>
            <Section title="Server">
                <Fields>
                    <Input label="Name" value={s.name} onChangeText={v => set("name", v)} placeholder="Shown in the downloader"/>
                    <Input label="Host" value={s.host} onChangeText={v => set("host", v.trim())} placeholder="news.example.com"
                           autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
                    <NumberInput label="Port" value={s.port} onChange={v => set("port", whole(v))}/>
                </Fields>
                <View className="border-t border-divider">
                    <Toggle title="Encrypted (TLS)" value={s.tls}
                            onChange={v => setS(x => ({...x, tls: v, port: x.port === (v ? 119 : 563) ? (v ? 563 : 119) : x.port}))}/>
                </View>
            </Section>
            <Section title="Sign-in">
                <Fields>
                    <Input label="Username" value={s.username} onChangeText={v => set("username", v)} autoCapitalize="none" autoCorrect={false}/>
                    <SecretInput label="Password" value={s.password ?? ""} onChangeText={v => set("password", v)} saved={s.has_password}/>
                </Fields>
            </Section>
            <Section title="Use">
                <Fields>
                    <NumberInput label="Connections" description="Your plan's limit" value={s.connections} onChange={v => set("connections", whole(v))}/>
                    <NumberInput label="Priority" description="0 is primary; higher fill in" value={s.priority} onChange={v => set("priority", whole(v))}/>
                    <NumberInput label="Retention" unit="days" description="0 is unlimited" value={s.retention_days} onChange={v => set("retention_days", whole(v))}/>
                    <NumberInput label="Pipelining" description="Requests in flight" value={s.pipelining} onChange={v => set("pipelining", whole(v, 1))}/>
                </Fields>
                <View className="border-t border-divider">
                    <Divided>{[
                        <Toggle key="on" title="Use this server" value={s.enabled} onChange={v => set("enabled", v)}/>,
                        <Toggle key="opt" title="Optional" detail="A download doesn't wait when this server is down" value={s.optional}
                                onChange={v => set("optional", v)}/>,
                    ]}</Divided>
                </View>
            </Section>
            <Section title="Quota">
                <Fields>
                    <NumberInput label="Amount" unit="GB" description="The server isn't used once it has sent this much. 0 for an unlimited plan."
                                 value={s.quota_gb} onChange={v => set("quota_gb", whole(v))}/>
                </Fields>
                {s.quota_gb > 0 ? (
                    <View className="border-t border-divider">
                        <Choice title="Per" value={s.quota_period} options={QUOTA_PERIODS} onChange={v => setS(x => ({...x, quota_period: v, quota_reset_day: 1}))}/>
                        {s.quota_period === "week" ? (
                            <View className="border-t border-divider">
                                <Choice title="Starts over on" value={String(s.quota_reset_day)} options={DAYS.map((d, i) => ({value: String(i + 1), label: d}))}
                                        onChange={v => set("quota_reset_day", Number(v))}/>
                            </View>
                        ) : null}
                        {s.quota_period === "month" ? (
                            <View className="border-t border-divider">
                                <Fields>
                                    <NumberInput label="Starts over on day" value={s.quota_reset_day}
                                                 onChange={v => set("quota_reset_day", Math.min(31, whole(v, 1)))}/>
                                </Fields>
                            </View>
                        ) : null}
                    </View>
                ) : null}
            </Section>
        </Editor>
    );
}

/* Speed and schedule ────────────────────────────────────────────────────── */

function LimitFields({label, value, onChange}: { label: string; value: SpeedLimit; onChange: (l: SpeedLimit) => void }) {
    return (
        <>
            <Fields>
                <NumberInput label={label} placeholder="No limit" optional value={value.value || null}
                             onChange={v => onChange({...value, value: Math.max(0, Math.min(v ?? 0, value.unit === "percent" ? 100 : 100_000))})}/>
            </Fields>
            <View className="border-t border-divider">
                <Choice title="Unit" value={value.unit} options={UNITS}
                        onChange={unit => onChange({unit, value: unit === "percent" ? Math.min(100, value.value) : value.value})}/>
            </View>
        </>
    );
}

const daysLabel = (days: number[]) => (days.length === 0 || days.length === 7 ? "Every day" : days.map(d => DAYS[d - 1]?.slice(0, 3)).join(", "));

function EntryEditor({entry, onClose, onDone}: { entry: ScheduleEntry; onClose: () => void; onDone: (e: ScheduleEntry) => void }) {
    const [e, setE] = useState(entry);
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time);
    const all = e.days.length ? e.days : [1, 2, 3, 4, 5, 6, 7];
    return (
        <Editor open title={`At ${e.time || "…"}`} onClose={onClose} canSave={validTime} onSave={() => onDone(e)}>
            <Section title="When">
                <Fields>
                    <Input label="Time" description="24-hour, as HH:MM, in the server's time" value={e.time} keyboardType="numbers-and-punctuation"
                           onChangeText={time => setE({...e, time: time.trim()})} error={e.time && !validTime ? "Use HH:MM, such as 08:00" : undefined}/>
                    <Pills options={DAYS.map((d, i) => ({value: i + 1, label: d.slice(0, 3)}))} chosen={d => all.includes(d)}
                           onToggle={d => {
                               const next = all.includes(d) ? all.filter(x => x !== d) : [...all, d].sort();
                               // No day at all would never happen; every day is stored as none.
                               if (next.length) setE({...e, days: next.length === 7 ? [] : next});
                           }}/>
                </Fields>
            </Section>
            <Section title="What">
                <Choice title="Do" value={e.action} options={ACTIONS}
                        onChange={action => setE({...e, action, limit: action === "limit" ? e.limit ?? {value: 0, unit: "percent"} : null})}/>
                {e.action === "limit" ? (
                    <View className="border-t border-divider">
                        <LimitFields label="Limit" value={e.limit ?? {value: 0, unit: "percent"}} onChange={limit => setE({...e, limit})}/>
                    </View>
                ) : null}
                <View className="border-t border-divider">
                    <Toggle title="Use this entry" value={e.enabled} onChange={enabled => setE({...e, enabled})}/>
                </View>
            </Section>
        </Editor>
    );
}

/* Categories ────────────────────────────────────────────────────────────── */

function CategoryEditor({cat, onClose, onDone}: { cat: UsenetCategory; onClose: () => void; onDone: (c: UsenetCategory) => void }) {
    const [c, setC] = useState(cat);
    return (
        <Editor open title={c.name || "New category"} onClose={onClose} canSave={!!c.name.trim()} onSave={() => onDone(c)}>
            <Section title="Category">
                <Fields>
                    <Input label="Name" value={c.name} onChangeText={v => setC({...c, name: v.trim()})} autoCapitalize="none" autoCorrect={false}
                           placeholder="tv"/>
                    <Input label="Folder" value={c.folder} onChangeText={v => setC({...c, folder: v})} placeholder={c.name || "name"}
                           autoCapitalize="none" autoCorrect={false}/>
                    <Input label="Script after finishing" value={c.script} onChangeText={v => setC({...c, script: v})} placeholder="Optional"
                           autoCapitalize="none" autoCorrect={false}/>
                </Fields>
                <View className="border-t border-divider">
                    <Choice title="Priority" value={c.priority} options={PRIORITY_OPTIONS} onChange={priority => setC({...c, priority})}/>
                </View>
            </Section>
        </Editor>
    );
}

/* Folders ───────────────────────────────────────────────────────────────── */

function FolderStatus({minFreeGb}: { minFreeGb: number }) {
    const qc = useQueryClient();
    const {data, isLoading, error} = useQuery({queryKey: ["usenet", "folders"], queryFn: usenetApi.folders, refetchInterval: 60_000});
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const remove = useMutation({
        mutationFn: (names: string[]) => usenetApi.deleteLeftovers(names),
        onSuccess: (_, names) => {
            toast.success(`Deleted ${names.length} ${names.length === 1 ? "folder" : "folders"}`);
            setPicked(new Set());
            void qc.invalidateQueries({queryKey: ["usenet"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={error ? errorText(error) : "Couldn't read the folders"}/>;
    const reserve = minFreeGb * 1024 ** 3;
    const chosen = data.leftovers.filter(l => picked.has(l.name));
    const size = chosen.reduce((n, l) => n + l.size, 0);
    return (
        <>
            <Section title="Disk space">
                <Divided>{data.folders.map(f => {
                    const used = f.total && f.free != null ? 1 - f.free / f.total : null;
                    const low = f.free != null && f.free < reserve;
                    const problem = !f.exists ? "Made when it is first needed" : !f.writable ? "Playarr can't write here" : null;
                    return (
                        <Line key={`${f.label}:${f.path}`} title={f.label} detail={[f.path, problem].filter(Boolean).join(" · ")}>
                            {used != null && f.free != null && f.total != null ? (
                                <View className="gap-1">
                                    <Bar value={used * 100} color={low ? colors.danger.DEFAULT : colors.primary.DEFAULT}/>
                                    <Text className={`text-xs ${low ? "text-danger" : "text-default-500"}`}>{formatBytes(f.free)} free of {formatBytes(f.total)}</Text>
                                </View>
                            ) : null}
                        </Line>
                    );
                })}</Divided>
            </Section>
            {data.leftovers.length ? (
                <Section title="Left over" right={
                    <Button size="sm" variant="light" color="danger" isDisabled={!chosen.length} isLoading={remove.isPending}
                            onPress={() => confirmRemove(`Delete ${chosen.length} ${chosen.length === 1 ? "folder" : "folders"}?`,
                                `This frees ${formatBytes(size)} and can't be undone. Failed downloads among them can still be retried from their NZB, starting over.`,
                                () => remove.mutate(chosen.map(l => l.name)))}>
                        {chosen.length ? `Delete (${formatBytes(size)})` : "Delete"}
                    </Button>}>
                    <Divided>{data.leftovers.map(l => {
                        const on = picked.has(l.name);
                        return (
                            <Pressable key={l.name} accessibilityRole="checkbox" accessibilityState={{checked: on}}
                                       onPress={() => setPicked(p => {
                                           const next = new Set(p);
                                           if (on) next.delete(l.name); else next.add(l.name);
                                           return next;
                                       })}>
                                <View className="flex-row items-center pl-4">
                                    <Icon icon={on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} color={on ? colors.primary.DEFAULT : colors.default[400]}/>
                                    <View className="flex-1">
                                        <Line title={l.name} detail={`${l.files} ${l.files === 1 ? "file" : "files"} · ${formatBytes(l.size)}`}/>
                                    </View>
                                </View>
                            </Pressable>
                        );
                    })}</Divided>
                </Section>
            ) : null}
            {data.leftovers.length ? <Note>Folders in the downloading folder that nothing in the queue uses, such as the files of failed downloads.</Note> : null}
        </>
    );
}

function ArrRow({row, path}: { row: ArrFolder; path: string }) {
    const qc = useQueryClient();
    const [local, setLocal] = useState("");
    const map = useMutation({
        mutationFn: (p: string) => usenetApi.mapArrFolder(row.service.toLowerCase(), p),
        onSuccess: () => {
            toast.success(`Told ${row.service} where the folder is`);
            void qc.invalidateQueries({queryKey: ["usenet"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    const good = row.connected && row.sees;
    const text = row.error ?? (!row.connected ? "No download client for Playarr's downloader yet. Add one with the details above."
        : row.sees ? (row.mapped_to ? `Finds finished downloads at ${row.mapped_to}` : "Finds finished downloads at the same path")
            : row.mapped_to ? `Doesn't find ${row.mapped_to}, where its path mapping points`
                : `Doesn't find ${path}. If it runs in another container, enter the same folder as ${row.service} sees it.`);
    return (
        <Line title={row.service} detail={text}
              right={<Icon icon={good ? "mdi:check-circle" : "mdi:alert-circle-outline"} color={good ? colors.primary.DEFAULT : colors.warning.DEFAULT}/>}>
            {row.connected && !row.sees && !row.mapped_to ? (
                <View className="gap-2">
                    <Input placeholder="/data/usenet/complete" value={local} onChangeText={setLocal} autoCapitalize="none" autoCorrect={false}
                           accessibilityLabel={`The finished folder in ${row.service}`}/>
                    <View className="self-start">
                        <Button size="sm" color="primary" isDisabled={!local.trim()} isLoading={map.isPending} onPress={() => map.mutate(local.trim())}>Add mapping</Button>
                    </View>
                </View>
            ) : null}
        </Line>
    );
}

function ArrFolderStatus() {
    const {data, isLoading, error} = useQuery({
        queryKey: ["usenet", "arr-folders"], queryFn: usenetApi.arrFolders, staleTime: 60_000, refetchOnWindowFocus: false,
    });
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={error ? errorText(error) : "Couldn't ask Sonarr and Radarr"}/>;
    if (!data.services.length) return null;
    return (
        <Section title="Finished folder">
            <Divided>{data.services.map(s => <ArrRow key={s.service} row={s} path={data.path}/>)}</Divided>
        </Section>
    );
}

/* The page ──────────────────────────────────────────────────────────────── */

const POST_TOGGLES: { key: keyof PostProcessing; title: string; detail?: string }[] = [
    {key: "check_availability", title: "Check availability first",
        detail: "Ask the servers for a sample of articles before downloading, and fail a release early when too many are gone."},
    {key: "abort_unrecoverable", title: "Stop downloads that can't be completed",
        detail: "Fail a download as soon as more data is missing than its par2 files can repair."},
    {key: "unpack", title: "Unpack archives", detail: "Extract RAR, 7z and ZIP archives after downloading."},
    {key: "direct_unpack", title: "Unpack while downloading", detail: "Extract each archive set as soon as all of its parts are in."},
    {key: "delete_archives", title: "Delete archives after unpacking"},
    {key: "keep_failed_files", title: "Keep the files of failed downloads"},
];
const CLEANUP_TOGGLES: typeof POST_TOGGLES = [
    {key: "deobfuscate", title: "Fix random names",
        detail: "Name the main file after the download when its own name is a random string. Names from par2 files are always restored."},
    {key: "remove_samples", title: "Delete samples", detail: "Only when the full video is there too."},
    {key: "abort_encrypted", title: "Stop encrypted downloads early",
        detail: "Fail a download as soon as its archive turns out to need a password nobody knows."},
];
const PROGRAMS: { key: "par2_path" | "sevenzip_path" | "unrar_path"; label: string; help: string }[] = [
    {key: "par2_path", label: "par2", help: "par2cmdline or par2cmdline-turbo, for repairs. Empty: look on the PATH."},
    {key: "sevenzip_path", label: "7-Zip", help: "7z, for 7z, ZIP and (without unrar) RAR. Empty: look on the PATH."},
    {key: "unrar_path", label: "unrar", help: "Preferred for RAR when present. Empty: look on the PATH."},
];

export default function DownloaderSettings() {
    const qc = useQueryClient();
    const {state} = useSession();
    const {data, isLoading, error, refetch, isRefetching} = useQuery({queryKey: ["usenet", "settings"], queryFn: usenetApi.settings, retry: false});
    const {draft, set, dirty, reset} = useDraft<UsenetSettings>(data);
    const [server, setServer] = useState<NewsServer | null>(null);
    const [entry, setEntry] = useState<{ i: number; e: ScheduleEntry } | null>(null);
    const [cat, setCat] = useState<{ i: number; c: UsenetCategory } | null>(null);
    const save = useMutation({
        mutationFn: (s: UsenetSettings) => {
            const {has_api_key: _key, server_time: _time, ...rest} = s;
            void _key;
            void _time;
            return usenetApi.saveSettings({
                ...rest,
                servers: rest.servers.map(x => ({...x, password: x.password ?? ""})),
                categories: rest.categories.filter(c => c.name),
                post: {...rest.post, passwords: rest.post.passwords.map(p => p.trim()).filter(Boolean),
                    unwanted_extensions: rest.post.unwanted_extensions.map(e => e.replace(/^\.+/, "").toLowerCase()).filter(Boolean)},
            });
        },
        onSuccess: next => {
            qc.setQueryData(["usenet", "settings"], next);
            reset();
            void qc.invalidateQueries({queryKey: ["usenet"]});
            toast.success("Downloader settings saved");
        },
        onError: e => toast.error(errorText(e)),
    });

    if (isLoading) return <Loading/>;
    if (!draft) return <Empty title="Can't read the downloader settings" text={error ? errorText(error) : undefined}/>;
    const post = draft.post;
    const setPost = (p: Partial<PostProcessing>) => set("post", {...post, ...p});
    const servers = draft.servers;
    const cats = draft.categories;
    const entries = draft.schedule;
    const needsLine = !draft.line_speed && [draft.speed_limit, ...entries.filter(e => e.action === "limit").map(e => e.limit)]
        .some(l => l?.unit === "percent" && l.value > 0 && l.value < 100);
    // "2026-12-15T21:40:03+01:00": the server's own hours, not this phone's
    const [, clock, zone] = /T(\d\d:\d\d).*?([+-]\d\d:\d\d|Z)$/.exec(draft.server_time) ?? [];
    const origin = state.status === "signed-in" ? state.server.url : "";
    const host = origin.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const hostPort = /:\d+$/.test(host) ? host : `${host}:${origin.startsWith("https:") ? 443 : 80}`;

    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}
                footer={<SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(draft)} onReset={reset}/>}>
            <Section title="General">
                <Divided>{[
                    <Toggle key="on" title="Turn on the downloader" detail="Downloads only start once at least one news server is set up."
                            value={draft.enabled} onChange={v => set("enabled", v)}/>,
                    <Fields key="cache">
                        <NumberInput label="Memory for articles" unit="MB" description="Downloaded articles waiting to be written to disk."
                                     value={draft.article_cache_mb} onChange={v => set("article_cache_mb", whole(v ?? 128))}/>
                    </Fields>,
                ]}</Divided>
            </Section>

            <Section title="Folders">
                <Fields>
                    <Input label="Downloading folder" description="Where downloads are put together. Empty: a folder next to the config."
                           value={draft.incomplete_dir} onChangeText={v => set("incomplete_dir", v)} autoCapitalize="none" autoCorrect={false}/>
                    <Input label="Finished folder" description="Where finished downloads go, in a folder per category. Sonarr and Radarr must see this path."
                           value={draft.complete_dir} onChangeText={v => set("complete_dir", v)} autoCapitalize="none" autoCorrect={false}/>
                    <Input label="Watched folder" description="NZBs dropped here are added; a subfolder's name is the category. Empty: off."
                           value={draft.watch_dir} onChangeText={v => set("watch_dir", v)} autoCapitalize="none" autoCorrect={false}/>
                    <NumberInput label="Keep free" unit="GB"
                                 description="Downloading waits while a download folder has less than this left, and a job that won't fit doesn't start."
                                 value={draft.min_free_gb} onChange={v => set("min_free_gb", whole(v))}/>
                    <Input label="Permissions" placeholder="775"
                           description="Given to finished folders; files get the same without execute. Empty: leave them as they are. Not used on Windows."
                           value={draft.permissions} onChangeText={v => set("permissions", v)} keyboardType="number-pad"/>
                </Fields>
            </Section>
            <FolderStatus minFreeGb={data?.min_free_gb ?? 1}/>

            <Section title="News servers" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => setServer(newServer())}>Add</Button>}>
                {servers.length ? (
                    <Divided>{[...servers].sort((a, b) => a.priority - b.priority).map(s => (
                        <Pressable key={s.id} onPress={() => setServer(s)} accessibilityRole="button" accessibilityLabel={`Edit ${s.name || s.host}`}
                                   android_ripple={{color: colors.default[200]}}>
                            <View className={s.enabled ? "" : "opacity-60"}>
                                <Line title={s.name || s.host}
                                      detail={[`${s.host}:${s.port}`, `${s.connections} connections`, s.retention_days ? `${s.retention_days} days` : null,
                                          s.quota_gb ? `${s.quota_gb} GB ${s.quota_period === "total" ? "in total" : `a ${s.quota_period}`}` : null,
                                          s.tls ? null : "Not encrypted"].filter(Boolean).join(" · ")}
                                      right={<Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Remove ${s.name || s.host}`}
                                                     onPress={() => confirmRemove(`Remove ${s.name || s.host}?`, "It's no longer used once you save.",
                                                         () => set("servers", servers.filter(x => x.id !== s.id)), "Remove")}/>}>
                                    <View className="flex-row flex-wrap gap-1.5">
                                        <Chip color={s.priority === 0 ? "primary" : "default"}>{s.priority === 0 ? "Primary" : `Fill ${s.priority}`}</Chip>
                                        {s.optional ? <Chip>Optional</Chip> : null}
                                        {!s.enabled ? <Chip>Off</Chip> : null}
                                    </View>
                                </Line>
                            </View>
                        </Pressable>
                    ))}</Divided>
                ) : <Line title="No servers yet" detail="Add the one from your Usenet provider."/>}
            </Section>
            <Note>Priority 0 servers download first; higher numbers fill in articles the others are missing.</Note>

            <Section title="Speed">
                <Fields>
                    <NumberInput label="Line speed" unit="MB/s" description="What your connection can download, for limits in percent. 8 Mbit/s is 1 MB/s."
                                 value={draft.line_speed} onChange={v => set("line_speed", Math.max(0, v ?? 0))}/>
                </Fields>
                <View className="border-t border-divider">
                    <LimitFields label="Speed limit, for all servers together" value={draft.speed_limit} onChange={l => set("speed_limit", l)}/>
                </View>
            </Section>
            {needsLine ? <Note tone="warning">Limits in percent do nothing until you enter your line speed.</Note> : null}

            <Section title="Schedule" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus"
                                                      onPress={() => setEntry({i: -1, e: {enabled: true, days: [], time: "08:00", action: "limit",
                                                          limit: {value: draft.line_speed ? 50 : 5, unit: draft.line_speed ? "percent" : "mbs"}}})}>Add</Button>}>
                {entries.length ? (
                    <Divided>{entries.map((e, i) => (
                        <Pressable key={i} onPress={() => setEntry({i, e})} accessibilityRole="button" android_ripple={{color: colors.default[200]}}>
                            <View className={e.enabled ? "" : "opacity-60"}>
                                <Line title={`${e.time} · ${daysLabel(e.days)}`} detail={scheduleLabel(e.action, e.limit)}
                                      right={<Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline"
                                                     accessibilityLabel={`Remove the entry at ${e.time}`}
                                                     onPress={() => confirmRemove(`Remove the entry at ${e.time}?`, "It's gone once you save.",
                                                         () => set("schedule", entries.filter((_, j) => j !== i)), "Remove")}/>}/>
                            </View>
                        </Pressable>
                    ))}</Divided>
                ) : <Line title="No schedule" detail={`The speed limit (${limitLabel(draft.speed_limit)}) holds all the time.`}/>}
            </Section>
            <Note>Each entry holds until the next one.{clock ? ` Times are the server's, where it is now ${clock} (UTC${zone === "Z" ? "" : zone}).` : ""}</Note>

            <Section title="Categories" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus"
                                                        onPress={() => setCat({i: -1, c: {name: "", priority: "normal", folder: "", script: ""}})}>Add</Button>}>
                {cats.length ? (
                    <Divided>{cats.map((c, i) => (
                        <Pressable key={i} onPress={() => setCat({i, c})} accessibilityRole="button" android_ripple={{color: colors.default[200]}}>
                            <Line title={c.name || "Unnamed"}
                                  detail={[PRIORITIES.find(p => p.key === c.priority)?.label, `Folder ${c.folder || c.name}`, c.script ? `Script ${c.script}` : null]
                                      .filter(Boolean).join(" · ")}
                                  right={<Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Remove ${c.name || "category"}`}
                                                 onPress={() => confirmRemove(`Remove ${c.name || "this category"}?`, "It's gone once you save.",
                                                     () => set("categories", cats.filter((_, j) => j !== i)), "Remove")}/>}/>
                        </Pressable>
                    ))}</Divided>
                ) : <Line title="No categories" detail="Everything goes straight into the finished folder."/>}
            </Section>
            <Note>Sonarr and Radarr tag their downloads with a category (tv and movies by default). Each gets its own folder.</Note>

            <Section title="Post-processing">
                <Divided>{POST_TOGGLES.map(t => (
                    <Toggle key={t.key} title={t.title} detail={t.detail} value={!!post[t.key]} onChange={v => setPost({[t.key]: v})}/>
                ))}</Divided>
            </Section>
            <Section title="Clean up">
                <Divided>{[
                    ...CLEANUP_TOGGLES.map(t => <Toggle key={t.key} title={t.title} detail={t.detail} value={!!post[t.key]} onChange={v => setPost({[t.key]: v})}/>),
                    <Choice key="unwanted" title="Downloads with unwanted files" detail="Failing them makes Sonarr and Radarr look for another release."
                            value={post.unwanted_action} options={UNWANTED} onChange={v => setPost({unwanted_action: v})}/>,
                    ...(post.unwanted_action !== "off" ? [
                        <Fields key="ext">
                            <Input label="Unwanted files" multiline autoCapitalize="none" autoCorrect={false}
                                   description="File extensions, separated by spaces. Programs and shortcuts in a video download are usually malware."
                                   value={post.unwanted_extensions.join(" ")} onChangeText={v => setPost({unwanted_extensions: v.split(/[\s,]/)})}/>
                        </Fields>,
                    ] : []),
                ]}</Divided>
            </Section>
            <Section title="Programs">
                <Fields>
                    {PROGRAMS.map(p => (
                        <Input key={p.key} label={p.label} description={p.help} value={post[p.key]} onChangeText={v => setPost({[p.key]: v})}
                               autoCapitalize="none" autoCorrect={false}/>
                    ))}
                </Fields>
            </Section>
            <Section title="Archive passwords">
                <Fields>
                    <Input multiline placeholder="One per line, tried in order" accessibilityLabel="Archive passwords" autoCapitalize="none" autoCorrect={false}
                           value={post.passwords.join("\n")} onChangeText={v => setPost({passwords: v.split("\n")})}/>
                </Fields>
            </Section>

            <Section title="Scripts">
                <Fields>
                    <Input label="Script" description="Full path. A category's own script replaces it; enter None there to run nothing."
                           value={post.script} onChangeText={v => setPost({script: v})} autoCapitalize="none" autoCorrect={false}/>
                </Fields>
                <View className="border-t border-divider">
                    <Divided>{[
                        <Toggle key="fail" title="Run for failed downloads too" value={post.script_on_failure} onChange={v => setPost({script_on_failure: v})}/>,
                        <Toggle key="canfail" title="A failing script fails the download" detail="When it exits with anything but 0." value={post.script_can_fail}
                                onChange={v => setPost({script_can_fail: v})}/>,
                        <Fields key="timeout">
                            <NumberInput label="Stop after" unit="minutes" value={post.script_timeout_minutes}
                                         onChange={v => setPost({script_timeout_minutes: whole(v, 1)})}/>
                        </Fields>,
                    ]}</Divided>
                </View>
            </Section>
            <Note>Run a program after each download. It gets the arguments and SAB_ variables SABnzbd gives its scripts.</Note>

            <Section title="Sonarr and Radarr">
                <Fields>
                    <Text className="text-default-500 text-xs">
                        Playarr's downloader speaks SABnzbd's API. In Sonarr or Radarr add a SABnzbd download client with these details.
                    </Text>
                    <Fact label="Host and port" value={hostPort}/>
                    <Fact label="URL base" value="/sabnzbd"/>
                    <Fact label="Full URL" value={`${origin}/sabnzbd/api`}/>
                    <ApiKey what="Sonarr and Radarr" reveal={usenetApi.apiKey} regenerate={usenetApi.regenerateApiKey}
                            onRegenerated={() => toast.success("New API key made. Update it in Sonarr and Radarr.")}/>
                </Fields>
            </Section>
            <ArrFolderStatus/>

            {server ? <ServerEditor server={server} onClose={() => setServer(null)} onDone={s => {
                set("servers", servers.some(x => x.id === s.id) ? servers.map(x => (x.id === s.id ? s : x)) : [...servers, s]);
                setServer(null);
            }}/> : null}
            {entry ? <EntryEditor entry={entry.e} onClose={() => setEntry(null)} onDone={e => {
                set("schedule", entry.i < 0 ? [...entries, e] : entries.map((x, j) => (j === entry.i ? e : x)));
                setEntry(null);
            }}/> : null}
            {cat ? <CategoryEditor cat={cat.c} onClose={() => setCat(null)} onDone={c => {
                set("categories", cat.i < 0 ? [...cats, c] : cats.map((x, j) => (j === cat.i ? c : x)));
                setCat(null);
            }}/> : null}
        </Screen>
    );
}
