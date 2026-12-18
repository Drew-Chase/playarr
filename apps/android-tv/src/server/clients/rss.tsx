// Settings › RSS rules on the TV, the phone's Rss
// (apps/mobile/src/settings/clients/Rss.tsx): how often the indexers' feeds
// are read, the rules (top to bottom, the first match decides) that download
// new releases by name, category and size, and what they matched. OK on a
// rule opens its details: edit, turn on or off, move, delete. Changes to the
// schedule and the rules are saved as they are made, as on the phone.
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {indexerApi, PRIORITIES, type RssConfig, rssApi, type RssHandled, type RssOverview, type RssRule, type UsenetPriority, usenetApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {
    ago, describeRssRule, errorText, formatBytes, NEWZNAB_CHOICES, newRssRule, RSS_INTERVALS, RSS_OUTCOMES, rssRuleComplete, useCan,
} from "@playarr/app-native";
import {
    ChoiceRow, DetailsPanel, Empty, Failed, Group, ListRow, Loading, MultiChoiceRow, Note, NumberRow, Row, SectionPage, TextRow, ToggleRow, useConfirm,
} from "../kit";
import {Editor} from "../services/ui";

function Preview({rule}: { rule: RssRule }) {
    const preview = useMutation({mutationFn: () => rssApi.preview(rule)});
    const {data, error} = preview;
    const failed = data?.indexers.filter(i => i.status !== "ok") ?? [];
    return (
        <Group title="Try it on the current feed" detail="Nothing is downloaded">
            <Row label={preview.isPending ? "Reading the feeds…" : data ? "Try again" : "Try it"} icon="mdi:play-circle-outline" chevron={false}
                 value={data ? `${data.matches.length} of the ${data.checked} newest match` : undefined}
                 onPress={() => !preview.isPending && preview.mutate()}/>
            {error ? <Note tone="danger">{errorText(error)}</Note> : null}
            {failed.map(i => <Note key={i.id} tone="warning">{`${i.name}: ${i.message ?? i.status}`}</Note>)}
            {data?.matches.slice(0, 50).map(m => <ListRow key={m.id} title={m.title} meta={[formatBytes(m.size)]}/>)}
        </Group>
    );
}

function RuleEditor({initial, isNew, saving, onClose, onSave}: {
    initial: RssRule; isNew: boolean; saving: boolean; onClose: () => void; onSave: (r: RssRule) => void;
}) {
    const [rule, setRule] = useState(initial);
    const {data: indexers = []} = useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
    const {data: categories = []} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000});
    const set = <K extends keyof RssRule>(k: K, v: RssRule[K]) => setRule(r => ({...r, [k]: v}));
    const feeds = indexers.filter(i => i.enabled && i.enable_rss);
    const complete = rssRuleComplete(rule);
    const catOptions = [{value: "*", label: "Default category"}, ...categories.filter(c => c.name !== "*").map(c => ({value: c.name, label: c.name}))];
    const prioOptions = [{value: "category", label: "The category's"}, ...PRIORITIES.map(p => ({value: p.key as string, label: p.label}))];
    return (
        <Editor title={isNew ? "New rule" : initial.name || "Rule"} onClose={onClose} dirty={isNew || JSON.stringify(rule) !== JSON.stringify(initial)}
                canSave={complete} saving={saving} onSave={() => onSave(rule)} problem={complete ? null : "Give it a name, and a name to match or a category"}>
            <Group title="Rule">
                <TextRow label="Name" value={rule.name} canBeEmpty={false} onChange={v => set("name", v)}/>
                <MultiChoiceRow label="Categories" none="Any" options={NEWZNAB_CHOICES} value={rule.categories}
                                onChange={c => set("categories", [...c].sort((a, b) => a - b))}/>
            </Group>
            <Group title="Name and size">
                <TextRow label="Name must match" detail="A regular expression. Upper and lower case are the same." raw empty="Anything"
                         placeholder="^The\.Show\.S\d+E\d+.*1080p" value={rule.must_match} webPath="section" what="the expression"
                         onChange={v => set("must_match", v)}/>
                <TextRow label="Name must not match" raw empty="Nothing" placeholder="x265|hevc|\bcam\b" value={rule.must_not_match} webPath="section"
                         what="the expression" onChange={v => set("must_not_match", v)}/>
                <NumberRow label="Smallest size" unit="MB" optional empty="Any" min={0} value={rule.min_size_mb}
                           onChange={v => set("min_size_mb", v == null ? null : Math.max(0, Math.round(v)))}/>
                <NumberRow label="Largest size" unit="MB" optional empty="Any" min={0} value={rule.max_size_mb}
                           onChange={v => set("max_size_mb", v == null ? null : Math.max(0, Math.round(v)))}/>
                {feeds.length > 1 ? (
                    <MultiChoiceRow label="Indexers" none="All of them" options={feeds.map(i => ({value: i.id, label: i.name}))} value={rule.indexers}
                                    onChange={ids => set("indexers", ids)}/>
                ) : null}
            </Group>
            <Group title="Download">
                <ChoiceRow label="Download as" value={rule.category || "*"} options={catOptions} onChange={v => set("category", v === "*" ? "" : v)}/>
                <ChoiceRow label="Priority" value={(rule.priority ?? "category") as string} options={prioOptions}
                           onChange={v => set("priority", v === "category" ? null : v as UsenetPriority)}/>
                <ToggleRow label="Only the first release of each episode or movie" value={rule.once} onChange={v => set("once", v)}/>
                <ToggleRow label="Add downloads paused" value={rule.paused} onChange={v => set("paused", v)}/>
            </Group>
            <Note>Downloads what appears from now on. What is in the feed already is listed as skipped.</Note>
            <Preview rule={rule}/>
        </Editor>
    );
}

