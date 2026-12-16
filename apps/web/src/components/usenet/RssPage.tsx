import {Button, Checkbox, CheckboxGroup, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {useState} from "react";
import {toast} from "sonner";
import {useIndexers, useRss, useRssHistory, useUsenetCategories} from "../../hooks/useUsenet.ts";
import {NEWZNAB_CATEGORIES, PRIORITIES, type RssConfig, type RssHandled, type RssRule, rssApi, type UsenetPriority} from "../../lib/usenet.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {Loading, Problem, SettingControl, SettingsCard, SettingsList} from "../settings/SettingsKit.tsx";

const newRule = (): RssRule => ({
    id: crypto.randomUUID(), name: "", enabled: true, indexers: [], categories: [], must_match: "", must_not_match: "",
    min_size_mb: null, max_size_mb: null, once: true, category: "", priority: null, paused: false,
});

const ago = (unix: number) => `${formatDistanceToNowStrict(new Date(unix * 1000))} ago`;
const optional = (v: string) => (v.trim() === "" ? null : Math.max(0, parseInt(v, 10) || 0));

/** "TV, Movies · matches “…” · 1–4 GB", to tell rules apart at a glance. */
function describe(rule: RssRule): string {
    const size = (mb: number) => formatFileSize(mb * 1024 * 1024);
    return [
        rule.categories.map(c => NEWZNAB_CATEGORIES[c] ?? c).join(", ") || "Any category",
        rule.must_match && `matches ${rule.must_match}`,
        rule.must_not_match && `not ${rule.must_not_match}`,
        rule.min_size_mb != null && rule.max_size_mb != null ? `${size(rule.min_size_mb)} to ${size(rule.max_size_mb)}`
            : rule.min_size_mb != null ? `from ${size(rule.min_size_mb)}` : rule.max_size_mb != null && `up to ${size(rule.max_size_mb)}`,
    ].filter(Boolean).join(" · ");
}

function Preview({rule}: { rule: RssRule }) {
    const preview = useMutation({mutationFn: () => rssApi.preview(rule)});
    const {data, error} = preview;
    const failed = data?.indexers.filter(i => i.status !== "ok") ?? [];
    return (
        <div className="rounded-lg border border-white/5 bg-white/[0.02] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <p className="text-sm font-medium">Try it on the current feed</p>
                    <p className="text-xs text-default-500">{data ? `${data.matches.length} of the ${data.checked} newest releases match` : "Nothing is downloaded."}</p>
                </div>
                <Button size="sm" variant="flat" isLoading={preview.isPending} onPress={() => preview.mutate()}>{data ? "Try again" : "Try"}</Button>
            </div>
            {error && <Problem text={(error as Error).message}/>}
            {failed.map(i => <Problem key={i.id} text={`${i.name}: ${i.message ?? i.status}`}/>)}
            {!!data?.matches.length && (
                <ul className="mt-3 max-h-56 overflow-y-auto divide-y divide-white/[0.06]">
                    {data.matches.map(m => (
                        <li key={m.id} className="flex items-baseline gap-3 py-1.5 text-xs">
                            <span className="flex-1 min-w-0 break-all">{m.title}</span>
                            <span className="text-default-500 tabular-nums shrink-0">{formatFileSize(m.size)}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function RuleModal({initial, saving, onClose, onSave}: { initial: RssRule; saving: boolean; onClose: () => void; onSave: (r: RssRule) => void }) {
    const [rule, setRule] = useState(initial);
    const {data: indexers = []} = useIndexers();
    const {data: categories = []} = useUsenetCategories();
    const set = <K extends keyof RssRule>(k: K, v: RssRule[K]) => setRule(r => ({...r, [k]: v}));
    const feeds = indexers.filter(i => i.enabled && i.enable_rss);
    const complete = rule.name.trim() !== "" && (rule.must_match.trim() !== "" || rule.categories.length > 0);
    return (
        <Modal isOpen onClose={onClose} size="3xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>{initial.name || "New rule"}</ModalHeader>
                <ModalBody className="gap-5">
                    <Input label="Name" size="sm" value={rule.name} onValueChange={v => set("name", v)} isRequired autoFocus/>
                    <CheckboxGroup label="Categories" orientation="horizontal" size="sm" value={rule.categories.map(String)}
                                   onValueChange={v => set("categories", v.map(Number).sort((a, b) => a - b))}>
                        {Object.entries(NEWZNAB_CATEGORIES).map(([id, name]) => <Checkbox key={id} value={id}>{name}</Checkbox>)}
                    </CheckboxGroup>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Input className="sm:col-span-2" classNames={{input: "font-mono"}} label="Name must match" size="sm" value={rule.must_match}
                               onValueChange={v => set("must_match", v)} placeholder="^The\.Show\.S\d+E\d+.*1080p"
                               description="A regular expression. Upper and lower case are the same."/>
                        <Input className="sm:col-span-2" classNames={{input: "font-mono"}} label="Name must not match" size="sm" value={rule.must_not_match}
                               onValueChange={v => set("must_not_match", v)} placeholder="x265|hevc|\bcam\b"/>
                        <Input label="Smallest size" size="sm" type="number" min={0} value={rule.min_size_mb == null ? "" : String(rule.min_size_mb)}
                               onValueChange={v => set("min_size_mb", optional(v))} placeholder="Any" endContent={<span className="text-xs text-default-400">MB</span>}/>
                        <Input label="Largest size" size="sm" type="number" min={0} value={rule.max_size_mb == null ? "" : String(rule.max_size_mb)}
                               onValueChange={v => set("max_size_mb", optional(v))} placeholder="Any" endContent={<span className="text-xs text-default-400">MB</span>}/>
                    </div>
                    {feeds.length > 1 && (
                        <Select label="Indexers" size="sm" selectionMode="multiple" placeholder="All of them" selectedKeys={rule.indexers}
                                onSelectionChange={keys => set("indexers", Array.from(keys).map(String))}>
                            {feeds.map(i => <SelectItem key={i.id}>{i.name}</SelectItem>)}
                        </Select>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Select label="Download as" size="sm" selectedKeys={[rule.category || "*"]} disallowEmptySelection
                                onSelectionChange={k => set("category", String(Array.from(k)[0] ?? "*").replace(/^\*$/, ""))}>
                            {[{name: "*"}, ...categories.filter(c => c.name !== "*")].map(c => <SelectItem key={c.name}>{c.name === "*" ? "Default category" : c.name}</SelectItem>)}
                        </Select>
                        <Select label="Priority" size="sm" selectedKeys={[rule.priority ?? "category"]} disallowEmptySelection
                                onSelectionChange={k => {
                                    const v = String(Array.from(k)[0]);
                                    set("priority", v === "category" ? null : v as UsenetPriority);
                                }}>
                            {[{key: "category", label: "The category's"}, ...PRIORITIES].map(p => <SelectItem key={p.key}>{p.label}</SelectItem>)}
                        </Select>
                    </div>
                    <div className="flex flex-col gap-2">
                        <Switch size="sm" isSelected={rule.once} onValueChange={v => set("once", v)}>Only the first release of each episode or movie</Switch>
                        <Switch size="sm" isSelected={rule.paused} onValueChange={v => set("paused", v)}>Add downloads paused</Switch>
                    </div>
                    <Preview rule={rule}/>
                </ModalBody>
                <ModalFooter>
                    <p className="mr-auto self-center text-xs text-default-500 max-w-sm">Downloads what appears from now on. What is in the feed already is listed as skipped.</p>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!complete} isLoading={saving} onPress={() => onSave(rule)}>Save</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

const OUTCOMES: Record<RssHandled["outcome"], { label: string; color: "success" | "danger" | "default" }> = {
    grabbed: {label: "Downloaded", color: "success"},
    failed: {label: "Failed", color: "danger"},
    duplicate: {label: "Duplicate", color: "default"},
    skipped: {label: "Skipped", color: "default"},
};

function History() {
    const queryClient = useQueryClient();
    const {data, isLoading, isError, error} = useRssHistory();
    const grab = useMutation({
        mutationFn: (r: RssHandled) => rssApi.grab(r.id),
        onSuccess: (_d, r) => toast.success("Added to the downloader", {description: r.title}),
        onError: (e: Error) => toast.error(e.message),
        onSettled: () => void queryClient.invalidateQueries({queryKey: ["indexers", "rss"]}),
    });
    if (isLoading) return <Loading/>;
    if (isError) return <Problem text={(error as Error).message}/>;
    if (!data?.length) return <p className="text-sm text-default-500">Nothing has matched a rule yet.</p>;
    return (
        <ul className="divide-y divide-white/[0.06] max-h-[32rem] overflow-y-auto">
            {data.map(r => {
                const o = OUTCOMES[r.outcome];
                return (
                    <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                        <div className="flex-1 min-w-[14rem]">
                            <p className="text-sm break-all">{r.title}</p>
                            <p className="text-xs text-default-500">
                                {r.rule_name} · {r.indexer} · {formatFileSize(r.size)} · {ago(r.at)}
                                {r.message && <span className={r.outcome === "failed" ? "text-danger" : undefined}> · {r.message}</span>}
                            </p>
                        </div>
                        <Chip size="sm" variant="flat" color={o.color}>{o.label}</Chip>
                        {r.outcome !== "grabbed" && (
                            <Tooltip content="Download it anyway">
                                <Button isIconOnly size="sm" variant="light" aria-label={`Download ${r.title}`}
                                        isLoading={grab.isPending && grab.variables?.id === r.id} onPress={() => grab.mutate(r)}>
                                    <Icon icon="mdi:download-outline" width="18"/>
                                </Button>
                            </Tooltip>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

/** Rules that download new releases from the indexers' feeds. */
export default function RssPage() {
    const queryClient = useQueryClient();
    const {data, isLoading, isError, error} = useRss();
    const {data: indexers} = useIndexers();
    const [editing, setEditing] = useState<RssRule | null>(null);
    const onError = (e: Error) => void toast.error(e.message);
    const save = useMutation({
        mutationFn: (next: RssConfig) => rssApi.save(next),
        onSuccess: next => {
            queryClient.setQueryData(["indexers", "rss"], next);
            setEditing(null);
        },
        onError,
    });
    const run = useMutation({mutationFn: rssApi.run, onSuccess: next => queryClient.setQueryData(["indexers", "rss"], next), onError});

    if (isLoading) return <Loading/>;
    if (isError || !data) return <Problem text={`Couldn't read the RSS rules: ${(error as Error | null)?.message ?? ""}`}/>;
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
        <div className="max-w-5xl flex flex-col gap-6">
            <SettingsCard id="schedule" title="Schedule" description={status}
                          actions={<Button size="sm" variant="flat" isLoading={run.isPending || last.running} isDisabled={!rules.some(r => r.enabled)}
                                           onPress={() => run.mutate()}>Run now</Button>}>
                {noFeeds && <Problem text="No indexer has RSS on. Turn it on under Settings, Indexers."/>}
                {failed.map(i => <Problem key={i.id} text={`${i.name}: ${i.message ?? i.status}`}/>)}
                <SettingsList>
                    <SettingControl field={{key: "enabled", label: "Read the indexers' feeds", kind: "bool", help: "Counts as one request per indexer and set of categories each time."}}
                                    value={config.enabled} onChange={v => change({enabled: !!v})}/>
                    <SettingControl field={{key: "interval", label: "How often", kind: "select", options: [[15, "Every 15 minutes"], [30, "Every 30 minutes"], [60, "Every hour"], [180, "Every 3 hours"], [720, "Twice a day"]]
                        .map(([value, label]) => ({value: String(value), label: String(label)}))}}
                                    value={config.interval_minutes} onChange={v => change({interval_minutes: Number(v)})}/>
                </SettingsList>
            </SettingsCard>

            <SettingsCard id="rules" title="Rules" description="From top to bottom: the first rule that matches a release decides what happens to it."
                          actions={<Button size="sm" color="primary" startContent={<Icon icon="mdi:plus" width="16"/>} onPress={() => setEditing(newRule())}>Add rule</Button>}>
                {!rules.length ? <p className="text-sm text-default-500">No rules yet. Add one to download new releases by name, category and size.</p> : (
                    <div className="flex flex-col divide-y divide-white/[0.06]">
                        {rules.map((r, i) => (
                            <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                                <Switch size="sm" aria-label={`Use ${r.name}`} isSelected={r.enabled} isDisabled={save.isPending} onValueChange={v => put({...r, enabled: v})}/>
                                <div className={`flex-1 min-w-[12rem] ${r.enabled ? "" : "opacity-50"}`}>
                                    <p className="text-sm font-medium">{r.name}</p>
                                    <p className="text-xs text-default-500 break-all">{describe(r)}</p>
                                </div>
                                <div className="flex">
                                    <Button isIconOnly size="sm" variant="light" aria-label={`Move ${r.name} up`} isDisabled={i === 0 || save.isPending} onPress={() => move(i, i - 1)}>
                                        <Icon icon="mdi:arrow-up" width="18"/>
                                    </Button>
                                    <Button isIconOnly size="sm" variant="light" aria-label={`Move ${r.name} down`} isDisabled={i === rules.length - 1 || save.isPending} onPress={() => move(i, i + 1)}>
                                        <Icon icon="mdi:arrow-down" width="18"/>
                                    </Button>
                                    <Button isIconOnly size="sm" variant="light" aria-label={`Edit ${r.name}`} onPress={() => setEditing(r)}>
                                        <Icon icon="mdi:pencil-outline" width="18"/>
                                    </Button>
                                    <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${r.name}`}
                                            onPress={() => {
                                                change({rules: rules.filter(x => x.id !== r.id)});
                                                toast(`Deleted ${r.name}`, {action: {label: "Undo", onClick: () => change({rules})}});
                                            }}>
                                        <Icon icon="mdi:trash-can-outline" width="18"/>
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </SettingsCard>

            <SettingsCard id="history" title="Matched releases" description="What the rules did, newest first."><History/></SettingsCard>
            {editing && <RuleModal initial={editing} saving={save.isPending} onClose={() => setEditing(null)} onSave={put}/>}
        </div>
    );
}
