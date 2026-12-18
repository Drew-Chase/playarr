// Home for someone signed in, from the same data as the phone's Home and the
// web's (useHomeData and homeLayout in @playarr/app-native): the hero, then
// Watch Together first, then the person's Home rows in the order they chose
// (Customize Home on the phone, Home & navigation on the web), with the
// Discover rows under their own heading. Continue Watching is landscape
// cards, the rest posters. The focused row is scrolled to sit just under the
// bar. Holding OK or pressing Menu on a card is the item menu (a later phase).
import {Fragment, type ReactNode, useMemo, useRef, useState} from "react";
import {type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, type ScrollViewInstance, View} from "react-native";
import {useNavigation} from "expo-router";
import {
    type PlexCollection, type PlexLibrary, type PlexMediaItem, type TmdbItem, useCollectionItems, useLibraryByGenre, useLibraryCollections,
    useLibraryGenres, usePlaylists, usePreferences,
} from "@playarr/core";
import {radius, tv} from "@playarr/theme";
import {Button, Skeleton} from "@playarr/ui-native";
import {homeLayout, useHomeData, useUser, useWatchlist} from "@playarr/app-native";
import {useBarScroll, useNavState} from "../nav/NavProvider";
import {comingLater, Failed, LATER, useTvNav} from "../ui";
import {useRemote} from "../tv";
import {CustomizeHome} from "./Customize";
import {useScrolledPast} from "./Hero";
import {LiveHeroCarousel} from "./LiveHero";
import {PartiesRow} from "./PartiesRow";
import {DiscoverHeading, Row, Rows, useCardFocus} from "./Rows";
import {HomeLandscape, HomePoster, HomeTmdbPoster, PlaylistPoster, WatchlistPoster} from "./cards";

const keyOf = (i: PlexMediaItem) => i.ratingKey;
const poster = (i: PlexMediaItem) => <HomePoster item={i}/>;

/** A row of Plex titles as posters. */
function ItemRow({id, title, items, loading, onSeeAll}: {
    id: string; title: string; items: PlexMediaItem[] | undefined; loading?: boolean; onSeeAll?: () => void;
}) {
    return <Row row={{key: id, title, items, keyOf, renderItem: poster, loading, onSeeAll}}/>;
}

/** Titles from TMDB, which open their Plex page when Plex has them, else their TMDB page. */
function DiscoverRow({id, title, items, type, loading}: { id: string; title: string; items: TmdbItem[] | undefined; type: "movie" | "tv"; loading?: boolean }) {
    return <Row row={{key: id, title, items, keyOf: i => String(i.id), renderItem: i => <HomeTmdbPoster item={i} type={type}/>, loading}}/>;
}

function WatchlistRow() {
    const nav = useTvNav();
    const user = useUser();
    const {data, isLoading} = useWatchlist();
    if (user.isGuest) return null;
    return (
        <Row row={{
            key: "watchlist", title: "Your Watchlist", items: data?.slice(0, 20), keyOf: e => String(e.id), loading: isLoading,
            renderItem: e => <WatchlistPoster entry={e}/>, onSeeAll: nav.watchlist,
        }}/>
    );
}

function CollectionRow({collection}: { collection: PlexCollection }) {
    const nav = useTvNav();
    const {data, isLoading} = useCollectionItems(collection.ratingKey);
    return <ItemRow id={`collection-${collection.ratingKey}`} title={collection.title} items={data} loading={isLoading}
                    onSeeAll={() => nav.collection(collection.ratingKey, collection.title)}/>;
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
    const suffix = library.type === "movie" ? "Movies" : "TV Shows";
    if (isLoading && top.length) return <ItemRow id={`genres-${library.key}`} title={`${library.title}: genres`} items={undefined} loading/>;
    return <>{groups?.map(g => <ItemRow key={g.genre} id={`genre-${library.key}-${g.genre}`} title={`${g.genre} ${suffix}`} items={g.items}/>)}</>;
}

function PlaylistRow() {
    const nav = useTvNav();
    const {data, isLoading} = usePlaylists();
    return (
        <Row row={{
            key: "playlists", title: "Your Playlists", items: data, keyOf: p => p.ratingKey, loading: isLoading,
            renderItem: p => <PlaylistPoster playlist={p}/>, onSeeAll: nav.playlists,
        }}/>
    );
}

/** Placeholders while the hero and the first rows load. */
function HomeSkeleton() {
    return (
        <View style={{paddingHorizontal: tv.safe.horizontal, paddingTop: tv.nav.top, gap: tv.gap.row}}>
            <View style={{gap: 12}}>
                <Skeleton width={420} height={44} rounded={radius.medium}/>
                <Skeleton width={300} height={20}/>
                <Skeleton width={480} height={72}/>
                <View className="flex-row gap-3"><Skeleton width={150} height={48} rounded={radius.medium}/><Skeleton width={150} height={48} rounded={radius.medium}/></View>
            </View>
            <View className="flex-row" style={{gap: tv.gap.card, paddingTop: 40}}>
                {[0, 1, 2].map(i => <Skeleton key={i} width={tv.card.landscape - 6} height={Math.round((tv.card.landscape - 6) * 9 / 16)} rounded={radius.large}/>)}
            </View>
        </View>
    );
}

