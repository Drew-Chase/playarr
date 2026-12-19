// The tabs of a library besides its grid, the TV's versions of the phone's
// (apps/mobile/src/library/tabs.tsx) and the web's: Recommended (Plex's rows),
// Collections, Playlists, Watchlist, Categories (browse by genre, year, cast…
// in two panes), Folders (the library as it is on disk; Back goes up a
// folder) and Clean up (unmatched titles and duplicates). New smart
// collection and New smart playlist open the rules editor (src/lists).
import {useMemo, useState} from "react";
import {ActivityIndicator, FlatList, Image, Text, View} from "react-native";
import {useIsFocused} from "expo-router";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    browseApi, type CleanupKind, type Folder, plexApi, type PlexLibrary, type PlexMediaItem, type PlexPlaylist, smartApi,
    useLibraryCollections, useLibraryPlaylists, versionName, type WatchlistEntry,
} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Focusable, focusFill, Icon, PosterCard, toast} from "@playarr/ui-native";
import {
    art, type Category, CATEGORY_MOST, CLEANUP_EMPTY, entryImage, entrySubtitle, formatBytes, formatDuration, LIBRARY_CATEGORIES, subtitleOf, useCan,
    useCleanup, useUser, useWatchlist,
} from "@playarr/app-native";
import {Empty, textStyle} from "../Page";
import {FocusRow, useBackHandler} from "../tv";
import {collectionItem, entryTarget, useItemMenu, useMenuTarget, WithMenu} from "../menu";
import {Failed, Loading, PlexPoster, PosterGrid, Shelf, useTvNav} from "../ui";
import {SmartListPanel} from "../lists/SmartListPanel";
import {Row, RevealScroll, TypeDialog} from "./ui";

/** A button over a tab's grid, such as New smart collection. */
function TabAction({icon, title, onPress}: { icon: string; title: string; onPress: () => void }) {
    return (
        <View className="flex-row pb-2" style={{paddingHorizontal: tv.safe.horizontal}}>
            <Button variant="flat" color="primary" pill icon={icon} onPress={onPress}>{title}</Button>
        </View>
    );
}

/* Recommended ───────────────────────────────────────────────────────────── */

/** Plex's recommendation rows for one library. */
export function RecommendedTab({library}: { library: PlexLibrary }) {
    const {data: hubs, isLoading, error, refetch} = useQuery({
        queryKey: ["plex", "library", library.key, "hubs"],
        queryFn: () => browseApi.hubs(library.key),
    });
    if (isLoading) return <Loading/>;
    if (error) return <Failed title="Couldn't load recommendations" error={error} onRetry={() => void refetch()}/>;
    if (!hubs?.length) return <Empty icon="mdi:star-outline" title="Nothing to recommend yet" text="Plex fills this tab as the library grows and you watch."/>;
    return (
        <RevealScroll>
            {hubs.map(hub => (
                <Shelf key={hub.id} title={hub.title} items={hub.items} keyOf={i => i.ratingKey} renderItem={item => <PlexPoster item={item}/>}/>
            ))}
        </RevealScroll>
    );
}

/* Collections ───────────────────────────────────────────────────────────── */

/** The collections of a library; people who manage collections get New smart collection. */
export function CollectionsTab({library}: { library: PlexLibrary }) {
    const can = useCan();
    const nav = useTvNav();
    const {data, isLoading, error, refetch} = useLibraryCollections(library.key);
    const [making, setMaking] = useState(false);
    const panel = making ? <SmartListPanel kind="collection" sectionId={library.key} onClose={() => setMaking(false)}/> : null;
    const action = can("collections.manage") ? <TabAction icon="mdi:auto-fix" title="New smart collection" onPress={() => setMaking(true)}/> : null;
    if (isLoading) return <Loading/>;
    if (error) return <Failed title="Couldn't load collections" error={error} onRetry={() => void refetch()}/>;
    if (!data?.length) {
        return <>{action}<Empty icon="mdi:folder-multiple-image" title="No collections"
                                text="Add titles to a collection from their menu, or choose Select in the Library tab to add many at once."/>{panel}</>;
    }
    return (
        <View className="flex-1">
            {action}
            <PosterGrid data={data} keyOf={c => c.ratingKey} restoreKey={`library:${library.key}:collections`}
                        renderItem={({item: c, width, focusRef, preferredFocus}) => (
                            <WithMenu target={{kind: "plex", item: collectionItem(c)}}>
                                {menu => (
                                    <PosterCard ref={focusRef} hasTVPreferredFocus={preferredFocus} width={width} title={c.title}
                                                subtitle={c.childCount != null ? `${c.childCount} titles` : undefined} image={art(c.thumb)}
                                                onPress={() => nav.collection(c.ratingKey, c.title)} {...menu}/>
                                )}
                            </WithMenu>
                        )}/>
            {panel}
        </View>
    );
}

