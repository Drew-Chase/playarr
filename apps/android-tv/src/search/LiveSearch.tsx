// Search on a signed-in TV, with the phone's and the web's data: Plex's
// search (movies, shows, episodes, people, collections, playlists), then
// TMDB's titles that aren't in Plex, which open their TMDB page to be
// requested. With nothing typed it shows recent searches and what's trending.
// A TMDB title Plex has opens its Plex page (useTvNav().tmdb).
import {useEffect, useMemo, useRef, useState} from "react";
import {Text, View} from "react-native";
import {useQuery} from "@tanstack/react-query";
import {api, type DiscoverResults, type PlexMediaItem, type TmdbItem, usePlexTmdbIndex, useSearch, useTmdbSearch} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Button, PosterCard} from "@playarr/ui-native";
import {art, useDebounced} from "@playarr/app-native";
import {Empty, textStyle} from "../Page";
import {FocusRow} from "../tv";
import {collectionItem, useMenuTarget} from "../menu";
import {CastCard, PlexLandscape, PlexPoster, TmdbPoster, useTvNav} from "../ui";
import {groupSearch, notInPlex, type SearchPerson} from "./groups";
import {type PaneHandle, Section, ShelfSection} from "./Pane";
import {useRecentSearches} from "./recent";
import {SearchLayout, type SearchLayoutHandle} from "./SearchLayout";

const plexKey = (i: PlexMediaItem) => i.ratingKey;
const movieKey = (t: TmdbItem) => `m${t.id}`;
const showKey = (t: TmdbItem) => `t${t.id}`;
const personKey = (p: SearchPerson) => `${p.role}-${p.tag}`;

/**
 * A collection or playlist found by search, as the web shows them: its
 * artwork (a playlist has only Plex's composite of its titles), with its
 * library and size under the name.
 */
function ListPoster({item, playlist}: { item: PlexMediaItem; playlist?: boolean }) {
    const nav = useTvNav();
    // A collection has the item menu; a playlist has none, as on the phone and the web
    const menu = useMenuTarget(playlist ? null : {kind: "plex", item: collectionItem(item)});
    const count = playlist ? item.leafCount : item.childCount;
    const note = [playlist ? "" : item.librarySectionTitle, count ? `${count} ${playlist ? "item" : "title"}${count === 1 ? "" : "s"}` : ""]
        .filter(Boolean).join(" · ");
    return (
        <PosterCard width={tv.card.poster} title={item.title} subtitle={note || undefined} image={art(item.thumb || item.composite)}
                    onPress={() => playlist ? nav.playlist(item.ratingKey, item.title) : nav.collection(item.ratingKey, item.title)} {...menu}/>
    );
}

