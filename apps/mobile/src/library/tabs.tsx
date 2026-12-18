// The tabs of a library besides its grid, the phone's versions of the web's
// (apps/web/src/components/library): Recommended, Collections, Playlists,
// Categories, Folders and Clean up.
import {useMemo, useState} from "react";
import {ActivityIndicator, FlatList, Image, Pressable, ScrollView, type ScrollViewProps, Text, useWindowDimensions, View} from "react-native";
import {ScrollView as SideScroll} from "react-native-gesture-handler";
import {useRouter} from "expo-router";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    browseApi, type CleanupKind, type Folder, plexApi, type PlexLibrary, type PlexMediaItem, type PlexPlaylist, smartApi,
    useLibraryCollections, useLibraryPlaylists, versionName,
} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Button, HubRow, Icon, Input, PosterCard, ScrollRow, Tabs, toast} from "@playarr/ui-native";
import {useItemMenu} from "../item/ItemMenuProvider";
import {MatchSheet} from "../item/dialogs";
import {art, formatBytes, formatDuration, itemHref, posterOf, progressOf, subtitleOf} from "../media";
import {Empty} from "../Page";
import {useCan} from "../session";

const Loading = () => <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;

function Failed({error, onRetry}: { error: unknown; onRetry: () => void }) {
    return (
        <View className="items-center py-16 gap-3 px-6">
            <Text className="text-default-500 text-sm text-center">{error instanceof Error ? error.message : "Plex didn't answer."}</Text>
            <Button size="sm" variant="flat" pill onPress={onRetry}>Try again</Button>
        </View>
    );
}

const icon = (name: string) => <Icon icon={name} size={40} color={colors.default[400]}/>;

/** A grid of poster-sized cards that fills the phone's width. */
function useColumns() {
    const {width} = useWindowDimensions();
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    return {columns, cardWidth: Math.floor((width - 16 - (columns - 1) * 8) / columns)};
}

/* Recommended ───────────────────────────────────────────────────────────── */

/** Plex's recommendation rows for one library. */
/** Rows inside the swiping tabs take their own swipes (see LibraryGrid's toolbar) */
const sideScroll = (props: ScrollViewProps) => <SideScroll {...props}/>;

export function RecommendedTab({library}: { library: PlexLibrary }) {
    const router = useRouter();
    const menu = useItemMenu();
    const {data: hubs, isLoading, error, refetch} = useQuery({
        queryKey: ["plex", "library", library.key, "hubs"],
        queryFn: () => browseApi.hubs(library.key),
    });
    if (isLoading) return <Loading/>;
    if (error) return <Failed error={error} onRetry={() => void refetch()}/>;
    if (!hubs?.length) return <Empty icon={icon("mdi:star-outline")} title="Nothing to recommend yet" text="Plex fills this tab as the library grows and you watch."/>;
    return (
        <ScrollView contentContainerClassName="gap-5 pb-10">
            {hubs.map(hub => (
                <HubRow key={hub.id} title={hub.title} items={hub.items} keyOf={i => i.ratingKey} renderScrollComponent={sideScroll}
                        renderItem={item => (
                            <PosterCard title={item.type === "episode" ? item.grandparentTitle ?? item.title : item.title}
                                        subtitle={item.type === "episode" ? item.title : subtitleOf(item)}
                                        image={posterOf(item)} progress={progressOf(item)} watched={!!item.viewCount && !item.viewOffset}
                                        onPress={() => router.push(itemHref(item))} onLongPress={() => menu(item)}/>
                        )}/>
            ))}
        </ScrollView>
    );
}

/* Collections ───────────────────────────────────────────────────────────── */

/** A button over a tab's list, such as New smart collection. */
function TabAction({icon: name, title, onPress}: { icon: string; title: string; onPress: () => void }) {
    return (
        <View className="flex-row justify-end px-2 pb-1">
            <Button size="sm" pill variant="flat" color="primary" icon={name} onPress={onPress}>{title}</Button>
        </View>
    );
}