/* Playlists ─────────────────────────────────────────────────────────────── */

/** A playlist as a square tile: its artwork, title, and how many items and how long. */
function PlaylistTile({playlist: p, width, focusRef, preferredFocus, onPress}: {
    playlist: PlexPlaylist; width: number; focusRef: (node: unknown) => void; preferredFocus: boolean; onPress: () => void;
}) {
    const image = p.composite || p.thumb;
    const detail = [p.smart ? "Smart" : null, p.leafCount != null ? `${p.leafCount} item${p.leafCount === 1 ? "" : "s"}` : null, formatDuration(p.duration)]
        .filter(Boolean).join(" · ");
    return (
        <Focusable ref={focusRef} hasTVPreferredFocus={preferredFocus} onPress={onPress}
                   rounded={radius.large} accessibilityRole="button" accessibilityLabel={p.title} style={{width}}>
            {({focused}) => (
                // In from the sides and above the bottom, as the poster cards: the focus ring goes round the text too
                <View className="gap-1.5" style={{paddingBottom: 6}}>
                    <View className="bg-content2 rounded-large overflow-hidden items-center justify-center" style={{width: width - 6, aspectRatio: 1}}>
                        {image ? <Image source={art(image, 400, 400)} className="w-full h-full" resizeMode="cover"/>
                            : <Icon icon="mdi:playlist-play" size={40} color={colors.default[400]}/>}
                    </View>
                    <Text className="font-medium" style={[textStyle("body"), {paddingHorizontal: 6, color: focused ? colors.foreground : colors.default[600]}]} numberOfLines={1}>{p.title}</Text>
                    {detail ? <Text style={[textStyle("meta"), {paddingHorizontal: 6, color: colors.default[500]}]} numberOfLines={1}>{detail}</Text> : null}
                </View>
            )}
        </Focusable>
    );
}

/** The signed-in user's playlists with titles from this library. */
export function PlaylistsTab({library}: { library: PlexLibrary }) {
    const user = useUser();
    const nav = useTvNav();
    const {data, isLoading, error, refetch} = useLibraryPlaylists(library.key);
    const [making, setMaking] = useState(false);
    const panel = making ? <SmartListPanel kind="playlist" sectionId={library.key} onClose={() => setMaking(false)}/> : null;
    const action = !user.isGuest ? <TabAction icon="mdi:auto-fix" title="New smart playlist" onPress={() => setMaking(true)}/> : null;
    if (isLoading) return <Loading/>;
    if (error) return <Failed title="Couldn't load playlists" error={error} onRetry={() => void refetch()}/>;
    if (!data?.length) {
        return <>{action}<Empty icon="mdi:playlist-play" title="No playlists"
                                text="Choose Select in the Library tab to pick titles for a playlist, or make a smart playlist that fills itself from rules."/>{panel}</>;
    }
    return (
        <View className="flex-1">
            {action}
            <PosterGrid data={data} keyOf={p => p.ratingKey} restoreKey={`library:${library.key}:playlists`}
                        renderItem={({item: p, width, focusRef, preferredFocus}) => (
                            <PlaylistTile playlist={p} width={width} focusRef={focusRef} preferredFocus={preferredFocus}
                                          onPress={() => nav.playlist(p.ratingKey, p.title)}/>
                        )}/>
            {panel}
        </View>
    );
}

/* Watchlist ─────────────────────────────────────────────────────────────── */

/** The watchlist's movies or shows: what Plex has opens its page, the rest its TMDB page. */
export function WatchlistTab({library}: { library: PlexLibrary }) {
    const nav = useTvNav();
    const mediaType = library.type === "show" ? "tv" : "movie";
    const {data, isLoading, error, refetch} = useWatchlist();
    const entries = useMemo(() => (data ?? []).filter(e => e.mediaType === mediaType), [data, mediaType]);
    if (isLoading) return <Loading/>;
    if (error) return <Failed title="Couldn't load your watchlist" error={error} onRetry={() => void refetch()}/>;
    if (!entries.length) {
        return <Empty icon="mdi:bookmark-plus-outline" title="Nothing saved yet"
                      text={`Add a ${mediaType === "tv" ? "show" : "movie"} to your watchlist from its page to keep it for later.`}/>;
    }
    return (
        <PosterGrid data={entries} keyOf={(e: WatchlistEntry) => String(e.id)} restoreKey={`library:${library.key}:watchlist`}
                    renderItem={({item: e, width, focusRef, preferredFocus}) => (
                        <WithMenu target={entryTarget(e)}>
                            {menu => (
                                <PosterCard ref={focusRef} hasTVPreferredFocus={preferredFocus} width={width} title={e.title}
                                            subtitle={entrySubtitle(e)} image={entryImage(e)} onPress={() => nav.entry(e)} {...menu}/>
                            )}
                        </WithMenu>
                    )}/>
    );
}

