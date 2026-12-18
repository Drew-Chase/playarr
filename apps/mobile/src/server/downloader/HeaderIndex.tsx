// Playarr's own Usenet index, as the web's HeaderIndexPage
// (apps/web/src/components/usenet/HeaderIndexPage.tsx): the last run and Read
// now, the counts, the newsgroups it reads, the releases it found, and its
// settings. The page needs settings.manage; grabbing a release downloads.manage.
import {type ReactNode, useEffect, useState} from "react";
import {Alert, Switch, Text, View} from "react-native";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {categoryName, type HeaderGroup, headerIndexApi, type HeaderIndexSettings, type HeaderRelease, type PlayarrTask, tasksApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Input, Tabs, toast} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {useCan} from "../../session";
import {ago, Divided, Line, Section} from "../ui";
import {ChoiceRow, count, errorText, Loading, Notice, OptionsSheet, Screen, Tile, Tiles} from "./shared";

const KEY = ["header-index"];

/** Settings, newsgroups and releases; each refreshes the page, as the web's useHeaderIndexActions. */
function useActions() {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: KEY});
    const onError = (e: unknown) => void toast.error(errorText(e));
    return {
        saveSettings: useMutation({mutationFn: (s: HeaderIndexSettings) => headerIndexApi.saveSettings(s), onError, onSuccess: refresh}),
        addGroup: useMutation({
            mutationFn: headerIndexApi.addGroup, onError,
            onSuccess: g => {
                toast.success(`Reading ${g.name} from the next run`);
                return refresh();
            },
        }),
        setGroup: useMutation({
            mutationFn: ({name, enabled}: { name: string; enabled: boolean }) => headerIndexApi.setGroup(name, enabled), onError, onSuccess: refresh,
        }),
        removeGroup: useMutation({mutationFn: headerIndexApi.removeGroup, onError, onSuccess: refresh}),
        grab: useMutation({
            mutationFn: headerIndexApi.grab, onError,
            onSuccess: r => {
                toast.success(r.message);
                return refresh();
            },
        }),
        removeRelease: useMutation({mutationFn: headerIndexApi.removeRelease, onError, onSuccess: refresh}),
    };
}

/* Settings ──────────────────────────────────────────────────────────────── */

type Choice = { key: keyof HeaderIndexSettings; label: string; help: string; options: number[]; format: (n: number) => string };

const CHOICES: Choice[] = [
    {key: "every_minutes", label: "How often", help: "Each run reads what was posted since the last one", options: [5, 15, 30, 60, 180, 360],
        format: n => n < 60 ? `Every ${n} minutes` : n === 60 ? "Every hour" : `Every ${n / 60} hours`},
    {key: "initial_articles", label: "A new newsgroup starts with", help: "Its newest articles; more reads further back at the first run",
        options: [5_000, 20_000, 100_000, 500_000], format: n => `${count(n)} articles`},
    {key: "backfill_days", label: "Go back", help: "Older posts are read a part at a time, each run, until this far back",
        options: [0, 1, 7, 30, 90, 365], format: n => n === 0 ? "Not at all" : n === 1 ? "1 day" : `${n} days`},
    {key: "min_completion", label: "Release a post when", help: "Posts nobody adds to for 2 hours; complete ones are released at once",
        options: [90, 95, 98, 100], format: n => n === 100 ? "All of it is there" : `${n}% is there`},
    {key: "min_size_mb", label: "Skip posts smaller than", help: "Leaves out samples, pictures and loose files",
        options: [0, 20, 100, 500], format: n => n === 0 ? "Keep everything" : `${n} MB`},
];

function Settings({settings, servers}: { settings: HeaderIndexSettings; servers: { id: string; name: string }[] }) {
    const {saveSettings} = useActions();
    const [open, setOpen] = useState<string | null>(null);
    const save = (change: Partial<HeaderIndexSettings>) => saveSettings.mutate({...settings, ...change});
    const busy = saveSettings.isPending;
    const off = !settings.enabled || busy;
    const serverName = settings.server_id ? servers.find(s => s.id === settings.server_id)?.name ?? settings.server_id : "The first one that is on";
    return (
        <Section title="Settings">
            <Divided>{[
                <Line key="on" title="Index Usenet headers"
                      detail="Read the newsgroups below on a schedule. The releases are searched with your indexers, as “Playarr headers”"
                      right={<Switch value={settings.enabled} disabled={busy} onValueChange={enabled => save({enabled})} accessibilityLabel="Index Usenet headers"
                                     trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}}/>}/>,
                <ChoiceRow key="server" label="News server" help="One connection, besides the downloader's own" value={serverName}
                           disabled={off || servers.length === 0} onPress={() => setOpen("server")}/>,
                ...CHOICES.map(c => (
                    <ChoiceRow key={c.key} label={c.label} help={c.help} value={c.format(settings[c.key] as number)} disabled={off} onPress={() => setOpen(c.key)}/>
                )),
            ]}</Divided>
            <OptionsSheet isOpen={open === "server"} title="News server" selected={settings.server_id || "_first"} onClose={() => setOpen(null)}
                          onPick={id => save({server_id: id === "_first" ? "" : id})}
                          options={[{key: "_first", label: "The first one that is on"}, ...servers.map(s => ({key: s.id, label: s.name}))]}/>
            {CHOICES.map(c => {
                const value = settings[c.key] as number;
                return (
                    <OptionsSheet key={c.key} isOpen={open === c.key} title={c.label} selected={String(value)} onClose={() => setOpen(null)}
                                  onPick={k => save({[c.key]: Number(k)} as Partial<HeaderIndexSettings>)}
                                  options={[...new Set([...c.options, value])].sort((a, b) => a - b).map(n => ({key: String(n), label: c.format(n)}))}/>
                );
            })}
        </Section>
    );
}

