// Settings › Downloader on the TV, the phone's DownloaderSettings
// (apps/mobile/src/settings/clients/Downloader.tsx): Playarr's own Usenet
// downloader, its folders and free space, news servers with quotas, speed
// limit and schedule, categories, post-processing, scripts and what Sonarr
// and Radarr need to use it. Everything but the folder tools and the API key
// is saved together with the SaveBar under the section; servers, schedule
// entries and categories are edited in a panel and kept in that draft.
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    type ArrFolder, limitLabel, type NewsServer, type PostProcessing, PRIORITIES, scheduleLabel, type ScheduleEntry, type SpeedLimit, type UsenetCategory,
    type UsenetSettings, usenetApi,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {
    CLEANUP_TOGGLES, DAYS, daysLabel, errorText, formatBytes, hostAndPort, needsLineSpeed, newNewsServer, newsServerFacts, POST_PROGRAMS, POST_TOGGLES,
    PRIORITY_OPTIONS, QUOTA_PERIODS, SCHEDULE_ACTIONS, serverClock, SPEED_UNITS, UNWANTED_ACTIONS, useEditBuffer, useSession, validClock, whole,
} from "@playarr/app-native";
import {
    ChoiceRow, Failed, Group, InfoRow, ListRow, Loading, Note, NumberRow, Row, SaveBar, SectionPage, TextDialog, TextRow, ToggleRow, useConfirm,
} from "../kit";
import {CheckRow, Editor, TestResult} from "../services/ui";
import {ApiKeyRows} from "./apiKey";

/** A Remove button for an editor's foot, which asks first. */
function RemoveButton({what, message, onRemove}: { what: string; message: string; onRemove: () => void }) {
    const confirm = useConfirm();
    return (
        <>
            <Button variant="flat" color="danger" icon="mdi:trash-can-outline"
                    onPress={() => confirm.ask({title: `Remove ${what}?`, message, confirmLabel: "Remove", onConfirm: onRemove})}>Remove</Button>
            {confirm.dialog}
        </>
    );
}

/* News servers ──────────────────────────────────────────────────────────── */

function ServerEditor({server, isNew, onClose, onDone, onRemove}: {
    server: NewsServer; isNew: boolean; onClose: () => void; onDone: (s: NewsServer) => void; onRemove: () => void;
}) {
    const [s, setS] = useState(server);
    const set = <K extends keyof NewsServer>(k: K, v: NewsServer[K]) => setS(x => ({...x, [k]: v}));
    const test = useMutation({mutationFn: () => usenetApi.testServer(s)});
    return (
        <Editor title={s.name || s.host || "News server"} subtitle="Kept with the downloader's settings, saved with Save under them" onClose={onClose}
                dirty={JSON.stringify(s) !== JSON.stringify(server)} saveLabel="Done" canSave={!!s.host.trim()} problem={s.host.trim() ? null : "Enter the host"}
                onSave={() => onDone(s)}
                extra={<>
                    {!isNew ? <RemoveButton what={s.name || s.host} message="It's no longer used once you save." onRemove={onRemove}/> : null}
                    <Button variant="flat" icon="mdi:lan-connect" isDisabled={!s.host.trim()} onPress={() => !test.isPending && test.mutate()}>
                        {test.isPending ? "Testing…" : "Test"}
                    </Button>
                </>}>
            <TestResult result={test.data ?? (test.error ? {success: false, message: errorText(test.error)} : null)}/>
            <Group title="Server">
                <TextRow label="Name" value={s.name} empty="Shown in the downloader" onChange={v => set("name", v)}/>
                <TextRow label="Host" kind="url" value={s.host} placeholder="news.example.com" onChange={v => set("host", v.trim())} what="the host"/>
                <NumberRow label="Port" value={s.port} min={1} max={65535} onChange={v => set("port", whole(v))}/>
                <ToggleRow label="Encrypted (TLS)" value={s.tls}
                           onChange={v => setS(x => ({...x, tls: v, port: x.port === (v ? 119 : 563) ? (v ? 563 : 119) : x.port}))}/>
            </Group>
            <Group title="Sign-in">
                <TextRow label="Username" value={s.username} onChange={v => set("username", v)}/>
                <TextRow label="Password" kind="key" secret saved={s.has_password} value={s.password ?? ""} onChange={v => set("password", v)} what="the password"/>
            </Group>
            <Group title="Use">
                <NumberRow label="Connections" detail="Your plan's limit" value={s.connections} min={0} onChange={v => set("connections", whole(v))}/>
                <NumberRow label="Priority" detail="0 is primary; higher fill in" value={s.priority} min={0} onChange={v => set("priority", whole(v))}/>
                <NumberRow label="Retention" unit="days" detail="0 is unlimited" value={s.retention_days} min={0} onChange={v => set("retention_days", whole(v))}/>
                <NumberRow label="Pipelining" detail="Requests in flight" value={s.pipelining} min={1} onChange={v => set("pipelining", whole(v, 1))}/>
                <ToggleRow label="Use this server" value={s.enabled} onChange={v => set("enabled", v)}/>
                <ToggleRow label="Optional" detail="A download doesn't wait when this server is down" value={s.optional} onChange={v => set("optional", v)}/>
            </Group>
            <Group title="Quota">
                <NumberRow label="Amount" unit="GB" detail="The server isn't used once it has sent this much. 0 for an unlimited plan." value={s.quota_gb} min={0}
                           onChange={v => set("quota_gb", whole(v))}/>
                {s.quota_gb > 0 ? (
                    <>
                        <ChoiceRow label="Per" value={s.quota_period} options={QUOTA_PERIODS} onChange={v => setS(x => ({...x, quota_period: v, quota_reset_day: 1}))}/>
                        {s.quota_period === "week" ? (
                            <ChoiceRow label="Starts over on" value={s.quota_reset_day} options={DAYS.map((d, i) => ({value: i + 1, label: d}))}
                                       onChange={v => set("quota_reset_day", v)}/>
                        ) : null}
                        {s.quota_period === "month" ? (
                            <NumberRow label="Starts over on day" value={s.quota_reset_day} min={1} max={31} onChange={v => set("quota_reset_day", Math.min(31, whole(v, 1)))}/>
                        ) : null}
                    </>
                ) : null}
            </Group>
        </Editor>
    );
}

