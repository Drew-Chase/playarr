// The panels the item menu opens, the TV's versions of the phone's sheets
// (apps/mobile/src/item/dialogs.tsx) and so of the web's modals: add to a
// playlist or a collection, add subtitles, edit details, fix the match,
// versions, advanced settings, media info, optimize and delete from disk.
// Each is a side panel driven by the D-pad; typing goes through TextDialog;
// what destroys something asks in a Dialog with Cancel focused first. The
// server checks every permission again.
import {useState} from "react";
import {Image, ScrollView, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {optimizeApi, type Preset, plexApi, type PlexMediaItem, versionDetail, versionName} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Button, Chip, Dialog, Focusable, focusFill, toast} from "@playarr/ui-native";
import {EDIT_FIELDS, formatBytes, OPTIMIZE_PRESETS, settingChoices, settingText, STREAM_KIND, SUBTITLE_LANGUAGES} from "@playarr/app-native";
import {textStyle} from "../Page";
import {Busy, Check, Choice, errorText, Group, Note, Panel, Row, Spinner, TextDialog} from "./parts";

const err = (e: unknown) => toast.error(errorText(e));

/* Playlists ──────────────────────────────────────────────────────────────── */

export function PlaylistDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const [naming, setNaming] = useState(false);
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
        <>
            <Panel title="Add to playlist" onClose={onClose}>
                <Row icon="mdi:plus" iconColor={colors.primary.DEFAULT} title="New playlist" hasTVPreferredFocus
                     right={add.isPending && !add.variables?.id ? <Spinner/> : null} onPress={() => setNaming(true)}/>
                {isLoading ? <Busy/> : lists.map(p => {
                    const count = (p as { leafCount?: number }).leafCount;
                    return (
                        <Row key={p.ratingKey} icon="mdi:playlist-play" title={p.title} detail={count != null ? `${count} items` : undefined}
                             right={add.isPending && add.variables?.id === p.ratingKey ? <Spinner/> : null}
                             onPress={() => !add.isPending && add.mutate({id: p.ratingKey, title: p.title})}/>
                    );
                })}
            </Panel>
            {naming ? (
                <TextDialog title="New playlist" initial="" doneLabel="Create" allowEmpty={false} maxLength={80} onClose={() => setNaming(false)}
                            onDone={name => {
                                setNaming(false);
                                add.mutate({title: name.trim()});
                            }}/>
            ) : null}
        </>
    );
}

/* Collections ────────────────────────────────────────────────────────────── */

