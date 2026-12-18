// Settings › Sonarr and Settings › Radarr, as the web's ArrSettingsPage:
// the connection, then everything in the arr's Settings menu that Playarr
// can change, in the arr's own order, a tab per part of it.
import {useMemo, useState} from "react";
import {Pressable, Text, View} from "react-native";
import {keepPreviousData, useQuery, useQueryClient} from "@tanstack/react-query";
import {ARR_NAME, arrApi, type ArrLookup, type ArrService, serverSettingsApi as sapi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, Sheet, Tabs} from "@playarr/ui-native";
import {ConfigGroup, FORMAT, gb, type Json, type Tag, useArr, useArrMutation} from "./arrKit";
import {ProviderGroup} from "./arrProviders";
import {CustomFormats, DelayProfiles, QualityDefinitions, QualityProfiles, ReleaseProfiles} from "./arrQuality";
import {ConnectionForm, useServiceSettings} from "./connection";
import {ask, Editor, EditorField, errorText, Group, humanize, Loading, Note, Problem, Screen, useDebounce} from "./kit";

/* Naming ─────────────────────────────────────────────────────────────────── */

/** The building blocks people use most; the arr accepts more. */
const TOKENS: Record<ArrService, { title: string; tokens: string[] }[]> = {
    sonarr: [
        {title: "Series", tokens: ["{Series Title}", "{Series CleanTitle}", "{Series TitleYear}", "{Series TitleThe}", "{Series Year}", "{TvdbId}", "{ImdbId}"]},
        {title: "Episode", tokens: ["{season:00}", "{episode:00}", "{absolute:000}", "{Air-Date}", "{Episode Title}", "{Episode CleanTitle}"]},
        {title: "Quality and release", tokens: ["{Quality Full}", "{Quality Title}", "{Custom Formats}", "{Release Group}", "{MediaInfo VideoCodec}", "{MediaInfo VideoDynamicRangeType}", "{MediaInfo AudioCodec}", "{MediaInfo AudioChannels}", "{Original Title}"]},
    ],
    radarr: [
        {title: "Movie", tokens: ["{Movie Title}", "{Movie CleanTitle}", "{Movie TitleThe}", "{Release Year}", "{Movie Collection}", "{TmdbId}", "{ImdbId}", "{Edition Tags}"]},
        {title: "Quality and release", tokens: ["{Quality Full}", "{Quality Title}", "{Custom Formats}", "{Release Group}", "{MediaInfo VideoCodec}", "{MediaInfo VideoDynamicRangeType}", "{MediaInfo AudioCodec}", "{MediaInfo AudioChannels}", "{Original Title}"]},
    ],
};

