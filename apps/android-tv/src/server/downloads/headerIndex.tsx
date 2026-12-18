// Header indexing on the TV, the phone's HeaderIndex
// (apps/mobile/src/server/downloader/HeaderIndex.tsx) and so the web's:
// Playarr's own Usenet index. The last run and Read now, the counts, the
// newsgroups it reads (pause one, or stop reading it after a confirm; add one
// by typing its name), the releases it put together (download one or delete
// it, each asked first), and its settings, saved as they change. The page
// needs settings.manage; downloading a release downloads.manage.
import {useState} from "react";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {categoryName, type HeaderGroup, headerIndexApi, type HeaderIndexSettings, type HeaderRelease, type PlayarrTask, tasksApi} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {
    ago, count, errorText, formatBytes, HEADER_CHOICES, HEADER_FILTERS, HEADER_INDEX_KEY, HEADER_PAGE, headerChoiceOptions, useCan, useDebounced,
    useHeaderIndexActions,
} from "@playarr/app-native";
import {
    ChoiceRow, DetailsPanel, Failed, Group, ListRow, Loading, Note, Row, SectionPage, TextDialog, TextRow, ToggleRow, useConfirm,
} from "../kit";
import {afterPanel, Notice, Pager, Segments, Tile, Tiles, useShown} from "../status/ui";

function Settings({settings, servers}: { settings: HeaderIndexSettings; servers: { id: string; name: string }[] }) {
    const {saveSettings} = useHeaderIndexActions();
    // A change waits for the last one (pending until the page is read again, so it builds on the saved
    // settings); the rows aren't disabled meanwhile, which would drop the focus on the row just changed.
    const save = (change: Partial<HeaderIndexSettings>) => !saveSettings.isPending && saveSettings.mutate({...settings, ...change});
    const off = !settings.enabled;
    return (
        <Group title="Settings">
            <ToggleRow label="Index Usenet headers" value={settings.enabled} onChange={enabled => save({enabled})}
                       detail="Read the newsgroups on a schedule. The releases are searched with your indexers, as “Playarr headers”"/>
            <ChoiceRow label="News server" detail="One connection, besides the downloader's own" disabled={off || servers.length === 0}
                       value={settings.server_id || "_first"} onChange={id => save({server_id: id === "_first" ? "" : id})}
                       options={[{value: "_first", label: "The first one that is on"}, ...servers.map(s => ({value: s.id, label: s.name}))]}/>
            {HEADER_CHOICES.map(c => {
                const value = settings[c.key] as number;
                return (
                    <ChoiceRow key={c.key} label={c.label} detail={c.help} disabled={off} value={value}
                               onChange={n => save({[c.key]: n} as Partial<HeaderIndexSettings>)}
                               options={headerChoiceOptions(c, value).map(n => ({value: n, label: c.format(n)}))}/>
                );
            })}
        </Group>
    );
}

function groupDetail(g: HeaderGroup): string {
    return g.last_article === null
        ? "Read at the next run"
        : `Articles ${count(g.first_article ?? 0)}–${count(g.last_article)} · ${count(g.headers)} headers · read ${ago(g.last_run_at).toLowerCase()}`
        + (g.oldest_post ? ` · back to ${new Date(g.oldest_post * 1000).toLocaleDateString()}` : "");
}

function Groups({groups, ask}: { groups: HeaderGroup[]; ask: ReturnType<typeof useConfirm>["ask"] }) {
    const {addGroup, setGroup, removeGroup} = useHeaderIndexActions();
    const [adding, setAdding] = useState(false);
    const panel = useShown<string>();
    const g = groups.find(x => x.name === panel.shown) ?? null;
    return (
        <Group title="Newsgroups">
            {groups.map(x => (
                <ListRow key={x.name} title={x.name} subtitle={groupDetail(x)} icon="mdi:forum-outline"
                         status={x.last_error ? {label: "Failed", tone: "danger"} : !x.enabled ? {label: "Paused"}
                             : x.last_article === null ? {label: "Not read yet", tone: "warning"} : {label: "Reading", tone: "success"}}
                         onPress={() => panel.open(x.name)}/>
            ))}
            <Row label="Add a newsgroup" icon="mdi:plus" detail="Such as alt.binaries.example" onPress={() => !addGroup.isPending && setAdding(true)}/>
            {adding ? (
                <TextDialog title="Add a newsgroup" value="" placeholder="alt.binaries.example" doneLabel="Add" canBeEmpty={false} webPath="section" what="the newsgroup"
                            onClose={() => setAdding(false)} onDone={name => addGroup.mutate(name.trim())}/>
            ) : null}
            <DetailsPanel isOpen={!!g} onClose={panel.close} title={g?.name ?? ""}
                          facts={g ? [
                              {label: "Read", value: groupDetail(g)},
                              {label: "Headers", value: count(g.headers)},
                              ...g.last_error ? [{label: "Failed", value: g.last_error}] : [],
                          ] : []}
                          actions={g ? [
                              {label: g.enabled ? "Pause reading it" : "Read it again", icon: g.enabled ? "mdi:pause" : "mdi:play",
                                  onPress: () => setGroup.mutate({name: g.name, enabled: !g.enabled})},
                              {label: "Stop reading it", icon: "mdi:trash-can-outline", danger: true, detail: "Its releases stay", onPress: () => {
                                  panel.close();
                                  afterPanel(() => ask({title: `Stop reading ${g.name}?`, message: "Its releases stay.", confirmLabel: "Remove",
                                      onConfirm: () => removeGroup.mutate(g.name)}));
                              }},
                          ] : []}/>
        </Group>
    );
}

