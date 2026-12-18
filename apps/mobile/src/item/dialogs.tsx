// The sheets the item menu opens, the phone's versions of the web's modals in
// apps/web/src/components/media (SaveToListModal, FixMatchModal,
// EditMetadataModal, VersionsModal, AddSubtitlesModal, MediaInfoModal,
// OptimizeModal, DeleteMediaModal) and of ManualSearchModal and HistoryModal
// for Sonarr and Radarr. Each is a Sheet; the server checks every permission.
import {type ReactNode, useState} from "react";
import {ActivityIndicator, Alert, Image, Pressable, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    api, ARR_NAME, arrApi, type ArrService, optimizeApi, type Preset, plexApi, type PlexMediaItem, type RadarrMovie, type ReleaseResource,
    type SonarrSeries, useRadarrProfiles, useRadarrReleases, useSonarrProfiles, useSonarrReleases, versionDetail, versionName,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, Sheet, toast} from "@playarr/ui-native";
import {art, formatBytes} from "@playarr/app-native";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

/** A sheet whose body scrolls, so long lists fit on a phone. */
function ListSheet({title, onClose, children, actions}: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
    const {height} = useWindowDimensions();
    return (
        <Sheet isOpen onClose={onClose} title={title} actions={actions}>
            <ScrollView style={{maxHeight: height * 0.6}} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-1">
                {children}
            </ScrollView>
        </Sheet>
    );
}

function Row({icon, title, detail, right, onPress, danger}: {
    icon?: string; title: string; detail?: string | null; right?: ReactNode; onPress?: () => void; danger?: boolean;
}) {
    return (
        <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined}
                   className="flex-row items-center gap-3 py-3 px-1 rounded-medium active:bg-content2">
            {icon ? <Icon icon={icon} size={22} color={danger ? colors.danger.DEFAULT : colors.default[500]}/> : null}
            <View className="flex-1">
                <Text className="text-base" style={{color: danger ? colors.danger.DEFAULT : colors.foreground}} numberOfLines={2}>{title}</Text>
                {detail ? <Text className="text-default-500 text-xs" numberOfLines={3}>{detail}</Text> : null}
            </View>
            {right}
        </Pressable>
    );
}

function Loading() {
    return <View className="py-8 items-center"><ActivityIndicator color={colors.primary.DEFAULT}/></View>;
}

/* Playlists ──────────────────────────────────────────────────────────────── */

export function PlaylistSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const [name, setName] = useState("");
    const {data, isLoading} = useQuery({queryKey: ["plex", "playlists"], queryFn: plexApi.getPlaylists});
    const add = useMutation({
        mutationFn: async (target: { id?: string; title: string }) => {
            if (target.id) await plexApi.addToPlaylist(target.id, [item.ratingKey]);
            else await plexApi.createPlaylist(target.title, [item.ratingKey]);
            return target.title;
        },
        onSuccess: title => {
            toast.success(`Added to ${title}`);
            void qc.invalidateQueries({queryKey: ["plex", "playlists"]});
            onClose();
        },
        onError: err,
    });
    const lists = (data ?? []).filter(p => !p.smart && (p as { playlistType?: string }).playlistType !== "audio");
    return (
        <ListSheet title="Add to playlist" onClose={onClose}>
            <View className="flex-row gap-2 items-end pb-2">
                <View className="flex-1"><Input placeholder="New playlist" value={name} onChangeText={setName}/></View>
                <Button color="primary" icon="mdi:plus" isDisabled={!name.trim()} isLoading={add.isPending && !add.variables?.id}
                        onPress={() => add.mutate({title: name.trim()})}>Create</Button>
            </View>
            {isLoading ? <Loading/> : lists.map(p => (
                <Row key={p.ratingKey} icon="mdi:playlist-play" title={p.title}
                     detail={(p as { leafCount?: number }).leafCount != null ? `${(p as { leafCount?: number }).leafCount} items` : undefined}
                     right={add.isPending && add.variables?.id === p.ratingKey ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
                     onPress={() => add.mutate({id: p.ratingKey, title: p.title})}/>
            ))}
        </ListSheet>
    );
}

/* Collections ────────────────────────────────────────────────────────────── */

