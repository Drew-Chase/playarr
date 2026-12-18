// Settings › Indexers on the TV, the phone's Indexers
// (apps/mobile/src/settings/clients/Indexers.tsx): the Newznab indexers
// Playarr searches, their limits and health (edited in a panel, saved
// together with the SaveBar), and Playarr offered to Sonarr, Radarr and other
// apps as one indexer. API keys stay on the server: saved ones show as saved,
// and only what is typed replaces them.
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type Indexer, type IndexerApp, type IndexerCaps, indexerApi, type IndexerSummary} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {ago, clampWhole, errorText, NEWZNAB_CHOICES, newIndexer, useSession, validHttpUrl} from "@playarr/app-native";
import {
    DetailsPanel, Empty, Failed, Group, InfoRow, ListRow, Loading, MultiChoiceRow, Note, NumberRow, Row, SaveBar, SectionPage, TextRow, ToggleRow,
    useConfirm,
} from "../kit";
import type {Tone} from "../kit";
import {Editor} from "../services/ui";
import {ApiKeyRows} from "./apiKey";

function IndexerEditor({indexer, isNew, onClose, onDone}: { indexer: Indexer; isNew: boolean; onClose: () => void; onDone: (i: Indexer) => void }) {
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
    const choices = caps ? caps.categories.map(c => ({value: c.id, label: c.name})) : NEWZNAB_CHOICES;
    const valid = validHttpUrl(ix.url) && ix.name.trim() !== "";
    return (
        <Editor title={isNew ? "New Newznab indexer" : ix.name || "Newznab indexer"} subtitle="Kept in the list, saved with Save under it" onClose={onClose}
                dirty={JSON.stringify(ix) !== JSON.stringify(indexer)} saveLabel="Done" canSave={valid}
                problem={valid ? null : "Give it a name and a URL starting with http:// or https://"} onSave={() => onDone(ix)}
                extra={<Button variant="flat" icon="mdi:lan-connect" isDisabled={!valid} onPress={() => !test.isPending && test.mutate(ix)}>
                    {test.isPending ? "Testing…" : "Test"}
                </Button>}>
            {caps ? (
                <Note>{[`TV search: ${caps.tv_search ? caps.tv_search.join(", ") || "yes" : "no"}`,
                    `Movie search: ${caps.movie_search ? caps.movie_search.join(", ") || "yes" : "no"}`,
                    caps.limit_max ? `Up to ${caps.limit_max} results` : null].filter(Boolean).join(" · ")}</Note>
            ) : null}
            <Group title="Indexer">
                <TextRow label="Name" value={ix.name} canBeEmpty={false} onChange={v => set("name", v)}/>
                <TextRow label="URL" kind="url" value={ix.url} placeholder="https://indexer.example" what="the indexer's address" onChange={v => set("url", v.trim())}/>
                <TextRow label="API path" kind="path" value={ix.api_path} onChange={v => set("api_path", v)}/>
                <TextRow label="API key" kind="key" secret saved={ix.has_api_key} value={ix.api_key} what="the API key" onChange={v => set("api_key", v.trim())}/>
            </Group>
            <Group title="Limits">
                <NumberRow label="Priority" detail="1 is preferred; up to 50" value={ix.priority} min={1} max={50} onChange={v => set("priority", clampWhole(v, 1, 50, 25))}/>
                <NumberRow label="API limit" detail="Searches a day" optional empty="Unlimited" min={0} value={ix.api_limit}
                           onChange={v => set("api_limit", v == null ? null : Math.max(0, Math.round(v)))}/>
                <NumberRow label="Grab limit" detail="NZBs a day" optional empty="Unlimited" min={0} value={ix.grab_limit}
                           onChange={v => set("grab_limit", v == null ? null : Math.max(0, Math.round(v)))}/>
                <NumberRow label="Timeout" unit="s" min={5} max={120} value={ix.timeout_secs} onChange={v => set("timeout_secs", clampWhole(v, 5, 120, 30))}/>
            </Group>
            <Group title="Use">
                <ToggleRow label="Use this indexer" value={ix.enabled} onChange={v => set("enabled", v)}/>
                <ToggleRow label="Include in searches from the search page" value={ix.enable_interactive} onChange={v => set("enable_interactive", v)}/>
                <ToggleRow label="Include in automatic searches" detail="Also those of Sonarr and Radarr" value={ix.enable_automatic} onChange={v => set("enable_automatic", v)}/>
                <ToggleRow label="Include in the newest releases (RSS)" detail="What Sonarr, Radarr and the RSS rules check" value={ix.enable_rss}
                           onChange={v => set("enable_rss", v)}/>
            </Group>
            <Group title="Categories">
                <MultiChoiceRow label="Searched when a search names none" none="The indexer's choice"
                                detail={caps ? "From the indexer's own list" : "Test the indexer to choose from its own list"}
                                options={choices} value={ix.categories} onChange={c => set("categories", c)}/>
            </Group>
        </Editor>
    );
}