/* Speed and schedule ────────────────────────────────────────────────────── */

function LimitRows({label, value, onChange}: { label: string; value: SpeedLimit; onChange: (l: SpeedLimit) => void }) {
    const most = value.unit === "percent" ? 100 : 100_000;
    return (
        <>
            <NumberRow label={label} value={value.value || null} optional empty="No limit" unit={value.unit === "percent" ? "%" : "MB/s"} min={0} max={most}
                       onChange={v => onChange({...value, value: Math.max(0, Math.min(v ?? 0, most))})}/>
            <ChoiceRow label="Unit" value={value.unit} options={SPEED_UNITS}
                       onChange={unit => onChange({unit, value: unit === "percent" ? Math.min(100, value.value) : value.value})}/>
        </>
    );
}

function EntryEditor({entry, isNew, onClose, onDone, onRemove}: {
    entry: ScheduleEntry; isNew: boolean; onClose: () => void; onDone: (e: ScheduleEntry) => void; onRemove: () => void;
}) {
    const [e, setE] = useState(entry);
    const validTime = validClock(e.time);
    const all = e.days.length ? e.days : [1, 2, 3, 4, 5, 6, 7];
    const toggleDay = (d: number) => {
        const next = all.includes(d) ? all.filter(x => x !== d) : [...all, d].sort();
        // No day at all would never happen; every day is stored as none.
        if (next.length) setE({...e, days: next.length === 7 ? [] : next});
    };
    return (
        <Editor title={`At ${e.time || "…"}`} subtitle="Kept with the downloader's settings, saved with Save under them" onClose={onClose}
                dirty={JSON.stringify(e) !== JSON.stringify(entry)} saveLabel="Done" canSave={validTime} problem={validTime ? null : "Use HH:MM, such as 08:00"}
                onSave={() => onDone(e)}
                extra={!isNew ? <RemoveButton what={`the entry at ${e.time}`} message="It's gone once you save." onRemove={onRemove}/> : undefined}>
            <Group title="When">
                <TextRow label="Time" detail="24-hour, as HH:MM, in the server's time" value={e.time} webPath={false} maxLength={5}
                         onChange={time => setE({...e, time: time.trim()})}/>
                {DAYS.map((d, i) => <CheckRow key={d} label={d} on={all.includes(i + 1)} onPress={() => toggleDay(i + 1)}/>)}
            </Group>
            <Group title="What">
                <ChoiceRow label="Do" value={e.action} options={SCHEDULE_ACTIONS}
                           onChange={action => setE({...e, action, limit: action === "limit" ? e.limit ?? {value: 0, unit: "percent"} : null})}/>
                {e.action === "limit" ? <LimitRows label="Limit" value={e.limit ?? {value: 0, unit: "percent"}} onChange={limit => setE({...e, limit})}/> : null}
                <ToggleRow label="Use this entry" value={e.enabled} onChange={enabled => setE({...e, enabled})}/>
            </Group>
        </Editor>
    );
}