/* Newsgroups ────────────────────────────────────────────────────────────── */

function GroupRow({group}: { group: HeaderGroup }) {
    const {setGroup, removeGroup} = useActions();
    const status = group.last_error ? <Chip color="danger" icon="mdi:alert-circle-outline">Failed</Chip>
        : !group.enabled ? <Chip>Paused</Chip>
            : group.last_article === null ? <Chip color="warning">Not read yet</Chip>
                : <Chip color="success">Reading</Chip>;
    const detail = group.last_article === null
        ? "Read at the next run"
        : `Articles ${count(group.first_article ?? 0)}–${count(group.last_article)} · ${count(group.headers)} headers · read ${ago(group.last_run_at).toLowerCase()}`
        + (group.oldest_post ? ` · back to ${new Date(group.oldest_post * 1000).toLocaleDateString()}` : "");
    return (
        <Line title={group.name} detail={detail} right={
            <View className="flex-row items-center">
                <Switch value={group.enabled} onValueChange={enabled => setGroup.mutate({name: group.name, enabled})} accessibilityLabel={`Read ${group.name}`}
                        trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}}/>
                <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Remove ${group.name}`}
                        isLoading={removeGroup.isPending && removeGroup.variables === group.name}
                        onPress={() => Alert.alert(`Stop reading ${group.name}?`, "Its releases stay.", [
                            {text: "Cancel", style: "cancel"},
                            {text: "Remove", style: "destructive", onPress: () => removeGroup.mutate(group.name)},
                        ])}/>
            </View>
        }>
            {status}
            {group.last_error ? <Text className="text-danger text-xs">{group.last_error}</Text> : null}
        </Line>
    );
}

function Groups({groups}: { groups: HeaderGroup[] }) {
    const {addGroup} = useActions();
    const [name, setName] = useState("");
    const add = () => name.trim() && addGroup.mutate(name.trim(), {onSuccess: () => setName("")});
    return (
        <Section title="Newsgroups">
            <Divided>{[
                ...groups.map(g => <GroupRow key={g.name} group={g}/>),
                <View key="add" className="px-4 py-3 flex-row items-end gap-2">
                    <View className="flex-1">
                        <Input placeholder="alt.binaries.example" value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false}
                               returnKeyType="done" onSubmitEditing={add} accessibilityLabel="Newsgroup name"/>
                    </View>
                    <Button variant="flat" icon="mdi:plus" isLoading={addGroup.isPending} isDisabled={!name.trim()} onPress={add}>Add</Button>
                </View>,
            ]}</Divided>
        </Section>
    );
}

/* Releases ──────────────────────────────────────────────────────────────── */

const FILTERS: { key: string; title: string; category: number | null }[] = [
    {key: "all", title: "All", category: null},
    {key: "tv", title: "TV", category: 5000},
    {key: "movies", title: "Movies", category: 2000},
    {key: "other", title: "Other", category: 8000},
];

function ReleaseRow({release, canGrab, canDelete}: { release: HeaderRelease; canGrab: boolean; canDelete: boolean }) {
    const {grab, removeRelease} = useActions();
    const grabbing = grab.isPending && grab.variables === release.id;
    const detail = [formatBytes(release.size), `${release.files} files`, `posted ${ago(release.posted).toLowerCase()}`, release.group,
        release.completion < 100 ? `${release.completion.toFixed(1)}% found` : null, release.grabs > 0 ? `grabbed ${release.grabs}×` : null]
        .filter(Boolean).join(" · ");
    return (
        <Line title={release.name} detail={detail}>
            <View className="flex-row items-center gap-2">
                <Chip>{categoryName(release.category)}</Chip>
                <View className="flex-1"/>
                {canDelete ? <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${release.name}`}
                                     onPress={() => Alert.alert("Delete this release?", release.name, [
                                         {text: "Cancel", style: "cancel"},
                                         {text: "Delete", style: "destructive", onPress: () => removeRelease.mutate(release.id)},
                                     ])}/> : null}
                {canGrab ? <Button size="sm" variant="flat" color="primary" icon="mdi:download" isLoading={grabbing}
                                   onPress={() => Alert.alert("Download this release?", `${release.name}\n\nIt goes to Playarr's downloader.`, [
                                       {text: "Cancel", style: "cancel"},
                                       {text: "Download", onPress: () => grab.mutate(release.id)},
                                   ])}>Download</Button> : null}
            </View>
        </Line>
    );
}