/** The collections of a library; with `onNewSmart` (collections.manage) a button makes a smart one. */
export function CollectionsTab({library, onNewSmart}: { library: PlexLibrary; onNewSmart?: () => void }) {
    const router = useRouter();
    const {columns, cardWidth} = useColumns();
    const {data, isLoading, error, refetch} = useLibraryCollections(library.key);
    if (isLoading) return <Loading/>;
    if (error) return <Failed error={error} onRetry={() => void refetch()}/>;
    return (
        <FlatList data={data ?? []} key={columns} numColumns={columns} keyExtractor={c => c.ratingKey}
                  columnWrapperClassName="gap-2" contentContainerClassName="gap-3 px-2 pb-10"
                  ListHeaderComponent={onNewSmart ? <TabAction icon="mdi:auto-fix" title="New smart collection" onPress={onNewSmart}/> : undefined}
                  ListEmptyComponent={<Empty icon={icon("mdi:folder-multiple-image")} title="No collections"
                                             text="Add titles to a collection from their menu."/>}
                  renderItem={({item: c}) => (
                      <PosterCard width={cardWidth} title={c.title} subtitle={c.childCount != null ? `${c.childCount} titles` : undefined}
                                  image={art(c.thumb)} onPress={() => router.push({pathname: "/collection/[id]", params: {id: c.ratingKey, title: c.title}})}/>
                  )}/>
    );
}

/* Playlists ─────────────────────────────────────────────────────────────── */

/** Playlists as rows with their artwork, count and length; used by the Playlists screen too. */
export function PlaylistList({playlists, isLoading, emptyText}: { playlists: PlexPlaylist[]; isLoading?: boolean; emptyText?: string }) {
    const router = useRouter();
    if (isLoading) return <Loading/>;
    return (
        <FlatList data={playlists} keyExtractor={p => p.ratingKey} contentContainerClassName="pb-10"
                  ListEmptyComponent={<Empty icon={icon("mdi:playlist-play")} title="No playlists" text={emptyText}/>}
                  renderItem={({item: p}) => (
                      <Pressable className="flex-row items-center gap-3 px-4 py-2 active:bg-content1" accessibilityRole="button"
                                 onPress={() => router.push({pathname: "/playlist/[id]", params: {id: p.ratingKey, title: p.title}})}>
                          <View className="w-16 h-16 rounded-medium overflow-hidden bg-content2 items-center justify-center">
                              {p.composite || p.thumb ? <Image source={art(p.composite || p.thumb, 160, 160)} className="w-full h-full"/>
                                  : <Icon icon="mdi:playlist-play" size={28} color={colors.default[400]}/>}
                          </View>
                          <View className="flex-1">
                              <Text className="text-foreground text-base" numberOfLines={1}>{p.title}</Text>
                              <Text className="text-default-500 text-xs">
                                  {p.smart ? "Smart · " : ""}{p.leafCount} item{p.leafCount === 1 ? "" : "s"}{p.duration ? ` · ${formatDuration(p.duration)}` : ""}
                              </Text>
                          </View>
                          <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
                      </Pressable>
                  )}/>
    );
}

/** The playlists with titles from a library; with `onNewSmart` a button makes a smart one. */
export function PlaylistsTab({library, onNewSmart}: { library: PlexLibrary; onNewSmart?: () => void }) {
    const {data, isLoading} = useLibraryPlaylists(library.key);
    return (
        <View className="flex-1">
            {onNewSmart ? <TabAction icon="mdi:auto-fix" title="New smart playlist" onPress={onNewSmart}/> : null}
            <PlaylistList playlists={data ?? []} isLoading={isLoading}
                          emptyText="Choose Select in the Library tab to pick titles and add them to a new playlist, or make a smart playlist that fills itself from rules."/>
        </View>
    );
}

/* Categories ────────────────────────────────────────────────────────────── */

