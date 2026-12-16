import {Input, Spinner} from "@heroui/react";
import {plexThumb} from "../lib/utils.ts";
import {Icon} from "@iconify-icon/react";
import {useEffect, useMemo, useRef, useState} from "react";
import {useNavigate, useSearchParams} from "react-router-dom";
import {useSearch} from "../hooks/usePlex.ts";
import {useTmdbSearch} from "../hooks/useDiscover.ts";
import {useDebounce} from "../hooks/useDebounce.ts";
import MediaGrid from "../components/media/MediaGrid.tsx";
import DiscoverCard from "../components/media/DiscoverCard.tsx";
import {TrackRow} from "../components/music/TrackRow.tsx";
import {music} from "../lib/music.ts";
import type {PlexMediaItem} from "../lib/types.ts";

type Filter = "all" | "library" | "movie" | "show" | "episode" | "artist" | "album" | "track" | "discover";

/** Only offered when there are any: most servers have no music. */
const MUSIC = ["artist", "album", "track"] as const;

const FILTERS: { key: Filter; label: string }[] = [
    {key: "all", label: "All"},
    {key: "library", label: "In Library"},
    {key: "movie", label: "Movies"},
    {key: "show", label: "TV Shows"},
    {key: "episode", label: "Episodes"},
    {key: "artist", label: "Artists"},
    {key: "album", label: "Albums"},
    {key: "track", label: "Songs"},
    {key: "discover", label: "Discover"}
];

/** Uppercase rule-underlined section heading. */
function SectionHeader({title, count, note}: { title: string; count: number; note?: string })
{
    return (
        <div className="flex items-baseline gap-3 border-b border-default-100 pb-2.5 mb-3.5">
            <h3 className="text-[13px] font-bold uppercase tracking-wide">{title}</h3>
            <span className="text-[11px] text-default-500">{count} {count === 1 ? "match" : "matches"}</span>
            {note && <span className="ml-auto text-[11px] text-default-500 hidden sm:block">{note}</span>}
        </div>
    );
}

/** Tiny "Movies · 4" label above a group of cards. */
function GroupLabel({label, count}: { label: string; count: number })
{
    return (
        <div className="text-[11px] font-semibold uppercase tracking-wide text-default-500 mb-2.5">
            {label} · {count}
        </div>
    );
}