/* Categories ────────────────────────────────────────────────────────────── */

/** A long list of values gets Find, typed on the on-screen keyboard. */
const FIND_FROM = 40;
const VALUE_COLUMNS = 3;

/**
 * Browse by genre, decade, cast and so on, in two panes: the categories down
 * the left (moving onto one shows it), its values on the right. A value opens
 * the Library tab filtered by it.
 */
export function CategoriesTab({library, onPick}: { library: PlexLibrary; onPick: (c: Category) => void }) {
    const categories = LIBRARY_CATEGORIES[library.type] ?? [];
    const [field, setField] = useState(categories[0]?.field ?? "");
    const [search, setSearch] = useState("");
    const [finding, setFinding] = useState(false);
    const [typed, setTyped] = useState("");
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
        return (values ?? []).filter(v => !q || v.title?.toLowerCase().includes(q));
    }, [values, search]);
    const title = categories.find(c => c.field === field)?.title ?? "";
    if (!categories.length) return <Empty icon="mdi:shape-outline" title="Nothing to browse"/>;
    return (
        <View className="flex-1 flex-row gap-6" style={{paddingHorizontal: tv.safe.horizontal}}>
            <View style={{width: 220}}>
                <FocusRow style={{flex: 1}}>
                    <FlatList data={categories} keyExtractor={c => c.field} showsVerticalScrollIndicator={false}
                              contentContainerStyle={{gap: 2, paddingVertical: 8, paddingHorizontal: 4}}
                              renderItem={({item: c}) => (
                                  <Row title={c.title} selected={c.field === field}
                                       onFocus={() => {
                                           if (c.field === field) return;
                                           setField(c.field);
                                           setSearch("");
                                       }}/>
                              )}/>
                </FocusRow>
            </View>
            <View className="flex-1 gap-2">
                {(values?.length ?? 0) > FIND_FROM ? (
                    <View className="flex-row items-center gap-3 pt-2">
                        <Button variant={search ? "solid" : "flat"} color={search ? "primary" : "default"} pill icon="mdi:magnify"
                                onPress={() => {
                                    setTyped(search);
                                    setFinding(true);
                                }}>{search ? `"${search}"` : `Find a ${title.toLowerCase()}`}</Button>
                        {search ? <Button variant="flat" pill onPress={() => setSearch("")}>Show all</Button> : null}
                    </View>
                ) : null}
                {isLoading ? <Loading/> : error ? <Failed title="Plex didn't list these" error={error} onRetry={() => void refetch()}/> : (
                    <FocusRow style={{flex: 1}}>
                        <FlatList key={field} data={found.slice(0, CATEGORY_MOST)} keyExtractor={v => v.value} numColumns={VALUE_COLUMNS}
                                  showsVerticalScrollIndicator={false} columnWrapperStyle={{gap: 8}}
                                  contentContainerStyle={{gap: 8, paddingVertical: 8, paddingHorizontal: 4, paddingBottom: tv.safe.vertical}}
                                  ListEmptyComponent={<Empty icon="mdi:shape-outline" title={search ? "No matches" : "Nothing to browse"}/>}
                                  ListFooterComponent={found.length > CATEGORY_MOST ? (
                                      <Text className="text-default-500 text-center py-3" style={textStyle("meta")}>
                                          {(found.length - CATEGORY_MOST).toLocaleString()} more; use Find to reach them
                                      </Text>
                                  ) : undefined}
                                  renderItem={({item: v}) => (
                                      <View style={{flex: 1 / VALUE_COLUMNS}}>
                                          <Focusable rounded={radius.medium} look="fill" accessibilityRole="button" accessibilityLabel={v.title}
                                                     onPress={() => onPick({field, value: v.value, title: v.title})}>
                                              {({focused}) => (
                                                  <View key={focused ? "focused" : "rest"} className="flex-row items-center gap-2 px-4 rounded-medium"
                                                        style={{height: 52, backgroundColor: focused ? "transparent" : colors.content2}}>
                                                      <Text className="flex-1" numberOfLines={1} style={[textStyle("body"), {color: focused ? focusFill.ink : colors.foreground}]}>{v.title}</Text>
                                                      <Icon icon="mdi:chevron-right" size={20} color={focused ? focusFill.ink : colors.default[400]}/>
                                                  </View>
                                              )}
                                          </Focusable>
                                      </View>
                                  )}/>
                    </FocusRow>
                )}
            </View>
            <TypeDialog isOpen={finding} title={`Find a ${title.toLowerCase()}`} value={typed} onChange={setTyped}
                        onClose={() => setFinding(false)} doneLabel="Find"
                        onDone={() => {
                            setSearch(typed.trim());
                            setFinding(false);
                        }}/>
        </View>
    );
}