/** Adds a naming token to the end of a format. */
function TokenButton({svc, label, onPick}: { svc: ArrService; label: string; onPick: (token: string) => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button size="sm" variant="flat" pill icon="mdi:code-braces" accessibilityLabel={`Add a token to ${label}`} onPress={() => setOpen(true)}/>
            <Sheet isOpen={open} onClose={() => setOpen(false)} title={`Add to ${label}`}>
                {TOKENS[svc].map(g => (
                    <View key={g.title} className="gap-1.5">
                        <Text className="text-default-500 text-xs">{g.title}</Text>
                        <View className="flex-row flex-wrap gap-1.5">
                            {g.tokens.map(t => (
                                <Pressable key={t} accessibilityRole="button" onPress={() => {
                                    onPick(t);
                                    setOpen(false);
                                }} className="px-2 py-1.5 rounded-small bg-default-100">
                                    <Text className="text-foreground text-xs font-mono">{t}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                ))}
            </Sheet>
        </>
    );
}

/** The names the settings on screen would give, saved or not. */
function NamingExamples({svc, draft}: { svc: ArrService; draft: Json }) {
    const settled = useDebounce(draft, 500);
    const {data, isFetching, isError} = useQuery({
        queryKey: [svc, "naming-examples", settled],
        queryFn: () => arrApi.namingExamples(svc, settled),
        placeholderData: keepPreviousData,
        retry: false,
    });
    const names = Object.entries(data ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]);
    if (isError) return <Text className="text-warning text-xs px-4 py-3">The arr can't make names from this format. Check its tokens.</Text>;
    if (!names.length) return null;
    return (
        <View className="px-4 py-3 gap-2 bg-content2" style={{opacity: isFetching ? 0.6 : 1}}>
            <Text className="text-default-500 text-xs font-semibold">What names will look like</Text>
            {names.map(([key, name]) => (
                <View key={key} className="gap-0.5">
                    <Text className="text-default-500 text-xs">{humanize(key.replace(/Example$/, ""))}</Text>
                    <Text className="text-foreground text-sm">{name}</Text>
                </View>
            ))}
        </View>
    );
}

/* Root folders and remote path mappings ──────────────────────────────────── */

type RootFolder = { id: number; path: string; accessible?: boolean; freeSpace?: number; unmappedFolders?: unknown[] };

function RootFolders({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<RootFolder[]>(svc, "rootfolder");
    const [path, setPath] = useState("");
    const add = useArrMutation(svc, (p: string) => sapi.arrPost(svc, "rootfolder", {path: p}), "Root folder added");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `rootfolder/${id}`), "Root folder removed");
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">Where {svc === "sonarr" ? "series" : "movie"} folders are created</Text>
            <Group title="Root folders">
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? <Note>No root folders</Note> : data.map(r => (
                    <View key={r.id} className="flex-row items-center gap-3 pl-4 pr-2 py-3">
                        {r.accessible === false ? <Icon icon="mdi:alert" size={18} color={colors.warning.DEFAULT}/> : null}
                        <View className="flex-1 gap-0.5">
                            <Text className="text-foreground text-sm font-mono" numberOfLines={2}>{r.path}</Text>
                            <Text className="text-default-500 text-xs">{gb(r.freeSpace)} free · {r.unmappedFolders?.length ?? 0} unmapped folders</Text>
                        </View>
                        <Button size="sm" variant="light" color="danger" pill icon="mdi:delete-outline" accessibilityLabel={`Remove ${r.path}`}
                                onPress={() => ask(`Remove ${r.path}?`, "The folder and its files stay on disk.", "Remove", () => remove.mutate(r.id))}/>
                    </View>
                ))}
                <View className="flex-row items-center gap-2 px-4 py-3">
                    <View className="flex-1">
                        <Input value={path} onChangeText={setPath} placeholder={svc === "sonarr" ? "/data/media/tv" : "/data/media/movies"}
                               autoCapitalize="none" autoCorrect={false} accessibilityLabel="New root folder"/>
                    </View>
                    <Button variant="flat" color="primary" isDisabled={!path.trim()} isLoading={add.isPending}
                            onPress={() => add.mutate(path.trim(), {onSuccess: () => setPath("")})}>Add</Button>
                </View>
            </Group>
        </>
    );
}

type Mapping = { id?: number; host: string; remotePath: string; localPath: string };

function RemotePathMappings({svc}: { svc: ArrService }) {
    const {data, isLoading, error} = useArr<Mapping[]>(svc, "remotepathmapping");
    const [draft, setDraft] = useState<Mapping>({host: "", remotePath: "", localPath: ""});
    const add = useArrMutation(svc, (m: Mapping) => sapi.arrPost(svc, "remotepathmapping", m), "Mapping added");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `remotepathmapping/${id}`), "Mapping removed");
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">
                For download clients that see their files under a different path than {ARR_NAME[svc]} does
            </Text>
            <Group title="Remote path mappings">
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.map(m => (
                    <View key={m.id} className="flex-row items-center gap-3 pl-4 pr-2 py-3">
                        <View className="flex-1 gap-0.5">
                            <Text className="text-foreground text-sm font-medium">{m.host}</Text>
                            <Text className="text-default-500 text-xs font-mono">{m.remotePath} → {m.localPath}</Text>
                        </View>
                        <Button size="sm" variant="light" color="danger" pill icon="mdi:delete-outline" accessibilityLabel="Remove mapping"
                                onPress={() => ask("Remove this mapping?", `${m.host}: ${m.remotePath} → ${m.localPath}`, "Remove", () => m.id && remove.mutate(m.id))}/>
                    </View>
                ))}
                <View className="px-4 py-3 gap-3">
                    <Input label="Host" value={draft.host} onChangeText={host => setDraft({...draft, host})} autoCapitalize="none" autoCorrect={false}/>
                    <Input label="Remote path" value={draft.remotePath} onChangeText={remotePath => setDraft({...draft, remotePath})} autoCapitalize="none" autoCorrect={false}/>
                    <Input label="Local path" value={draft.localPath} onChangeText={localPath => setDraft({...draft, localPath})} autoCapitalize="none" autoCorrect={false}/>
                    <View className="flex-row">
                        <Button variant="flat" color="primary" isLoading={add.isPending}
                                isDisabled={!draft.host.trim() || !draft.remotePath.trim() || !draft.localPath.trim()}
                                onPress={() => add.mutate(draft, {onSuccess: () => setDraft({host: "", remotePath: "", localPath: ""})})}>Add mapping</Button>
                    </View>
                </View>
            </Group>
        </>
    );
}