function Releases() {
    const can = useCan();
    const [term, setTerm] = useState("");
    const [q, setQ] = useState("");
    const [filter, setFilter] = useState("all");
    const [page, setPage] = useState(1);
    useEffect(() => {
        const t = setTimeout(() => setQ(term), 400);
        return () => clearTimeout(t);
    }, [term]);
    const category = FILTERS.find(f => f.key === filter)?.category ?? null;
    const {data, isLoading, error} = useQuery({
        queryKey: [...KEY, "releases", q, category, page], queryFn: () => headerIndexApi.releases(q, category, page), placeholderData: keepPreviousData,
    });
    const pages = data ? Math.max(1, Math.ceil(data.total / 25)) : 1;
    return (
        <View className="gap-2">
            <View className="px-4 gap-2">
                <Input placeholder="Search the names" value={term} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Search the releases"
                       onChangeText={v => {
                           setTerm(v);
                           setPage(1);
                       }}/>
                <Tabs tabs={FILTERS} selected={filter} onChange={k => {
                    setFilter(k);
                    setPage(1);
                }}/>
            </View>
            <Section title={data ? `Releases · ${count(data.total)} found` : "Releases"}>
                {isLoading ? <Loading/> : !data ? <Line title="Couldn't read the releases" detail={errorText(error)}/>
                    : !data.releases.length ? <Line title={q || category ? "Nothing matches" : "No releases yet"} detail={q || category ? undefined : "They appear once posts are complete."}/>
                        : <Divided>{data.releases.map(r => <ReleaseRow key={r.id} release={r} canGrab={can("downloads.manage")} canDelete={can("settings.manage")}/>)}</Divided>}
            </Section>
            {pages > 1 ? (
                <View className="flex-row items-center justify-center gap-3">
                    <Button size="sm" variant="flat" pill icon="mdi:chevron-left" accessibilityLabel="Previous page" isDisabled={page <= 1} onPress={() => setPage(page - 1)}/>
                    <Text className="text-default-500 text-xs">{`Page ${page} of ${pages}`}</Text>
                    <Button size="sm" variant="flat" pill icon="mdi:chevron-right" accessibilityLabel="Next page" isDisabled={page >= pages} onPress={() => setPage(page + 1)}/>
                </View>
            ) : null}
        </View>
    );
}

/* Page ──────────────────────────────────────────────────────────────────── */

function RunStatus({enabled, task}: { enabled: boolean; task?: PlayarrTask }): ReactNode {
    if (!enabled) return "Off";
    if (task?.running_since) return "Reading the newsgroups now…";
    if (task?.last_error) return <Text className="text-danger">{`Last run failed: ${task.last_error}`}</Text>;
    const lastNote = task?.log.filter(l => l.level === "info").slice(-1)[0]?.message;
    return task?.last_finished ? `Last run ${ago(task.last_finished).toLowerCase()}${lastNote ? `: ${lastNote}` : ""}` : "Not run yet";
}

export function HeaderIndex() {
    const qc = useQueryClient();
    const {data, isLoading, error, refetch, isRefetching} = useQuery({queryKey: KEY, queryFn: headerIndexApi.overview, refetchInterval: 10_000});
    const {data: tasks} = useQuery({queryKey: ["playarr", "tasks"], queryFn: tasksApi.list, refetchInterval: 5000});
    const run = useMutation({
        mutationFn: (t: PlayarrTask) => tasksApi.run(t.key),
        onSuccess: (_, t) => {
            toast.success(`${t.name} started`);
            setTimeout(() => void qc.invalidateQueries({queryKey: ["playarr", "tasks"]}), 800);
        },
        onError: e => toast.error(errorText(e)),
    });
    const task = tasks?.find(t => t.key === "header-index");
    if (isLoading) return <Loading/>;
    if (!data) return <Empty title="Couldn't read the header index" text={errorText(error)}/>;
    const {settings, stats} = data;
    const running = !!task?.running_since;
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            {settings.enabled && data.problem ? <Notice tone="danger" icon="mdi:alert-circle-outline" text={data.problem}/> : null}
            <View className="px-4 flex-row items-center gap-3">
                <Text className="flex-1 text-default-500 text-sm"><RunStatus enabled={settings.enabled} task={task}/></Text>
                <Button size="sm" color="primary" icon="mdi:refresh" isDisabled={!settings.enabled || !!data.problem || running || !task}
                        isLoading={running || run.isPending} onPress={() => task && run.mutate(task)}>Read now</Button>
            </View>
            <Tiles>
                <Tile label="Newsgroups" value={count(data.groups.filter(g => g.enabled).length)} hint={`${count(data.groups.length)} on the list`}/>
                <Tile label="Headers read" value={count(data.groups.reduce((n, g) => n + g.headers, 0))}/>
                <Tile label="Posts being put together" value={count(stats.collections)} hint={`${count(stats.parts)} articles`}/>
                <Tile label="Releases" value={count(stats.releases)} hint={formatBytes(stats.release_bytes)}/>
            </Tiles>
            <Groups groups={data.groups}/>
            <Releases/>
            <Settings settings={settings} servers={data.servers}/>
        </Screen>
    );
}