/* Folders ───────────────────────────────────────────────────────────────── */

const FOLDER_ROW = 56;

/**
 * The library as it is laid out on disk. The trail of open folders goes back
 * up, and so does Back; going up puts focus on the folder you came out of.
 */
export function FoldersTab({library, active}: { library: PlexLibrary; active: boolean }) {
    const nav = useTvNav();
    // Each open folder, with where it sat in its parent, so going up lands on it
    const [trail, setTrail] = useState<{ id: string; title: string; at: number }[]>([]);
    const [focusAt, setFocusAt] = useState<number | undefined>(undefined);
    const parent = trail[trail.length - 1]?.id;
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["plex", "library", library.key, "folders", parent ?? ""],
        queryFn: () => browseApi.folders(library.key, parent),
    });
    const upTo = (depth: number) => {
        setFocusAt(trail[depth]?.at ?? 0);
        setTrail(trail.slice(0, depth));
    };
    // Back goes up a folder, while this screen is in front (not under a title opened from here)
    const inFront = useIsFocused();
    useBackHandler(() => {
        upTo(trail.length - 1);
        return true;
    }, inFront && active && trail.length > 0);
    const crumbs = [{id: "", title: library.title}, ...trail];
    return (
        <View className="flex-1 gap-2">
            <FocusRow trapRight style={{flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4, paddingHorizontal: tv.safe.horizontal}}>
                {crumbs.map((c, i) => (
                    <View key={`${i}-${c.id}`} className="flex-row items-center gap-1">
                        {i ? <Icon icon="mdi:chevron-right" size={18} color={colors.default[400]}/> : null}
                        {i === crumbs.length - 1
                            ? <Text className="text-foreground font-semibold px-2" style={textStyle("body")}>{c.title}</Text>
                            : <Button variant="light" onPress={() => upTo(i)}>{c.title}</Button>}
                    </View>
                ))}
            </FocusRow>
            {isLoading ? <Loading/> : error ? <Failed title="Couldn't open this folder" error={error} onRetry={() => void refetch()}/> : (
                <FlatList key={parent ?? "root"} data={data ?? []} keyExtractor={e => "folder" in e ? `f${e.folder}` : e.ratingKey}
                          showsVerticalScrollIndicator={false}
                          getItemLayout={(_, index) => ({length: FOLDER_ROW + 2, offset: (FOLDER_ROW + 2) * index, index})}
                          initialScrollIndex={focusAt && data && focusAt < data.length ? Math.max(0, focusAt - 2) : undefined}
                          contentContainerStyle={{gap: 2, paddingHorizontal: tv.safe.horizontal - 4, paddingBottom: tv.safe.vertical}}
                          ListEmptyComponent={<Empty icon="mdi:folder-open-outline" title="This folder is empty"/>}
                          renderItem={({item: e, index}) => "folder" in e ? (
                              <Row height={FOLDER_ROW} icon="mdi:folder" iconColor={colors.primary.DEFAULT} title={e.title}
                                   hasTVPreferredFocus={focusAt === index}
                                   right={<Icon icon="mdi:chevron-right" size={22} color={colors.default[400]}/>}
                                   onPress={() => {
                                       setFocusAt(0);
                                       setTrail([...trail, {id: (e as Folder).folder, title: e.title, at: index}]);
                                   }}/>
                          ) : (
                              <WithMenu target={{kind: "plex", item: e}}>
                                  {menu => (
                                      <Row height={FOLDER_ROW} icon={e.type === "episode" ? "mdi:television-play" : "mdi:movie-open-outline"}
                                           title={e.title} detail={subtitleOf(e)} hasTVPreferredFocus={focusAt === index}
                                           onPress={() => nav.item(e)} {...menu}/>
                                  )}
                              </WithMenu>
                          )}/>
            )}
        </View>
    );
}

