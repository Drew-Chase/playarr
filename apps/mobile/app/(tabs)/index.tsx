// Home, like the web's: a carousel of what you're in the middle of and what's
// new, then the Home rows in the order each person chose (Customize Home here,
// or Home & navigation on the web: the same preference on the server), with
// the Discover rows under their own heading.
import {Fragment, type ReactNode, useMemo, useState} from "react";
import {FlatList, Image, Pressable, RefreshControl, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import {SafeAreaView} from "react-native-safe-area-context";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {
    api, arrange, type DiscoverResults, HOME_ROWS, homeRows, type PlexCollection, type PlexLibrary, type PlexMediaItem, type TmdbGenreGroup,
    type TmdbItem, useCollectionItems, useContinueWatching, useLibraries, useLibraryByGenre, useLibraryCollections, useLibraryGenres, useOnDeck,
    usePlaylists, usePreferences, useRadarrMovies, useRecentlyAdded, useRecentlyAired, useRecentlyReleasedMovies, useRecommendations, useSavePreference,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, HubRow, Icon, PosterCard, Sheet, Skeleton, toast} from "@playarr/ui-native";
import {useItemMenu} from "../../src/item/ItemMenuProvider";
import {art, itemHref, posterOf, progressOf, subtitleOf, tmdbArt} from "../../src/media";
import {Empty} from "../../src/Page";
import {useUser} from "../../src/session";
import {useWatchlist} from "../../src/watchlist";
import {entryImage, entrySubtitle, useOpenEntry} from "../../src/WatchlistGrid";

function RowSkeleton() {
    return (
        <View className="gap-3 px-4 py-2">
            <Skeleton width={160} height={20}/>
            <View className="flex-row gap-3">
                {[0, 1, 2].map(i => <Skeleton key={i} width={134} height={200} rounded={14}/>)}
            </View>
        </View>
    );
}

/** A row of posters, as on the web: an episode shows its show's poster, then the episode's title and number. */
function ItemRow({title, items, loading, onSeeAll, continueWatching}: {
    title: string; items: PlexMediaItem[] | undefined; loading?: boolean; onSeeAll?: () => void; continueWatching?: boolean;
}) {
    const router = useRouter();
    const menu = useItemMenu();
    if (!items) return loading ? <RowSkeleton/> : null;
    if (!items.length) return null;
    return (
        <HubRow title={title} items={items} keyOf={i => i.ratingKey} onSeeAll={onSeeAll}
                renderItem={item => {
                    const episode = item.type === "episode";
                    return (
                        <PosterCard title={episode ? item.grandparentTitle ?? item.title : item.title}
                                    subtitle={episode ? item.title : subtitleOf(item)}
                                    detail={episode ? subtitleOf(item) : undefined}
                                    image={posterOf(item)} progress={progressOf(item)}
                                    watched={!!item.viewCount && !item.viewOffset}
                                    onPress={() => router.push(itemHref(item))}
                                    onLongPress={() => menu(item, {inContinueWatching: continueWatching})}/>
                    );
                }}/>
    );
}

/** Titles from TMDB, which open their TMDB page (or the Plex one once they're in Plex). */
function DiscoverRow({title, items, mediaType, loading}: { title: string; items: TmdbItem[] | undefined; mediaType: "movie" | "tv"; loading?: boolean }) {
    const router = useRouter();
    if (!items) return loading ? <RowSkeleton/> : null;
    if (!items.length) return null;
    return (
        <HubRow title={title} items={items} keyOf={i => String(i.id)}
                renderItem={i => (
                    <PosterCard title={i.title ?? i.name ?? ""} subtitle={(i.release_date ?? i.first_air_date ?? "").slice(0, 4) || undefined}
                                image={tmdbArt(i.poster_path)}
                                onPress={() => router.push({pathname: "/tmdb/[type]/[id]", params: {type: i.media_type ?? mediaType, id: String(i.id)}})}/>
                )}/>
    );
}

/** Your watchlist, as on the web's Home. */
function WatchlistRow() {
    const router = useRouter();
    const user = useUser();
    const open = useOpenEntry();
    const {data} = useWatchlist();
    if (user.isGuest || !data?.length) return null;
    return (
        <HubRow title="Your Watchlist" items={data.slice(0, 20)} keyOf={e => String(e.id)} onSeeAll={() => router.push("/watchlist")}
                renderItem={e => <PosterCard title={e.title} subtitle={entrySubtitle(e)} image={entryImage(e)} onPress={() => open(e)}/>}/>
    );
}

function CollectionRow({collection}: { collection: PlexCollection }) {
    const router = useRouter();
    const {data, isLoading} = useCollectionItems(collection.ratingKey);
    return <ItemRow title={collection.title} items={data} loading={isLoading}
                    onSeeAll={() => router.push({pathname: "/collection/[id]", params: {id: collection.ratingKey}})}/>;
}

function CollectionRows({library}: { library: PlexLibrary }) {
    const {data} = useLibraryCollections(library.key);
    return <>{data?.map(c => <CollectionRow key={c.ratingKey} collection={c}/>)}</>;
}

/** A library's four biggest genres, a row each. */
function GenreRows({library}: { library: PlexLibrary }) {
    const {data: genres} = useLibraryGenres(library.key);
    const top = useMemo(() => genres?.slice(0, 4).map(g => g.title) ?? [], [genres]);
    const {data: groups, isLoading} = useLibraryByGenre(library.key, top);
    if (isLoading && top.length) return <RowSkeleton/>;
    const suffix = library.type === "movie" ? "Movies" : "TV Shows";
    return <>{groups?.map(g => <ItemRow key={g.genre} title={`${g.genre} ${suffix}`} items={g.items}/>)}</>;
}

function PlaylistRow() {
    const router = useRouter();
    const {data, isLoading} = usePlaylists();
    if (!data) return isLoading ? <RowSkeleton/> : null;
    if (!data.length) return null;
    return (
        <HubRow title="Your Playlists" items={data} keyOf={p => p.ratingKey} onSeeAll={() => router.push("/playlists")}
                renderItem={p => (
                    <PosterCard title={p.title} subtitle={`${p.leafCount} item${p.leafCount === 1 ? "" : "s"}`} image={art(p.composite || p.thumb)}
                                onPress={() => router.push({pathname: "/playlist/[id]", params: {id: p.ratingKey, title: p.title}})}/>
                )}/>
    );
}

/** Up to five titles to feature, paged sideways, each with Play and Details. */
function Hero({items}: { items: PlexMediaItem[] }) {
    const router = useRouter();
    const {width} = useWindowDimensions();
    const [page, setPage] = useState(0);
    const cardWidth = width - 32;
    if (!items.length) return null;
    return (
        <View className="gap-3 pb-2">
            <FlatList
                horizontal pagingEnabled={false} snapToInterval={cardWidth + 12} decelerationRate="fast" showsHorizontalScrollIndicator={false}
                data={items} keyExtractor={i => i.ratingKey}
                contentContainerStyle={{paddingHorizontal: 16, gap: 12}}
                onMomentumScrollEnd={e => setPage(Math.round(e.nativeEvent.contentOffset.x / (cardWidth + 12)))}
                renderItem={({item}) => {
                    const episode = item.type === "episode";
                    const progress = progressOf(item);
                    const meta = episode
                        ? `S${item.parentIndex ?? 0} · E${item.index ?? 0} · ${item.title}`
                        : [item.year, item.contentRating, item.rating ? `★ ${item.rating.toFixed(1)}` : undefined].filter(Boolean).join("  ·  ");
                    return (
                        <Pressable onPress={() => router.push(itemHref(item))} accessibilityRole="button" accessibilityLabel={item.title}
                                   className="rounded-large overflow-hidden bg-content1" style={{width: cardWidth, height: Math.round(cardWidth * 1.0)}}>
                            <Image source={art(item.art || item.thumb, 1280, 720)} className="absolute inset-0 w-full h-full" resizeMode="cover"/>
                            <LinearGradient colors={["transparent", "rgba(0,0,0,0.55)", "rgba(0,0,0,0.92)"]} locations={[0.25, 0.6, 1]}
                                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                            <View className="flex-1 justify-end p-4 gap-2">
                                <Text className="text-white text-2xl font-bold" numberOfLines={2}>{episode ? item.grandparentTitle ?? item.title : item.title}</Text>
                                {meta ? <Text className="text-white/80 text-xs font-medium" numberOfLines={1}>{meta}</Text> : null}
                                {item.summary ? <Text className="text-white/70 text-xs leading-4" numberOfLines={2}>{item.summary}</Text> : null}
                                {progress ? (
                                    <View className="h-1 rounded-full bg-white/20 overflow-hidden">
                                        <View className="h-full bg-primary" style={{width: `${Math.round(progress * 100)}%`}}/>
                                    </View>
                                ) : null}
                                <View className="flex-row gap-2 pt-1">
                                    <View className="flex-1">
                                        <Button color="primary" icon="mdi:play"
                                                onPress={() => router.push({pathname: "/player/[id]", params: {id: item.ratingKey}})}>
                                            {progress ? "Resume" : "Play"}
                                        </Button>
                                    </View>
                                    <View className="flex-1">
                                        <Button variant="flat" icon="mdi:information-outline" onPress={() => router.push(itemHref(item))}>Details</Button>
                                    </View>
                                </View>
                            </View>
                        </Pressable>
                    );
                }}/>
            {items.length > 1 ? (
                <View className="flex-row justify-center gap-1.5">
                    {items.map((i, n) => (
                        <View key={i.ratingKey} className={n === page ? "w-5 h-1.5 rounded-full bg-primary" : "w-1.5 h-1.5 rounded-full bg-default-300"}/>
                    ))}
                </View>
            ) : null}
        </View>
    );
}

/** Show, hide and reorder the Home rows; saved to the server, so the web's Home changes too. */
function CustomizeSheet({onClose}: { onClose: () => void }) {
    const {home} = usePreferences();
    const save = useSavePreference("home", e => toast.error(`Could not save: ${e.message}`));
    const order = arrange(HOME_ROWS, r => r.id, home.order).map(r => r.id);
    const put = (nextOrder: string[], hidden: string[]) => save.mutate({order: nextOrder, hidden});
    const move = (index: number, by: number) => {
        const next = [...order];
        const [row] = next.splice(index, 1);
        next.splice(index + by, 0, row);
        put(next, home.hidden);
    };
    return (
        <Sheet isOpen onClose={onClose} title="Customize Home"
               actions={<Button variant="flat" onPress={() => save.mutate(null)}>Reset to default</Button>}>
            <ScrollView style={{maxHeight: 460}} contentContainerClassName="bg-content2 rounded-large">
                {order.map((id, i) => {
                    const row = HOME_ROWS.find(r => r.id === id)!;
                    const shown = !home.hidden.includes(id);
                    return (
                        <View key={id} className={`flex-row items-center gap-1 pl-4 pr-2 py-1.5 ${i ? "border-t border-divider" : ""}`}>
                            <View className="flex-1">
                                <Text className={shown ? "text-foreground text-sm" : "text-default-400 text-sm"}>{row.title}</Text>
                                {row.discover ? <Text className="text-default-500 text-[11px]">Discover</Text> : null}
                            </View>
                            <Button size="sm" variant="light" pill icon="mdi:chevron-up" accessibilityLabel={`Move ${row.title} up`}
                                    isDisabled={i === 0} onPress={() => move(i, -1)}/>
                            <Button size="sm" variant="light" pill icon="mdi:chevron-down" accessibilityLabel={`Move ${row.title} down`}
                                    isDisabled={i === order.length - 1} onPress={() => move(i, 1)}/>
                            <Switch value={shown} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel={`Show ${row.title}`}
                                    onValueChange={on => put(order, on ? home.hidden.filter(h => h !== id) : [...home.hidden, id])}/>
                        </View>
                    );
                })}
            </ScrollView>
        </Sheet>
    );
}

export default function Home() {
    const router = useRouter();
    const qc = useQueryClient();
    const user = useUser();
    const [refreshing, setRefreshing] = useState(false);
    const [customizing, setCustomizing] = useState(false);
    const {home: prefs} = usePreferences();
    const libraries = useLibraries();
    const continueWatching = useContinueWatching();
    const onDeck = useOnDeck();
    const recent = useRecentlyAdded();
    const aired = useRecentlyAired();
    const released = useRecentlyReleasedMovies();
    const recommendations = useRecommendations();
    const radarr = useRadarrMovies();
    const discoverRecent = useQuery({queryKey: ["discover", "recent"], queryFn: () => api.get<DiscoverResults>("/discover/recent")});
    const trending = useQuery({queryKey: ["discover", "trending"], queryFn: () => api.get<DiscoverResults>("/discover/trending")});
    const upcoming = useQuery({queryKey: ["discover", "upcoming"], queryFn: () => api.get<DiscoverResults>("/discover/upcoming")});
    const discoverGenres = useQuery({queryKey: ["discover", "byGenre"], queryFn: () => api.get<TmdbGenreGroup[]>("/discover/by-genre"), staleTime: 60_000});

    // Continue watching and On deck together, without repeats (guests have neither)
    const watching = useMemo(() => {
        if (user.isGuest || (!continueWatching.data && !onDeck.data)) return undefined;
        const seen = new Set<string>();
        return [...continueWatching.data ?? [], ...onDeck.data ?? []].filter(i => !seen.has(i.ratingKey) && !!seen.add(i.ratingKey));
    }, [user.isGuest, continueWatching.data, onDeck.data]);
    const featured = useMemo(() => {
        const seen = new Set<string>();
        return [...(user.isGuest ? [] : watching ?? []), ...recent.data ?? []]
            .filter(i => !seen.has(i.ratingKey) && !!seen.add(i.ratingKey)).slice(0, 5);
    }, [user.isGuest, watching, recent.data]);
    const owned = useMemo(() => new Set(radarr.data?.filter(m => m.hasFile).map(m => m.tmdbId)), [radarr.data]);
    const videoLibraries = libraries.data?.filter(l => l.type === "movie" || l.type === "show") ?? [];

    const rows: Record<string, ReactNode> = {
        "continue-watching": user.isGuest ? null
            : <ItemRow title="Continue Watching" items={watching} loading={continueWatching.isLoading} continueWatching/>,
        "watchlist": <WatchlistRow/>,
        "recently-aired": <ItemRow title="Recently Aired Episodes" items={aired.data} loading={aired.isLoading}/>,
        "recently-added-tv": <ItemRow title="Recently Added TV Shows" items={recent.data?.filter(i => i.type !== "movie")} loading={recent.isLoading}/>,
        "recently-released-movies": <ItemRow title="Recently Released Movies" items={released.data} loading={released.isLoading}/>,
        "recently-added-movies": <ItemRow title="Recently Added Movies" items={recent.data?.filter(i => i.type === "movie")} loading={recent.isLoading}/>,
        "collections": <>{videoLibraries.map(l => <CollectionRows key={l.key} library={l}/>)}</>,
        "playlists": <PlaylistRow/>,
        "recommendations": user.isGuest ? null
            : <>{recommendations.data?.map(r => <ItemRow key={r.title} title={r.title} items={r.items.slice(0, 20)}/>)}</>,
        "genres": <>{videoLibraries.map(l => <GenreRows key={l.key} library={l}/>)}</>,
        "discover-recent": <DiscoverRow title="Recently Released in Discover" mediaType="movie" loading={discoverRecent.isLoading}
                                        items={discoverRecent.data?.movies.filter(m => !owned.has(m.id))}/>,
        "trending-movies": <DiscoverRow title="Trending Movies" mediaType="movie" items={trending.data?.movies} loading={trending.isLoading}/>,
        "trending-tv": <DiscoverRow title="Trending TV Shows" mediaType="tv" items={trending.data?.tv} loading={trending.isLoading}/>,
        "discover-genres": <>{discoverGenres.data?.map(g => <DiscoverRow key={g.genre_id} title={`${g.genre} Movies`} mediaType="movie" items={g.items}/>)}</>,
        "upcoming": <DiscoverRow title="Upcoming Movies" mediaType="movie" items={upcoming.data?.movies} loading={upcoming.isLoading}/>,
    };

    const refresh = async () => {
        setRefreshing(true);
        await Promise.all([qc.invalidateQueries({queryKey: ["plex"]}), qc.invalidateQueries({queryKey: ["discover"]})]);
        setRefreshing(false);
    };

    let discoverHeading = false;
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <ScrollView contentContainerClassName="pb-10 gap-2"
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh}
                                                        tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]}
                                                        progressBackgroundColor={colors.content1}/>}>
                <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                    <Text className="text-foreground text-3xl font-bold">Home</Text>
                    <Button variant="light" pill icon="mdi:magnify" accessibilityLabel="Search" onPress={() => router.push("/search")}/>
                </View>
                {libraries.isError ? (
                    <Empty title="Can't reach Playarr" text={(libraries.error as Error).message}/>
                ) : (
                    <>
                        <Hero items={featured}/>
                        {homeRows(prefs).map(id => {
                            const heading = HOME_ROWS.find(r => r.id === id)?.discover && !discoverHeading;
                            if (heading) discoverHeading = true;
                            return (
                                <Fragment key={id}>
                                    {heading ? <Text className="text-foreground text-2xl font-black px-4 pt-6">Discover</Text> : null}
                                    {rows[id]}
                                </Fragment>
                            );
                        })}
                        <View className="items-center pt-6">
                            <Pressable onPress={() => setCustomizing(true)} accessibilityRole="button"
                                       className="flex-row items-center gap-2 h-9 px-4 rounded-full bg-default-100">
                                <Icon icon="mdi:view-dashboard-edit-outline" size={16} color={colors.default[600]}/>
                                <Text className="text-foreground text-xs font-medium">Customize Home</Text>
                            </Pressable>
                        </View>
                    </>
                )}
            </ScrollView>
            {customizing ? <CustomizeSheet onClose={() => setCustomizing(false)}/> : null}
        </SafeAreaView>
    );
}