function health(s?: IndexerSummary): { label: string; tone: Tone } | undefined {
    const h = s?.status;
    if (!h) return undefined;
    if (h.disabled_until && h.disabled_until > Date.now() / 1000) return {label: `Paused, back ${ago(h.disabled_until)}`, tone: "danger"};
    if (h.failures > 0) return {label: "Failed recently", tone: "warning"};
    return h.last_success_at ? {label: "Healthy", tone: "success"} : undefined;
}

function AppRow({app, address, canAdd}: { app: IndexerApp; address: string; canAdd: boolean }) {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const [open, setOpen] = useState(false);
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
    const others = app.connected && app.others > 0
        ? `It also searches ${app.others} other Usenet ${app.others === 1 ? "indexer" : "indexers"}. Turn off any that are in Playarr too, or they are searched twice.`
        : null;
    return (
        <>
            <ListRow title={app.service} subtitle={text} meta={[others]}
                     status={app.error ? {label: "Error", tone: "danger"} : app.connected ? {label: app.enabled ? "Added" : "Off", tone: app.enabled ? "success" : "warning"} : undefined}
                     onPress={app.error ? undefined : () => setOpen(true)}/>
            <DetailsPanel isOpen={open} onClose={() => setOpen(false)} title={app.service} facts={[{label: "State", value: text}, ...(others ? [{label: "Note", value: others}] : [])]}
                          actions={[
                              {label: app.connected ? "Update" : `Add to ${app.service}`, icon: "mdi:link-variant", disabled: !canAdd || !address.trim(),
                                  detail: !canAdd ? "Add an indexer and save it first" : `Uses ${address.trim() || "the address above"}`,
                                  onPress: () => !connect.isPending && connect.mutate()},
                              ...(app.connected ? [{label: "Remove", icon: "mdi:link-variant-off", danger: true, onPress: () => {
                                  setOpen(false);
                                  setTimeout(() => confirm.ask({
                                      title: `Remove Playarr from ${app.service}?`, message: `${app.service} stops searching through Playarr.`, confirmLabel: "Remove",
                                      onConfirm: () => remove.mutate(),
                                  }), 200);
                              }}] : []),
                          ]}/>
            {confirm.dialog}
        </>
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
        if (failed.length) toast.error(`Couldn't give ${failed.join(" and ")} the new key. Use Update once it can be reached.`);
        else toast.success(connected.length ? `New API key made. ${connected.map(a => a.service).join(" and ")} got it too.` : "New API key made");
    };

    return (
        <>
            <Group title="Use in Sonarr and Radarr"
                   detail={`Playarr answers as a single Newznab indexer that searches all of the indexers above, under their own limits. Their API keys stay here.${canAdd ? "" : " Add an indexer and save it first."}`}>
                {isLoading ? <Loading/> : error ? <Note tone="warning">{`Couldn't ask Sonarr and Radarr. ${errorText(error)}`}</Note> : (
                    <>
                        <TextRow label="Playarr's address" kind="url" value={address} onChange={setTyped} what="the address"
                                 detail="As Sonarr and Radarr reach it. Between containers that is usually http://playarr:3698."/>
                        {(apps ?? []).map(a => <AppRow key={a.service} app={a} address={address} canAdd={canAdd}/>)}
                    </>
                )}
            </Group>
            <Group title="Other apps">
                <InfoRow label="URL" value={`${address.replace(/\/+$/, "")}/newznab`}/>
                <InfoRow label="API path" value="/api"/>
                <ApiKeyRows what="Sonarr, Radarr and other apps" reveal={indexerApi.apiKey} regenerate={indexerApi.regenerateApiKey}
                            onRegenerated={() => void updateApps()}/>
            </Group>
        </>
    );
}