/* Categories ────────────────────────────────────────────────────────────── */

function CategoryEditor({cat, isNew, onClose, onDone, onRemove}: {
    cat: UsenetCategory; isNew: boolean; onClose: () => void; onDone: (c: UsenetCategory) => void; onRemove: () => void;
}) {
    const [c, setC] = useState(cat);
    return (
        <Editor title={c.name || "New category"} subtitle="Kept with the downloader's settings, saved with Save under them" onClose={onClose}
                dirty={JSON.stringify(c) !== JSON.stringify(cat)} saveLabel="Done" canSave={!!c.name.trim()} problem={c.name.trim() ? null : "Give it a name"}
                onSave={() => onDone(c)}
                extra={!isNew ? <RemoveButton what={c.name || "this category"} message="It's gone once you save." onRemove={onRemove}/> : undefined}>
            <Group title="Category">
                <TextRow label="Name" value={c.name} placeholder="tv" onChange={v => setC({...c, name: v.trim()})}/>
                <TextRow label="Folder" kind="path" value={c.folder} empty={c.name || "Its name"} onChange={v => setC({...c, folder: v})} what="the folder"/>
                <TextRow label="Script after finishing" kind="path" value={c.script} empty="None" onChange={v => setC({...c, script: v})} what="the script"/>
                <ChoiceRow label="Priority" value={c.priority} options={PRIORITY_OPTIONS} onChange={priority => setC({...c, priority})}/>
            </Group>
        </Editor>
    );
}

/* Folders ───────────────────────────────────────────────────────────────── */

function FolderStatus({minFreeGb}: { minFreeGb: number }) {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useQuery({queryKey: ["usenet", "folders"], queryFn: usenetApi.folders, refetchInterval: 60_000});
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
    if (!data) return <Failed title="Couldn't read the folders" error={error} onRetry={() => void refetch()}/>;
    const reserve = minFreeGb * 1024 ** 3;
    const chosen = data.leftovers.filter(l => picked.has(l.name));
    const size = chosen.reduce((n, l) => n + l.size, 0);
    return (
        <>
            <Group title="Disk space">
                {data.folders.map(f => {
                    const used = f.total && f.free != null ? 1 - f.free / f.total : undefined;
                    const low = f.free != null && f.free < reserve;
                    const problem = !f.exists ? "Made when it is first needed" : !f.writable ? "Playarr can't write here" : null;
                    return (
                        <ListRow key={`${f.label}:${f.path}`} title={f.label} subtitle={f.path} progress={used}
                                 icon={low ? "mdi:harddisk-remove" : "mdi:harddisk"} iconColor={low ? colors.danger.DEFAULT : undefined}
                                 meta={[problem, f.free != null && f.total != null ? `${formatBytes(f.free)} free of ${formatBytes(f.total)}` : null]}/>
                    );
                })}
            </Group>
            {data.leftovers.length ? (
                <Group title="Left over" detail="Folders in the downloading folder that nothing in the queue uses, such as the files of failed downloads. OK ticks one.">
                    {data.leftovers.map(l => (
                        <CheckRow key={l.name} label={l.name} detail={`${l.files} ${l.files === 1 ? "file" : "files"} · ${formatBytes(l.size)}`} on={picked.has(l.name)}
                                  onPress={() => setPicked(p => {
                                      const next = new Set(p);
                                      if (next.has(l.name)) next.delete(l.name);
                                      else next.add(l.name);
                                      return next;
                                  })}/>
                    ))}
                    <Row label={chosen.length ? `Delete ${chosen.length} (${formatBytes(size)})` : "Delete the ticked folders"} icon="mdi:trash-can-outline" danger
                         chevron={false}
                         onPress={() => chosen.length > 0 && !remove.isPending && confirm.ask({
                             title: `Delete ${chosen.length} ${chosen.length === 1 ? "folder" : "folders"}?`,
                             message: `This frees ${formatBytes(size)} and can't be undone. Failed downloads among them can still be retried from their NZB, starting over.`,
                             confirmLabel: "Delete", onConfirm: () => remove.mutate(chosen.map(l => l.name)),
                         })}/>
                </Group>
            ) : null}
            {confirm.dialog}
        </>
    );
}

