// Settings → Indexers on the phone, as on the web: the Newznab indexers
// Playarr searches, their limits and health, and Playarr offered to Sonarr,
// Radarr and other apps as one indexer. API keys stay on the server: saved
// ones show as saved, and only what is typed replaces them.
import {useState} from "react";
import {Pressable, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type Indexer, type IndexerApp, type IndexerCaps, indexerApi, type IndexerSummary, NEWZNAB_CATEGORIES} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Input, toast} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {useSession} from "@playarr/app-native";
import {ago} from "../../server/ui";
import {
    ApiKey, confirmRemove, Divided, Editor, errorText, Fact, Fields, Line, Loading, Note, NumberInput, Pills, randomId, SaveBar, Screen,
    SecretInput, Section, Toggle,
} from "./kit";

const newIndexer = (): Indexer => ({
    id: randomId(), name: "", url: "", api_path: "/api", api_key: "", categories: [], priority: 25, enabled: true,
    enable_rss: true, enable_interactive: true, enable_automatic: true, api_limit: null, grab_limit: null, timeout_secs: 30,
});

const clamp = (v: number | null, min: number, max: number, fallback: number) => (v == null || !v ? fallback : Math.max(min, Math.min(max, Math.round(v))));

function IndexerEditor({indexer, onClose, onDone}: { indexer: Indexer; onClose: () => void; onDone: (i: Indexer) => void }) {
    const [ix, setIx] = useState(indexer);
    const [caps, setCaps] = useState<IndexerCaps | null>(null);
    const set = <K extends keyof Indexer>(k: K, v: Indexer[K]) => setIx(x => ({...x, [k]: v}));
    const test = useMutation({
        mutationFn: indexerApi.test,
        onSuccess: r => {
            setCaps(r.caps);
            toast.success(r.caps.server_title ? `The indexer answered: ${r.caps.server_title}` : "The indexer answered");
        },
        onError: e => toast.error(`The test failed: ${errorText(e)}`),
    });
    const choices = caps
        ? caps.categories.map(c => ({value: c.id, label: c.name}))
        : Object.entries(NEWZNAB_CATEGORIES).map(([id, name]) => ({value: Number(id), label: name}));
    const valid = /^https?:\/\/\S+$/i.test(ix.url.trim()) && ix.name.trim() !== "";
    return (
        <Editor open title={ix.name || "Newznab indexer"} onClose={onClose} canSave={valid} onSave={() => onDone(ix)}
                footer={<Button variant="flat" icon="mdi:lan-connect" isLoading={test.isPending} isDisabled={!valid} onPress={() => test.mutate(ix)}>Test</Button>}>
            <Section title="Indexer">
                <Fields>
                    <Input label="Name" value={ix.name} onChangeText={v => set("name", v)}/>
                    <Input label="URL" value={ix.url} onChangeText={v => set("url", v.trim())} placeholder="https://indexer.example"
                           autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
                    <Input label="API path" value={ix.api_path} onChangeText={v => set("api_path", v)} autoCapitalize="none" autoCorrect={false}/>
                    <SecretInput label="API key" value={ix.api_key} onChangeText={v => set("api_key", v.trim())} saved={ix.has_api_key}/>
                </Fields>
            </Section>
            <Section title="Limits">
                <Fields>
                    <NumberInput label="Priority" description="1 is preferred; up to 50" value={ix.priority} onChange={v => set("priority", clamp(v, 1, 50, 25))}/>
                    <NumberInput label="API limit" description="Searches a day" placeholder="Unlimited" optional value={ix.api_limit}
                                 onChange={v => set("api_limit", v == null ? null : Math.max(0, Math.round(v)))}/>
                    <NumberInput label="Grab limit" description="NZBs a day" placeholder="Unlimited" optional value={ix.grab_limit}
                                 onChange={v => set("grab_limit", v == null ? null : Math.max(0, Math.round(v)))}/>
                    <NumberInput label="Timeout" unit="s" value={ix.timeout_secs} onChange={v => set("timeout_secs", clamp(v, 5, 120, 30))}/>
                </Fields>
            </Section>
            <Section title="Use">
                <Divided>{[
                    <Toggle key="on" title="Use this indexer" value={ix.enabled} onChange={v => set("enabled", v)}/>,
                    <Toggle key="int" title="Include in searches from the search page" value={ix.enable_interactive} onChange={v => set("enable_interactive", v)}/>,
                    <Toggle key="auto" title="Include in automatic searches" detail="Also those of Sonarr and Radarr" value={ix.enable_automatic}
                            onChange={v => set("enable_automatic", v)}/>,
                    <Toggle key="rss" title="Include in the newest releases (RSS)" detail="What Sonarr, Radarr and the RSS rules check"
                            value={ix.enable_rss} onChange={v => set("enable_rss", v)}/>,
                ]}</Divided>
            </Section>
            <Section title="Categories searched when a search names none">
                <Fields>
                    <Pills options={choices} chosen={id => ix.categories.includes(id)}
                           onToggle={id => set("categories", ix.categories.includes(id) ? ix.categories.filter(c => c !== id) : [...ix.categories, id])}/>
                    <Text className="text-default-500 text-xs">{caps ? "From the indexer's own list" : "Test the indexer to choose from its own list"}</Text>
                </Fields>
            </Section>
            {caps ? (
                <Note>{[`TV search: ${caps.tv_search ? caps.tv_search.join(", ") || "yes" : "no"}`,
                    `Movie search: ${caps.movie_search ? caps.movie_search.join(", ") || "yes" : "no"}`,
                    caps.limit_max ? `Up to ${caps.limit_max} results` : null].filter(Boolean).join(" · ")}</Note>
            ) : null}
        </Editor>
    );
}