export function LiveHome() {
    const user = useUser();
    // Asked when a key comes, not drawn from: useIsFocused would draw all of
    // Home again as the player opens over it (and as it closes), which held
    // the player back by about a second
    const navigation = useNavigation();
    const {barFocused} = useNavState();
    const {home: prefs} = usePreferences();
    const {
        libraries, continueWatching, onDeck, recent, aired, released, recommendations, discoverRecent, trending, upcoming, discoverGenres,
        watching, featured, owned, videoLibraries,
    } = useHomeData();

    // Android scrolls only until the focused view shows, which leaves the hero cut off at the top
    const scroll = useRef<ScrollViewInstance>(null);
    const toTop = () => scroll.current?.scrollTo({y: 0, animated: true});
    const scrollTo = (y: number) => scroll.current?.scrollTo({y, animated: true});
    // The top bar lies over the hero, and turns solid once the rows scroll under it
    const barScroll = useBarScroll();
    // The hero stops taking turns once it is scrolled away
    const scrolled = useScrolledPast();
    const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        barScroll.onScroll(e);
        scrolled.report(e.nativeEvent.contentOffset.y, e.nativeEvent.layoutMeasurement.height);
    };
    const [customizing, setCustomizing] = useState(false);
    // Resume or Play takes focus when Home first draws, not after focus has been anywhere
    const [touched, setTouched] = useState(false);

    // Menu on a card is the item menu
    const cards = useCardFocus();
    useRemote({menu: () => navigation.isFocused() && cards.onCard.current && comingLater(LATER.menu)}, !barFocused);

    // The hero and the first rows come from the same queries: wait for them, so the hero gets first focus.
    // What you're watching leads the hero, so it waits for that too: otherwise the first title would
    // change under the focused Play button as soon as Continue Watching or On deck arrived
    const watchingReady = !continueWatching.isLoading && !onDeck.isLoading;
    const ready = watchingReady && (featured.length > 0 || !recent.isLoading);

    if (libraries.isError) {
        return (
            <View className="flex-1 bg-background" style={{paddingTop: tv.nav.top}}>
                <Failed title="Can't reach Playarr" error={libraries.error} onRetry={() => void libraries.refetch()}/>
            </View>
        );
    }
    if (!ready) return <View className="flex-1 bg-background"><HomeSkeleton/></View>;

    const rows: Record<string, ReactNode> = {
        "continue-watching": user.isGuest ? null : (
            <Row row={{
                key: "continue", title: "Continue Watching", items: watching, keyOf, kind: "landscape", loading: continueWatching.isLoading,
                renderItem: i => <HomeLandscape item={i}/>,
            }}/>
        ),
        "watchlist": <WatchlistRow/>,
        "recently-aired": <ItemRow id="aired" title="Recently Aired Episodes" items={aired.data} loading={aired.isLoading}/>,
        "recently-added-tv": <ItemRow id="added-tv" title="Recently Added TV Shows" items={recent.data?.filter(i => i.type !== "movie")} loading={recent.isLoading}/>,
        "recently-released-movies": <ItemRow id="released" title="Recently Released Movies" items={released.data} loading={released.isLoading}/>,
        "recently-added-movies": <ItemRow id="added-movies" title="Recently Added Movies" items={recent.data?.filter(i => i.type === "movie")} loading={recent.isLoading}/>,
        "collections": <>{videoLibraries.map(l => <CollectionRows key={l.key} library={l}/>)}</>,
        "playlists": <PlaylistRow/>,
        "recommendations": user.isGuest ? null
            : <>{recommendations.data?.map(r => <ItemRow key={r.title} id={`rec-${r.title}`} title={r.title} items={r.items.slice(0, 20)}/>)}</>,
        "genres": <>{videoLibraries.map(l => <GenreRows key={l.key} library={l}/>)}</>,
        "discover-recent": <DiscoverRow id="discover-recent" title="Recently Released in Discover" type="movie" loading={discoverRecent.isLoading}
                                        items={discoverRecent.data?.movies.filter(m => !owned.has(m.id))}/>,
        "trending-movies": <DiscoverRow id="trending-movies" title="Trending Movies" type="movie" items={trending.data?.movies} loading={trending.isLoading}/>,
        "trending-tv": <DiscoverRow id="trending-tv" title="Trending TV Shows" type="tv" items={trending.data?.tv} loading={trending.isLoading}/>,
        "discover-genres": <>{discoverGenres.data?.map(g => (
            <DiscoverRow key={g.genre_id} id={`discover-genre-${g.genre_id}`} title={`${g.genre} Movies`} type="movie" items={g.items}/>
        ))}</>,
        "upcoming": <DiscoverRow id="upcoming" title="Upcoming Movies" type="movie" items={upcoming.data?.movies} loading={upcoming.isLoading}/>,
    };

    return (
        <ScrollView ref={scroll} className="flex-1 bg-background" showsVerticalScrollIndicator={false}
                    scrollEventThrottle={barScroll.scrollEventThrottle} onScroll={onScroll}>
            <View style={{gap: tv.gap.row}} onFocusCapture={() => {
                cards.clear();
                if (!touched) setTouched(true);
            }}>
                {featured.length ? <LiveHeroCarousel featured={featured} preferFocus={!touched} scrolled={scrolled} onFocusEnter={toTop}/>
                    : <View style={{height: tv.nav.top - tv.gap.row}}/>}
                <Rows scrollTo={scrollTo} markCard={cards.mark}>
                    {/* Parties to join come first, above Continue Watching, whatever order the rows are in */}
                    <PartiesRow/>
                    {homeLayout(prefs).map(({id, discoverHeading}) => (
                        <Fragment key={id}>
                            {discoverHeading ? <DiscoverHeading/> : null}
                            {rows[id]}
                        </Fragment>
                    ))}
                </Rows>
                <View className="items-center" style={{paddingBottom: tv.safe.vertical * 2}}>
                    <Button variant="flat" icon="mdi:view-dashboard-edit-outline" onPress={() => setCustomizing(true)}>Customize Home</Button>
                </View>
            </View>
            {customizing ? <CustomizeHome onClose={() => setCustomizing(false)}/> : null}
        </ScrollView>
    );
}