export function CollectionSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const section = String(item.librarySectionID ?? "");
    const [name, setName] = useState("");
    const {data, isLoading} = useQuery({queryKey: ["plex", "collections", section], queryFn: () => plexApi.getLibraryCollections(section), enabled: !!section});
    const [member, setMember] = useState(() => new Set((item.Collection ?? []).map(c => c.tag)));
    const change = useMutation({
        mutationFn: async ({id, title, on}: { id?: string; title: string; on: boolean }) => {
            if (!id) await plexApi.createCollection({sectionId: section, title, itemType: item.type === "show" ? "show" : "movie", ratingKeys: [item.ratingKey]});
            else if (on) await plexApi.addToCollection(id, [item.ratingKey]);
            else await plexApi.removeFromCollection(id, item.ratingKey);
            return {title, on};
        },
        onSuccess: ({title, on}) => {
            setMember(m => {
                const next = new Set(m);
                if (on) next.add(title); else next.delete(title);
                return next;
            });
            setName("");
            toast.success(on ? `Added to ${title}` : `Removed from ${title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
        },
        onError: err,
    });
    const smart = (c: { smart?: boolean | string }) => c.smart === true || c.smart === "1";
    return (
        <ListSheet title="Collections" onClose={onClose}>
            <View className="flex-row gap-2 items-end pb-2">
                <View className="flex-1"><Input placeholder="New collection" value={name} onChangeText={setName}/></View>
                <Button color="primary" icon="mdi:plus" isDisabled={!name.trim()} isLoading={change.isPending && !change.variables?.id}
                        onPress={() => change.mutate({title: name.trim(), on: true})}>Create</Button>
            </View>
            {isLoading ? <Loading/> : (data ?? []).filter(c => !smart(c as { smart?: boolean | string })).map(c => {
                const on = member.has(c.title);
                return (
                    <Row key={c.ratingKey} icon="mdi:folder-multiple-image" title={c.title}
                         detail={c.childCount != null ? `${c.childCount} titles` : undefined}
                         right={<Icon icon={on ? "mdi:check-circle" : "mdi:circle-outline"} size={22} color={on ? colors.primary.DEFAULT : colors.default[400]}/>}
                         onPress={() => change.mutate({id: c.ratingKey, title: c.title, on: !on})}/>
                );
            })}
        </ListSheet>
    );
}

/* Fix match ──────────────────────────────────────────────────────────────── */

export function MatchSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const [title, setTitle] = useState(item.title);
    const [year, setYear] = useState(item.year ? String(item.year) : "");
    const [asked, setAsked] = useState<{ title: string; year?: number }>({title: item.title, year: item.year});
    const {data, isFetching} = useQuery({
        queryKey: ["plex", "matches", item.ratingKey, asked],
        queryFn: () => plexApi.searchMatches(item.ratingKey, asked),
    });
    const apply = useMutation({
        mutationFn: (m: { guid: string; name: string; year?: number }) => plexApi.applyMatch(item.ratingKey, m),
        onSuccess: (_, m) => {
            toast.success(`Matched to ${m.name}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
            onClose();
        },
        onError: err,
    });
    const unmatch = useMutation({
        mutationFn: () => plexApi.unmatch(item.ratingKey),
        onSuccess: () => {
            toast.success("Unmatched");
            void qc.invalidateQueries({queryKey: ["plex"]});
            onClose();
        },
        onError: err,
    });
    return (
        <ListSheet title="Fix match" onClose={onClose}
                   actions={<Button variant="flat" color="danger" isLoading={unmatch.isPending} onPress={() => unmatch.mutate()}>Unmatch</Button>}>
            <View className="flex-row gap-2 items-end pb-2">
                <View className="flex-1"><Input label="Title" value={title} onChangeText={setTitle} returnKeyType="search"
                                                onSubmitEditing={() => setAsked({title, year: Number(year) || undefined})}/></View>
                <View className="w-20"><Input label="Year" value={year} onChangeText={setYear} keyboardType="number-pad"/></View>
                <Button icon="mdi:magnify" accessibilityLabel="Search" onPress={() => setAsked({title, year: Number(year) || undefined})}/>
            </View>
            {isFetching ? <Loading/> : (data ?? []).map(m => (
                <Pressable key={m.guid} onPress={() => apply.mutate({guid: m.guid, name: m.name, year: m.year})} accessibilityRole="button"
                           className="flex-row gap-3 py-2 px-1 rounded-medium active:bg-content2">
                    <View className="w-12 aspect-[2/3] rounded-small overflow-hidden bg-content2">
                        {m.thumb ? <Image source={{uri: m.thumb}} className="w-full h-full"/> : null}
                    </View>
                    <View className="flex-1 gap-0.5">
                        <Text className="text-foreground text-base" numberOfLines={1}>{m.name}{m.year ? ` (${m.year})` : ""}</Text>
                        {m.summary ? <Text className="text-default-500 text-xs" numberOfLines={2}>{m.summary}</Text> : null}
                        <View className="flex-row gap-1.5">
                            {m.score != null ? <Chip>{`${m.score}%`}</Chip> : null}
                            {m.matched ? <Chip color="success">Current</Chip> : null}
                        </View>
                    </View>
                    {apply.isPending && apply.variables?.guid === m.guid ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
                </Pressable>
            ))}
            {!isFetching && data && !data.length ? <Text className="text-default-500 text-sm py-4 text-center">No matches. Try another title or year.</Text> : null}
        </ListSheet>
    );
}

/* Edit details ───────────────────────────────────────────────────────────── */

const FIELDS: { key: string; label: string; types: string[]; multiline?: boolean }[] = [
    {key: "title", label: "Title", types: ["movie", "show", "season", "episode", "collection"]},
    {key: "titleSort", label: "Sort title", types: ["movie", "show", "episode", "collection"]},
    {key: "originalTitle", label: "Original title", types: ["movie", "show"]},
    {key: "originallyAvailableAt", label: "Release date (YYYY-MM-DD)", types: ["movie", "show", "episode"]},
    {key: "contentRating", label: "Content rating", types: ["movie", "show", "episode"]},
    {key: "studio", label: "Studio or network", types: ["movie", "show"]},
    {key: "tagline", label: "Tagline", types: ["movie", "show"]},
    {key: "summary", label: "Summary", types: ["movie", "show", "season", "episode", "collection"], multiline: true},
];

export function EditSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const fields = FIELDS.filter(f => f.types.includes(item.type));
    const initial = Object.fromEntries(fields.map(f => [f.key, String((item as unknown as Record<string, unknown>)[f.key] ?? "")]));
    const [values, setValues] = useState(initial);
    const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== initial[k]));
    const save = useMutation({
        // Editing a field locks it, as on the web, so Plex's next refresh keeps it
        mutationFn: () => plexApi.editMetadata(item.ratingKey, {
            fields: changed, locks: Object.fromEntries(Object.keys(changed).map(k => [k, true])),
        }),
        onSuccess: () => {
            toast.success("Saved");
            void qc.invalidateQueries({queryKey: ["plex"]});
            onClose();
        },
        onError: err,
    });
    return (
        <ListSheet title="Edit details" onClose={onClose}
                   actions={<Button color="primary" isDisabled={!Object.keys(changed).length} isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>}>
            <View className="gap-3">
                {fields.map(f => (
                    <Input key={f.key} label={f.label} value={values[f.key]} multiline={f.multiline}
                           onChangeText={v => setValues(s => ({...s, [f.key]: v}))}/>
                ))}
            </View>
        </ListSheet>
    );
}