function Health({s}: { s?: IndexerSummary }) {
    const h = s?.status;
    if (!h) return null;
    if (h.disabled_until && h.disabled_until > Date.now() / 1000) return <Chip color="danger">{`Paused, back ${ago(h.disabled_until)}`}</Chip>;
    if (h.failures > 0) return <Chip color="warning">Failed recently</Chip>;
    return h.last_success_at ? <Chip color="success">Healthy</Chip> : null;
}

function AppRow({app, address, canAdd}: { app: IndexerApp; address: string; canAdd: boolean }) {
    const qc = useQueryClient();
    const service = app.service.toLowerCase();
    const onError = (e: Error) => toast.error(e.message);
    const done = (next: IndexerApp, message: string) => {
        qc.setQueryData<IndexerApp[]>(["indexers", "apps"], all => all?.map(a => (a.service === next.service ? next : a)));
        toast.success(message);
    };
    const connect = useMutation({
        mutationFn: () => indexerApi.connectApp(service, address.trim()),
        onSuccess: next => done(next, app.connected ? `${app.service} is up to date` : `Added to ${app.service}`),
        onError,
    });
    const remove = useMutation({mutationFn: () => indexerApi.disconnectApp(service), onSuccess: next => done(next, `Removed from ${app.service}`), onError});
    const text = app.error ?? (!app.connected ? "Playarr isn't one of its indexers yet"
        : !app.enabled ? `Added, but turned off in ${app.service}` : `Searches through Playarr at ${app.url}`);
    return (
        <Line title={app.service} detail={text}
              right={app.error ? <Chip color="danger">Error</Chip> : app.connected ? <Chip color={app.enabled ? "success" : "warning"}>{app.enabled ? "Added" : "Off"}</Chip> : null}>
            {app.connected && app.others > 0 ? (
                <Text className="text-warning text-xs">
                    It also searches {app.others} other Usenet {app.others === 1 ? "indexer" : "indexers"}. Turn off any that are in Playarr too, or they are searched twice.
                </Text>
            ) : null}
            {!app.error ? (
                <View className="flex-row gap-2">
                    <Button size="sm" color={app.connected ? "default" : "primary"} variant={app.connected ? "flat" : "solid"} isLoading={connect.isPending}
                            isDisabled={!canAdd || !address.trim()} onPress={() => connect.mutate()}>
                        {app.connected ? "Update" : `Add to ${app.service}`}
                    </Button>
                    {app.connected ? (
                        <Button size="sm" variant="light" color="danger" isLoading={remove.isPending}
                                onPress={() => confirmRemove(`Remove Playarr from ${app.service}?`, `${app.service} stops searching through Playarr.`,
                                    () => remove.mutate(), "Remove")}>Remove</Button>
                    ) : null}
                </View>
            ) : null}
        </Line>
    );
}

/** Playarr as the one indexer of Sonarr, Radarr and other apps. */
function Apps({canAdd}: { canAdd: boolean }) {
    const qc = useQueryClient();
    const {state} = useSession();
    const {data: apps, isLoading, error} = useQuery({queryKey: ["indexers", "apps"], queryFn: indexerApi.apps, staleTime: 60_000, refetchOnWindowFocus: false});
    const [typed, setTyped] = useState<string | null>(null);
    const address = typed ?? apps?.find(a => a.url)?.url ?? (state.status === "signed-in" ? state.server.url : "");

    const updateApps = async () => {
        const connected = (apps ?? []).filter(a => a.connected);
        const results = await Promise.allSettled(connected.map(a => indexerApi.connectApp(a.service.toLowerCase(), a.url ?? address)));
        const failed = connected.filter((_, i) => results[i].status === "rejected").map(a => a.service);
        void qc.invalidateQueries({queryKey: ["indexers", "apps"]});
        if (failed.length) toast.error(`Couldn't give ${failed.join(" and ")} the new key. Press Update once it can be reached.`);
        else toast.success(connected.length ? `New API key made. ${connected.map(a => a.service).join(" and ")} got it too.` : "New API key made");
    };

    return (
        <>
            <Section title="Use in Sonarr and Radarr">
                {isLoading ? <Loading/> : error ? <Line title="Couldn't ask Sonarr and Radarr" detail={errorText(error)}/> : (
                    <>
                        <Fields>
                            <Input label="Playarr's address" value={address} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} keyboardType="url"
                                   description="As Sonarr and Radarr reach it. Between containers that is usually http://playarr:3698."/>
                        </Fields>
                        {apps?.length ? (
                            <View className="border-t border-divider">
                                <Divided>{apps.map(a => <AppRow key={a.service} app={a} address={address} canAdd={canAdd}/>)}</Divided>
                            </View>
                        ) : null}
                    </>
                )}
            </Section>
            <Note>
                Playarr answers as a single Newznab indexer that searches all of the indexers above, under their own limits. Their API keys stay here.
                {canAdd ? "" : " Add an indexer and save it first."}
            </Note>
            <Section title="Other apps">
                <Fields>
                    <Fact label="URL" value={`${address.replace(/\/+$/, "")}/newznab`}/>
                    <Fact label="API path" value="/api"/>
                    <ApiKey what="Sonarr, Radarr and other apps" reveal={indexerApi.apiKey} regenerate={indexerApi.regenerateApiKey}
                            onRegenerated={() => void updateApps()}/>
                </Fields>
            </Section>
        </>
    );
}

