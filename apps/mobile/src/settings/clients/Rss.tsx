// Settings → RSS rules on the phone, as on the web: how often the indexers'
// feeds are read, the rules (top to bottom, the first match decides) that
// download new releases by name, category and size, and what they matched.
import {useState} from "react";
import {Pressable, Switch, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    indexerApi, NEWZNAB_CATEGORIES, PRIORITIES, type RssConfig, rssApi, type RssHandled, type RssOverview, type RssRule, type UsenetPriority, usenetApi,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Input, toast} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Empty} from "../../Page";
import {useCan} from "../../session";
import {ago} from "../../server/ui";
import {
    Choice, confirmRemove, Divided, Editor, errorText, Fields, Line, Loading, Note, NumberInput, type Option, Pills, Problem, randomId, Screen, Section,
    Toggle,
} from "./kit";

const newRule = (): RssRule => ({
    id: randomId(), name: "", enabled: true, indexers: [], categories: [], must_match: "", must_not_match: "",
    min_size_mb: null, max_size_mb: null, once: true, category: "", priority: null, paused: false,
});

const INTERVALS: Option<string>[] = [[15, "Every 15 minutes"], [30, "Every 30 minutes"], [60, "Every hour"], [180, "Every 3 hours"], [720, "Twice a day"]]
    .map(([value, label]) => ({value: String(value), label: String(label)}));
const CATEGORY_CHOICES = Object.entries(NEWZNAB_CATEGORIES).map(([id, name]) => ({value: Number(id), label: name}));

const mb = (n: number) => formatBytes(n * 1024 * 1024);

/** "TV, Movies · matches … · 1 GB to 4 GB", to tell rules apart at a glance. */
function describe(rule: RssRule): string {
    return [
        rule.categories.map(c => NEWZNAB_CATEGORIES[c] ?? c).join(", ") || "Any category",
        rule.must_match && `matches ${rule.must_match}`,
        rule.must_not_match && `not ${rule.must_not_match}`,
        rule.min_size_mb != null && rule.max_size_mb != null ? `${mb(rule.min_size_mb)} to ${mb(rule.max_size_mb)}`
            : rule.min_size_mb != null ? `from ${mb(rule.min_size_mb)}` : rule.max_size_mb != null && `up to ${mb(rule.max_size_mb)}`,
    ].filter(Boolean).join(" · ");
}

function Preview({rule}: { rule: RssRule }) {
    const preview = useMutation({mutationFn: () => rssApi.preview(rule)});
    const {data, error} = preview;
    const failed = data?.indexers.filter(i => i.status !== "ok") ?? [];
    return (
        <>
            <Section title="Try it on the current feed" right={
                <Button size="sm" variant="light" color="primary" isLoading={preview.isPending} onPress={() => preview.mutate()}>{data ? "Try again" : "Try"}</Button>}>
                <Line title={data ? `${data.matches.length} of the ${data.checked} newest releases match` : "Nothing is downloaded"}/>
                {data?.matches.length ? (
                    <View className="border-t border-divider">
                        <Divided>{data.matches.slice(0, 50).map(m => (
                            <View key={m.id} className="flex-row gap-3 px-4 py-2">
                                <Text className="flex-1 text-foreground text-xs">{m.title}</Text>
                                <Text className="text-default-500 text-xs">{formatBytes(m.size)}</Text>
                            </View>
                        ))}</Divided>
                    </View>
                ) : null}
            </Section>
            {error ? <Problem text={errorText(error)}/> : null}
            {failed.map(i => <Problem key={i.id} text={`${i.name}: ${i.message ?? i.status}`}/>)}
        </>
    );
}