function FilterChip({label, count, active, onPress}: { label: string; count: number; active: boolean; onPress: () => void })
{
    return (
        <button
            type="button"
            onClick={onPress}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                active
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-default-100 bg-content1 text-default-600 hover:text-foreground"
            }`}
        >
            {label}
            <span className={`rounded-full px-1.5 text-[10px] ${active ? "bg-primary/20" : "bg-content3"}`}>{count}</span>
        </button>
    );
}

/** Landscape episode result — show, S/E, title, air date and runtime. */
function EpisodeResult({episode}: { episode: PlexMediaItem })
{
    const navigate = useNavigate();
    const thumbUrl = plexThumb(episode.ratingKey, episode.thumb);
    const season = episode.parentIndex?.toString().padStart(2, "0");
    const number = episode.index?.toString().padStart(2, "0");
    const airDate = episode.originallyAvailableAt
        ? new Date(episode.originallyAvailableAt + "T00:00:00").toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"})
        : "";

    return (
        <div
            className="group flex gap-3 rounded-lg border border-default-100 bg-content1 p-2.5 cursor-pointer transition-colors hover:border-default-200"
            onClick={() => navigate(`/detail/${episode.ratingKey}`)}
            data-href={`/detail/${episode.ratingKey}`}
        >
            <div className="relative w-[140px] shrink-0 aspect-video rounded-md overflow-hidden bg-content2">
                {thumbUrl ? (
                    <img src={thumbUrl} alt={episode.title} className="object-cover w-full h-full" loading="lazy"/>
                ) : (
                    <div className="flex h-full w-full items-center justify-center">
                        <Icon icon="mdi:television" width="24" className="text-default-400"/>
                    </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent"/>
                <span className="absolute bottom-1.5 left-2 text-[10px] font-bold tracking-wide text-white">
                    S{season}·E{number}
                </span>
                <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
                    <Icon icon="mdi:play-circle" width="32" className="text-white drop-shadow-lg"/>
                </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center gap-2">
                    <span className="truncate text-[11px] font-semibold text-default-500">{episode.grandparentTitle}</span>
                    <span className="shrink-0 text-[10px] text-default-400">· S{season}E{number}</span>
                </div>
                <p className="truncate text-[13px] font-semibold">{episode.title}</p>
                <p className="truncate text-[11px] text-default-500">
                    {[airDate, episode.duration ? `${Math.round(episode.duration / 60000)}m` : ""].filter(Boolean).join(" · ")}
                </p>
            </div>
        </div>
    );
}

export default function Search()
{
    const [searchParams, setSearchParams] = useSearchParams();
    const urlQuery = searchParams.get("q") ?? "";
    const urlFilter = searchParams.get("filter");
    const filter: Filter = FILTERS.some(f => f.key === urlFilter) ? urlFilter as Filter : "all";
    // The URL holds the search, so going back to this page restores it
    const [query, setQuery] = useState(urlQuery);
    const inputRef = useRef<HTMLInputElement>(null);
    const debouncedQuery = useDebounce(query, 300);
    const {data: hubs, isLoading} = useSearch(debouncedQuery);
    const {data: tmdbResults, isLoading: tmdbLoading} = useTmdbSearch(debouncedQuery);

    const updateParams = (q: string, f: Filter) =>
    {
        const next: Record<string, string> = {};
        if (q) next.q = q;
        if (f !== "all") next.filter = f;
        // Replace rather than push so each keystroke isn't its own history entry
        setSearchParams(next, {replace: true});
    };
    const setFilter = (f: Filter) => updateParams(query, f);

    // Follow URL changes made elsewhere (e.g. the nav search button clearing it)
    useEffect(() =>
    {
        if (urlQuery !== debouncedQuery) setQuery(urlQuery);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [urlQuery]);

    useEffect(() =>
    {
        if (debouncedQuery !== urlQuery) updateParams(debouncedQuery, filter);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [debouncedQuery]);

    // "/" focuses the search field from anywhere on the page
    useEffect(() =>
    {
        const onKeyDown = (e: KeyboardEvent) =>
        {
            if (e.key !== "/" || e.ctrlKey || e.altKey || e.metaKey) return;
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
            e.preventDefault();
            inputRef.current?.focus();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    const groups = useMemo(() =>
    {
        const byType = (type: string) => hubs?.find(h => h.hubIdentifier.toLowerCase() === type)?.Metadata ?? [];
        return {
            movies: byType("movie"),
            shows: byType("show"),
            episodes: byType("episode"),
            artists: byType("artist"),
            albums: byType("album"),
            tracks: byType("track")
        };
    }, [hubs]);

    // TMDB results Plex already has are shown in the library groups, so hide them here
    const libraryTmdbIds = useMemo(() =>
    {
        const ids = new Set<string>();
        hubs?.forEach(hub => hub.Metadata?.forEach(item => item.Guid?.forEach(g => ids.add(g.id))));
        return ids;
    }, [hubs]);
    const tmdbMovies = (tmdbResults?.movies ?? []).filter(item => !libraryTmdbIds.has(`tmdb://${item.id}`));
    const tmdbTv = (tmdbResults?.tv ?? []).filter(item => !libraryTmdbIds.has(`tmdb://${item.id}`));

    const counts = {
        library: groups.movies.length + groups.shows.length + groups.episodes.length
            + groups.artists.length + groups.albums.length + groups.tracks.length,
        movie: groups.movies.length,
        show: groups.shows.length,
        episode: groups.episodes.length,
        artist: groups.artists.length,
        album: groups.albums.length,
        track: groups.tracks.length,
        discover: tmdbMovies.length + tmdbTv.length
    };
    const total = counts.library + counts.discover;

    const show = (section: Filter) => filter === "all" || filter === section ||
        (filter === "library" && section !== "discover");

    const showLibrary = counts.library > 0 && (["movie", "show", "episode", ...MUSIC] as const).some(show);
    const showDiscover = counts.discover > 0 && show("discover");
    const anyLoading = isLoading || tmdbLoading;
    const hasResults = counts.library > 0 || counts.discover > 0;

    return (
        <div className="px-6 md:px-12 lg:px-16 py-6">
            <Input
                ref={inputRef}
                placeholder="Search movies, TV shows, music, and more..."
                value={query}
                onValueChange={setQuery}
                autoFocus
                startContent={<Icon icon="mdi:magnify" width="18" className="text-primary"/>}
                endContent={
                    <div className="flex items-center gap-2">
                        <kbd className="rounded border border-default-200 px-1.5 py-0.5 font-mono text-[10px] text-default-500">/</kbd>
                        {debouncedQuery.length >= 2 && !anyLoading && (
                            <span className="rounded bg-content2 px-1.5 py-0.5 text-[11px] text-default-500 whitespace-nowrap">
                                {total} results
                            </span>
                        )}
                    </div>
                }
                classNames={{
                    inputWrapper: "bg-content1 border border-default-100 data-[focus=true]:border-primary data-[hover=true]:border-default-200 shadow-none",
                    input: "text-sm"
                }}
            />

            {hasResults && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                    {FILTERS.filter(f => counts[f.key as keyof typeof counts] || !(MUSIC as readonly string[]).includes(f.key)).map(({key, label}) => (
                        <FilterChip
                            key={key}
                            label={label}
                            count={key === "all" ? total : counts[key]}
                            active={filter === key}
                            onPress={() => setFilter(key)}
                        />
                    ))}
                </div>
            )}

            {anyLoading && (
                <div className="flex justify-center py-12">
                    <Spinner size="lg"/>
                </div>
            )}

            {showLibrary && (
                <div className="mt-8">
                    <SectionHeader title="In your library" count={counts.library}/>

                    {show("movie") && groups.movies.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Movies" count={groups.movies.length}/>
                            <MediaGrid items={groups.movies} minWidth={150} maxWidth={180}/>
                        </div>
                    )}

                    {show("show") && groups.shows.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="TV Shows" count={groups.shows.length}/>
                            <MediaGrid items={groups.shows} minWidth={150} maxWidth={180}/>
                        </div>
                    )}

                    {show("episode") && groups.episodes.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Episodes" count={groups.episodes.length}/>
                            <div className="grid gap-2.5 md:grid-cols-2">
                                {groups.episodes.map((episode) => (
                                    <EpisodeResult key={episode.ratingKey} episode={episode}/>
                                ))}
                            </div>
                        </div>
                    )}

                    {show("artist") && groups.artists.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Artists" count={groups.artists.length}/>
                            <MediaGrid items={groups.artists} minWidth={130} maxWidth={160}/>
                        </div>
                    )}

                    {show("album") && groups.albums.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Albums" count={groups.albums.length}/>
                            <MediaGrid items={groups.albums} minWidth={150} maxWidth={180}/>
                        </div>
                    )}

                    {show("track") && groups.tracks.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Songs" count={groups.tracks.length}/>
                            {groups.tracks.map(t => <TrackRow key={t.ratingKey} track={t} cover album onPlay={() => music.play([t])}/>)}
                        </div>
                    )}
                </div>
            )}

            {showDiscover && (
                <div className="mt-2">
                    <SectionHeader title="Discover" count={counts.discover} note="Not in your library"/>

                    {tmdbMovies.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Movies" count={tmdbMovies.length}/>
                            <div className="grid gap-4" style={{gridTemplateColumns: "repeat(auto-fill, minmax(150px, 180px))"}}>
                                {tmdbMovies.map((item) => (
                                    <DiscoverCard key={item.id} item={item} mediaType="movie" dimmed showDiscoverBadge width={150}/>
                                ))}
                            </div>
                        </div>
                    )}

                    {tmdbTv.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="TV Shows" count={tmdbTv.length}/>
                            <div className="grid gap-4" style={{gridTemplateColumns: "repeat(auto-fill, minmax(150px, 180px))"}}>
                                {tmdbTv.map((item) => (
                                    <DiscoverCard key={item.id} item={item} mediaType="tv" dimmed showDiscoverBadge width={150}/>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {debouncedQuery.length >= 2 && !anyLoading && !hasResults && (
                <div className="py-16 text-center">
                    <Icon icon="mdi:magnify" width="48" className="text-default-300 mx-auto mb-3"/>
                    <p className="text-default-400">No results found for "{debouncedQuery}"</p>
                </div>
            )}

            {!debouncedQuery && (
                <div className="py-16 text-center">
                    <Icon icon="mdi:magnify" width="48" className="text-default-300 mx-auto mb-3"/>
                    <p className="text-default-400">Start typing to search your library and discover new content</p>
                </div>
            )}
        </div>
    );
}