const CATEGORIES: Record<string, { field: string; title: string }[]> = {
    movie: [
        {field: "genre", title: "Genre"}, {field: "decade", title: "Decade"}, {field: "year", title: "Year"},
        {field: "contentRating", title: "Content rating"}, {field: "collection", title: "Collection"}, {field: "director", title: "Director"},
        {field: "actor", title: "Actor"}, {field: "studio", title: "Studio"}, {field: "country", title: "Country"}, {field: "resolution", title: "Resolution"},
    ],
    show: [
        {field: "show.genre", title: "Genre"}, {field: "show.network", title: "Network"}, {field: "show.decade", title: "Decade"}, {field: "show.year", title: "Year"},
        {field: "show.contentRating", title: "Content rating"}, {field: "show.actor", title: "Actor"}, {field: "show.studio", title: "Studio"},
        {field: "show.country", title: "Country"},
    ],
};
/** Lists of people run to thousands; past this many, searching is quicker than scrolling. */
const MOST = 300;

/** A category value chosen here: the library shows what has it. */
export interface Category {
    field: string;
    value: string;
    title: string;
}

/** Browse by genre, year, cast and so on; a value opens the library filtered by it. */
/** ui-native's Tabs, in a scroller that keeps its swipes inside the swiping tabs */
function SideTabs(props: { tabs: { key: string; title: string }[]; selected: string; onChange: (key: string) => void }) {
    return <Tabs {...props} ScrollComponent={SideScroll}/>;
}

export function CategoriesTab({library, onPick}: { library: PlexLibrary; onPick: (c: Category) => void }) {
    const categories = CATEGORIES[library.type] ?? [];
    const [field, setField] = useState(categories[0]?.field ?? "");
    const [search, setSearch] = useState("");
    const itemType = library.type === "show" ? "show" : "movie";
    const {data: values, isLoading, error, refetch} = useQuery({
        queryKey: ["plex", "filter-values", library.key, itemType, field],
        queryFn: () => smartApi.values(library.key, itemType, field),
        enabled: !!field,
        retry: false,
        staleTime: 300_000,
    });
    const found = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (values ?? []).filter(v => v.title?.toLowerCase().includes(q));
    }, [values, search]);
    return (
        <View className="flex-1 gap-2">
            <View className="px-3"><SideTabs tabs={categories.map(c => ({key: c.field, title: c.title}))} selected={field} onChange={k => {
                setField(k);
                setSearch("");
            }}/></View>
            {(values?.length ?? 0) > 40 ? <View className="px-4"><Input placeholder="Find" value={search} onChangeText={setSearch}/></View> : null}
            {isLoading ? <Loading/> : error ? <Failed error={error} onRetry={() => void refetch()}/> : (
                <FlatList data={found.slice(0, MOST)} keyExtractor={v => v.value} contentContainerClassName="pb-10"
                          ListEmptyComponent={<Empty icon={icon("mdi:shape-outline")} title={search ? "No matches" : "Nothing to browse"}/>}
                          ListFooterComponent={found.length > MOST
                              ? <Text className="text-default-500 text-xs text-center py-3">{found.length - MOST} more; search to find them</Text> : undefined}
                          renderItem={({item: v}) => (
                              <Pressable className="flex-row items-center px-4 py-3 border-b border-divider active:bg-content1" accessibilityRole="button"
                                         onPress={() => onPick({field, value: v.value, title: v.title})}>
                                  <Text className="flex-1 text-foreground text-base" numberOfLines={1}>{v.title}</Text>
                                  <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
                              </Pressable>
                          )}/>
            )}
        </View>
    );
}

/* Folders ───────────────────────────────────────────────────────────────── */