export function CollectionDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const section = String(item.librarySectionID ?? "");
    const [naming, setNaming] = useState(false);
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
            toast.success(on ? `Added to ${title}` : `Removed from ${title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
        },
        onError: err,
    });
    const smart = (c: { smart?: boolean | string }) => c.smart === true || c.smart === "1";
    return (
        <>
            <Panel title="Collections" onClose={onClose}>
                <Row icon="mdi:plus" iconColor={colors.primary.DEFAULT} title="New collection" hasTVPreferredFocus
                     right={change.isPending && !change.variables?.id ? <Spinner/> : null} onPress={() => setNaming(true)}/>
                {isLoading ? <Busy/> : (data ?? []).filter(c => !smart(c as { smart?: boolean | string })).map(c => {
                    const on = member.has(c.title);
                    return (
                        <Row key={c.ratingKey} icon={on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} selected={on} title={c.title}
                             detail={c.childCount != null ? `${c.childCount} titles` : undefined}
                             right={change.isPending && change.variables?.id === c.ratingKey ? <Spinner/> : null}
                             onPress={() => !change.isPending && change.mutate({id: c.ratingKey, title: c.title, on: !on})}/>
                    );
                })}
            </Panel>
            {naming ? (
                <TextDialog title="New collection" initial="" doneLabel="Create" allowEmpty={false} maxLength={80} onClose={() => setNaming(false)}
                            onDone={name => {
                                setNaming(false);
                                change.mutate({title: name.trim(), on: true});
                            }}/>
            ) : null}
        </>
    );
}

/* Fix match ──────────────────────────────────────────────────────────────── */

export function MatchDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const [title, setTitle] = useState(item.title);
    const [year, setYear] = useState(item.year ? String(item.year) : "");
    const [typing, setTyping] = useState<"title" | "year" | null>(null);
    const [asked, setAsked] = useState<{ title: string; year?: number }>({title: item.title, year: item.year});
    const [unmatching, setUnmatching] = useState(false);
    const {data, isFetching, error} = useQuery({
        queryKey: ["plex", "matches", item.ratingKey, asked],
        queryFn: () => plexApi.searchMatches(item.ratingKey, asked),
    });
    const done = (text: string) => {
        toast.success(text);
        void qc.invalidateQueries({queryKey: ["plex"]});
        onClose();
    };
    const apply = useMutation({
        mutationFn: (m: { guid: string; name: string; year?: number }) => plexApi.applyMatch(item.ratingKey, m),
        onSuccess: (_, m) => done(`Matched to ${m.name}`),
        onError: err,
    });
    const unmatch = useMutation({mutationFn: () => plexApi.unmatch(item.ratingKey), onSuccess: () => done("Unmatched"), onError: err});
    const search = (t = title, y = year) => setAsked({title: t, year: Number(y) || undefined});
    return (
        <>
            <Panel title="Fix match" onClose={onClose}
                   actions={<Button variant="flat" color="danger" isLoading={unmatch.isPending} onPress={() => setUnmatching(true)}>Unmatch</Button>}>
                <Row icon="mdi:format-title" title={title || "Title"} detail="Title to search for" hasTVPreferredFocus onPress={() => setTyping("title")}/>
                <Row icon="mdi:calendar" title={year || "Any year"} detail="Year" onPress={() => setTyping("year")}/>
                <Group title="Matches"/>
                {isFetching ? <Busy/> : error ? <Note tone="danger">{errorText(error)}</Note> : (data ?? []).map(m => (
                    <Focusable key={m.guid} rounded={radius.medium} look="fill" accessibilityRole="button" accessibilityLabel={`${m.name}${m.year ? ` (${m.year})` : ""}`}
                               onPress={() => !apply.isPending && apply.mutate({guid: m.guid, name: m.name, year: m.year})}>
                        {({focused}) => (
                            <View className="flex-row gap-3 p-2 rounded-medium">
                                <View className="rounded-small overflow-hidden bg-content2" style={{width: 56, aspectRatio: 2 / 3}}>
                                    {m.thumb ? <Image source={{uri: m.thumb}} style={{width: "100%", height: "100%"}}/> : null}
                                </View>
                                <View className="flex-1 gap-1">
                                    <Text className="text-foreground" style={[textStyle("body"), focused ? {color: focusFill.ink} : null]} numberOfLines={1}>{m.name}{m.year ? ` (${m.year})` : ""}</Text>
                                    {m.summary ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={2}>{m.summary}</Text> : null}
                                    <View className="flex-row gap-1.5">
                                        {m.score != null ? <Chip>{`${m.score}%`}</Chip> : null}
                                        {m.matched ? <Chip color="success">Current</Chip> : null}
                                    </View>
                                </View>
                                {apply.isPending && apply.variables?.guid === m.guid ? <Spinner/> : null}
                            </View>
                        )}
                    </Focusable>
                ))}
                {!isFetching && data && !data.length ? <Note>No matches. Try another title or year.</Note> : null}
            </Panel>
            {typing === "title" ? (
                <TextDialog title="Title" initial={title} doneLabel="Search" allowEmpty={false} maxLength={120} onClose={() => setTyping(null)}
                            onDone={t => {
                                setTyping(null);
                                setTitle(t);
                                search(t, year);
                            }}/>
            ) : typing === "year" ? (
                <TextDialog title="Year" initial={year} doneLabel="Search" maxLength={4} symbols={[]} onClose={() => setTyping(null)}
                            onDone={y => {
                                const clean = y.replace(/\D/g, "");
                                setTyping(null);
                                setYear(clean);
                                search(title, clean);
                            }}/>
            ) : null}
            <Dialog isOpen={unmatching} onClose={() => setUnmatching(false)} title={`Unmatch ${item.title}?`}
                    message="Plex forgets what it matched this to, and its details and artwork go until it is matched again."
                    actions={[
                        {label: "Cancel", onPress: () => setUnmatching(false), focusFirst: true},
                        {label: "Unmatch", primary: true, danger: true, isLoading: unmatch.isPending, onPress: () => {
                            setUnmatching(false);
                            unmatch.mutate();
                        }},
                    ]}/>
        </>
    );
}

/* Edit details ───────────────────────────────────────────────────────────── */

export function EditDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const fields = EDIT_FIELDS.filter(f => f.types.includes(item.type));
    const [initial] = useState(() => Object.fromEntries(fields.map(f => [f.key, String((item as unknown as Record<string, unknown>)[f.key] ?? "")])));
    const [values, setValues] = useState(initial);
    const [typing, setTyping] = useState<string | null>(null);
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
    const field = fields.find(f => f.key === typing);
    return (
        <>
            <Panel title="Edit details" onClose={onClose}
                   actions={<Button color="primary" isDisabled={!Object.keys(changed).length} isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>}>
                {fields.map((f, i) => (
                    <Row key={f.key} icon={f.key in changed ? "mdi:pencil-circle" : "mdi:pencil-outline"} iconColor={f.key in changed ? colors.primary.DEFAULT : undefined}
                         title={f.label} detail={values[f.key] || "Empty"} hasTVPreferredFocus={i === 0} onPress={() => setTyping(f.key)}/>
                ))}
            </Panel>
            {field ? (
                <TextDialog title={field.label} initial={values[field.key]} multiline={field.multiline} maxLength={field.multiline ? 4000 : 200}
                            symbols={field.key === "originallyAvailableAt" ? ["-"] : undefined}
                            onClose={() => setTyping(null)}
                            onDone={v => {
                                setValues(s => ({...s, [field.key]: v}));
                                setTyping(null);
                            }}/>
            ) : null}
        </>
    );
}

/* Versions ───────────────────────────────────────────────────────────────── */

export function VersionsDialog({item, canEdit, canDelete, onClose}: { item: PlexMediaItem; canEdit: boolean; canDelete: boolean; onClose: () => void }) {
    const qc = useQueryClient();
    const media = item.Media ?? [];
    const [asking, setAsking] = useState<{ id: number; name: string } | null>(null);
    const done = (text: string) => {
        toast.success(text);
        void qc.invalidateQueries({queryKey: ["plex"]});
    };
    const split = useMutation({mutationFn: () => plexApi.splitItem(item.ratingKey), onSuccess: () => {
        done("Split into separate titles");
        onClose();
    }, onError: err});
    const remove = useMutation({mutationFn: (id: number) => plexApi.deleteVersion(item.ratingKey, id), onSuccess: () => done("Version deleted"), onError: err});
    const deletable = canDelete && media.length > 1;
    // A deleted version's row had focus: the rows start again as the list
    // changes, with focus on the first, so the D-pad keeps its place
    const listed = media.map(m => m.id).join(",");
    return (
        <>
            <Panel title="Versions" onClose={onClose}
                   actions={canEdit && media.length > 1 && item.type !== "episode"
                       ? <Button variant="flat" icon="mdi:call-split" isLoading={split.isPending} onPress={() => split.mutate()}>Split apart</Button> : undefined}>
                {deletable ? <Note>Press OK on a version to delete it.</Note> : null}
                {media.map((m, i) => {
                    const name = versionName(m);
                    return (
                        <Row key={`${m.id}:${listed}`} icon="mdi:file-video-outline" title={name} detail={[versionDetail(m), m.Part?.[0]?.file].filter(Boolean).join("\n")}
                             hasTVPreferredFocus={i === 0}
                             right={remove.isPending && remove.variables === m.id ? <Spinner/> : null}
                             onPress={deletable ? () => setAsking({id: m.id, name}) : undefined}/>
                    );
                })}
            </Panel>
            <Dialog isOpen={!!asking} onClose={() => setAsking(null)} title={`Delete ${asking?.name ?? "this version"}?`}
                    message="Its files are deleted from the disk. This can't be undone."
                    actions={[
                        {label: "Cancel", onPress: () => setAsking(null), focusFirst: true},
                        {label: "Delete", primary: true, danger: true, onPress: () => {
                            if (asking) remove.mutate(asking.id);
                            setAsking(null);
                        }},
                    ]}/>
        </>
    );
}

/* Subtitles ──────────────────────────────────────────────────────────────── */

export function SubtitlesDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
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
        <Panel title="Add subtitles" onClose={onClose}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8, padding: 6}}>
                {SUBTITLE_LANGUAGES.map(([code, name]) => (
                    <Button key={code} pill variant={code === language ? "solid" : "flat"} color={code === language ? "primary" : "default"}
                            hasTVPreferredFocus={code === language} onPress={() => setLanguage(code)}>{name}</Button>
                ))}
            </ScrollView>
            <Check title="For the deaf and hard of hearing" on={sdh} onPress={() => setSdh(v => !v)}/>
            <Check title="Only foreign parts" on={forced} onPress={() => setForced(v => !v)}/>
            <Group title="Found"/>
            {isFetching ? <Busy/> : error ? <Note tone="danger">{errorText(error)}</Note> : (data ?? []).map(s => (
                <Row key={s.key} icon="mdi:subtitles-outline" title={s.title}
                     detail={[s.provider, s.format?.toUpperCase(), s.downloads != null ? `${s.downloads} downloads` : null, s.perfectMatch ? "Matches the file" : null].filter(Boolean).join(" · ")}
                     right={add.isPending && add.variables === s.key ? <Spinner/> : null}
                     onPress={() => !add.isPending && add.mutate(s.key)}/>
            ))}
            {!isFetching && data && !data.length ? <Note>None found in this language.</Note> : null}
        </Panel>
    );
}

/* Media info ─────────────────────────────────────────────────────────────── */

export function InfoDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    // Every line is a row the D-pad can stop on, so the panel scrolls through long lists of streams
    return (
        <Panel title="Media info" onClose={onClose}>
            {(item.Media ?? []).map((m, mi) => (
                <View key={m.id} style={{gap: 4}}>
                    <Group title={versionName(m)}/>
                    <Text className="text-default-500 px-3" style={textStyle("meta")}>{versionDetail(m)}</Text>
                    {(m.Part ?? []).map((p, pi) => (
                        <View key={p.id} style={{gap: 2}}>
                            <Row icon="mdi:file-outline" title={p.file?.split(/[\\/]/).pop() ?? "File"} hasTVPreferredFocus={mi === 0 && pi === 0}
                                 detail={[p.file, `${formatBytes(p.size)}${p.container ? ` · ${p.container.toUpperCase()}` : ""}`].filter(Boolean).join("\n")}/>
                            {(p.Stream ?? []).map(s => (
                                <Row key={s.id} icon={s.streamType === 1 ? "mdi:filmstrip" : s.streamType === 2 ? "mdi:volume-high" : "mdi:subtitles-outline"}
                                     title={STREAM_KIND[s.streamType] ?? "Stream"} detail={s.extendedDisplayTitle ?? s.displayTitle}/>
                            ))}
                        </View>
                    ))}
                </View>
            ))}
            {!item.Media?.length ? <Note>Plex has no files for this.</Note> : null}
        </Panel>
    );
}

/* Optimize ───────────────────────────────────────────────────────────────── */

export function OptimizeDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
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
        <Panel title="Optimize" onClose={onClose}
               actions={<Button color="primary" isLoading={create.isPending} onPress={() => create.mutate()}>Optimize</Button>}>
            {OPTIMIZE_PRESETS.map((p, i) => (
                <Choice key={p.key} title={p.title} detail={p.detail} on={p.key === preset} hasTVPreferredFocus={i === 0} onPress={() => setPreset(p.key)}/>
            ))}
        </Panel>
    );
}

/* Delete from disk ───────────────────────────────────────────────────────── */

const SHOWN_FILES = 6;

export function DeleteDialog({item, onClose, onDeleted}: { item: PlexMediaItem; onClose: () => void; onDeleted: () => void }) {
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
    const message = isLoading ? "Finding its files…" : error ? errorText(error) : !data ? undefined : data.allowed
        ? `${data.fileCount} ${data.fileCount === 1 ? "file" : "files"}, ${formatBytes(data.totalSize)}, are deleted from the disk. This can't be undone.`
        : "Plex doesn't allow deleting media. Turn on \"Allow media deletion\" in Plex's settings first.";
    return (
        <Dialog isOpen onClose={onClose} title={`Delete ${item.title}?`} message={message}
                actions={[
                    // Cancel is focused first: deleting takes a deliberate move to the right
                    {label: "Cancel", onPress: onClose, focusFirst: true},
                    ...data?.allowed ? [{label: "Delete from disk", primary: true, danger: true, isLoading: remove.isPending, onPress: () => remove.mutate()}] : [],
                ]}>
            {data?.files.length ? (
                <View style={{gap: 2}}>
                    {data.files.slice(0, SHOWN_FILES).map(f => <Text key={f.path} className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{f.path}</Text>)}
                    {data.files.length > SHOWN_FILES ? <Text className="text-default-500" style={textStyle("meta")}>and {data.files.length - SHOWN_FILES} more</Text> : null}
                </View>
            ) : null}
        </Dialog>
    );
}