function ArrRow({row, path}: { row: ArrFolder; path: string }) {
    const qc = useQueryClient();
    const [typing, setTyping] = useState(false);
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
    const canMap = row.connected && !row.sees && !row.mapped_to;
    return (
        <>
            <ListRow title={row.service} subtitle={text} icon={good ? "mdi:check-circle" : "mdi:alert-circle-outline"}
                     iconColor={good ? colors.primary.DEFAULT : colors.warning.DEFAULT}
                     meta={[canMap ? "OK adds a path mapping" : null]} onPress={canMap ? () => setTyping(true) : undefined}/>
            {typing ? (
                <TextDialog title={`The finished folder in ${row.service}`} kind="path" value="" placeholder="/data/usenet/complete" canBeEmpty={false}
                            doneLabel="Add mapping" webPath="section" what="the folder" onClose={() => setTyping(false)} onDone={p => map.mutate(p)}/>
            ) : null}
        </>
    );
}

function ArrFolderStatus() {
    const {data, isLoading, error} = useQuery({
        queryKey: ["usenet", "arr-folders"], queryFn: usenetApi.arrFolders, staleTime: 60_000, refetchOnWindowFocus: false,
    });
    if (isLoading) return <Loading/>;
    if (!data) return <Note tone="warning">{error ? errorText(error) : "Couldn't ask Sonarr and Radarr"}</Note>;
    if (!data.services.length) return null;
    return <Group title="Finished folder">{data.services.map(s => <ArrRow key={s.service} row={s} path={data.path}/>)}</Group>;
}

/* Archive passwords ─────────────────────────────────────────────────────── */

function Passwords({list, onChange}: { list: string[]; onChange: (l: string[]) => void }) {
    const confirm = useConfirm();
    const [adding, setAdding] = useState(false);
    const shown = list.map(p => p.trim()).filter(Boolean);
    return (
        <Group title="Archive passwords" detail="Tried in order. OK on one takes it out.">
            {shown.map((p, i) => (
                <Row key={`${i}-${p}`} label={"•".repeat(Math.min(12, p.length))} icon="mdi:key-outline" chevron={false}
                     onPress={() => confirm.ask({title: "Take this password out?", confirmLabel: "Take out", danger: false, onConfirm: () => onChange(shown.filter((_, j) => j !== i))})}/>
            ))}
            <Row label="Add a password" icon="mdi:plus" onPress={() => setAdding(true)}/>
            {adding ? (
                <TextDialog title="Archive password" kind="key" value="" raw canBeEmpty={false} doneLabel="Add" webPath="section" what="the password"
                            onClose={() => setAdding(false)} onDone={p => onChange([...shown, p])}/>
            ) : null}
            {confirm.dialog}
        </Group>
    );
}

/* The page ──────────────────────────────────────────────────────────────── */

