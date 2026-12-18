// Settings › Sonarr and Settings › Radarr on the TV, the phone's ArrSection
// (apps/mobile/src/settings/services/arr.tsx): the connection, then
// everything in the arr's Settings menu that Playarr can change, in the
// arr's own order, a tab per part of it (moving along the tabs shows each).
// Secrets in providers' fields come masked, as the arr returns them.
import {useMemo, useState} from "react";
import {View} from "react-native";
import {keepPreviousData, useQuery, useQueryClient} from "@tanstack/react-query";
import {ARR_NAME, arrApi, type ArrLookup, type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {
    type Exclusion, exclusionPath, exclusionTitle, FORMAT, gb, humanize, type Json, type Mapping, NAMING_TOKENS, type RootFolder, type Tag,
    type TagDetail, tagLabel, tagUses, useArr, useArrMutation, useDebounced, useServiceSettings, validTag,
} from "@playarr/app-native";
import {TabStrip} from "../../ui";
import {
    ChoicePanel, DetailsPanel, Failed, Group, InfoRow, ListRow, Loading, Note, Row, SectionPage, TextDialog, TextRow, useConfirm,
} from "../kit";
import {ConfigGroup} from "./arrConfig";
import {ProviderGroup} from "./arrProviders";
import {CustomFormats, DelayProfiles, QualityDefinitions, QualityProfiles, ReleaseProfiles} from "./arrQuality";
import {ConnectionGroup} from "./connection";
import {CheckRow, Editor} from "./ui";

/* Naming ─────────────────────────────────────────────────────────────────── */

/** A row that adds a naming token to the end of a format, from a panel of the usual ones. */
function TokenRow({svc, label, onPick}: { svc: ArrService; label: string; onPick: (token: string) => void }) {
    const [open, setOpen] = useState(false);
    const options = NAMING_TOKENS[svc].flatMap(g => g.tokens.map(t => ({value: t, label: t, detail: g.title})));
    return (
        <>
            <Row label={`Add a token to ${label.toLowerCase()}`} icon="mdi:code-braces" detail="Adds it at the end" onPress={() => setOpen(true)}/>
            {open ? <ChoicePanel isOpen title={`Add to ${label}`} value="" options={options} onPick={onPick} onClose={() => setOpen(false)}/> : null}
        </>
    );
}

/** The names the settings on screen would give, saved or not. */
function NamingExamples({svc, draft}: { svc: ArrService; draft: Json }) {
    const settled = useDebounced(draft, 500);
    const {data, isError} = useQuery({
        queryKey: [svc, "naming-examples", settled],
        queryFn: () => arrApi.namingExamples(svc, settled),
        placeholderData: keepPreviousData,
        retry: false,
    });
    const names = Object.entries(data ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]);
    if (isError) return <Note tone="warning">The arr can't make names from this format. Check its tokens.</Note>;
    if (!names.length) return null;
    return (
        <>
            <Note>What names will look like:</Note>
            {names.map(([key, name]) => <InfoRow key={key} label={humanize(key.replace(/Example$/, ""))} value="" detail={name}/>)}
        </>
    );
}

/* Root folders and remote path mappings ──────────────────────────────────── */

function RootFolders({svc}: { svc: ArrService }) {
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useArr<RootFolder[]>(svc, "rootfolder");
    const [adding, setAdding] = useState(false);
    const add = useArrMutation(svc, (p: string) => sapi.arrPost(svc, "rootfolder", {path: p}), "Root folder added");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `rootfolder/${id}`), "Root folder removed");
    return (
        <Group title="Root folders" detail={`Where ${svc === "sonarr" ? "series" : "movie"} folders are created`}>
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.length === 0 ? <Note>No root folders</Note> : data.map(r => (
                <ListRow key={r.id} title={r.path} icon={r.accessible === false ? "mdi:alert" : "mdi:folder-outline"}
                         meta={[`${gb(r.freeSpace)} free`, `${r.unmappedFolders?.length ?? 0} unmapped folders`, r.accessible === false ? "Not reachable" : null]}
                         onPress={() => confirm.ask({
                             title: `Remove ${r.path}?`, message: "The folder and its files stay on disk.", confirmLabel: "Remove",
                             onConfirm: () => remove.mutate(r.id),
                         })}/>
            ))}
            <Row label="Add a root folder" icon="mdi:folder-plus-outline" onPress={() => setAdding(true)}/>
            {adding ? (
                <TextDialog title="New root folder" kind="path" value="" placeholder={svc === "sonarr" ? "/data/media/tv" : "/data/media/movies"}
                            detail={`As ${ARR_NAME[svc]} sees it`} canBeEmpty={false} doneLabel="Add" webPath="section" what="the folder"
                            onClose={() => setAdding(false)} onDone={p => add.mutate(p)}/>
            ) : null}
            {confirm.dialog}
        </Group>
    );
}