/* Import list exclusions ─────────────────────────────────────────────────── */

/** Sonarr keeps `{tvdbId, title}`, Radarr `{tmdbId, movieTitle, movieYear}` under another name. */
type Exclusion = { id: number; tvdbId?: number; title?: string; tmdbId?: number; movieTitle?: string; movieYear?: number };
const exclusionPath = (svc: ArrService) => svc === "sonarr" ? "importlistexclusion" : "exclusions";
const exclusionTitle = (e: Exclusion) => e.title ?? e.movieTitle ?? "Untitled";
const EXCLUSION_PAGE = 20;

function AddExclusion({svc, existing, onClose}: { svc: ArrService; existing: Exclusion[]; onClose: () => void }) {
    const [term, setTerm] = useState("");
    const debounced = useDebounce(term, 400);
    // The web's useArrLookup, under its query key.
    const {data: found, isFetching} = useQuery({
        queryKey: [svc, "lookup", debounced],
        queryFn: () => arrApi.lookup(svc, debounced),
        enabled: debounced.trim().length > 0,
        staleTime: 10 * 60_000,
        retry: false,
    });
    const add = useArrMutation(svc, (m: ArrLookup) => sapi.arrPost(svc, exclusionPath(svc), svc === "sonarr"
        ? {tvdbId: m.tvdbId, title: m.title}
        : {tmdbId: m.tmdbId, movieTitle: m.title, movieYear: m.year ?? 0}), m => `${m.title} won't be added from lists`);
    const excluded = (m: ArrLookup) => existing.some(e => svc === "sonarr" ? e.tvdbId === m.tvdbId : e.tmdbId === m.tmdbId);
    const list = (found ?? []).filter(m => svc === "sonarr" ? m.tvdbId : m.tmdbId).slice(0, 15);
    return (
        <Editor isOpen onClose={onClose} title={`Exclude a ${svc === "sonarr" ? "series" : "movie"}`} subtitle="From import lists">
            <EditorField>
                <Input autoFocus value={term} onChangeText={setTerm} placeholder={svc === "sonarr" ? "Search for a series" : "Search for a movie"}/>
            </EditorField>
            {isFetching ? <Loading/> : null}
            {list.length ? (
                <Group title="Results">
                    {list.map(m => {
                        const done = excluded(m);
                        return (
                            <View key={`${m.tvdbId ?? m.tmdbId}`} className="flex-row items-center gap-3 px-4 py-3">
                                <View className="flex-1 gap-0.5">
                                    <Text className="text-foreground text-sm" numberOfLines={2}>
                                        {m.title}{m.year && !m.title.endsWith(`(${m.year})`) ? ` (${m.year})` : ""}
                                    </Text>
                                    {m.id != null ? <Text className="text-default-500 text-xs">Already in {ARR_NAME[svc]}</Text> : null}
                                </View>
                                <Button size="sm" variant="flat" color={done ? "default" : "danger"} isDisabled={done || add.isPending}
                                        onPress={() => add.mutate(m)}>{done ? "Excluded" : "Exclude"}</Button>
                            </View>
                        );
                    })}
                </Group>
            ) : debounced && !isFetching && found?.length === 0 ? <Note>Nothing found.</Note> : null}
        </Editor>
    );
}