function RuleEditor({initial, saving, onClose, onSave}: { initial: RssRule; saving: boolean; onClose: () => void; onSave: (r: RssRule) => void }) {
    const [rule, setRule] = useState(initial);
    const {data: indexers = []} = useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
    const {data: categories = []} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000});
    const set = <K extends keyof RssRule>(k: K, v: RssRule[K]) => setRule(r => ({...r, [k]: v}));
    const feeds = indexers.filter(i => i.enabled && i.enable_rss);
    const complete = rule.name.trim() !== "" && (rule.must_match.trim() !== "" || rule.categories.length > 0);
    const catOptions: Option<string>[] = [{value: "*", label: "Default category"},
        ...categories.filter(c => c.name !== "*").map(c => ({value: c.name, label: c.name}))];
    const prioOptions: Option<string>[] = [{value: "category", label: "The category's"}, ...PRIORITIES.map(p => ({value: p.key, label: p.label}))];
    return (
        <Editor open title={initial.name || "New rule"} onClose={onClose} saveLabel="Save" canSave={complete} saving={saving} onSave={() => onSave(rule)}>
            <Section title="Rule">
                <Fields>
                    <Input label="Name" value={rule.name} onChangeText={v => set("name", v)}/>
                </Fields>
            </Section>
            <Section title="Categories">
                <Fields>
                    <Pills options={CATEGORY_CHOICES} chosen={c => rule.categories.includes(c)}
                           onToggle={c => set("categories", (rule.categories.includes(c) ? rule.categories.filter(x => x !== c) : [...rule.categories, c]).sort((a, b) => a - b))}/>
                </Fields>
            </Section>
            <Section title="Name and size">
                <Fields>
                    <Input label="Name must match" value={rule.must_match} onChangeText={v => set("must_match", v)} placeholder="^The\.Show\.S\d+E\d+.*1080p"
                           description="A regular expression. Upper and lower case are the same." autoCapitalize="none" autoCorrect={false}/>
                    <Input label="Name must not match" value={rule.must_not_match} onChangeText={v => set("must_not_match", v)} placeholder="x265|hevc|\bcam\b"
                           autoCapitalize="none" autoCorrect={false}/>
                    <NumberInput label="Smallest size" unit="MB" placeholder="Any" optional value={rule.min_size_mb}
                                 onChange={v => set("min_size_mb", v == null ? null : Math.max(0, Math.round(v)))}/>
                    <NumberInput label="Largest size" unit="MB" placeholder="Any" optional value={rule.max_size_mb}
                                 onChange={v => set("max_size_mb", v == null ? null : Math.max(0, Math.round(v)))}/>
                </Fields>
            </Section>
            {feeds.length > 1 ? (
                <Section title="Indexers">
                    <Fields>
                        <Pills options={feeds.map(i => ({value: i.id, label: i.name}))} chosen={id => rule.indexers.includes(id)}
                               onToggle={id => set("indexers", rule.indexers.includes(id) ? rule.indexers.filter(x => x !== id) : [...rule.indexers, id])}/>
                        <Text className="text-default-500 text-xs">{rule.indexers.length ? "Only these" : "None picked: all of them"}</Text>
                    </Fields>
                </Section>
            ) : null}
            <Section title="Download">
                <Divided>{[
                    <Choice key="cat" title="Download as" value={rule.category || "*"} options={catOptions} onChange={v => set("category", v === "*" ? "" : v)}/>,
                    <Choice key="prio" title="Priority" value={rule.priority ?? "category"} options={prioOptions}
                            onChange={v => set("priority", v === "category" ? null : v as UsenetPriority)}/>,
                    <Toggle key="once" title="Only the first release of each episode or movie" value={rule.once} onChange={v => set("once", v)}/>,
                    <Toggle key="paused" title="Add downloads paused" value={rule.paused} onChange={v => set("paused", v)}/>,
                ]}</Divided>
            </Section>
            <Note>Downloads what appears from now on. What is in the feed already is listed as skipped.</Note>
            <Preview rule={rule}/>
        </Editor>
    );
}

const OUTCOMES: Record<RssHandled["outcome"], { label: string; color: "success" | "danger" | "default" }> = {
    grabbed: {label: "Downloaded", color: "success"},
    failed: {label: "Failed", color: "danger"},
    duplicate: {label: "Duplicate", color: "default"},
    skipped: {label: "Skipped", color: "default"},
};

function History() {
    const qc = useQueryClient();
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
        <Section title="Matched releases">
            {isLoading ? <Loading/> : error ? <Line title="Can't read what matched" detail={errorText(error)}/> : !data?.length
                ? <Line title="Nothing has matched a rule yet"/> : (
                    <Divided>{data.slice(0, 100).map(r => {
                        const o = OUTCOMES[r.outcome];
                        return (
                            <Line key={r.id} title={r.title} detail={[r.rule_name, r.indexer, formatBytes(r.size), ago(r.at)].join(" · ")}
                                  right={canGrab && r.outcome !== "grabbed" ? (
                                      <Button size="sm" variant="light" pill icon="mdi:download-outline" accessibilityLabel={`Download ${r.title}`}
                                              isLoading={grab.isPending && grab.variables?.id === r.id}
                                              onPress={() => confirmRemove("Download it anyway?", r.title, () => grab.mutate(r), "Download")}/>
                                  ) : undefined}>
                                <View className="flex-row flex-wrap items-center gap-2">
                                    <Chip color={o.color}>{o.label}</Chip>
                                    {r.message ? <Text className={`flex-1 text-xs ${r.outcome === "failed" ? "text-danger" : "text-default-500"}`}>{r.message}</Text> : null}
                                </View>
                            </Line>
                        );
                    })}</Divided>
                )}
        </Section>
    );
}