/* Clean up ──────────────────────────────────────────────────────────────── */

const pad = (n?: number) => String(n ?? 0).padStart(2, "0");

/** One unmatched title or duplicate: open it, Match it or Split it, or its menu. */
function CleanupRow({item, kind}: { item: PlexMediaItem; kind: CleanupKind }) {
    const nav = useTvNav();
    const menu = useItemMenu();
    // The Menu key on the row opens its menu, as on every card
    const target = useMenuTarget({kind: "plex", item});
    const qc = useQueryClient();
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
    const title = episode ? `${item.grandparentTitle} · S${pad(item.parentIndex)}E${pad(item.index)} · ${item.title}` : `${item.title}${item.year ? ` (${item.year})` : ""}`;
    return (
        <FocusRow trapRight style={{flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: tv.safe.horizontal - 4}}>
            <View className="flex-1">
                <Focusable rounded={radius.medium} look="fill" accessibilityRole="link" accessibilityLabel={title}
                           onPress={() => nav.item(item)} {...target}>
                    {({focused}) => (
                        <View className="flex-row items-center gap-3 px-2 py-2 rounded-medium">
                            <View className="rounded-small overflow-hidden bg-content2" style={episode ? {width: 96, aspectRatio: 16 / 9} : {width: 40, aspectRatio: 2 / 3}}>
                                {item.thumb ? <Image source={art(item.thumb, 192, 192)} className="w-full h-full"/> : null}
                            </View>
                            <View className="flex-1">
                                <Text className="text-foreground font-medium" style={[textStyle("body"), focused ? {color: focusFill.ink} : null]} numberOfLines={1}>{title}</Text>
                                <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{detail}</Text>
                            </View>
                        </View>
                    )}
                </Focusable>
            </View>
            {kind === "unmatched"
                ? <Button variant="flat" color="primary" onPress={() => menu.dialog(item, "match")}>Match</Button>
                // Not isLoading: a button disabled under focus drops it
                : <Button variant="flat" onPress={() => !split.isPending && split.mutate()}>{split.isPending ? "Splitting…" : "Split"}</Button>}
            <Button variant="light" pill icon="mdi:dots-vertical" accessibilityLabel={`Actions for ${item.title}`} onPress={() => menu.item(item)}/>
        </FocusRow>
    );
}

/** A library's unmatched titles and the ones with several versions. */
export function CleanupTab({library}: { library: PlexLibrary }) {
    const can = useCan();
    const [kind, setKind] = useState<CleanupKind>("unmatched");
    const lists = {unmatched: useCleanup(library.key, "unmatched"), duplicates: useCleanup(library.key, "duplicates")};
    const list = lists[kind];
    const items = list.data?.pages.flatMap(p => p.items) ?? [];
    const label = (k: CleanupKind, title: string) => {
        const total = lists[k].data?.pages[0]?.total;
        return total != null ? `${title} (${total.toLocaleString()})` : title;
    };
    if (!can("metadata.edit")) return null;
    return (
        <View className="flex-1 gap-2">
            <FocusRow trapRight style={{flexDirection: "row", gap: 12, paddingHorizontal: tv.safe.horizontal}}>
                {(["unmatched", "duplicates"] as const).map(k => (
                    <Button key={k} pill variant={kind === k ? "solid" : "flat"} color={kind === k ? "primary" : "default"}
                            onPress={() => setKind(k)}>{label(k, k === "unmatched" ? "Unmatched" : "Duplicates")}</Button>
                ))}
            </FocusRow>
            {list.isLoading ? <Loading/> : list.error ? <Failed title="Couldn't load this list" error={list.error} onRetry={() => void list.refetch()}/> : (
                <FlatList key={kind} data={items} keyExtractor={i => i.ratingKey} showsVerticalScrollIndicator={false}
                          contentContainerStyle={{gap: 4, paddingVertical: 8, paddingBottom: tv.safe.vertical}}
                          ListEmptyComponent={<Empty icon="mdi:check-circle-outline" title={CLEANUP_EMPTY[kind][0]} text={CLEANUP_EMPTY[kind][1]}/>}
                          onEndReachedThreshold={1}
                          onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
                          ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator className="py-4" color={colors.primary.DEFAULT}/> : undefined}
                          renderItem={({item}) => <CleanupRow item={item} kind={kind}/>}/>
            )}
        </View>
    );
}