function ListExclusions({svc}: { svc: ArrService }) {
    const path = exclusionPath(svc);
    const {data, isLoading, error} = useArr<Exclusion[]>(svc, path);
    const [filter, setFilter] = useState("");
    const [shownCount, setShownCount] = useState(EXCLUSION_PAGE);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [adding, setAdding] = useState(false);
    const remove = useArrMutation(svc, async (ids: number[]) => {
        for (const id of ids) await sapi.arrDelete(svc, `${path}/${id}`);
    }, ids => ids.length === 1 ? "Exclusion removed" : `${ids.length} exclusions removed`);
    const confirm = (ids: number[]) => ask(ids.length === 1 ? "Remove this exclusion?" : `Remove ${ids.length} exclusions?`,
        "Your import lists may add these titles again the next time they sync.", "Remove",
        () => remove.mutate(ids, {onSuccess: () => setSelected(new Set())}));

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
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">{svc === "sonarr" ? "Series" : "Movies"} your import lists never add, even when a list has them</Text>
            <Group title={data ? `List exclusions · ${data.length}` : "List exclusions"}
                   right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => setAdding(true)}>Add</Button>}>
                {isLoading ? <Loading/> : !data ? <Problem text={errorText(error)}/> : data.length === 0 ? (
                    <Note>None yet. Titles you delete with "don't add them again" land here too.</Note>
                ) : (
                    <View className="px-4 py-3 gap-2">
                        <Input value={filter} onChangeText={v => {
                            setFilter(v);
                            setShownCount(EXCLUSION_PAGE);
                        }} placeholder="Filter"/>
                        {selected.size > 0 ? (
                            <View className="flex-row items-center gap-2">
                                <Text className="flex-1 text-default-500 text-xs">{selected.size} selected</Text>
                                <Button size="sm" variant="light" onPress={() => setSelected(new Set())}>Clear</Button>
                                <Button size="sm" variant="flat" color="danger" icon="mdi:delete-outline" isLoading={remove.isPending}
                                        onPress={() => confirm([...selected])}>{`Remove ${selected.size}`}</Button>
                            </View>
                        ) : null}
                    </View>
                )}
                {shown.slice(0, shownCount).map(e => {
                    const on = selected.has(e.id);
                    return (
                        <Pressable key={e.id} onPress={() => toggle(e.id)} accessibilityRole="checkbox" accessibilityState={{checked: on}}
                                   className="flex-row items-center gap-3 pl-4 pr-2 py-2.5">
                            <Icon icon={on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} size={20} color={on ? colors.primary.DEFAULT : colors.default[400]}/>
                            <View className="flex-1 gap-0.5">
                                <Text className="text-foreground text-sm" numberOfLines={2}>{exclusionTitle(e)}{e.movieYear ? ` (${e.movieYear})` : ""}</Text>
                                <Text className="text-default-500 text-xs">{idName} {e.tvdbId ?? e.tmdbId ?? "–"}</Text>
                            </View>
                            <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel={`Remove ${exclusionTitle(e)}`} onPress={() => confirm([e.id])}/>
                        </Pressable>
                    );
                })}
                {shown.length > shownCount ? (
                    <View className="px-4 py-3 items-center">
                        <Button size="sm" variant="flat" onPress={() => setShownCount(c => c + EXCLUSION_PAGE)}>{`Show more (${shown.length - shownCount} left)`}</Button>
                    </View>
                ) : null}
            </Group>
            {adding ? <AddExclusion svc={svc} existing={data ?? []} onClose={() => setAdding(false)}/> : null}
        </>
    );
}

/* Tags ───────────────────────────────────────────────────────────────────── */

type TagDetail = Tag & Record<string, number[] | number | string>;
const USES: [string, string, string][] = [
    ["seriesIds", "series", "series"], ["movieIds", "movie", "movies"], ["indexerIds", "indexer", "indexers"],
    ["downloadClientIds", "download client", "download clients"], ["notificationIds", "connection", "connections"],
    ["importListIds", "import list", "import lists"], ["delayProfileIds", "delay profile", "delay profiles"],
    ["releaseProfileIds", "release profile", "release profiles"], ["autoTagIds", "auto tag", "auto tags"],
];

