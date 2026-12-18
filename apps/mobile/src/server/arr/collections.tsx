// Radarr's TMDB collections on the phone, as the web's RadarrCollections: a
// poster grid; monitoring one has Radarr add every movie of it. Each opens to
// its movies and the settings they're added with, and can search for the
// monitored ones without a file. Needs arr.manage.
import {useMemo, useState} from "react";
import {FlatList, Image, Pressable, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {router} from "expo-router";
import {type RadarrCollection, type RadarrCollectionChange, type RadarrCollectionMovie, useRadarrProfiles, useRadarrRootFolders} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Tabs} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {type Choice, Choose, Loading, ScrollSheet, SearchField, Toggle} from "./common";
import {errText, useRadarrCollections, useRefreshCollections, useSearchCollection, useUpdateCollection} from "@playarr/app-native";

type Filter = "all" | "monitored" | "incomplete";
const AVAILABILITY: Choice[] = [{key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"}, {key: "released", label: "Released"}];

type State = "downloaded" | "missing" | "absent" | "excluded";
const STATE: Record<State, { label: string; color: "success" | "warning" | "default" | "danger"; icon: string }> = {
    downloaded: {label: "Downloaded", color: "success", icon: "mdi:check-circle"},
    missing: {label: "No file", color: "warning", icon: "mdi:file-question-outline"},
    absent: {label: "Not added", color: "default", icon: "mdi:plus-circle-outline"},
    excluded: {label: "Excluded", color: "danger", icon: "mdi:cancel"},
};

function state(m: RadarrCollectionMovie): State {
    if (m.movieId != null) return m.hasFile ? "downloaded" : "missing";
    return m.isExcluded ? "excluded" : "absent";
}

function counts(c: RadarrCollection) {
    let have = 0, searchable = 0, absent = 0;
    for (const m of c.movies) {
        const s = state(m);
        if (s === "downloaded") have++;
        else if (s === "missing" && m.monitored) searchable++;
        else if (s === "absent") absent++;
    }
    return {have, searchable, absent, total: c.movies.length};
}

const COLUMNS = 3;

export function RadarrCollections() {
    const {data, isLoading, error, refetch, isRefetching} = useRadarrCollections();
    const refresh = useRefreshCollections();
    const update = useUpdateCollection();
    const {width} = useWindowDimensions();
    const [filter, setFilter] = useState<Filter>("all");
    const [term, setTerm] = useState("");
    const [open, setOpen] = useState<number | null>(null);
    const shown = useMemo(() => {
        const t = term.trim().toLowerCase();
        return (data ?? [])
            .filter(c => !t || c.title.toLowerCase().includes(t) || c.movies.some(m => m.title.toLowerCase().includes(t)))
            .filter(c => filter === "all" || (filter === "monitored" ? c.monitored : counts(c).have < c.movies.length))
            .sort((a, b) => a.title.localeCompare(b.title));
    }, [data, term, filter]);
    const opened = data?.find(c => c.id === open);
    const tile = (width - 32 - 12 * (COLUMNS - 1)) / COLUMNS;

    if (isLoading) return <Loading/>;
    if (!data) return <Empty title="Radarr doesn't answer" text={error ? errText(error) : undefined}/>;

    return (
        <View className="flex-1">
            <FlatList
                data={shown} keyExtractor={c => String(c.id)} numColumns={COLUMNS} key={COLUMNS}
                contentContainerClassName="px-4 pb-12 gap-4" columnWrapperClassName="gap-3" keyboardShouldPersistTaps="handled"
                onRefresh={() => void refetch()} refreshing={isRefetching}
                ListHeaderComponent={(
                    <View className="gap-2">
                        <View className="flex-row items-center gap-2">
                            <View className="flex-1"><SearchField value={term} onChange={setTerm} placeholder="Search collections and movies"/></View>
                            <Button variant="flat" pill icon="mdi:refresh" isLoading={refresh.isPending} accessibilityLabel="Refresh collections from TMDB"
                                    onPress={() => refresh.mutate()}/>
                        </View>
                        <Tabs selected={filter} onChange={k => setFilter(k as Filter)} tabs={[
                            {key: "all", title: `All ${data.length}`},
                            {key: "monitored", title: `Monitored ${data.filter(c => c.monitored).length}`},
                            {key: "incomplete", title: "Incomplete"},
                        ]}/>
                    </View>
                )}
                ListEmptyComponent={<Empty icon={<Icon icon="mdi:movie-roll" size={40} color={colors.default[400]}/>}
                                           title={data.length ? "No collection matches" : "No collections yet"}
                                           text={data.length ? "Try another name or filter." : "Radarr lists a collection once it has one of its movies."}/>}
                renderItem={({item: c}) => {
                    const {have, total} = counts(c);
                    return (
                        <View style={{width: tile}} className="gap-1.5">
                            <Pressable onPress={() => setOpen(c.id)} accessibilityRole="button" accessibilityLabel={`${c.title}, ${have} of ${total} downloaded`}
                                       className="rounded-large overflow-hidden bg-content2 border border-divider" style={{aspectRatio: 2 / 3}}>
                                {c.poster ? <Image source={{uri: c.poster}} style={{width: "100%", height: "100%"}}/>
                                    : <View className="flex-1 items-center justify-center"><Icon icon="mdi:movie-roll" size={32} color={colors.default[400]}/></View>}
                                <Pressable onPress={() => update.mutate({id: c.id, title: c.title, change: {monitored: !c.monitored}})} hitSlop={6}
                                           accessibilityRole="switch" accessibilityState={{checked: c.monitored}}
                                           accessibilityLabel={c.monitored ? `Stop monitoring ${c.title}` : `Monitor ${c.title}`}
                                           className="absolute top-1.5 left-1.5 w-8 h-8 rounded-full bg-black/60 items-center justify-center">
                                    <Icon icon={c.monitored ? "mdi:bookmark" : "mdi:bookmark-outline"} size={18} color={c.monitored ? colors.primary.DEFAULT : "#fff"}/>
                                </Pressable>
                                <View className="absolute bottom-1.5 left-1.5 right-1.5 h-1 rounded-full bg-black/50 overflow-hidden">
                                    <View className="h-full" style={{width: `${total ? have / total * 100 : 0}%`, backgroundColor: have === total ? colors.primary.DEFAULT : colors.warning.DEFAULT}}/>
                                </View>
                            </Pressable>
                            <Text className="text-foreground text-xs font-medium" numberOfLines={1}>{c.title}</Text>
                            <Text className="text-default-500 text-xs">{have} of {total}</Text>
                        </View>
                    );
                }}
            />
            {opened ? <CollectionSheet c={opened} onClose={() => setOpen(null)}/> : null}
        </View>
    );
}

function CollectionSheet({c, onClose}: { c: RadarrCollection; onClose: () => void }) {
    const update = useUpdateCollection();
    const search = useSearchCollection();
    const profiles = useRadarrProfiles();
    const roots = useRadarrRootFolders();
    const [draft, setDraft] = useState<RadarrCollectionChange>({});
    const value = {...c, ...draft};
    const dirty = Object.keys(draft).length > 0;
    const {have, searchable, absent, total} = counts(c);
    const rootChoices = useMemo(() => {
        const paths = (roots.data ?? []).map(r => r.path);
        return (c.rootFolderPath && !paths.includes(c.rootFolderPath) ? [c.rootFolderPath, ...paths] : paths).map(p => ({key: p, label: p}));
    }, [roots.data, c.rootFolderPath]);

    return (
        <ScrollSheet title={c.title} onClose={onClose}
                     actions={<>
                         {dirty ? <Button variant="light" onPress={() => setDraft({})}>Reset</Button> : null}
                         <Button color="primary" isDisabled={!dirty} isLoading={update.isPending}
                                 onPress={() => update.mutate({id: c.id, title: c.title, change: draft}, {onSuccess: () => setDraft({})})}>Save</Button>
                     </>}>
            <Text className="text-default-500 text-sm">
                {have} of {total} downloaded{absent ? ` · ${absent} not added` : ""}{searchable ? ` · ${searchable} without a file` : ""}
            </Text>
            {c.overview ? <Text className="text-default-500 text-sm" numberOfLines={5}>{c.overview}</Text> : null}
            <View className="flex-row items-center gap-3">
                <View className="flex-1">
                    <Text className="text-foreground text-sm">Monitor this collection</Text>
                    <Text className="text-default-500 text-xs">Radarr adds every movie of it, now and as new ones come out</Text>
                </View>
                <Switch value={c.monitored} disabled={update.isPending} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel="Monitor this collection"
                        onValueChange={v => update.mutate({id: c.id, title: c.title, change: {monitored: v}})}/>
            </View>
            <Choose label="Quality profile" value={String(value.qualityProfileId)} disabled={profiles.isLoading}
                    choices={(profiles.data ?? []).map(p => ({key: String(p.id), label: p.name}))}
                    onChange={v => setDraft(d => ({...d, qualityProfileId: Number(v)}))}/>
            <Choose label="Root folder" value={value.rootFolderPath ?? ""} choices={rootChoices} disabled={roots.isLoading}
                    onChange={v => setDraft(d => ({...d, rootFolderPath: v}))}/>
            <Choose label="Minimum availability" value={value.minimumAvailability} choices={AVAILABILITY}
                    onChange={v => setDraft(d => ({...d, minimumAvailability: v}))}/>
            <Toggle title="Search for movies when they're added" value={value.searchOnAdd} onChange={v => setDraft(d => ({...d, searchOnAdd: v}))}/>
            <View className="flex-row items-center justify-between gap-3">
                <Text className="text-default-600 text-xs font-medium uppercase">Movies</Text>
                <Button size="sm" variant="flat" color="primary" icon="mdi:magnify" isDisabled={!searchable} isLoading={search.isPending}
                        onPress={() => search.mutate({id: c.id, title: c.title, count: searchable})}>{`Search ${searchable || ""} missing`}</Button>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3">
                {c.movies.map(m => {
                    const s = STATE[state(m)];
                    return (
                        <Pressable key={m.tmdbId} className="w-24 gap-1" accessibilityRole="link" accessibilityLabel={`${m.title}, ${s.label}`}
                                   onPress={() => {
                                       onClose();
                                       router.push({pathname: "/tmdb/[type]/[id]", params: {type: "movie", id: String(m.tmdbId)}});
                                   }}>
                            <View className="rounded-medium overflow-hidden bg-content2" style={{aspectRatio: 2 / 3, opacity: m.movieId == null ? 0.6 : 1}}>
                                {m.poster ? <Image source={{uri: m.poster}} style={{width: "100%", height: "100%"}}/>
                                    : <View className="flex-1 items-center justify-center"><Icon icon="mdi:movie-outline" size={24} color={colors.default[400]}/></View>}
                            </View>
                            <Chip color={s.color} icon={s.icon}>{s.label}</Chip>
                            <Text className="text-foreground text-xs" numberOfLines={2}>{m.title}{m.year ? ` (${m.year})` : ""}</Text>
                        </Pressable>
                    );
                })}
            </ScrollView>
        </ScrollSheet>
    );
}
