import {Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import type {ReactNode} from "react";
import {Button, Chip, Skeleton} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {useCollectionItems, useContinueWatching, useLibraries, useLibraryByGenre, useLibraryCollections, useLibraryGenres, useOnDeck, usePlaylists, useRecentlyAdded, useRecentlyAired, useRecentlyReleasedMovies, useRecommendations} from "@playarr/core";
import {useWatchlist} from "../hooks/useWatchlist.ts";
import WatchlistCard from "../components/media/WatchlistCard.tsx";
import {useRadarrMovies} from "@playarr/core";
import {useAuth} from "../providers/AuthProvider.tsx";
import {useNavigate, useSearchParams} from "react-router-dom";
import {HOME_ROWS, homeRows, usePreferences} from "../lib/preferences.ts";
import {api} from "@playarr/core";
import type {DiscoverResults, PlexCollection, PlexLibrary, PlexMediaItem, PlexPlaylist, TmdbGenreGroup} from "@playarr/core";
import {plexImage} from "../lib/utils.ts";
import {holdSplash, preloadImage, waitForVisibleImages} from "../lib/bootSplash.ts";
import WhenNear from "../components/layout/WhenNear.tsx";
import ContentRow from "../components/layout/ContentRow.tsx";
import MediaCard from "../components/media/MediaCard.tsx";
import HeroCarousel from "../components/media/HeroCarousel.tsx";
import PartiesRow from "../components/watch-party/PartiesRow.tsx";
import DiscoverCard from "../components/media/DiscoverCard.tsx";
import ViewToggle, {type ViewMode} from "../components/layout/ViewToggle.tsx";
import HomeEditor from "../components/home/HomeEditor.tsx";

/** Skeleton placeholder matching portrait MediaCard dimensions */
function SkeletonCard({width = 250, landscape}: { width?: number; landscape?: boolean })
{
    const h = landscape ? width / (16 / 9) : width * 1.5;
    return (
        <div className="shrink-0" style={{width}}>
            <Skeleton className="rounded-lg" style={{width, height: h}}/>
            <div className="mt-2 px-1 space-y-1.5">
                <Skeleton className="h-4 w-3/4 rounded"/>
                <Skeleton className="h-3 w-1/2 rounded"/>
            </div>
        </div>
    );
}

/** Skeleton placeholder matching DiscoverCard dimensions */
function SkeletonDiscoverCard()
{
    return (
        <div className="shrink-0 w-[185px]">
            <Skeleton className="rounded-lg w-[185px] h-[278px]"/>
            <div className="mt-2 px-1 space-y-1.5">
                <Skeleton className="h-4 w-3/4 rounded"/>
                <Skeleton className="h-3 w-1/2 rounded"/>
            </div>
        </div>
    );
}

function SkeletonRow({count = 8, width = 250, landscape, title}: { count?: number; width?: number; landscape?: boolean; title: string })
{
    return (
        <ContentRow title={title} itemWidth={width}>
            {Array.from({length: count}, (_, i) => (
                landscape
                    ? <SkeletonCard key={i} width={width} landscape/>
                    : <SkeletonCard key={i} width={width}/>
            ))}
        </ContentRow>
    );
}

function SkeletonDiscoverRow({count = 8, title}: { count?: number; title: string })
{
    return (
        <ContentRow title={title} itemWidth={185}>
            {Array.from({length: count}, (_, i) => (
                <SkeletonDiscoverCard key={i}/>
            ))}
        </ContentRow>
    );
}

const genreSuffix = (library: PlexLibrary) => library.type === "movie" ? "Movies" : "TV Shows";

function GenreRowsSkeleton({library}: { library: PlexLibrary })
{
    return (
        <>
            {Array.from({length: 3}, (_, i) => <SkeletonRow key={i} title={genreSuffix(library)}/>)}
        </>
    );
}

function GenreRows({library}: { library: PlexLibrary })
{
    const {data: genres, isLoading: genresLoading} = useLibraryGenres(library.key);
    const topGenres = genres?.slice(0, 4) ?? [];
    const genreTitles = topGenres.map(g => g.title);
    const {data: genreGroups, isLoading: itemsLoading} = useLibraryByGenre(library.key, genreTitles);

    const typeSuffix = genreSuffix(library);

    if (genresLoading || (genreTitles.length > 0 && itemsLoading))
    {
        return <GenreRowsSkeleton library={library}/>;
    }

    if (!genreGroups || genreGroups.length === 0) return null;

    return (
        <>
            {genreGroups.map((group) => (
                group.items.length > 0 && (
                    <ContentRow key={`${library.key}-${group.genre}`} title={`${group.genre} ${typeSuffix}`}>
                        {group.items.map((item) => (
                            <MediaCard key={item.ratingKey} item={item} variant="portrait" width={250}/>
                        ))}
                    </ContentRow>
                )
            ))}
        </>
    );
}

function CollectionRow({collection}: { collection: PlexCollection })
{
    const navigate = useNavigate();
    const {data: items, isLoading} = useCollectionItems(collection.ratingKey);

    if (isLoading) return <SkeletonRow title={collection.title}/>;
    if (!items || items.length === 0) return null;

    return (
        <ContentRow title={collection.title} onSeeAll={() => navigate(`/collection/${collection.ratingKey}`)}>
            {items.map((item) => (
                <MediaCard key={item.ratingKey} item={item} variant="portrait" width={250}/>
            ))}
        </ContentRow>
    );
}

function CollectionRows({library}: { library: PlexLibrary })
{
    const {data: collections, isLoading} = useLibraryCollections(library.key);

    if (isLoading) return <SkeletonRow title={`${library.title} Collections`}/>;
    if (!collections || collections.length === 0) return null;

    return (
        <>
            {collections.map((col) => (
                <WhenNear key={col.ratingKey} fallback={<SkeletonRow title={col.title}/>}>
                    <CollectionRow collection={col}/>
                </WhenNear>
            ))}
        </>
    );
}

/** The newest titles on the user's watchlist. */
function WatchlistRow()
{
    const navigate = useNavigate();
    const {data} = useWatchlist();
    if (!data?.length) return null;
    return (
        <ContentRow title="Your Watchlist" onSeeAll={() => navigate("/watchlist")}>
            {data.slice(0, 20).map(entry => <WatchlistCard key={entry.id} entry={entry} width={250}/>)}
        </ContentRow>
    );
}

function PlaylistCard({playlist}: { playlist: PlexPlaylist })
{
    const navigate = useNavigate();
    const imgSrc = plexImage(playlist.composite || playlist.thumb, 300, 450);
    return (
        <div
            className="shrink-0 w-[250px] group scroll-snap-start cursor-pointer transition-transform duration-200 hover:scale-105"
            onClick={() => navigate(`/playlist/${playlist.ratingKey}`)}
            data-href={`/playlist/${playlist.ratingKey}`}
        >
            <div className="relative w-[250px] h-[375px] rounded-lg overflow-hidden bg-content2">
                {imgSrc ? (
                    <img alt={playlist.title} className="object-cover w-full h-full" src={imgSrc} loading="lazy"/>
                ) : (
                    <div className="flex items-center justify-center w-full h-full text-default-400">
                        <Icon icon="mdi:playlist-play" width="64"/>
                    </div>
                )}
                <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>
                {playlist.leafCount != null && (
                    <div className="absolute bottom-2 right-2">
                        <Chip size="sm" variant="flat" className="bg-black/60 text-white text-xs">
                            {playlist.leafCount} items
                        </Chip>
                    </div>
                )}
            </div>
            <div className="mt-2 px-1">
                <p className="text-sm font-semibold truncate">{playlist.title}</p>
            </div>
        </div>
    );
}

export default function Home()
{
    const {isGuest} = useAuth();
    const navigate = useNavigate();
    const {home: homePrefs} = usePreferences();
    const [params, setParams] = useSearchParams();
    const editing = params.get("edit") === "1";
    const setEditing = (on: boolean) =>
    {
        setParams(on ? {edit: "1"} : {});
        window.scrollTo({top: 0});
    };
    const [cwView, setCwView] = useState<ViewMode>(() =>
        (localStorage.getItem("playarr-view-continue-watching-v2") as ViewMode) || "portrait"
    );
    useEffect(() => { localStorage.setItem("playarr-view-continue-watching-v2", cwView); }, [cwView]);

    const [airedView, setAiredView] = useState<ViewMode>(() =>
        (localStorage.getItem("playarr-view-recently-aired-v2") as ViewMode) || "portrait"
    );
    useEffect(() => { localStorage.setItem("playarr-view-recently-aired-v2", airedView); }, [airedView]);

    const {data: continueWatching, isLoading: cwLoading} = useContinueWatching();
    const {data: onDeck, isLoading: odLoading} = useOnDeck();
    const {data: recentlyAdded, isLoading: raLoading} = useRecentlyAdded();
    const {data: recentAired, isLoading: recentAiredLoading} = useRecentlyAired();
    const {data: recentlyReleasedMovies, isLoading: releasedMoviesLoading} = useRecentlyReleasedMovies();
    const {data: recommendations, isLoading: recLoading} = useRecommendations();
    const {data: libraries} = useLibraries();

    const {data: playlists, isLoading: playlistsLoading} = usePlaylists();

    const {data: discoverRecent, isLoading: discoverRecentLoading} = useQuery({
        queryKey: ["discover", "recent"],
        queryFn: () => api.get<DiscoverResults>("/discover/recent")
    });

    const {data: radarrMovies} = useRadarrMovies();

    const {data: trending, isLoading: trendingLoading} = useQuery({
        queryKey: ["discover", "trending"],
        queryFn: () => api.get<DiscoverResults>("/discover/trending")
    });

    const {data: upcoming, isLoading: upcomingLoading} = useQuery({
        queryKey: ["discover", "upcoming"],
        queryFn: () => api.get<DiscoverResults>("/discover/upcoming")
    });

    const {data: discoverGenres, isLoading: discoverGenresLoading} = useQuery({
        queryKey: ["discover", "byGenre"],
        queryFn: () => api.get<TmdbGenreGroup[]>("/discover/by-genre"),
        staleTime: 60_000
    });

    // Merge continue watching + on deck, deduplicate by ratingKey (skip for guests)
    const watching: PlexMediaItem[] = [];
    if (!isGuest)
    {
        const seenKeys = new Set<string>();
        for (const source of [continueWatching, onDeck])
        {
            if (source)
            {
                for (const item of source)
                {
                    if (!seenKeys.has(item.ratingKey))
                    {
                        seenKeys.add(item.ratingKey);
                        watching.push(item);
                    }
                }
            }
        }
    }

    const cwReady = !cwLoading || !odLoading;

    // Split recently added into movies vs TV
    const recentMovies = recentlyAdded?.filter((item) => item.type === "movie") || [];
    const recentTV = recentlyAdded?.filter((item) => item.type !== "movie") || [];

    // Filter discover recent movies to exclude those already downloaded via Radarr
    const discoverRecentFiltered = useMemo(() =>
    {
        if (!discoverRecent?.movies) return [];
        if (!radarrMovies) return discoverRecent.movies;
        const ownedTmdbIds = new Set(radarrMovies.filter(m => m.hasFile).map(m => m.tmdbId));
        return discoverRecent.movies.filter(m => !ownedTmdbIds.has(m.id));
    }, [discoverRecent?.movies, radarrMovies]);

    // Collect featured items for the hero carousel (up to 5)
    const featured: PlexMediaItem[] = [];
    const sources = isGuest ? [recentlyAdded] : [continueWatching, onDeck, recentlyAdded];
    for (const source of sources)
    {
        if (source)
        {
            for (const item of source)
            {
                if (featured.length >= 5) break;
                if (!featured.find(f => f.ratingKey === item.ratingKey))
                {
                    featured.push(item);
                }
            }
        }
    }

    // On first load, keep the boot splash up until the hero carousel (data + its
    // first backdrop) and the visible Continue Watching posters are in.
    const heroDataReady = isGuest ? !raLoading : !(cwLoading || odLoading || raLoading);
    const splashRelease = useRef<(() => void) | null>(null);
    const continueRowRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() =>
    {
        const release = holdSplash();
        splashRelease.current = release;
        return release;
    }, []);
    const heroArt = featured[0]?.art ? plexImage(featured[0].art, 1920, 1080) : "";
    useEffect(() =>
    {
        if (!heroDataReady || !splashRelease.current) return;
        let cancelled = false;
        // Two frames so the rows that just got data have rendered their <img>s
        requestAnimationFrame(() => requestAnimationFrame(() =>
        {
            Promise.all([
                heroArt ? preloadImage(heroArt) : Promise.resolve(),
                waitForVisibleImages(continueRowRef.current),
            ]).then(() =>
            {
                if (!cancelled) splashRelease.current?.();
            });
        }));
        return () => { cancelled = true; };
    }, [heroDataReady, heroArt]);

    // Filter libraries to movie + show types for genre rows
    const genreLibraries = libraries?.filter(l => l.type === "movie" || l.type === "show") ?? [];

    // Every Home row by id; shown in the order the user chose (Server › Home & navigation).
    const rows: Record<string, ReactNode> = {
        "continue-watching": (
            <>
                {!isGuest && !cwReady && (
                    <SkeletonRow
                        title="Continue Watching"
                        width={cwView === "landscape" ? 480 : 250}
                        landscape={cwView === "landscape"}
                        count={cwView === "landscape" ? 4 : 6}
                    />
                )}
                {watching.length > 0 && (
                    <div ref={continueRowRef}>
                    <ContentRow
                        title="Continue Watching"
                        itemWidth={cwView === "landscape" ? 480 : 250}
                        headerAction={<ViewToggle mode={cwView} onChange={setCwView}/>}
                    >
                        {watching.map((item) => (
                            <MediaCard
                                key={item.ratingKey}
                                item={item}
                                showProgress
                                inContinueWatching
                                variant={cwView}
                                width={cwView === "landscape" ? 480 : 250}
                            />
                        ))}
                    </ContentRow>
                    </div>
                )}
            </>
        ),
        "watchlist": <WatchlistRow/>,
        "recently-aired": (
            <>
                {recentAiredLoading && !recentAired && (
                    <SkeletonRow
                        title="Recently Aired Episodes"
                        width={airedView === "landscape" ? 480 : 250}
                        landscape={airedView === "landscape"}
                        count={airedView === "landscape" ? 4 : 6}
                    />
                )}
                {recentAired && recentAired.length > 0 && (
                    <ContentRow
                        title="Recently Aired Episodes"
                        itemWidth={airedView === "landscape" ? 480 : 250}
                        headerAction={<ViewToggle mode={airedView} onChange={setAiredView}/>}
                    >
                        {recentAired.map((item) => (
                            <MediaCard
                                key={item.ratingKey}
                                item={item}
                                variant={airedView}
                                width={airedView === "landscape" ? 480 : 250}
                                showAirDate={airedView === "landscape"}
                            />
                        ))}
                    </ContentRow>
                )}
            </>
        ),
        "recently-added-tv": (
            <>
                {recentTV.length > 0 && (
                    <ContentRow title="Recently Added TV Shows">
                        {recentTV.map((item) => (
                            <MediaCard key={item.ratingKey} item={item} variant="portrait" width={250}/>
                        ))}
                    </ContentRow>
                )}
{raLoading && !recentlyAdded && <SkeletonRow title="Recently Added TV Shows"/>}
            </>
        ),
        "recently-released-movies": (
            <>
                {releasedMoviesLoading && !recentlyReleasedMovies && (
                    <SkeletonRow title="Recently Released Movies"/>
                )}
                {recentlyReleasedMovies && recentlyReleasedMovies.length > 0 && (
                    <ContentRow title="Recently Released Movies">
                        {recentlyReleasedMovies.map((item) => (
                            <MediaCard key={item.ratingKey} item={item} variant="portrait" width={250}/>
                        ))}
                    </ContentRow>
                )}
            </>
        ),
        "recently-added-movies": (
            <>
                {recentMovies.length > 0 && (
                    <ContentRow title="Recently Added Movies">
                        {recentMovies.map((item) => (
                            <MediaCard key={item.ratingKey} item={item} variant="portrait" width={250}/>
                        ))}
                    </ContentRow>
                )}
                {raLoading && !recentlyAdded && <SkeletonRow title="Recently Added Movies"/>}
            </>
        ),
        "collections": (
            <>
                {genreLibraries.map((lib) => (
                    <WhenNear key={`col-${lib.key}`} fallback={<SkeletonRow title={`${lib.title} Collections`}/>}>
                        <CollectionRows library={lib}/>
                    </WhenNear>
                ))}
            </>
        ),
        "playlists": (
            <>
                {playlistsLoading && !playlists && <SkeletonRow title="Your Playlists"/>}
                {playlists && playlists.length > 0 && (
                    <ContentRow title="Your Playlists" onSeeAll={() => navigate("/playlists")}>
                        {playlists.map((pl) => (
                            <PlaylistCard key={pl.ratingKey} playlist={pl}/>
                        ))}
                    </ContentRow>
                )}
            </>
        ),
        "recommendations": (
            <>
                {!isGuest && recLoading && !recommendations && (
                    <>
                        <SkeletonRow title="Recommended For You"/>
                        <SkeletonRow title="Recommended For You"/>
                    </>
                )}
                {!isGuest && recommendations?.map((rec) => (
                    rec.items.length > 0 && (
                        <ContentRow key={rec.title} title={rec.title}>
                            {rec.items.slice(0, 20).map((item) => (
                                <MediaCard key={item.ratingKey} item={item} variant="portrait" width={250}/>
                            ))}
                        </ContentRow>
                    )
                ))}
            </>
        ),
        "genres": (
            <>
                {genreLibraries.map((lib) => (
                    <WhenNear key={lib.key} fallback={<GenreRowsSkeleton library={lib}/>}>
                        <GenreRows library={lib}/>
                    </WhenNear>
                ))}
            </>
        ),
        "discover-recent": (
            <>
                {discoverRecentLoading && !discoverRecent && (
                    <SkeletonDiscoverRow title="Recently Released in Discover"/>
                )}
                {discoverRecentFiltered.length > 0 && (
                    <ContentRow title="Recently Released in Discover" itemWidth={185}>
                        {discoverRecentFiltered.map((item) => (
                            <DiscoverCard key={item.id} item={item} mediaType="movie"/>
                        ))}
                    </ContentRow>
                )}
            </>
        ),
        "trending-movies": (
            <>
                {trendingLoading && !trending && <SkeletonDiscoverRow title="Trending Movies"/>}
                {trending?.movies && trending.movies.length > 0 && (
                    <ContentRow title="Trending Movies" itemWidth={185}>
                        {trending.movies.map((item) => (
                            <DiscoverCard key={item.id} item={item} mediaType="movie"/>
                        ))}
                    </ContentRow>
                )}
            </>
        ),
        "trending-tv": (
            <>
                {trendingLoading && !trending && <SkeletonDiscoverRow title="Trending TV Shows"/>}
                {trending?.tv && trending.tv.length > 0 && (
                    <ContentRow title="Trending TV Shows" itemWidth={185}>
                        {trending.tv.map((item) => (
                            <DiscoverCard key={item.id} item={item} mediaType="tv"/>
                        ))}
                    </ContentRow>
                )}
            </>
        ),
        "discover-genres": (
            <>
                {discoverGenresLoading && !discoverGenres && (
                    <>
                        <SkeletonDiscoverRow title="Action Movies"/>
                        <SkeletonDiscoverRow title="Comedy Movies"/>
                        <SkeletonDiscoverRow title="Sci-Fi Movies"/>
                    </>
                )}
                {discoverGenres?.map((group) => (
                    group.items.length > 0 && (
                        <ContentRow key={`tmdb-${group.genre_id}`} title={`${group.genre} Movies`} itemWidth={185}>
                            {group.items.map((item) => (
                                <DiscoverCard key={item.id} item={item} mediaType="movie"/>
                            ))}
                        </ContentRow>
                    )
                ))}
            </>
        ),
        "upcoming": (
            <>
                {upcomingLoading && !upcoming && <SkeletonDiscoverRow title="Upcoming Movies"/>}
                {upcoming?.movies && upcoming.movies.length > 0 && (
                    <ContentRow title="Upcoming Movies" itemWidth={185}>
                        {upcoming.movies.map((item) => (
                            <DiscoverCard key={item.id} item={item} mediaType="movie"/>
                        ))}
                    </ContentRow>
                )}
            </>
        ),
    };
    let discoverHeading = false;

    if (editing) return <HomeEditor rows={rows} onDone={() => setEditing(false)}/>;

    return (
        <div>
            {featured.length > 0 && <HeroCarousel items={featured}/>}

            <div className="-mt-32 relative z-10">
                {/* Parties to join come first, above Continue Watching, whatever order the rows are in */}
                <PartiesRow/>
                {homeRows(homePrefs).map(id => {
                    const isDiscover = HOME_ROWS.find(r => r.id === id)?.discover;
                    const heading = isDiscover && !discoverHeading;
                    if (heading) discoverHeading = true;
                    return (
                        <Fragment key={id}>
                            {heading && <h2 className={"text-4xl ml-14 font-black mt-16 mb-8"}>Discover</h2>}
                            {rows[id]}
                        </Fragment>
                    );
                })}

                <div className="flex justify-center mt-16 mb-8">
                    <Button variant="flat" radius="full" size="sm" onPress={() => setEditing(true)}
                            startContent={<Icon icon="mdi:view-dashboard-edit-outline" width="16"/>}>
                        Customize Home
                    </Button>
                </div>
            </div>
        </div>
    );
}