function MappingEditor({svc, onClose}: { svc: ArrService; onClose: () => void }) {
    const [m, setM] = useState<Mapping>({host: "", remotePath: "", localPath: ""});
    const add = useArrMutation(svc, (body: Mapping) => sapi.arrPost(svc, "remotepathmapping", body), "Mapping added");
    const complete = !!m.host.trim() && !!m.remotePath.trim() && !!m.localPath.trim();
    return (
        <Editor title="Add a remote path mapping" subtitle={`A folder as the download client sees it, and as ${ARR_NAME[svc]} does`} onClose={onClose}
                dirty={!!(m.host || m.remotePath || m.localPath)} onSave={() => add.mutate(m, {onSuccess: onClose})} saving={add.isPending}
                saveLabel="Add" canSave={complete} problem={complete ? null : "Fill in all three"}>
            <Group>
                <TextRow label="Host" kind="url" value={m.host} detail="The download client's host, as in its settings" onChange={host => setM({...m, host})}/>
                <TextRow label="Remote path" kind="path" value={m.remotePath} onChange={remotePath => setM({...m, remotePath})}/>
                <TextRow label="Local path" kind="path" value={m.localPath} onChange={localPath => setM({...m, localPath})}/>
            </Group>
        </Editor>
    );
}

function RemotePathMappings({svc}: { svc: ArrService }) {
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useArr<Mapping[]>(svc, "remotepathmapping");
    const [adding, setAdding] = useState(false);
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `remotepathmapping/${id}`), "Mapping removed");
    return (
        <Group title="Remote path mappings" detail={`For download clients that see their files under a different path than ${ARR_NAME[svc]} does`}>
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.map(m => (
                <ListRow key={m.id} title={m.host} subtitle={`${m.remotePath} → ${m.localPath}`}
                         onPress={() => confirm.ask({
                             title: "Remove this mapping?", message: `${m.host}: ${m.remotePath} → ${m.localPath}`, confirmLabel: "Remove",
                             onConfirm: () => m.id && remove.mutate(m.id),
                         })}/>
            ))}
            <Row label="Add a mapping" icon="mdi:plus" onPress={() => setAdding(true)}/>
            {adding ? <MappingEditor svc={svc} onClose={() => setAdding(false)}/> : null}
            {confirm.dialog}
        </Group>
    );
}

/* Import list exclusions ─────────────────────────────────────────────────── */

const EXCLUSION_PAGE = 20;

function AddExclusion({svc, existing, onClose}: { svc: ArrService; existing: Exclusion[]; onClose: () => void }) {
    const [term, setTerm] = useState("");
    // The web's useArrLookup, under its query key.
    const {data: found, isFetching} = useQuery({
        queryKey: [svc, "lookup", term],
        queryFn: () => arrApi.lookup(svc, term),
        enabled: term.trim().length > 0,
        staleTime: 10 * 60_000,
        retry: false,
    });
    const add = useArrMutation(svc, (m: ArrLookup) => sapi.arrPost(svc, exclusionPath(svc), svc === "sonarr"
        ? {tvdbId: m.tvdbId, title: m.title}
        : {tmdbId: m.tmdbId, movieTitle: m.title, movieYear: m.year ?? 0}), m => `${m.title} won't be added from lists`);
    const excluded = (m: ArrLookup) => existing.some(e => svc === "sonarr" ? e.tvdbId === m.tvdbId : e.tmdbId === m.tmdbId);
    const list = (found ?? []).filter(m => svc === "sonarr" ? m.tvdbId : m.tmdbId).slice(0, 15);
    return (
        <Editor title={`Exclude a ${svc === "sonarr" ? "series" : "movie"}`} subtitle="From import lists" onClose={onClose}>
            <Group>
                <TextRow label="Search" value={term} empty={svc === "sonarr" ? "Search for a series" : "Search for a movie"} webPath={false} onChange={setTerm}/>
            </Group>
            {isFetching ? <Loading/> : null}
            {list.length ? (
                <Group title="Results">
                    {list.map(m => {
                        const done = excluded(m);
                        return (
                            <ListRow key={`${m.tvdbId ?? m.tmdbId}`} title={`${m.title}${m.year && !m.title.endsWith(`(${m.year})`) ? ` (${m.year})` : ""}`}
                                     meta={[m.id != null ? `Already in ${ARR_NAME[svc]}` : null, done ? "Excluded" : "OK excludes it"]}
                                     status={done ? {label: "Excluded"} : undefined} chevron={false}
                                     onPress={() => !done && !add.isPending && add.mutate(m)}/>
                        );
                    })}
                </Group>
            ) : term && !isFetching && found?.length === 0 ? <Note>Nothing found.</Note> : null}
        </Editor>
    );
}