/** The library as it is laid out on disk; the trail of open folders goes back up. */
export function FoldersTab({library}: { library: PlexLibrary }) {
    const router = useRouter();
    const menu = useItemMenu();
    const [trail, setTrail] = useState<{ id: string; title: string }[]>([]);
    const parent = trail[trail.length - 1]?.id;
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["plex", "library", library.key, "folders", parent ?? ""],
        queryFn: () => browseApi.folders(library.key, parent),
    });
    const crumbs = [{id: "", title: library.title}, ...trail];
    return (
        <View className="flex-1">
            <ScrollRow ScrollComponent={SideScroll} contentContainerStyle={{alignItems: "center", gap: 4, paddingHorizontal: 16, paddingBottom: 8}}>
                {crumbs.map((c, i) => (
                    <View key={c.id} className="flex-row items-center gap-1">
                        {i ? <Icon icon="mdi:chevron-right" size={16} color={colors.default[400]}/> : null}
                        <Pressable disabled={i === crumbs.length - 1} onPress={() => setTrail(trail.slice(0, i))} accessibilityRole="link">
                            <Text className={i === crumbs.length - 1 ? "text-foreground text-sm font-semibold" : "text-default-500 text-sm"}>{c.title}</Text>
                        </Pressable>
                    </View>
                ))}
            </ScrollRow>
            {isLoading ? <Loading/> : error ? <Failed error={error} onRetry={() => void refetch()}/> : (
                <FlatList data={data ?? []} keyExtractor={e => "folder" in e ? `f${e.folder}` : e.ratingKey} contentContainerClassName="pb-10"
                          ListEmptyComponent={<Empty icon={icon("mdi:folder-open-outline")} title="This folder is empty"/>}
                          renderItem={({item: e}) => "folder" in e ? (
                              <Pressable className="flex-row items-center gap-3 px-4 py-3 active:bg-content1" accessibilityRole="button"
                                         onPress={() => setTrail([...trail, {id: (e as Folder).folder, title: e.title}])}>
                                  <Icon icon="mdi:folder" size={26} color={colors.primary.DEFAULT}/>
                                  <Text className="flex-1 text-foreground text-base" numberOfLines={1}>{e.title}</Text>
                                  <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
                              </Pressable>
                          ) : (
                              <Pressable className="flex-row items-center gap-3 px-4 py-2 active:bg-content1" accessibilityRole="button"
                                         onPress={() => router.push(itemHref(e))} onLongPress={() => menu(e)}>
                                  <View className="w-10 aspect-[2/3] rounded-small overflow-hidden bg-content2">
                                      {e.thumb ? <Image source={art(e.thumb, 80, 120)} className="w-full h-full"/> : null}
                                  </View>
                                  <View className="flex-1">
                                      <Text className="text-foreground text-base" numberOfLines={1}>{e.title}</Text>
                                      {subtitleOf(e) ? <Text className="text-default-500 text-xs">{subtitleOf(e)}</Text> : null}
                                  </View>
                              </Pressable>
                          )}/>
            )}
        </View>
    );
}

/* Clean up ──────────────────────────────────────────────────────────────── */

const pad = (n?: number) => String(n ?? 0).padStart(2, "0");
const CLEANUP_PAGE = 50;
const EMPTY: Record<CleanupKind, [string, string]> = {
    unmatched: ["Everything is matched", "Plex knows every title in this library."],
    duplicates: ["No duplicates", "No title in this library has more than one version."],
};

function useCleanup(section: string, kind: CleanupKind) {
    return useInfiniteQuery({
        queryKey: ["plex", "library", section, "cleanup", kind],
        queryFn: ({pageParam}) => plexApi.cleanup(section, kind, pageParam, CLEANUP_PAGE),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length && loaded < last.total ? loaded : undefined;
        },
    });
}