/* Versions ───────────────────────────────────────────────────────────────── */

export function VersionsSheet({item, canEdit, canDelete, onClose}: { item: PlexMediaItem; canEdit: boolean; canDelete: boolean; onClose: () => void }) {
    const qc = useQueryClient();
    const media = item.Media ?? [];
    const done = (text: string) => {
        toast.success(text);
        void qc.invalidateQueries({queryKey: ["plex"]});
    };
    const split = useMutation({mutationFn: () => plexApi.splitItem(item.ratingKey), onSuccess: () => {
        done("Split into separate titles");
        onClose();
    }, onError: err});
    const remove = useMutation({mutationFn: (id: number) => plexApi.deleteVersion(item.ratingKey, id), onSuccess: () => done("Version deleted"), onError: err});
    const confirm = (id: number, name: string) => Alert.alert(`Delete ${name}?`, "Its files are deleted from the disk. This can't be undone.", [
        {text: "Cancel", style: "cancel"},
        {text: "Delete", style: "destructive", onPress: () => remove.mutate(id)},
    ]);
    return (
        <ListSheet title="Versions" onClose={onClose}
                   actions={canEdit && media.length > 1 && item.type !== "episode"
                       ? <Button variant="flat" icon="mdi:call-split" isLoading={split.isPending} onPress={() => split.mutate()}>Split apart</Button> : undefined}>
            {media.map(m => {
                const name = versionName(m);
                return (
                    <Row key={m.id} icon="mdi:file-video-outline" title={name} detail={[versionDetail(m), m.Part?.[0]?.file].filter(Boolean).join("\n")}
                         right={canDelete && media.length > 1
                             ? <Button variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${name}`}
                                       isLoading={remove.isPending && remove.variables === m.id} onPress={() => confirm(m.id, name)}/> : null}/>
                );
            })}
        </ListSheet>
    );
}

/* Subtitles ──────────────────────────────────────────────────────────────── */

const LANGUAGES: [string, string][] = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"],
    ["pt", "Portuguese"], ["nl", "Dutch"], ["sv", "Swedish"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"]];

export function SubtitlesSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const [language, setLanguage] = useState("en");
    const [sdh, setSdh] = useState(false);
    const [forced, setForced] = useState(false);
    const {data, isFetching, error} = useQuery({
        queryKey: ["plex", "subtitles", item.ratingKey, language, sdh, forced],
        queryFn: () => plexApi.searchSubtitles(item.ratingKey, {language, sdh, forced}),
    });
    const add = useMutation({
        mutationFn: (key: string) => plexApi.downloadSubtitles(item.ratingKey, key),
        onSuccess: () => {
            toast.success("Subtitles added");
            void qc.invalidateQueries({queryKey: ["plex", "metadata", item.ratingKey]});
            onClose();
        },
        onError: err,
    });
    return (
        <ListSheet title="Add subtitles" onClose={onClose}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 pb-2">
                {LANGUAGES.map(([code, name]) => (
                    <Button key={code} size="sm" pill variant={code === language ? "solid" : "flat"} color={code === language ? "primary" : "default"}
                            onPress={() => setLanguage(code)}>{name}</Button>
                ))}
            </ScrollView>
            <View className="flex-row items-center justify-between">
                <Text className="text-foreground text-sm">For the deaf and hard of hearing</Text>
                <Switch value={sdh} onValueChange={setSdh} trackColor={{true: colors.primary.DEFAULT}}/>
            </View>
            <View className="flex-row items-center justify-between pb-2">
                <Text className="text-foreground text-sm">Only foreign parts</Text>
                <Switch value={forced} onValueChange={setForced} trackColor={{true: colors.primary.DEFAULT}}/>
            </View>
            {isFetching ? <Loading/> : error ? <Text className="text-danger text-sm">{(error as Error).message}</Text> : (data ?? []).map(s => (
                <Row key={s.key} icon="mdi:subtitles-outline" title={s.title}
                     detail={[s.provider, s.format?.toUpperCase(), s.downloads != null ? `${s.downloads} downloads` : null, s.perfectMatch ? "Matches the file" : null].filter(Boolean).join(" · ")}
                     right={add.isPending && add.variables === s.key ? <ActivityIndicator color={colors.primary.DEFAULT}/> : <Icon icon="mdi:download" size={20} color={colors.default[500]}/>}
                     onPress={() => add.mutate(s.key)}/>
            ))}
            {!isFetching && data && !data.length ? <Text className="text-default-500 text-sm py-4 text-center">None found in this language.</Text> : null}
        </ListSheet>
    );
}

/* Media info ─────────────────────────────────────────────────────────────── */

const KIND: Record<number, string> = {1: "Video", 2: "Audio", 3: "Subtitles"};

export function InfoSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    return (
        <ListSheet title="Media info" onClose={onClose}>
            {(item.Media ?? []).map(m => (
                <View key={m.id} className="gap-2 pb-4">
                    <Text className="text-foreground text-base font-semibold">{versionName(m)}</Text>
                    <Text className="text-default-500 text-xs">{versionDetail(m)}</Text>
                    {(m.Part ?? []).map(p => (
                        <View key={p.id} className="gap-1.5 bg-content2 rounded-medium p-3">
                            <Text className="text-foreground text-xs" selectable>{p.file}</Text>
                            <Text className="text-default-500 text-xs">{formatBytes(p.size)}{p.container ? ` · ${p.container.toUpperCase()}` : ""}</Text>
                            {(p.Stream ?? []).map(s => (
                                <Text key={s.id} className="text-default-600 text-xs">
                                    <Text className="text-default-500">{KIND[s.streamType] ?? "Stream"}: </Text>
                                    {s.extendedDisplayTitle ?? s.displayTitle}
                                </Text>
                            ))}
                        </View>
                    ))}
                </View>
            ))}
        </ListSheet>
    );
}

/* Optimize ───────────────────────────────────────────────────────────────── */

const PRESETS: { key: Preset; title: string; detail: string }[] = [
    {key: "mobile", title: "Optimized for mobile", detail: "Smaller files that stream well on phones"},
    {key: "tv", title: "Optimized for TV", detail: "Full quality for televisions"},
    {key: "original", title: "Original quality", detail: "Same quality, in a format most players play directly"},
];

export function OptimizeSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const [preset, setPreset] = useState<Preset>("mobile");
    const create = useMutation({
        mutationFn: () => optimizeApi.create({rating_key: item.ratingKey, preset}),
        onSuccess: () => {
            toast.success("Plex will optimize it");
            onClose();
        },
        onError: err,
    });
    return (
        <ListSheet title="Optimize" onClose={onClose}
                   actions={<Button color="primary" isLoading={create.isPending} onPress={() => create.mutate()}>Optimize</Button>}>
            {PRESETS.map(p => (
                <Row key={p.key} title={p.title} detail={p.detail} onPress={() => setPreset(p.key)}
                     right={<Icon icon={p.key === preset ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} size={22}
                                  color={p.key === preset ? colors.primary.DEFAULT : colors.default[400]}/>}/>
            ))}
        </ListSheet>
    );
}

/* Delete from disk ───────────────────────────────────────────────────────── */

export function DeleteSheet({item, onClose, onDeleted}: { item: PlexMediaItem; onClose: () => void; onDeleted: () => void }) {
    const qc = useQueryClient();
    const {data, isLoading, error} = useQuery({queryKey: ["plex", "deletion", item.ratingKey], queryFn: () => plexApi.deletionPreview(item.ratingKey)});
    const remove = useMutation({
        mutationFn: () => plexApi.deleteItem(item.ratingKey),
        onSuccess: () => {
            toast.success(`Deleted ${item.title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
            onDeleted();
        },
        onError: err,
    });
    return (
        <ListSheet title={`Delete ${item.title}?`} onClose={onClose}
                   actions={<>
                       <Button variant="flat" onPress={onClose}>Cancel</Button>
                       <Button color="danger" isDisabled={!data?.allowed} isLoading={remove.isPending} onPress={() => remove.mutate()}>Delete from disk</Button>
                   </>}>
            {isLoading ? <Loading/> : error ? <Text className="text-danger text-sm">{(error as Error).message}</Text> : data ? (
                <View className="gap-2">
                    <Text className="text-foreground text-sm">
                        {data.allowed
                            ? `${data.fileCount} ${data.fileCount === 1 ? "file" : "files"}, ${formatBytes(data.totalSize)}, are deleted from the disk. This can't be undone.`
                            : "Plex doesn't allow deleting media. Turn on \"Allow media deletion\" in Plex's settings first."}
                    </Text>
                    {data.files.slice(0, 20).map(f => <Text key={f.path} className="text-default-500 text-xs" numberOfLines={2}>{f.path}</Text>)}
                    {data.files.length > 20 ? <Text className="text-default-500 text-xs">and {data.files.length - 20} more</Text> : null}
                </View>
            ) : null}
        </ListSheet>
    );
}

/* Sonarr and Radarr ──────────────────────────────────────────────────────── */

export type SearchTarget = { radarrMovieId?: number; sonarrSeriesId?: number; sonarrSeasonNumber?: number; sonarrEpisodeId?: number };

function ago(r: ReleaseResource): string {
    if (r.age >= 1) return `${r.age} d`;
    if (r.ageHours >= 1) return `${Math.round(r.ageHours)} h`;
    return `${Math.round(r.ageMinutes)} min`;
}

export function ReleasesSheet({svc, target, title, onClose}: { svc: ArrService; target: SearchTarget; title: string; onClose: () => void }) {
    const movies = useRadarrReleases(svc === "radarr" ? target.radarrMovieId ?? null : null);
    const shows = useSonarrReleases(svc === "sonarr" ? {
        episodeId: target.sonarrEpisodeId, seriesId: target.sonarrSeriesId, seasonNumber: target.sonarrSeasonNumber,
    } : null);
    const q = svc === "radarr" ? movies : shows;
    const grab = useMutation({
        mutationFn: (r: ReleaseResource) => api.post(`/${svc}/release`, {guid: r.guid, indexerId: r.indexerId}),
        onSuccess: (_, r) => toast.success(`Grabbed ${r.title}`),
        onError: err,
    });
    const releases = [...(q.data ?? [])].sort((a, b) => Number(b.approved) - Number(a.approved) || (b.customFormatScore ?? 0) - (a.customFormatScore ?? 0));
    return (
        <ListSheet title={`Search: ${title}`} onClose={onClose}>
            {q.isLoading ? <Loading/> : q.error ? <Text className="text-danger text-sm">{(q.error as Error).message}</Text> : releases.map(r => (
                <View key={r.guid} className="flex-row gap-3 py-2.5 border-b border-divider">
                    <View className="flex-1 gap-1">
                        <Text className="text-foreground text-sm" numberOfLines={2}>{r.title}</Text>
                        <Text className="text-default-500 text-xs">
                            {[r.quality?.quality?.name, formatBytes(r.size), ago(r), r.indexer,
                                r.protocol === "torrent" && r.seeders != null ? `${r.seeders} seeders` : null].filter(Boolean).join(" · ")}
                        </Text>
                        {!r.approved && r.rejections?.length ? <Text className="text-warning text-xs" numberOfLines={2}>{r.rejections.join("; ")}</Text> : null}
                    </View>
                    <Button variant="flat" color={r.approved ? "primary" : "default"} pill icon="mdi:download" accessibilityLabel="Grab release"
                            isLoading={grab.isPending && grab.variables?.guid === r.guid} onPress={() => grab.mutate(r)}/>
                </View>
            ))}
            {!q.isLoading && !q.error && !releases.length ? <Text className="text-default-500 text-sm py-4 text-center">No releases found.</Text> : null}
        </ListSheet>
    );
}

export function HistorySheet({svc, mediaId, title, onClose}: { svc: ArrService; mediaId: number; title: string; onClose: () => void }) {
    const {data, isLoading, error} = useQuery({
        queryKey: [svc, "history", mediaId],
        queryFn: () => arrApi.history(svc, 1, 50, "all", mediaId),
    });
    const EVENT: Record<string, { label: string; icon: string }> = {
        grabbed: {label: "Grabbed", icon: "mdi:download"},
        downloadFolderImported: {label: "Imported", icon: "mdi:check"},
        downloadFailed: {label: "Failed", icon: "mdi:alert-circle-outline"},
        movieFileDeleted: {label: "File deleted", icon: "mdi:delete-outline"},
        episodeFileDeleted: {label: "File deleted", icon: "mdi:delete-outline"},
        movieFileRenamed: {label: "Renamed", icon: "mdi:rename-outline"},
        episodeFileRenamed: {label: "Renamed", icon: "mdi:rename-outline"},
    };
    return (
        <ListSheet title={`History: ${title}`} onClose={onClose}>
            {isLoading ? <Loading/> : error ? <Text className="text-danger text-sm">{(error as Error).message}</Text> : (data?.records ?? []).map(h => {
                const e = EVENT[h.eventType] ?? {label: h.eventType, icon: "mdi:history"};
                return (
                    <Row key={h.id} icon={e.icon} title={e.label}
                         detail={[h.sourceTitle, h.quality?.quality?.name, new Date(h.date).toLocaleString()].filter(Boolean).join("\n")}/>
                );
            })}
            {!isLoading && !error && !data?.records.length ? <Text className="text-default-500 text-sm py-4 text-center">Nothing yet.</Text> : null}
        </ListSheet>
    );
}

type ArrMedia = SonarrSeries | RadarrMovie;

export function ArrEditSheet({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const qc = useQueryClient();
    const sonarrProfiles = useSonarrProfiles(svc === "sonarr");
    const radarrProfiles = useRadarrProfiles(svc === "radarr");
    const profiles = (svc === "sonarr" ? sonarrProfiles : radarrProfiles).data ?? [];
    const [monitored, setMonitored] = useState(media.monitored);
    const [profile, setProfile] = useState(media.qualityProfileId);
    const save = useMutation({
        mutationFn: (): Promise<unknown> => svc === "sonarr"
            ? arrApi.updateSeries({...(media as SonarrSeries), monitored, qualityProfileId: profile}, false)
            : arrApi.updateMovie({...(media as RadarrMovie), monitored, qualityProfileId: profile}, false),
        onSuccess: () => {
            toast.success("Saved");
            void qc.invalidateQueries({queryKey: [svc]});
            onClose();
        },
        onError: err,
    });
    return (
        <ListSheet title={`Edit in ${ARR_NAME[svc]}`} onClose={onClose}
                   actions={<Button color="primary" isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>}>
            <View className="flex-row items-center justify-between py-2">
                <View className="flex-1">
                    <Text className="text-foreground text-base">Monitored</Text>
                    <Text className="text-default-500 text-xs">{ARR_NAME[svc]} looks for new and better releases</Text>
                </View>
                <Switch value={monitored} onValueChange={setMonitored} trackColor={{true: colors.primary.DEFAULT}}/>
            </View>
            <Text className="text-default-600 text-xs font-medium pt-2">Quality profile</Text>
            {profiles.map(p => (
                <Row key={p.id} title={p.name} onPress={() => setProfile(p.id)}
                     right={<Icon icon={p.id === profile ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} size={22}
                                  color={p.id === profile ? colors.primary.DEFAULT : colors.default[400]}/>}/>
            ))}
        </ListSheet>
    );
}

export function ArrDeleteSheet({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const qc = useQueryClient();
    const [deleteFiles, setDeleteFiles] = useState(false);
    const [addExclusion, setAddExclusion] = useState(false);
    const noun = svc === "sonarr" ? "series" : "movie";
    const remove = useMutation({
        mutationFn: () => arrApi.deleteMedia(svc, media.id, {deleteFiles, addExclusion}),
        onSuccess: () => {
            toast.success(`Deleted ${media.title} from ${ARR_NAME[svc]}`);
            void qc.invalidateQueries({queryKey: [svc]});
            onClose();
        },
        onError: err,
    });
    return (
        <Sheet isOpen onClose={onClose} title={`Delete from ${ARR_NAME[svc]}?`}
               actions={<>
                   <Button variant="flat" onPress={onClose}>Cancel</Button>
                   <Button color="danger" isLoading={remove.isPending} onPress={() => remove.mutate()}>{deleteFiles ? "Delete with files" : `Delete ${noun}`}</Button>
               </>}>
            <Text className="text-foreground text-sm">
                {ARR_NAME[svc]} stops tracking {media.title}.{!deleteFiles ? " The files stay on disk, so Plex keeps showing it." : ""}
            </Text>
            <View className="flex-row items-center justify-between">
                <Text className="text-foreground text-sm">Delete the files too</Text>
                <Switch value={deleteFiles} onValueChange={setDeleteFiles} trackColor={{true: colors.danger.DEFAULT}}/>
            </View>
            <View className="flex-row items-center justify-between">
                <Text className="text-foreground text-sm">Don't add it again from lists</Text>
                <Switch value={addExclusion} onValueChange={setAddExclusion} trackColor={{true: colors.primary.DEFAULT}}/>
            </View>
        </Sheet>
    );
}

export function RenameSheet({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const {data, isLoading, error} = useQuery({queryKey: [svc, "rename", media.id], queryFn: () => arrApi.renamePreview(svc, media.id)});
    const ids = (data ?? []).map(r => (r.episodeFileId ?? r.movieFileId)!).filter(id => id != null);
    const rename = useMutation({
        mutationFn: () => arrApi.rename(svc, media.id, ids),
        onSuccess: () => {
            toast.success(`Renaming ${ids.length} ${ids.length === 1 ? "file" : "files"}`);
            onClose();
        },
        onError: err,
    });
    return (
        <ListSheet title="Rename files" onClose={onClose}
                   actions={<Button color="primary" isDisabled={!ids.length} isLoading={rename.isPending} onPress={() => rename.mutate()}>Rename</Button>}>
            {isLoading ? <Loading/> : error ? <Text className="text-danger text-sm">{(error as Error).message}</Text> : (data ?? []).map(r => (
                <View key={`${r.existingPath}`} className="py-2 gap-0.5 border-b border-divider">
                    <Text className="text-default-500 text-xs line-through" numberOfLines={2}>{r.existingPath}</Text>
                    <Text className="text-foreground text-xs" numberOfLines={2}>{r.newPath}</Text>
                </View>
            ))}
            {!isLoading && !error && !data?.length ? <Text className="text-default-500 text-sm py-4 text-center">Every file already has the right name.</Text> : null}
        </ListSheet>
    );
}

export function FilesSheet({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const qc = useQueryClient();
    const key = [svc, "files", media.id];
    const {data, isLoading, error} = useQuery({queryKey: key, queryFn: () => arrApi.files(svc, media.id)});
    const remove = useMutation({
        mutationFn: (id: number) => arrApi.deleteFiles(svc, [id]),
        onSuccess: () => {
            toast.success("File deleted");
            void qc.invalidateQueries({queryKey: key});
        },
        onError: err,
    });
    const confirm = (id: number, name: string) => Alert.alert("Delete this file?", `${name}\n\nIt's deleted from the disk. This can't be undone.`, [
        {text: "Cancel", style: "cancel"},
        {text: "Delete", style: "destructive", onPress: () => remove.mutate(id)},
    ]);
    return (
        <ListSheet title="Files" onClose={onClose}>
            {isLoading ? <Loading/> : error ? <Text className="text-danger text-sm">{(error as Error).message}</Text> : (data ?? []).map(f => {
                const name = f.relativePath ?? f.path ?? `File ${f.id}`;
                return (
                    <Row key={f.id} icon="mdi:file-video-outline" title={name}
                         detail={[f.quality?.quality?.name, formatBytes(f.size), f.releaseGroup, f.qualityCutoffNotMet ? "Below the cutoff" : null].filter(Boolean).join(" · ")}
                         right={<Button variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${name}`}
                                        isLoading={remove.isPending && remove.variables === f.id} onPress={() => confirm(f.id, name)}/>}/>
                );
            })}
            {!isLoading && !error && !data?.length ? <Text className="text-default-500 text-sm py-4 text-center">No files.</Text> : null}
        </ListSheet>
    );
}

/* Advanced settings ──────────────────────────────────────────────────────── */

const asText = (v: unknown) => v == null ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v);

export function AdvancedSheet({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const {data, isLoading, error} = useQuery({queryKey: ["plex", "prefs", item.ratingKey], queryFn: () => plexApi.getItemSettings(item.ratingKey)});
    const [edits, setEdits] = useState<Record<string, string>>({});
    const save = useMutation({
        mutationFn: () => plexApi.setItemSettings(item.ratingKey, edits),
        onSuccess: () => {
            toast.success("Saved");
            void qc.invalidateQueries({queryKey: ["plex", "prefs", item.ratingKey]});
            onClose();
        },
        onError: err,
    });
    const set = (id: string, v: string) => setEdits(e => ({...e, [id]: v}));
    return (
        <ListSheet title="Advanced settings" onClose={onClose}
                   actions={<Button color="primary" isDisabled={!Object.keys(edits).length} isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>}>
            {isLoading ? <Loading/> : error ? <Text className="text-danger text-sm">{(error as Error).message}</Text> : (data ?? []).map(s => {
                const value = edits[s.id] ?? asText(s.value ?? s.default);
                const choices = s.enumValues?.split("|").map(c => {
                    const at = c.indexOf(":");
                    return at < 0 ? [c, c] : [c.slice(0, at), c.slice(at + 1)];
                });
                return (
                    <View key={s.id} className="py-2.5 gap-2 border-b border-divider">
                        <View className="flex-row items-center gap-3">
                            <View className="flex-1">
                                <Text className="text-foreground text-sm">{s.label}</Text>
                                {s.summary ? <Text className="text-default-500 text-xs">{s.summary}</Text> : null}
                            </View>
                            {s.type === "bool" ? (
                                <Switch value={value === "1" || value === "true"} onValueChange={on => set(s.id, on ? "1" : "0")}
                                        trackColor={{true: colors.primary.DEFAULT}}/>
                            ) : null}
                        </View>
                        {s.type !== "bool" && choices ? (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
                                {choices.map(([v, label]) => (
                                    <Button key={v} size="sm" pill variant={v === value ? "solid" : "flat"} color={v === value ? "primary" : "default"}
                                            onPress={() => set(s.id, v)}>{label}</Button>
                                ))}
                            </ScrollView>
                        ) : s.type !== "bool" ? (
                            <Input value={value} onChangeText={v => set(s.id, v)} keyboardType={s.type === "int" ? "number-pad" : "default"}/>
                        ) : null}
                    </View>
                );
            })}
        </ListSheet>
    );
}