function uses(t?: TagDetail): string[] {
    if (!t) return [];
    return USES.flatMap(([key, one, many]) => {
        const n = Array.isArray(t[key]) ? (t[key] as number[]).length : 0;
        return n ? [`${n} ${n === 1 ? one : many}`] : [];
    });
}

/** The arrs take lowercase letters, digits and dashes. */
const tagLabel = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");
const validTag = (s: string) => /^[a-z0-9-]{1,64}$/.test(s);

function Tags({svc, tags, isLoading}: { svc: ArrService; tags: Tag[]; isLoading: boolean }) {
    const {data: details = []} = useArr<TagDetail[]>(svc, "tag/detail");
    const [label, setLabel] = useState("");
    const [renaming, setRenaming] = useState<{ tag: Tag; label: string } | null>(null);
    const create = useArrMutation(svc, (l: string) => sapi.arrPost(svc, "tag", {label: l}), l => `Added ${l}`);
    const rename = useArrMutation(svc, (t: Tag) => sapi.arrPut(svc, `tag/${t.id}`, t), "Tag renamed");
    const remove = useArrMutation(svc, (id: number) => sapi.arrDelete(svc, `tag/${id}`), "Tag deleted");
    const detail = (id: number) => details.find(d => d.id === id);
    const next = tagLabel(label);
    return (
        <>
            <Text className="text-default-500 text-sm px-5 -mb-3">Tags tie series or movies to profiles, indexers, clients and connections</Text>
            <Group title="Tags">
                <View className="flex-row items-start gap-2 px-4 py-3">
                    <View className="flex-1">
                        <Input value={label} onChangeText={setLabel} placeholder="New tag" autoCapitalize="none" autoCorrect={false}
                               error={label && !validTag(next) ? "Letters, digits and dashes" : undefined}
                               onSubmitEditing={() => validTag(next) && create.mutate(next, {onSuccess: () => setLabel("")})}/>
                    </View>
                    <Button variant="flat" color="primary" isDisabled={!validTag(next)} isLoading={create.isPending}
                            onPress={() => create.mutate(next, {onSuccess: () => setLabel("")})}>Add</Button>
                </View>
                {isLoading ? <Loading/> : tags.length === 0 ? <Note>No tags.</Note>
                    : [...tags].sort((a, b) => a.label.localeCompare(b.label, undefined, {numeric: true})).map(t => {
                        const used = uses(detail(t.id));
                        if (renaming?.tag.id === t.id) {
                            const l = tagLabel(renaming.label);
                            return (
                                <View key={t.id} className="flex-row items-start gap-2 px-4 py-3">
                                    <View className="flex-1">
                                        <Input autoFocus value={renaming.label} onChangeText={v => setRenaming({tag: t, label: v})} autoCapitalize="none"
                                               accessibilityLabel={`Rename ${t.label}`} error={!validTag(l) ? "Letters, digits and dashes" : undefined}/>
                                    </View>
                                    <Button variant="light" pill icon="mdi:close" accessibilityLabel="Cancel" onPress={() => setRenaming(null)}/>
                                    <Button color="primary" pill icon="mdi:check" accessibilityLabel="Save" isLoading={rename.isPending} isDisabled={!validTag(l)}
                                            onPress={() => rename.mutate({...t, label: l}, {onSuccess: () => setRenaming(null)})}/>
                                </View>
                            );
                        }
                        return (
                            <View key={t.id} className="flex-row items-center gap-2 pl-4 pr-2 py-2.5">
                                <View className="flex-1 gap-1">
                                    <Chip icon="mdi:tag-outline">{t.label}</Chip>
                                    <Text className="text-default-500 text-xs" numberOfLines={2}>{used.length ? used.join(" · ") : "Not used"}</Text>
                                </View>
                                <Button size="sm" variant="light" pill icon="mdi:pencil-outline" accessibilityLabel={`Rename ${t.label}`}
                                        onPress={() => setRenaming({tag: t, label: t.label})}/>
                                <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${t.label}`}
                                        onPress={() => ask(`Delete the tag ${t.label}?`, used.length
                                            ? `It's taken off ${used.join(", ")}. Indexers, clients, connections and profiles that had only this tag then apply to every title.`
                                            : "Nothing uses it.", "Delete", () => remove.mutate(t.id))}/>
                            </View>
                        );
                    })}
            </Group>
        </>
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