function ListExclusions({svc}: { svc: ArrService }) {
    const confirm = useConfirm();
    const path = exclusionPath(svc);
    const {data, isLoading, error, refetch} = useArr<Exclusion[]>(svc, path);
    const [filter, setFilter] = useState("");
    const [shownCount, setShownCount] = useState(EXCLUSION_PAGE);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [adding, setAdding] = useState(false);
    const remove = useArrMutation(svc, async (ids: number[]) => {
        for (const id of ids) await sapi.arrDelete(svc, `${path}/${id}`);
    }, ids => ids.length === 1 ? "Exclusion removed" : `${ids.length} exclusions removed`);
    const ask = (ids: number[]) => confirm.ask({
        title: ids.length === 1 ? "Remove this exclusion?" : `Remove ${ids.length} exclusions?`,
        message: "Your import lists may add these titles again the next time they sync.", confirmLabel: "Remove",
        onConfirm: () => remove.mutate(ids, {onSuccess: () => setSelected(new Set())}),
    });
    const shown = useMemo(() => {
        const t = filter.trim().toLowerCase();
        return (data ?? []).filter(e => !t || exclusionTitle(e).toLowerCase().includes(t))
            .sort((a, b) => exclusionTitle(a).localeCompare(exclusionTitle(b)));
    }, [data, filter]);
    const idName = svc === "sonarr" ? "TVDB" : "TMDB";
    const toggle = (id: number) => setSelected(s => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
    });

    return (
        <Group title={data ? `List exclusions · ${data.length}` : "List exclusions"}
               detail={`${svc === "sonarr" ? "Series" : "Movies"} your import lists never add, even when a list has them. OK ticks one.`}>
            <Row label={`Exclude a ${svc === "sonarr" ? "series" : "movie"}`} icon="mdi:plus" onPress={() => setAdding(true)}/>
            {isLoading ? <Loading/> : !data ? <Failed error={error} onRetry={() => void refetch()}/> : data.length === 0 ? (
                <Note>None yet. Titles you delete with "don't add them again" land here too.</Note>
            ) : (
                <>
                    <TextRow label="Filter" value={filter} empty="All of them" webPath={false} onChange={v => {
                        setFilter(v);
                        setShownCount(EXCLUSION_PAGE);
                    }}/>
                    {selected.size > 0 ? (
                        <>
                            <Row label={`Remove ${selected.size} selected`} icon="mdi:delete-outline" danger chevron={false} onPress={() => ask([...selected])}/>
                            <Row label="Clear the selection" icon="mdi:close" chevron={false} onPress={() => setSelected(new Set())}/>
                        </>
                    ) : null}
                </>
            )}
            {shown.slice(0, shownCount).map(e => (
                <CheckRow key={e.id} label={`${exclusionTitle(e)}${e.movieYear ? ` (${e.movieYear})` : ""}`} detail={`${idName} ${e.tvdbId ?? e.tmdbId ?? "–"}`}
                          on={selected.has(e.id)} onPress={() => toggle(e.id)}/>
            ))}
            {shown.length > shownCount ? (
                <Row label={`Show more (${shown.length - shownCount} left)`} icon="mdi:chevron-down" chevron={false}
                     onPress={() => setShownCount(c => c + EXCLUSION_PAGE)}/>
            ) : null}
            {adding ? <AddExclusion svc={svc} existing={data ?? []} onClose={() => setAdding(false)}/> : null}
            {confirm.dialog}
        </Group>
    );
}

/* Tags ───────────────────────────────────────────────────────────────────── */