function Releases({ask}: { ask: ReturnType<typeof useConfirm>["ask"] }) {
    const can = useCan();
    const {grab, removeRelease} = useHeaderIndexActions();
    const [term, setTerm] = useState("");
    const q = useDebounced(term, 400);
    const [filter, setFilter] = useState("all");
    const [page, setPage] = useState(1);
    const panel = useShown<HeaderRelease>();
    const category = HEADER_FILTERS.find(f => f.key === filter)?.category ?? null;
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: [...HEADER_INDEX_KEY, "releases", q, category, page], queryFn: () => headerIndexApi.releases(q, category, page), placeholderData: keepPreviousData,
    });
    const pages = data ? Math.max(1, Math.ceil(data.total / HEADER_PAGE)) : 1;
    const r = panel.shown;
    return (
        <>
            <Group title={data ? `Releases · ${count(data.total)} found` : "Releases"}>
                <TextRow label="Search the names" icon="mdi:magnify" value={term} empty="Everything" webPath={false}
                         onChange={v => {
                             setTerm(v);
                             setPage(1);
                         }}/>
                <Segments label="Show" options={HEADER_FILTERS} value={filter} onChange={k => {
                    setFilter(k);
                    setPage(1);
                }}/>
                {isLoading ? <Loading/> : !data ? <Failed title="Couldn't read the releases" error={error} onRetry={() => void refetch()}/>
                    : !data.releases.length ? (
                        <ListRow title={q || category ? "Nothing matches" : "No releases yet"} subtitle={q || category ? undefined : "They appear once posts are complete."}
                                 icon="mdi:package-variant"/>
                    ) : data.releases.map(x => (
                        <ListRow key={x.id} title={x.name} icon="mdi:package-variant-closed"
                                 meta={[formatBytes(x.size), `${x.files} files`, `posted ${ago(x.posted).toLowerCase()}`, x.completion < 100 ? `${x.completion.toFixed(1)}% found` : null,
                                     x.grabs > 0 ? `grabbed ${x.grabs}×` : null]}
                                 status={{label: categoryName(x.category)}} onPress={() => panel.open(x)}/>
                    ))}
            </Group>
            <Pager page={page} pages={pages} onChange={setPage}/>
            <DetailsPanel isOpen={!!r} onClose={panel.close} title={r?.name ?? ""}
                          facts={r ? [
                              {label: "Category", value: categoryName(r.category)},
                              {label: "Size", value: `${formatBytes(r.size)} in ${r.files} files`},
                              {label: "Posted", value: `${ago(r.posted)} to ${r.group}`},
                              {label: "By", value: r.poster},
                              {label: "Found", value: `${r.completion.toFixed(1)}%`},
                              ...r.grabs ? [{label: "Grabbed", value: `${r.grabs}×`}] : [],
                          ] : []}
                          actions={r ? [
                              ...can("downloads.manage") ? [{label: "Download", icon: "mdi:download", detail: "With Playarr's downloader", onPress: () => {
                                  panel.close();
                                  afterPanel(() => ask({title: "Download this release?", message: `${r.name}\n\nIt goes to Playarr's downloader.`, confirmLabel: "Download",
                                      danger: false, onConfirm: () => grab.mutate(r.id)}));
                              }}] : [],
                              ...can("settings.manage") ? [{label: "Delete", icon: "mdi:trash-can-outline", danger: true, onPress: () => {
                                  panel.close();
                                  afterPanel(() => ask({title: "Delete this release?", message: r.name, confirmLabel: "Delete", onConfirm: () => removeRelease.mutate(r.id)}));
                              }}] : [],
                          ] : []}/>
        </>
    );
}

function runStatus(enabled: boolean, task?: PlayarrTask): string {
    if (!enabled) return "Off";
    if (task?.running_since) return "Reading the newsgroups now…";
    if (task?.last_error) return `Last run failed: ${task.last_error}`;
    const lastNote = task?.log.filter(l => l.level === "info").slice(-1)[0]?.message;
    return task?.last_finished ? `Last run ${ago(task.last_finished).toLowerCase()}${lastNote ? `: ${lastNote}` : ""}` : "Not run yet";
}

export default function HeaderIndex() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useQuery({queryKey: HEADER_INDEX_KEY, queryFn: headerIndexApi.overview, refetchInterval: 10_000});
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
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Couldn't read the header index" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const {settings, stats} = data;
    const running = !!task?.running_since;
    return (
        <SectionPage>
            {settings.enabled && data.problem ? <Notice tone="danger" icon="mdi:alert-circle-outline" text={data.problem}/> : null}
            <Group>
                <Row label="Read now" icon="mdi:refresh" chevron={false} detail={runStatus(settings.enabled, task)}
                     // Only what pressing it can't change disables it: a run starting would drop the focus on it
                     disabled={!settings.enabled || !!data.problem || !task}
                     onPress={() => task && !running && !run.isPending && run.mutate(task)}/>
            </Group>
            <Tiles>
                <Tile label="Newsgroups" value={count(data.groups.filter(g => g.enabled).length)} hint={`${count(data.groups.length)} on the list`}/>
                <Tile label="Headers read" value={count(data.groups.reduce((n, g) => n + g.headers, 0))}/>
                <Tile label="Posts being put together" value={count(stats.collections)} hint={`${count(stats.parts)} articles`}/>
                <Tile label="Releases" value={count(stats.releases)} hint={formatBytes(stats.release_bytes)}/>
            </Tiles>
            <Groups groups={data.groups} ask={confirm.ask}/>
            <Releases ask={confirm.ask}/>
            <Settings settings={settings} servers={data.servers}/>
            <Note>Settings are saved as they change.</Note>
            {confirm.dialog}
        </SectionPage>
    );
}