export default function Rss() {
    const qc = useQueryClient();
    const {data, isLoading, error, refetch, isRefetching} = useQuery({
        queryKey: ["indexers", "rss"], queryFn: rssApi.get, refetchInterval: q => (q.state.data?.last_run.running ? 2000 : 60_000),
    });
    const {data: indexers} = useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
    const [editing, setEditing] = useState<RssRule | null>(null);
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

    if (isLoading) return <Loading/>;
    if (!data) return <Empty title="Can't read the RSS rules" text={error ? errorText(error) : undefined}/>;
    const {last_run: last, ...config} = data;
    const change = (part: Partial<RssConfig>) => save.mutate({...config, ...part});
    const {rules} = config;
    const put = (rule: RssRule) => change({rules: rules.some(r => r.id === rule.id) ? rules.map(r => (r.id === rule.id ? rule : r)) : [...rules, rule]});
    const move = (from: number, to: number) => {
        const next = [...rules];
        next.splice(to, 0, ...next.splice(from, 1));
        change({rules: next});
    };
    const status = last.running ? "Reading the feeds…"
        : !last.at ? (config.enabled ? "Not run yet" : "Turned off")
            : `Last run ${ago(last.at)}: ${last.checked} releases read, ${last.grabbed} downloaded`;
    const failed = last.indexers.filter(i => i.status !== "ok");
    const noFeeds = indexers && !indexers.some(i => i.enabled && i.enable_rss);

    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <Section title="Schedule" right={<Button size="sm" variant="light" color="primary" isLoading={run.isPending || last.running}
                                                      isDisabled={!rules.some(r => r.enabled)} onPress={() => run.mutate()}>Run now</Button>}>
                <Divided>{[
                    <Line key="status" title={status}/>,
                    <Toggle key="on" title="Read the indexers' feeds" detail="Counts as one request per indexer and set of categories each time."
                            value={config.enabled} disabled={save.isPending} onChange={v => change({enabled: v})}/>,
                    <Choice key="every" title="How often" value={String(config.interval_minutes)} options={INTERVALS}
                            onChange={v => change({interval_minutes: Number(v)})}/>,
                ]}</Divided>
            </Section>
            {noFeeds ? <Problem text="No indexer has RSS on. Turn it on under Settings, Indexers."/> : null}
            {failed.map(i => <Problem key={i.id} text={`${i.name}: ${i.message ?? i.status}`}/>)}

            <Section title="Rules" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => setEditing(newRule())}>Add</Button>}>
                {rules.length ? (
                    <Divided>{rules.map((r, i) => (
                        <Pressable key={r.id} onPress={() => setEditing(r)} accessibilityRole="button" accessibilityLabel={`Edit ${r.name}`}
                                   android_ripple={{color: colors.default[200]}}>
                            <View className={r.enabled ? "" : "opacity-50"}>
                                <Line title={r.name} detail={describe(r)}
                                      right={<Switch value={r.enabled} disabled={save.isPending} onValueChange={v => put({...r, enabled: v})}
                                                     accessibilityLabel={`Use ${r.name}`} trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}}
                                                     thumbColor={colors.foreground}/>}>
                                    <View className="flex-row items-center justify-end gap-1">
                                        <Button size="sm" variant="light" pill icon="mdi:arrow-up" accessibilityLabel={`Move ${r.name} up`}
                                                isDisabled={i === 0 || save.isPending} onPress={() => move(i, i - 1)}/>
                                        <Button size="sm" variant="light" pill icon="mdi:arrow-down" accessibilityLabel={`Move ${r.name} down`}
                                                isDisabled={i === rules.length - 1 || save.isPending} onPress={() => move(i, i + 1)}/>
                                        <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${r.name}`}
                                                onPress={() => confirmRemove(`Delete ${r.name}?`, "What it matched before stays in the list below.",
                                                    () => change({rules: rules.filter(x => x.id !== r.id)}))}/>
                                    </View>
                                </Line>
                            </View>
                        </Pressable>
                    ))}</Divided>
                ) : <Line title="No rules yet" detail="Add one to download new releases by name, category and size."/>}
            </Section>
            <Note>From top to bottom: the first rule that matches a release decides what happens to it.</Note>

            <History/>
            {editing ? <RuleEditor key={editing.id} initial={editing} saving={save.isPending} onClose={() => setEditing(null)} onSave={put}/> : null}
        </Screen>
    );
}