function Tags({svc, tags, isLoading}: { svc: ArrService; tags: Tag[]; isLoading: boolean }) {
    const confirm = useConfirm();
    const {data: details = []} = useArr<TagDetail[]>(svc, "tag/detail");
    const [typing, setTyping] = useState<{ tag: Tag | null } | null>(null);
    const [open, setOpen] = useState<Tag | null>(null);
    const create = useArrMutation(svc, (l: string) => sapi.arrPost(svc, "tag", {label: l}), l => `Added ${l}`);
    const rename = useArrMutation(svc, (t: Tag) => sapi.arrPut(svc, `tag/${t.id}`, t), "Tag renamed");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `tag/${id}`), "Tag deleted");
    const detail = (id: number) => details.find(d => d.id === id);
    const done = (text: string) => {
        const label = tagLabel(text);
        if (!validTag(label)) return toast.error("Tags take letters, digits and dashes");
        if (typing?.tag) rename.mutate({...typing.tag, label});
        else create.mutate(label);
    };
    const used = open ? tagUses(detail(open.id)) : [];
    return (
        <Group title="Tags" detail="Tags tie series or movies to profiles, indexers, clients and connections">
            <Row label="Add a tag" icon="mdi:tag-plus-outline" onPress={() => setTyping({tag: null})}/>
            {isLoading ? <Loading/> : tags.length === 0 ? <Note>No tags.</Note>
                : [...tags].sort((a, b) => a.label.localeCompare(b.label, undefined, {numeric: true})).map(t => {
                    const uses = tagUses(detail(t.id));
                    return <ListRow key={t.id} title={t.label} icon="mdi:tag-outline" meta={[uses.length ? uses.join(" · ") : "Not used"]} onPress={() => setOpen(t)}/>;
                })}
            <DetailsPanel isOpen={!!open} onClose={() => setOpen(null)} title={open?.label ?? ""}
                          facts={open ? [{label: "Used by", value: used.length ? used.join(", ") : "Nothing"}] : []}
                          actions={open ? [
                              {label: "Rename", icon: "mdi:pencil-outline", onPress: () => {
                                  const t = open;
                                  setOpen(null);
                                  setTimeout(() => setTyping({tag: t}), 200);
                              }},
                              {label: "Delete", icon: "mdi:trash-can-outline", danger: true, onPress: () => {
                                  const t = open;
                                  setOpen(null);
                                  setTimeout(() => confirm.ask({
                                      title: `Delete the tag ${t.label}?`,
                                      message: used.length
                                          ? `It's taken off ${used.join(", ")}. Indexers, clients, connections and profiles that had only this tag then apply to every title.`
                                          : "Nothing uses it.",
                                      confirmLabel: "Delete", onConfirm: () => remove.mutate(t.id),
                                  }), 200);
                              }},
                          ] : []}/>
            {typing ? (
                <TextDialog title={typing.tag ? `Rename ${typing.tag.label}` : "New tag"} detail="Lowercase letters, digits and dashes" value={typing.tag?.label ?? ""}
                            canBeEmpty={false} doneLabel={typing.tag ? "Rename" : "Add"} onClose={() => setTyping(null)} onDone={done}/>
            ) : null}
            {confirm.dialog}
        </Group>
    );
}

/* Page ───────────────────────────────────────────────────────────────────── */

const TABS = [
    {key: "connection", title: "Connection"},
    {key: "media", title: "Media"},
    {key: "quality", title: "Quality"},
    {key: "indexers", title: "Indexers"},
    {key: "downloads", title: "Downloads"},
    {key: "lists", title: "Lists"},
    {key: "connect", title: "Connect"},
    {key: "tags", title: "Tags"},
    {key: "ui", title: "Interface"},
];