export default function Indexers() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const {data: saved, isLoading, error, refetch} = useQuery({queryKey: ["indexers", "list"], queryFn: indexerApi.list, retry: false});
    const {data: status} = useQuery({queryKey: ["indexers", "status"], queryFn: indexerApi.status, refetchInterval: 30_000});
    const [draft, setDraft] = useState<Indexer[] | null>(null);
    const [editing, setEditing] = useState<{ i: Indexer; isNew: boolean } | null>(null);
    const [open, setOpen] = useState<string | null>(null);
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
        onSuccess: () => {
            toast.success("Failures cleared");
            void qc.invalidateQueries({queryKey: ["indexers", "status"]});
        },
        onError: e => toast.error(errorText(e)),
    });

    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!saved) return <SectionPage><Failed title="Can't read the indexers" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const put = (i: Indexer) => {
        setDraft(list.some(x => x.id === i.id) ? list.map(x => (x.id === i.id ? i : x)) : [...list, i]);
        setEditing(null);
    };
    const current = list.find(i => i.id === open);
    const s = current ? status?.find(x => x.id === current.id) : undefined;
    const later = (fn: () => void) => {
        setOpen(null);
        setTimeout(fn, 200);
    };

    return (
        <SectionPage footer={<SaveBar dirty={!!draft} saving={save.isPending} onSave={() => save.mutate(list)} onDiscard={() => setDraft(null)}/>}>
            <Group title="Newznab indexers" detail="Searched together from the search page. API keys stay on the server; NZBs are fetched by Playarr.">
                <Row label="Add an indexer" icon="mdi:plus" onPress={() => setEditing({i: newIndexer(), isNew: true})}/>
                {list.length ? [...list].sort((a, b) => a.priority - b.priority).map(i => {
                    const st = status?.find(x => x.id === i.id);
                    return (
                        <ListRow key={i.id} title={i.name} icon="mdi:magnify" iconColor={i.enabled ? colors.primary.DEFAULT : colors.default[400]}
                                 subtitle={st?.status.failures && st.status.last_error ? st.status.last_error : i.url}
                                 meta={[`priority ${i.priority}`, st ? `${st.status.queries_today}${i.api_limit ? `/${i.api_limit}` : ""} searches, ${st.status.grabs_today}${i.grab_limit ? `/${i.grab_limit}` : ""} grabs today` : null]}
                                 status={!i.enabled ? {label: "Off"} : health(st)} onPress={() => setOpen(i.id)}/>
                    );
                }) : <Empty icon="mdi:magnify-close" title="No indexers yet" text="Add the Newznab indexers you have an account with."/>}
            </Group>
            {draft ? <Note tone="warning">Save the indexers before adding Playarr to Sonarr and Radarr.</Note> : null}
            <Apps canAdd={saved.some(i => i.enabled)}/>

            <DetailsPanel isOpen={!!current} onClose={() => setOpen(null)} title={current?.name ?? ""}
                          facts={current ? [
                              {label: "URL", value: current.url},
                              {label: "Health", value: health(s)?.label ?? "Not used yet"},
                              ...(s?.status.failures && s.status.last_error ? [{label: "Last error", value: s.status.last_error}] : []),
                          ] : []}
                          actions={current ? [
                              {label: "Edit", icon: "mdi:pencil-outline", onPress: () => later(() => setEditing({i: current, isNew: false}))},
                              {label: "Clear failures", icon: "mdi:restore",
                                  detail: "Search it again now instead of waiting out its back-off", onPress: () => !!s?.status.failures && !reset.isPending && reset.mutate(current.id)},
                              {label: "Remove", icon: "mdi:trash-can-outline", danger: true, onPress: () => later(() => confirm.ask({
                                  title: `Remove ${current.name}?`, message: "It's no longer searched once you save. Its API key is forgotten.", confirmLabel: "Remove",
                                  onConfirm: () => setDraft(list.filter(x => x.id !== current.id)),
                              }))},
                          ] : []}/>
            {editing ? <IndexerEditor key={editing.i.id} indexer={editing.i} isNew={editing.isNew} onClose={() => setEditing(null)} onDone={put}/> : null}
            {confirm.dialog}
        </SectionPage>
    );
}