function CleanupRow({item, kind}: { item: PlexMediaItem; kind: CleanupKind }) {
    const router = useRouter();
    const menu = useItemMenu();
    const qc = useQueryClient();
    const [matching, setMatching] = useState(false);
    const split = useMutation({
        mutationFn: () => plexApi.splitItem(item.ratingKey),
        onSuccess: () => {
            toast.success("Split into separate titles");
            void qc.invalidateQueries({queryKey: ["plex"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const episode = item.type === "episode";
    const versions = item.Media ?? [];
    const size = versions.flatMap(m => m.Part ?? []).reduce((n, p) => n + (p.size || 0), 0);
    const detail = kind === "unmatched"
        ? versions[0]?.Part?.[0]?.file ?? (item.leafCount ? `${item.leafCount} episodes` : "No match")
        : [`${versions.length} versions`, formatBytes(size), versions.map(versionName).join(", ")].join(" · ");
    return (
        <View className="flex-row items-center gap-3 px-4 py-2.5 border-b border-divider">
            <Pressable className="flex-1 flex-row items-center gap-3" onPress={() => router.push(itemHref(item))} onLongPress={() => menu(item)}
                       accessibilityRole="link">
                <View className={`${episode ? "w-20 aspect-video" : "w-10 aspect-[2/3]"} rounded-small overflow-hidden bg-content2`}>
                    {item.thumb ? <Image source={art(item.thumb, 160, 160)} className="w-full h-full"/> : null}
                </View>
                <View className="flex-1">
                    <Text className="text-foreground text-sm font-medium" numberOfLines={2}>
                        {episode ? `${item.grandparentTitle} · S${pad(item.parentIndex)}E${pad(item.index)} · ${item.title}` : `${item.title}${item.year ? ` (${item.year})` : ""}`}
                    </Text>
                    <Text className="text-default-500 text-xs" numberOfLines={2}>{detail}</Text>
                </View>
            </Pressable>
            {kind === "unmatched"
                ? <Button size="sm" variant="flat" color="primary" onPress={() => setMatching(true)}>Match</Button>
                : <Button size="sm" variant="flat" isLoading={split.isPending} onPress={() => split.mutate()}>Split</Button>}
            <Button size="sm" variant="light" pill icon="mdi:dots-vertical" accessibilityLabel={`Actions for ${item.title}`} onPress={() => menu(item)}/>
            {matching ? <MatchSheet item={item} onClose={() => setMatching(false)}/> : null}
        </View>
    );
}

/** A library's unmatched items and the ones with several versions. */
export function CleanupTab({library}: { library: PlexLibrary }) {
    const can = useCan();
    const [kind, setKind] = useState<CleanupKind>("unmatched");
    const lists = {unmatched: useCleanup(library.key, "unmatched"), duplicates: useCleanup(library.key, "duplicates")};
    const list = lists[kind];
    const items = list.data?.pages.flatMap(p => p.items) ?? [];
    const label = (k: CleanupKind, title: string) => {
        const total = lists[k].data?.pages[0]?.total;
        return total != null ? `${title} ${total.toLocaleString()}` : title;
    };
    if (!can("metadata.edit")) return null;
    return (
        <View className="flex-1 gap-2">
            <View className="px-3"><Tabs tabs={[{key: "unmatched", title: label("unmatched", "Unmatched")}, {key: "duplicates", title: label("duplicates", "Duplicates")}]}
                                         selected={kind} onChange={k => setKind(k as CleanupKind)}/></View>
            {list.isLoading ? <Loading/> : list.error ? <Failed error={list.error} onRetry={() => void list.refetch()}/> : (
                <FlatList data={items} keyExtractor={i => i.ratingKey} contentContainerClassName="pb-10"
                          ListEmptyComponent={<Empty icon={<Icon icon="mdi:check-circle-outline" size={40} color={colors.primary.DEFAULT}/>}
                                                     title={EMPTY[kind][0]} text={EMPTY[kind][1]}/>}
                          onEndReachedThreshold={1}
                          onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
                          ListFooterComponent={list.isFetchingNextPage ? <Loading/> : undefined}
                          renderItem={({item}) => <CleanupRow item={item} kind={kind}/>}/>
            )}
        </View>
    );
}