export default function Indexers() {
    const qc = useQueryClient();
    const {data: saved, isLoading, error, refetch, isRefetching} = useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
    const {data: status} = useQuery({queryKey: ["indexers", "status"], queryFn: indexerApi.status, refetchInterval: 30_000});
    const [draft, setDraft] = useState<Indexer[] | null>(null);
    const [editing, setEditing] = useState<Indexer | null>(null);
    const list = draft ?? saved ?? [];
    const save = useMutation({
        mutationFn: indexerApi.save,
        onSuccess: next => {
            qc.setQueryData(["indexers", "list"], next);
            void qc.invalidateQueries({queryKey: ["indexers", "status"]});
            setDraft(null);
            toast.success("Indexers saved");
        },
        onError: e => toast.error(errorText(e)),
    });
    const reset = useMutation({
        mutationFn: async (id: string) => {
            const r = await indexerApi.resetFailures(id);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
        },
        onSuccess: () => void qc.invalidateQueries({queryKey: ["indexers", "status"]}),
        onError: e => toast.error(errorText(e)),
    });

    if (isLoading) return <Loading/>;
    if (!saved) return <Empty title="Can't read the indexers" text={error ? errorText(error) : undefined}/>;
    const put = (i: Indexer) => {
        setDraft(list.some(x => x.id === i.id) ? list.map(x => (x.id === i.id ? i : x)) : [...list, i]);
        setEditing(null);
    };
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}
                footer={<SaveBar dirty={!!draft} saving={save.isPending} onSave={() => save.mutate(list)} onReset={() => setDraft(null)}/>}>
            <Section title="Newznab indexers" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => setEditing(newIndexer())}>Add</Button>}>
                {list.length ? (
                    <Divided>{[...list].sort((a, b) => a.priority - b.priority).map(i => {
                        const s = status?.find(x => x.id === i.id);
                        return (
                            <Pressable key={i.id} onPress={() => setEditing(i)} accessibilityRole="button" accessibilityLabel={`Edit ${i.name}`}
                                       android_ripple={{color: colors.default[200]}}>
                                <View className={i.enabled ? "" : "opacity-60"}>
                                    <Line title={i.name}
                                          detail={[i.url, `priority ${i.priority}`,
                                              s ? `${s.status.queries_today}${i.api_limit ? `/${i.api_limit}` : ""} searches, ${s.status.grabs_today}${i.grab_limit ? `/${i.grab_limit}` : ""} grabs today` : null]
                                              .filter(Boolean).join(" · ")}
                                          right={<Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Remove ${i.name}`}
                                                         onPress={() => confirmRemove(`Remove ${i.name}?`, "It's no longer searched once you save. Its API key is forgotten.",
                                                             () => setDraft(list.filter(x => x.id !== i.id)), "Remove")}/>}>
                                        <View className="flex-row flex-wrap items-center gap-1.5">
                                            <Health s={s}/>
                                            {!i.enabled ? <Chip>Off</Chip> : null}
                                            {s?.status.failures ? (
                                                <Button size="sm" variant="light" isLoading={reset.isPending && reset.variables === i.id}
                                                        onPress={() => reset.mutate(i.id)}>Clear failures</Button>
                                            ) : null}
                                        </View>
                                        {s?.status.failures && s.status.last_error ? <Text className="text-danger text-xs">{s.status.last_error}</Text> : null}
                                    </Line>
                                </View>
                            </Pressable>
                        );
                    })}</Divided>
                ) : <Line title="No indexers yet"/>}
            </Section>
            <Note>Searched together from the search page. API keys stay on the server; NZBs are fetched by Playarr.</Note>
            {draft ? <Note tone="warning">Save the indexers before adding Playarr to Sonarr and Radarr.</Note> : null}
            <Apps canAdd={saved.some(i => i.enabled)}/>
            {editing ? <IndexerEditor key={editing.id} indexer={editing} onClose={() => setEditing(null)} onDone={put}/> : null}
        </Screen>
    );
}