const TONE = {success: "success", danger: "danger", default: "default"} as const;

function History() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    // The server also wants downloads.manage to grab one (src-actix/indexers/rss.rs, grab_handled).
    const canGrab = useCan()("downloads.manage");
    const {data, isLoading, error} = useQuery({queryKey: ["indexers", "rss", "history"], queryFn: rssApi.history, refetchInterval: 60_000});
    const grab = useMutation({
        mutationFn: (r: RssHandled) => rssApi.grab(r.id),
        onSuccess: () => toast.success("Added to the downloader"),
        onError: e => toast.error(errorText(e)),
        onSettled: () => void qc.invalidateQueries({queryKey: ["indexers", "rss"]}),
    });
    return (
        <Group title="Matched releases" detail={canGrab ? "OK on one that wasn't downloaded downloads it anyway" : undefined}>
            {isLoading ? <Loading/> : error ? <Note tone="warning">{`Can't read what matched. ${errorText(error)}`}</Note> : !data?.length
                ? <Note>Nothing has matched a rule yet.</Note> : data.slice(0, 100).map(r => {
                    const o = RSS_OUTCOMES[r.outcome];
                    const can = canGrab && r.outcome !== "grabbed";
                    return (
                        <ListRow key={r.id} title={r.title} subtitle={r.message ?? undefined} status={{label: o.label, tone: TONE[o.color]}}
                                 meta={[r.rule_name, r.indexer, formatBytes(r.size), ago(r.at)]}
                                 onPress={can ? () => confirm.ask({
                                     title: "Download it anyway?", message: r.title, confirmLabel: "Download", danger: false,
                                     onConfirm: () => grab.mutate(r),
                                 }) : undefined}/>
                    );
                })}
            {confirm.dialog}
        </Group>
    );
}