export function ArrSection({svc}: { svc: ArrService }) {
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

    return (
        <View className="flex-1">
            {configured ? <View className="px-3 pb-2"><Tabs tabs={TABS} selected={current} onChange={setTab}/></View> : null}
            <Screen refreshing={settings.isRefetching} onRefresh={() => {
                void settings.refetch();
                void qc.invalidateQueries({queryKey: ["arr-settings", svc]});
            }}>
                {current === "connection" ? (
                    <>
                        <ConnectionForm service={svc}/>
                        {settings.isLoading ? <Loading/> : !configured
                            ? <Note>{`Connect ${name} to see and change its settings here.`}</Note> : null}
                    </>
                ) : current === "media" ? (
                    <>
                        <ConfigGroup svc={svc} resource="mediamanagement" title="Media management"
                                     description="Importing, file handling, permissions and the recycle bin"/>
                        <RootFolders svc={svc}/>
                        <ConfigGroup svc={svc} resource="naming" title="Naming" description="How files and folders are named when they're imported"
                                     header={draft => <NamingExamples svc={svc} draft={draft}/>}
                                     decorate={(f, draft, set) => FORMAT.test(f.key) && f.kind !== "select" ? {
                                         ...f, kind: "text",
                                         action: <TokenButton svc={svc} label={f.label} onPick={t => set(f.key, `${draft[f.key] ?? ""}${t}`)}/>,
                                     } : f}/>
                    </>
                ) : current === "quality" ? (
                    <>
                        <QualityProfiles svc={svc}/>
                        <QualityDefinitions svc={svc}/>
                        <CustomFormats svc={svc}/>
                        <DelayProfiles svc={svc} tags={tags}/>
                        {svc === "sonarr" ? <ReleaseProfiles svc={svc} tags={tags}/> : null}
                    </>
                ) : current === "indexers" ? (
                    <>
                        <ProviderGroup svc={svc} kind="indexer" title="Indexers" noun="Indexer" tags={tags} description="Where releases are searched for"/>
                        <ConfigGroup svc={svc} resource="indexer" title="Indexer options" description="Retention, size limits and how often RSS feeds are checked"/>
                    </>
                ) : current === "downloads" ? (
                    <>
                        <ProviderGroup svc={svc} kind="downloadclient" title="Download clients" noun="Download client" tags={tags}
                                       description={`Where ${name} sends what it grabs`}/>
                        <ConfigGroup svc={svc} resource="downloadclient" title="Download handling" description="Finished and failed downloads"/>
                        <RemotePathMappings svc={svc}/>
                    </>
                ) : current === "lists" ? (
                    <>
                        <ProviderGroup svc={svc} kind="importlist" title="Import lists" noun="Import list" tags={tags}
                                       description={`Lists ${name} adds ${svc === "sonarr" ? "series" : "movies"} from automatically`}/>
                        <ConfigGroup svc={svc} resource="importlist" title="List sync" description="What happens to titles that drop off your lists" choices={tagChoices}/>
                        <ListExclusions svc={svc}/>
                    </>
                ) : current === "connect" ? (
                    <>
                        <ProviderGroup svc={svc} kind="notification" title="Connections" noun="Connection" tags={tags}
                                       description="Notifications and scripts run on grabs, imports, upgrades and more"/>
                        <ProviderGroup svc={svc} kind="metadata" title="Metadata" noun="Metadata" tags={tags}
                                       description="Metadata files written for media centers like Kodi"/>
                    </>
                ) : current === "tags" ? (
                    <Tags svc={svc} tags={tags} isLoading={tagsQuery.isLoading}/>
                ) : (
                    <ConfigGroup svc={svc} resource="ui" title="Interface" description={`${name}'s own calendar, date and theme settings`}/>
                )}
            </Screen>
        </View>
    );
}