export default function DownloaderSettings() {
    const qc = useQueryClient();
    const {state} = useSession();
    const {data, isLoading, error, refetch} = useQuery({queryKey: ["usenet", "settings"], queryFn: usenetApi.settings, retry: false});
    const {draft, set, dirty, reset} = useEditBuffer<UsenetSettings>(data);
    const [server, setServer] = useState<{ s: NewsServer; isNew: boolean } | null>(null);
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

    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!draft) return <SectionPage><Failed title="Can't read the downloader settings" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const post = draft.post;
    const setPost = (p: Partial<PostProcessing>) => set("post", {...post, ...p});
    const servers = draft.servers;
    const cats = draft.categories;
    const entries = draft.schedule;
    const needsLine = needsLineSpeed(draft.line_speed, [draft.speed_limit, ...entries.filter(e => e.action === "limit").map(e => e.limit)]);
    // The server's own hours, not this TV's
    const {clock, zone} = serverClock(draft.server_time);
    const origin = state.status === "signed-in" ? state.server.url : "";

    return (
        <SectionPage footer={<SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(draft)} onDiscard={reset}/>}>
            <Group title="General">
                <ToggleRow label="Turn on the downloader" detail="Downloads only start once at least one news server is set up."
                           value={draft.enabled} onChange={v => set("enabled", v)}/>
                <NumberRow label="Memory for articles" unit="MB" detail="Downloaded articles waiting to be written to disk." value={draft.article_cache_mb}
                           min={0} step={32} onChange={v => set("article_cache_mb", whole(v ?? 128))}/>
            </Group>

            <Group title="Folders">
                <TextRow label="Downloading folder" kind="path" detail="Where downloads are put together. Empty: a folder next to the config."
                         value={draft.incomplete_dir} empty="Next to the config" onChange={v => set("incomplete_dir", v)}/>
                <TextRow label="Finished folder" kind="path" detail="Where finished downloads go, in a folder per category. Sonarr and Radarr must see this path."
                         value={draft.complete_dir} onChange={v => set("complete_dir", v)}/>
                <TextRow label="Watched folder" kind="path" detail="NZBs dropped here are added; a subfolder's name is the category. Empty: off."
                         value={draft.watch_dir} empty="Off" onChange={v => set("watch_dir", v)}/>
                <NumberRow label="Keep free" unit="GB" min={0}
                           detail="Downloading waits while a download folder has less than this left, and a job that won't fit doesn't start."
                           value={draft.min_free_gb} onChange={v => set("min_free_gb", whole(v))}/>
                <TextRow label="Permissions" placeholder="775" empty="Leave as they are" maxLength={4}
                         detail="Given to finished folders; files get the same without execute. Not used on Windows."
                         value={draft.permissions} onChange={v => set("permissions", v)}/>
            </Group>
            <FolderStatus minFreeGb={data?.min_free_gb ?? 1}/>

            <Group title="News servers" detail="Priority 0 servers download first; higher numbers fill in articles the others are missing.">
                <Row label="Add a news server" icon="mdi:plus" detail="The one from your Usenet provider" onPress={() => setServer({s: newNewsServer(), isNew: true})}/>
                {[...servers].sort((a, b) => a.priority - b.priority).map(s => (
                    <ListRow key={s.id} title={s.name || s.host} meta={newsServerFacts(s)} icon="mdi:server-network"
                             iconColor={s.enabled ? colors.primary.DEFAULT : colors.default[400]}
                             status={!s.enabled ? {label: "Off"} : s.optional ? {label: "Optional"} : {label: s.priority === 0 ? "Primary" : `Fill ${s.priority}`,
                                 tone: s.priority === 0 ? "primary" : "default"}}
                             onPress={() => setServer({s, isNew: false})}/>
                ))}
            </Group>

            <Group title="Speed">
                <NumberRow label="Line speed" unit="MB/s" min={0} detail="What your connection can download, for limits in percent. 8 Mbit/s is 1 MB/s."
                           value={draft.line_speed} onChange={v => set("line_speed", Math.max(0, v ?? 0))}/>
                <LimitRows label="Speed limit, for all servers together" value={draft.speed_limit} onChange={l => set("speed_limit", l)}/>
            </Group>
            {needsLine ? <Note tone="warning">Limits in percent do nothing until you enter your line speed.</Note> : null}

            <Group title="Schedule" detail={`Each entry holds until the next one.${clock ? ` Times are the server's, where it is now ${clock} (UTC${zone === "Z" ? "" : zone}).` : ""}`}>
                <Row label="Add an entry" icon="mdi:plus"
                     onPress={() => setEntry({i: -1, e: {enabled: true, days: [], time: "08:00", action: "limit",
                         limit: {value: draft.line_speed ? 50 : 5, unit: draft.line_speed ? "percent" : "mbs"}}})}/>
                {entries.length ? entries.map((e, i) => (
                    <ListRow key={i} title={`${e.time} · ${daysLabel(e.days)}`} meta={[scheduleLabel(e.action, e.limit)]} icon="mdi:clock-outline"
                             iconColor={e.enabled ? colors.primary.DEFAULT : colors.default[400]} status={!e.enabled ? {label: "Off"} : undefined}
                             onPress={() => setEntry({i, e})}/>
                )) : <Note>{`No schedule: the speed limit (${limitLabel(draft.speed_limit)}) holds all the time.`}</Note>}
            </Group>

            <Group title="Categories" detail="Sonarr and Radarr tag their downloads with a category (tv and movies by default). Each gets its own folder.">
                <Row label="Add a category" icon="mdi:plus" onPress={() => setCat({i: -1, c: {name: "", priority: "normal", folder: "", script: ""}})}/>
                {cats.length ? cats.map((c, i) => (
                    <ListRow key={i} title={c.name || "Unnamed"} onPress={() => setCat({i, c})}
                             meta={[PRIORITIES.find(p => p.key === c.priority)?.label, `Folder ${c.folder || c.name}`, c.script ? `Script ${c.script}` : null]}/>
                )) : <Note>No categories: everything goes straight into the finished folder.</Note>}
            </Group>

            <Group title="Post-processing">
                {POST_TOGGLES.map(t => <ToggleRow key={t.key} label={t.title} detail={t.detail} value={!!post[t.key]} onChange={v => setPost({[t.key]: v})}/>)}
            </Group>
            <Group title="Clean up">
                {CLEANUP_TOGGLES.map(t => <ToggleRow key={t.key} label={t.title} detail={t.detail} value={!!post[t.key]} onChange={v => setPost({[t.key]: v})}/>)}
                <ChoiceRow label="Downloads with unwanted files" detail="Failing them makes Sonarr and Radarr look for another release."
                           value={post.unwanted_action} options={UNWANTED_ACTIONS} onChange={v => setPost({unwanted_action: v})}/>
                {post.unwanted_action !== "off" ? (
                    <TextRow label="Unwanted files" detail="File extensions, separated by spaces. Programs and shortcuts in a video download are usually malware."
                             value={post.unwanted_extensions.join(" ")} webPath="section" what="the extensions"
                             onChange={v => setPost({unwanted_extensions: v.split(/[\s,]/)})}/>
                ) : null}
            </Group>
            <Group title="Programs">
                {POST_PROGRAMS.map(p => (
                    <TextRow key={p.key} label={p.label} kind="path" detail={p.help} value={post[p.key]} empty="On the PATH" onChange={v => setPost({[p.key]: v})}/>
                ))}
            </Group>
            <Passwords list={post.passwords} onChange={passwords => setPost({passwords})}/>

            <Group title="Scripts" detail="Run a program after each download. It gets the arguments and SAB_ variables SABnzbd gives its scripts.">
                <TextRow label="Script" kind="path" detail="Full path. A category's own script replaces it; enter None there to run nothing."
                         value={post.script} empty="None" onChange={v => setPost({script: v})}/>
                <ToggleRow label="Run for failed downloads too" value={post.script_on_failure} onChange={v => setPost({script_on_failure: v})}/>
                <ToggleRow label="A failing script fails the download" detail="When it exits with anything but 0." value={post.script_can_fail}
                           onChange={v => setPost({script_can_fail: v})}/>
                <NumberRow label="Stop after" unit="minutes" min={1} value={post.script_timeout_minutes} onChange={v => setPost({script_timeout_minutes: whole(v, 1)})}/>
            </Group>

            <Group title="Sonarr and Radarr" detail="Playarr's downloader speaks SABnzbd's API. In Sonarr or Radarr add a SABnzbd download client with these details.">
                <InfoRow label="Host and port" value={hostAndPort(origin)}/>
                <InfoRow label="URL base" value="/sabnzbd"/>
                <InfoRow label="Full URL" value={`${origin}/sabnzbd/api`}/>
                <ApiKeyRows what="Sonarr and Radarr" reveal={usenetApi.apiKey} regenerate={usenetApi.regenerateApiKey}
                            onRegenerated={() => toast.success("New API key made. Update it in Sonarr and Radarr.")}/>
            </Group>
            <ArrFolderStatus/>

            {server ? (
                <ServerEditor server={server.s} isNew={server.isNew} onClose={() => setServer(null)}
                              onDone={s => {
                                  set("servers", servers.some(x => x.id === s.id) ? servers.map(x => (x.id === s.id ? s : x)) : [...servers, s]);
                                  setServer(null);
                              }}
                              onRemove={() => {
                                  const id = server.s.id;
                                  setServer(null);
                                  set("servers", servers.filter(x => x.id !== id));
                              }}/>
            ) : null}
            {entry ? (
                <EntryEditor entry={entry.e} isNew={entry.i < 0} onClose={() => setEntry(null)}
                             onDone={e => {
                                 set("schedule", entry.i < 0 ? [...entries, e] : entries.map((x, j) => (j === entry.i ? e : x)));
                                 setEntry(null);
                             }}
                             onRemove={() => {
                                 const at = entry.i;
                                 setEntry(null);
                                 set("schedule", entries.filter((_, j) => j !== at));
                             }}/>
            ) : null}
            {cat ? (
                <CategoryEditor cat={cat.c} isNew={cat.i < 0} onClose={() => setCat(null)}
                                onDone={c => {
                                    set("categories", cat.i < 0 ? [...cats, c] : cats.map((x, j) => (j === cat.i ? c : x)));
                                    setCat(null);
                                }}
                                onRemove={() => {
                                    const at = cat.i;
                                    setCat(null);
                                    set("categories", cats.filter((_, j) => j !== at));
                                }}/>
            ) : null}
        </SectionPage>
    );
}
