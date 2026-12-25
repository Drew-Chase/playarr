import {Button, Checkbox, CheckboxGroup, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {useState} from "react";
import {toast} from "sonner";
import {useIndexers, useIndexerStatus} from "../../hooks/useUsenet.ts";
import {type Indexer, type IndexerCaps, type IndexerSummary, indexerApi, NEWZNAB_CATEGORIES} from "../../lib/usenet.ts";
import IndexerAppsCard from "./IndexerAppsCard.tsx";
import {Loading, Problem, SaveBar, SettingsCard} from "../settings/SettingsKit.tsx";

const newIndexer = (): Indexer => ({
    id: crypto.randomUUID(), name: "", url: "", api_path: "/api", api_key: "", categories: [], priority: 25, enabled: true,
    enable_rss: true, enable_interactive: true, enable_automatic: true, api_limit: null, grab_limit: null, timeout_secs: 30,
});

const optNum = (v: string) => (v.trim() === "" ? null : Math.max(0, parseInt(v, 10) || 0));

function IndexerModal({indexer, onClose, onDone}: { indexer: Indexer | null; onClose: () => void; onDone: (i: Indexer) => void }) {
    const [ix, setIx] = useState<Indexer | null>(indexer);
    const [shownFor, setShownFor] = useState(indexer);
    const [caps, setCaps] = useState<IndexerCaps | null>(null);
    if (indexer !== shownFor) {
        setShownFor(indexer);
        setIx(indexer);
        setCaps(null);
    }
    const test = useMutation({
        mutationFn: indexerApi.test,
        onSuccess: r => {
            setCaps(r.caps);
            toast.success("The indexer answered", {description: r.caps.server_title ?? undefined});
        },
        onError: (e: Error) => toast.error("The test failed", {description: e.message}),
    });
    if (!ix) return null;
    const set = <K extends keyof Indexer>(k: K, v: Indexer[K]) => setIx({...ix, [k]: v});
    const catChoices = caps
        ? caps.categories.map(c => ({id: c.id, name: c.name}))
        : Object.entries(NEWZNAB_CATEGORIES).map(([id, name]) => ({id: Number(id), name}));
    const valid = /^https?:\/\/\S+$/i.test(ix.url.trim()) && ix.name.trim() !== "";
    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>{ix.name || "Newznab indexer"}</ModalHeader>
                <ModalBody className="gap-4">
                    <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                        <Input className="sm:col-span-2" label="Name" size="sm" value={ix.name} onValueChange={v => set("name", v)} isRequired/>
                        <Input className="sm:col-span-4" label="URL" size="sm" value={ix.url} onValueChange={v => set("url", v.trim())}
                               placeholder="https://indexer.example" isRequired/>
                        <Input className="sm:col-span-2" label="API path" size="sm" value={ix.api_path} onValueChange={v => set("api_path", v)}/>
                        <Input className="sm:col-span-4" label="API key" size="sm" type="password" value={ix.api_key} autoComplete="new-password"
                               onValueChange={v => set("api_key", v.trim())} placeholder={ix.has_api_key ? "Saved; type to change" : ""}/>
                        <Input className="sm:col-span-2" label="Priority" size="sm" type="number" value={String(ix.priority)}
                               onValueChange={v => set("priority", Math.max(1, Math.min(50, parseInt(v, 10) || 25)))}
                               description="1 is preferred; up to 50"/>
                        <Input className="sm:col-span-2" label="API limit" size="sm" type="number" value={ix.api_limit == null ? "" : String(ix.api_limit)}
                               onValueChange={v => set("api_limit", optNum(v))} placeholder="Unlimited" description="Searches a day"/>
                        <Input className="sm:col-span-2" label="Grab limit" size="sm" type="number" value={ix.grab_limit == null ? "" : String(ix.grab_limit)}
                               onValueChange={v => set("grab_limit", optNum(v))} placeholder="Unlimited" description="NZBs a day"/>
                        <Input className="sm:col-span-2" label="Timeout" size="sm" type="number" value={String(ix.timeout_secs)}
                               onValueChange={v => set("timeout_secs", Math.max(5, Math.min(120, parseInt(v, 10) || 30)))}
                               endContent={<span className="text-xs text-default-400">s</span>}/>
                    </div>
                    <div className="flex flex-col gap-2">
                        <Switch size="sm" isSelected={ix.enabled} onValueChange={v => set("enabled", v)}>Use this indexer</Switch>
                        <Switch size="sm" isSelected={ix.enable_interactive} onValueChange={v => set("enable_interactive", v)}>
                            Include in searches from the search page
                        </Switch>
                        <Switch size="sm" isSelected={ix.enable_automatic} onValueChange={v => set("enable_automatic", v)}>
                            Include in automatic searches, also those of Sonarr and Radarr
                        </Switch>
                        <Switch size="sm" isSelected={ix.enable_rss} onValueChange={v => set("enable_rss", v)}>Include in the newest releases Sonarr and Radarr check (RSS)</Switch>
                    </div>
                    <CheckboxGroup label="Categories searched when a search names none" orientation="horizontal" size="sm"
                                   value={ix.categories.map(String)} onValueChange={v => set("categories", v.map(Number))}
                                   description={caps ? "From the indexer's own list" : "Test the indexer to choose from its own list"}>
                        {catChoices.map(c => <Checkbox key={c.id} value={String(c.id)}>{c.name}</Checkbox>)}
                    </CheckboxGroup>
                    {caps && (
                        <div className="text-xs text-default-500 flex flex-wrap gap-x-4 gap-y-1">
                            <span>TV search: {caps.tv_search ? caps.tv_search.join(", ") || "yes" : "no"}</span>
                            <span>Movie search: {caps.movie_search ? caps.movie_search.join(", ") || "yes" : "no"}</span>
                            {caps.limit_max && <span>Up to {caps.limit_max} results</span>}
                        </div>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="flat" className="mr-auto" isLoading={test.isPending} isDisabled={!valid}
                            startContent={!test.isPending && <Icon icon="mdi:lan-connect" width="18"/>} onPress={() => test.mutate(ix)}>
                        Test
                    </Button>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!valid} onPress={() => onDone(ix)}>Done</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function Health({s}: { s?: IndexerSummary }) {
    const h = s?.status;
    if (!h) return null;
    const now = Date.now() / 1000;
    if (h.disabled_until && h.disabled_until > now) {
        return (
            <Tooltip content={h.last_error ?? "Failing"} delay={300}>
                <Chip size="sm" color="danger" variant="flat">Paused {formatDistanceToNowStrict(new Date(h.disabled_until * 1000))}</Chip>
            </Tooltip>
        );
    }
    if (h.failures > 0) {
        return <Tooltip content={h.last_error ?? ""} delay={300}><Chip size="sm" color="warning" variant="flat">Failed recently</Chip></Tooltip>;
    }
    return h.last_success_at ? <Chip size="sm" color="success" variant="flat">Healthy</Chip> : null;
}

/** The Newznab indexers the search page and grabs use. */
export default function IndexersSettingsPage() {
    const queryClient = useQueryClient();
    const {data: saved, isLoading, isError, error} = useIndexers();
    const {data: status} = useIndexerStatus();
    const [draft, setDraft] = useState<Indexer[] | null>(null);
    const [editing, setEditing] = useState<Indexer | null>(null);
    const list = draft ?? saved ?? [];
    const save = useMutation({
        mutationFn: indexerApi.save,
        onSuccess: next => {
            queryClient.setQueryData(["indexers", "list"], next);
            void queryClient.invalidateQueries({queryKey: ["indexers", "status"]});
            setDraft(null);
            toast.success("Indexers saved");
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const reset = useMutation({
        mutationFn: (id: string) => indexerApi.resetFailures(id),
        onSuccess: () => void queryClient.invalidateQueries({queryKey: ["indexers", "status"]}),
        onError: (e: Error) => toast.error(e.message),
    });

    if (isLoading) return <Loading/>;
    if (isError) return <Problem text={`Couldn't read the indexers: ${(error as Error).message}`}/>;
    const put = (i: Indexer) => {
        setDraft(list.some(x => x.id === i.id) ? list.map(x => (x.id === i.id ? i : x)) : [...list, i]);
        setEditing(null);
    };
    return (
        <div className="max-w-5xl flex flex-col gap-6">
            <SettingsCard id="indexers" title="Newznab indexers"
                          description="Searched together from the search page. API keys stay on the server; NZBs are fetched by Playarr."
                          actions={<>
                              <SaveBar dirty={!!draft} saving={save.isPending} onSave={() => save.mutate(list)} onReset={() => setDraft(null)}/>
                              <Button size="sm" variant="flat" startContent={<Icon icon="mdi:plus" width="16"/>} onPress={() => setEditing(newIndexer())}>
                                  Add indexer
                              </Button>
                          </>}>
                {list.length === 0 && <p className="text-sm text-default-500">No indexers yet.</p>}
                <div className="flex flex-col divide-y divide-white/[0.06]">
                    {[...list].sort((a, b) => a.priority - b.priority).map(i => {
                        const s = status?.find(x => x.id === i.id);
                        return (
                            <div key={i.id} className={`flex flex-wrap items-center gap-3 py-3 ${i.enabled ? "" : "opacity-60"}`}>
                                <Icon icon="mdi:database-search-outline" width="20" className="text-default-400 shrink-0"/>
                                <div className="flex-1 min-w-[12rem]">
                                    <p className="text-sm font-medium truncate">{i.name}</p>
                                    <p className="text-xs text-default-500 truncate">
                                        {i.url} · priority {i.priority}
                                        {s && ` · ${s.status.queries_today}${i.api_limit ? `/${i.api_limit}` : ""} searches, ${s.status.grabs_today}${i.grab_limit ? `/${i.grab_limit}` : ""} grabs today`}
                                    </p>
                                </div>
                                <Health s={s}/>
                                {!i.enabled && <Chip size="sm" variant="flat">Off</Chip>}
                                {!!s?.status.failures && (
                                    <Button size="sm" variant="light" isLoading={reset.isPending} onPress={() => reset.mutate(i.id)}>Clear failures</Button>
                                )}
                                <Button isIconOnly size="sm" variant="light" aria-label={`Edit ${i.name}`} onPress={() => setEditing(i)}>
                                    <Icon icon="mdi:pencil-outline" width="18"/>
                                </Button>
                                <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Remove ${i.name}`}
                                        onPress={() => setDraft(list.filter(x => x.id !== i.id))}>
                                    <Icon icon="mdi:trash-can-outline" width="18"/>
                                </Button>
                            </div>
                        );
                    })}
                </div>
            </SettingsCard>
            <IndexerAppsCard canAdd={!!saved?.some(i => i.enabled)}/>
            <IndexerModal indexer={editing} onClose={() => setEditing(null)} onDone={put}/>
        </div>
    );
}