export function LiveSearch() {
    const [text, setText] = useState("");
    const query = useDebounced(text.trim());
    const searching = query.length >= 2;
    const plex = useSearch(query);
    const tmdb = useTmdbSearch(query);
    const {data: index} = usePlexTmdbIndex();
    // Home's query, so the cache is shared
    const trending = useQuery({queryKey: ["discover", "trending"], queryFn: () => api.get<DiscoverResults>("/discover/trending")});
    const {recent, remember, forget} = useRecentSearches();
    const pane = useRef<PaneHandle>(null);
    const layout = useRef<SearchLayoutHandle>(null);

    // A new search starts at the top of the results
    useEffect(() => pane.current?.scrollToTop(), [query]);

    const groups = useMemo(() => groupSearch(plex.data), [plex.data]);
    const tmdbMovies = useMemo(() => notInPlex(tmdb.data?.movies, "movie", index, plex.data), [tmdb.data, index, plex.data]);
    const tmdbShows = useMemo(() => notInPlex(tmdb.data?.tv, "tv", index, plex.data), [tmdb.data, index, plex.data]);

    const loadingPlex = searching && plex.isFetching && !plex.data;
    const loadingTmdb = searching && tmdb.isFetching && !tmdb.data;
    const plexCount = groups.movies.length + groups.shows.length + groups.episodes.length + groups.people.length
        + groups.collections.length + groups.playlists.length;
    const nothing = searching && !plex.isFetching && !tmdb.isFetching && !plexCount && !tmdbMovies.length && !tmdbShows.length;
    // Plex failing with nothing from TMDB either is not "nothing found"
    const failed = searching && plex.isError && !tmdb.isFetching && !tmdbMovies.length && !tmdbShows.length;

    const poster = (item: PlexMediaItem) => <PlexPoster item={item}/>;
    // Something in the results can take focus (Right from the keyboard goes nowhere without)
    const hasResults = searching
        ? plexCount + tmdbMovies.length + tmdbShows.length > 0
        : recent.length > 0 || !!trending.data?.movies?.length || !!trending.data?.tv?.length;

    // The results draw again only when they change, not with every key typed: typing stays quick while they show
    const results = useMemo(() => (
        <>
            {!searching ? (
                <>
                    {recent.length ? (
                        <Section>
                            <View style={{gap: tv.gap.title}}>
                                <Text className="text-foreground font-bold" style={[textStyle("h2"), {paddingHorizontal: tv.safe.horizontal}]}>
                                    Recent searches
                                </Text>
                                <FocusRow trapRight style={{flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: tv.safe.horizontal, paddingVertical: 8}}>
                                    {recent.map(r => (
                                        <Button key={r} variant="flat" icon="mdi:history" onPress={() => {
                                            // This row goes away once the search runs: focus waits on the keyboard
                                            layout.current?.focusKeyboard();
                                            setText(r);
                                        }}>{r}</Button>
                                    ))}
                                    <Button variant="light" icon="mdi:close" onPress={() => {
                                        layout.current?.focusKeyboard();
                                        forget();
                                    }}>Clear</Button>
                                </FocusRow>
                            </View>
                        </Section>
                    ) : null}
                    <ShelfSection title="Trending movies" items={trending.data?.movies} keyOf={movieKey} loading={trending.isLoading}
                               renderItem={t => <TmdbPoster item={t} type="movie"/>}/>
                    <ShelfSection title="Trending shows" items={trending.data?.tv} keyOf={showKey} loading={trending.isLoading}
                               renderItem={t => <TmdbPoster item={t} type="tv"/>}/>
                    {trending.isError ? (
                        <Empty icon="mdi:magnify" title="Find something to watch" text="Search your libraries, and titles you could request."/>
                    ) : null}
                </>
            ) : null}

            {searching && loadingPlex ? <ShelfSection title="Searching your libraries" items={undefined} keyOf={plexKey} loading renderItem={poster}/> : null}
            {searching ? (
                <>
                    <ShelfSection title="Movies" items={groups.movies} keyOf={plexKey} renderItem={poster}/>
                    <ShelfSection title="TV shows" items={groups.shows} keyOf={plexKey} renderItem={poster}/>
                    <ShelfSection title="People" kind="person" items={groups.people} keyOf={personKey}
                               renderItem={p => <CastCard name={p.tag} role={p.role} image={p.thumb ? art(p.thumb, 224, 224) : undefined}/>}/>
                    <ShelfSection title="Episodes" kind="landscape" items={groups.episodes} keyOf={plexKey} renderItem={i => <PlexLandscape item={i}/>}/>
                    <ShelfSection title="Collections" items={groups.collections} keyOf={plexKey} renderItem={i => <ListPoster item={i}/>}/>
                    <ShelfSection title="Playlists" items={groups.playlists} keyOf={plexKey} renderItem={i => <ListPoster item={i} playlist/>}/>
                    {loadingTmdb ? <ShelfSection title="Not in your libraries" items={undefined} keyOf={movieKey} loading renderItem={() => null}/> : null}
                    <ShelfSection title="Movies not in your libraries" items={tmdbMovies} keyOf={movieKey}
                               renderItem={t => <TmdbPoster item={t} type="movie"/>}/>
                    <ShelfSection title="Shows not in your libraries" items={tmdbShows} keyOf={showKey}
                               renderItem={t => <TmdbPoster item={t} type="tv"/>}/>
                    {failed ? (
                        <Empty icon="mdi:alert-circle-outline" title={tmdb.isError ? "Search isn't working right now" : "Couldn't search your libraries"}
                               text={tmdb.isError ? "Neither your server nor TMDB answered. Try again in a moment." : "Your server didn't answer, and TMDB found nothing to request. Try again in a moment."}/>
                    ) : nothing ? (
                        <Empty icon="mdi:magnify" title={`Nothing found for "${query}"`} text="Check the spelling, or try fewer words."/>
                    ) : null}
                </>
            ) : null}
        </>
        // poster is a plain renderer; layout is a ref
        // eslint-disable-next-line react-hooks/exhaustive-deps
    ), [searching, recent, forget, trending.data, trending.isLoading, trending.isError, loadingPlex, groups, loadingTmdb, tmdbMovies, tmdbShows,
        failed, nothing, tmdb.isError, query]);

    return (
        <SearchLayout ref={layout} text={text} onText={setText} paneRef={pane} hasResults={hasResults}
                      onResultFocus={() => searching && remember(query)}>
            {results}
        </SearchLayout>
    );
}