/* Advanced settings ──────────────────────────────────────────────────────── */

export function AdvancedDialog({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const qc = useQueryClient();
    const {data, isLoading, error} = useQuery({queryKey: ["plex", "prefs", item.ratingKey], queryFn: () => plexApi.getItemSettings(item.ratingKey)});
    const [edits, setEdits] = useState<Record<string, string>>({});
    const [typing, setTyping] = useState<string | null>(null);
    const [choosing, setChoosing] = useState<string | null>(null);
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
    const valueOf = (s: { id: string; value?: unknown; default?: unknown }) => edits[s.id] ?? settingText(s.value ?? s.default);
    const typed = data?.find(s => s.id === typing);
    const chosen = data?.find(s => s.id === choosing);
    const choices = chosen ? settingChoices(chosen.enumValues) ?? [] : [];
    return (
        <>
            <Panel title="Advanced settings" onClose={onClose}
                   actions={<Button color="primary" isDisabled={!Object.keys(edits).length} isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>}>
                {isLoading ? <Busy/> : error ? <Note tone="danger">{errorText(error)}</Note> : (data ?? []).map((s, i) => {
                    const value = valueOf(s);
                    if (s.type === "bool") {
                        return <Check key={s.id} title={s.label} detail={s.summary} on={value === "1" || value === "true"} hasTVPreferredFocus={i === 0}
                                      onPress={() => set(s.id, value === "1" || value === "true" ? "0" : "1")}/>;
                    }
                    const options = settingChoices(s.enumValues);
                    const shown = options?.find(([v]) => v === value)?.[1] ?? (value || "Not set");
                    return (
                        <Row key={s.id} title={s.label} detail={[shown, s.summary].filter(Boolean).join("\n")} hasTVPreferredFocus={i === 0}
                             right={<Text className="text-default-500" style={textStyle("meta")}>{options ? "Change" : "Edit"}</Text>}
                             onPress={() => options ? setChoosing(s.id) : setTyping(s.id)}/>
                    );
                })}
            </Panel>
            {chosen ? (
                <Panel title={chosen.label} onClose={() => setChoosing(null)}>
                    {choices.map(([v, label]) => (
                        <Choice key={v} title={label} on={v === valueOf(chosen)} hasTVPreferredFocus={v === valueOf(chosen)}
                                onPress={() => {
                                    set(chosen.id, v);
                                    setChoosing(null);
                                }}/>
                    ))}
                </Panel>
            ) : null}
            {typed ? (
                <TextDialog title={typed.label} initial={valueOf(typed)} symbols={typed.type === "int" ? ["-"] : undefined} onClose={() => setTyping(null)}
                            onDone={v => {
                                set(typed.id, typed.type === "int" ? v.replace(/[^\d-]/g, "") : v);
                                setTyping(null);
                            }}/>
            ) : null}
        </>
    );
}