export default function Rss() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["indexers", "rss"], queryFn: rssApi.get, refetchInterval: q => (q.state.data?.last_run.running ? 2000 : 60_000),
    });
    const {data: indexers} = useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
    const [editing, setEditing] = useState<{ r: RssRule; isNew: boolean } | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const onError = (e: Error) => toast.error(e.message);
    const save = useMutation({
        mutationFn: (next: RssConfig) => rssApi.save(next),
        onSuccess: next => {
            qc.setQueryData<RssOverview>(["indexers", "rss"], next);
            setEditing(null);
        },
        onError,
    });
    const run = useMutation({mutationFn: rssApi.run, onSuccess: next => qc.setQueryData(["indexers", "rss"], next), onError});

    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Can't read the RSS rules" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const {last_run: last, ...config} = data;
    const change = (part: Partial<RssConfig>) => !save.isPending && save.mutate({...config, ...part});
    const {rules} = config;
    const put = (rule: RssRule) => change({rules: rules.some(r => r.id === rule.id) ? rules.map(r => (r.id === rule.id ? rule : r)) : [...rules, rule]});
    const move = (from: number, to: number) => {
        if (to < 0 || to >= rules.length) return;
        const next = [...rules];
        next.splice(to, 0, ...next.splice(from, 1));
        change({rules: next});
    };
    const status = last.running ? "Reading the feeds…"
        : !last.at ? (config.enabled ? "Not run yet" : "Turned off")
            : `Last run ${ago(last.at)}: ${last.checked} releases read, ${last.grabbed} downloaded`;
    const failed = last.indexers.filter(i => i.status !== "ok");
    const noFeeds = indexers && !indexers.some(i => i.enabled && i.enable_rss);
    const at = rules.findIndex(r => r.id === open);
    const rule = at >= 0 ? rules[at] : undefined;
    const later = (fn: () => void) => {
        setOpen(null);
        setTimeout(fn, 200);
    };

    return (
        <SectionPage>
            <Group title="Schedule" detail={status}>
                <ToggleRow label="Read the indexers' feeds" detail="Counts as one request per indexer and set of categories each time."
                           value={config.enabled} onChange={v => change({enabled: v})}/>
                <ChoiceRow label="How often" value={String(config.interval_minutes)} options={RSS_INTERVALS.map(o => ({value: o.value, label: o.label}))}
                           onChange={v => change({interval_minutes: Number(v)})}/>
                <Row label={run.isPending || last.running ? "Reading the feeds…" : "Run now"} icon="mdi:rss" chevron={false}
                     detail={rules.some(r => r.enabled) ? undefined : "Turn on a rule first"}
                     onPress={() => rules.some(r => r.enabled) && !run.isPending && !last.running && run.mutate()}/>
            </Group>
            {noFeeds ? <Note tone="warning">No indexer has RSS on. Turn it on under Settings › Indexers.</Note> : null}
            {failed.map(i => <Note key={i.id} tone="warning">{`${i.name}: ${i.message ?? i.status}`}</Note>)}

            <Group title="Rules" detail="From top to bottom: the first rule that matches a release decides what happens to it.">
                <Row label="Add a rule" icon="mdi:plus" onPress={() => setEditing({r: newRssRule(), isNew: true})}/>
                {rules.length ? rules.map((r, i) => (
                    <ListRow key={r.id} title={`${i + 1}. ${r.name}`} subtitle={describeRssRule(r)} icon="mdi:filter-outline"
                             iconColor={r.enabled ? colors.primary.DEFAULT : colors.default[400]} status={!r.enabled ? {label: "Off"} : undefined}
                             onPress={() => setOpen(r.id)}/>
                )) : <Empty icon="mdi:rss-off" title="No rules yet" text="Add one to download new releases by name, category and size."/>}
            </Group>

            <History/>

            <DetailsPanel isOpen={!!rule} onClose={() => setOpen(null)} title={rule?.name ?? ""}
                          facts={rule ? [{label: "Matches", value: describeRssRule(rule)}, {label: "Place", value: `${at + 1} of ${rules.length}`}] : []}
                          actions={rule ? [
                              {label: "Edit", icon: "mdi:pencil-outline", onPress: () => later(() => setEditing({r: rule, isNew: false}))},
                              {label: "Use this rule", icon: rule.enabled ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline",
                                  detail: rule.enabled ? "On: OK turns it off" : "Off: OK turns it on", onPress: () => put({...rule, enabled: !rule.enabled})},
                              {label: "Move up", icon: "mdi:arrow-up", detail: at === 0 ? "Already first" : undefined, onPress: () => move(at, at - 1)},
                              {label: "Move down", icon: "mdi:arrow-down", detail: at === rules.length - 1 ? "Already last" : undefined, onPress: () => move(at, at + 1)},
                              {label: "Delete", icon: "mdi:trash-can-outline", danger: true, onPress: () => later(() => confirm.ask({
                                  title: `Delete ${rule.name}?`, message: "What it matched before stays in the list of matched releases.", confirmLabel: "Delete",
                                  onConfirm: () => change({rules: rules.filter(x => x.id !== rule.id)}),
                              }))},
                          ] : []}/>
            {editing ? (
                <RuleEditor key={editing.r.id} initial={editing.r} isNew={editing.isNew} saving={save.isPending} onClose={() => setEditing(null)} onSave={put}/>
            ) : null}
            {confirm.dialog}
        </SectionPage>
    );
}