function ArrSection({svc}: { svc: ArrService }) {
    const name = ARR_NAME[svc];
    const qc = useQueryClient();
    const settings = useServiceSettings();
    const connection = settings.data?.[svc];
    const configured = !!connection?.url && connection.has_api_key;
    const [tab, setTab] = useState("connection");
    const tagsQuery = useArr<Tag[]>(svc, "tag", configured);
    const tags = tagsQuery.data ?? [];
    const tagChoices = useMemo(() => svc === "sonarr"
        ? {listSyncTag: [{value: "0", label: "No tag"}, ...(tagsQuery.data ?? []).map(t => ({value: String(t.id), label: t.label}))]}
        : undefined, [svc, tagsQuery.data]);
    const current = configured ? tab : "connection";
    const [visited, setVisited] = useState<Set<string>>(() => new Set(["connection"]));
    if (!visited.has(current)) setVisited(new Set([...visited, current]));

    const pane = (key: string) => key === "connection" ? (
        <>
            <ConnectionGroup service={svc}/>
            {settings.isLoading ? <Loading/> : !configured ? <Note>{`Connect ${name} to see and change its settings here.`}</Note> : (
                <Group>
                    <Row label="Refresh from the arr" icon="mdi:refresh" chevron={false} detail={`Read ${name}'s settings again`}
                         onPress={() => {
                             void settings.refetch();
                             void qc.invalidateQueries({queryKey: ["arr-settings", svc]});
                         }}/>
                </Group>
            )}
        </>
    ) : key === "media" ? (
        <>
            <ConfigGroup svc={svc} resource="mediamanagement" title="Media management"
                         description="Importing, file handling, permissions and the recycle bin"/>
            <RootFolders svc={svc}/>
            <ConfigGroup svc={svc} resource="naming" title="Naming" description="How files and folders are named when they're imported"
                         header={draft => <NamingExamples svc={svc} draft={draft}/>}
                         after={(f, draft, set) => FORMAT.test(f.key) && f.kind !== "select"
                             ? <TokenRow svc={svc} label={f.label} onPick={t => set(f.key, `${draft[f.key] ?? ""}${t}`)}/> : null}/>
        </>
    ) : key === "quality" ? (
        <>
            <QualityProfiles svc={svc}/>
            <QualityDefinitions svc={svc}/>
            <CustomFormats svc={svc}/>
            <DelayProfiles svc={svc} tags={tags}/>
            {svc === "sonarr" ? <ReleaseProfiles svc={svc} tags={tags}/> : null}
        </>
    ) : key === "indexers" ? (
        <>
            <ProviderGroup svc={svc} kind="indexer" title="Indexers" noun="Indexer" tags={tags} description="Where releases are searched for"/>
            <ConfigGroup svc={svc} resource="indexer" title="Indexer options" description="Retention, size limits and how often RSS feeds are checked"/>
        </>
    ) : key === "downloads" ? (
        <>
            <ProviderGroup svc={svc} kind="downloadclient" title="Download clients" noun="Download client" tags={tags}
                           description={`Where ${name} sends what it grabs`}/>
            <ConfigGroup svc={svc} resource="downloadclient" title="Download handling" description="Finished and failed downloads"/>
            <RemotePathMappings svc={svc}/>
        </>
    ) : key === "lists" ? (
        <>
            <ProviderGroup svc={svc} kind="importlist" title="Import lists" noun="Import list" tags={tags}
                           description={`Lists ${name} adds ${svc === "sonarr" ? "series" : "movies"} from automatically`}/>
            <ConfigGroup svc={svc} resource="importlist" title="List sync" description="What happens to titles that drop off your lists" choices={tagChoices}/>
            <ListExclusions svc={svc}/>
        </>
    ) : key === "connect" ? (
        <>
            <ProviderGroup svc={svc} kind="notification" title="Connections" noun="Connection" tags={tags}
                           description="Notifications and scripts run on grabs, imports, upgrades and more"/>
            <ProviderGroup svc={svc} kind="metadata" title="Metadata" noun="Metadata" tags={tags}
                           description="Metadata files written for media centers like Kodi"/>
        </>
    ) : key === "tags" ? (
        <Tags svc={svc} tags={tags} isLoading={tagsQuery.isLoading}/>
    ) : (
        <ConfigGroup svc={svc} resource="ui" title="Interface" description={`${name}'s own calendar, date and theme settings`}/>
    );

    return (
        <SectionPage>
            {configured ? <TabStrip tabs={TABS} selected={current} onChange={setTab} inset={12}/> : null}
            {/* Tabs seen stay mounted, hidden: moving along the tabs (which chooses them) keeps unsaved edits, and the hub still hears of them */}
            {[...visited].filter(k => configured || k === "connection").map(k => (
                <View key={k} style={k === current ? {gap: 20} : {display: "none"}}>{pane(k)}</View>
            ))}
        </SectionPage>
    );
}

export const SonarrSection = () => <ArrSection key="sonarr" svc="sonarr"/>;
export const RadarrSection = () => <ArrSection key="radarr" svc="radarr"/>;
