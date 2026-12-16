import {Input, Select, SelectItem, Spinner} from "@heroui/react";
import {plexImage, plexThumb} from "../lib/utils.ts";
import {Icon} from "@iconify-icon/react";
import {useEffect, useMemo, useRef, useState} from "react";
import {Link, useNavigate, useSearchParams} from "react-router-dom";
import {useLibraries, useSearch} from "../hooks/usePlex.ts";
import {useTmdbSearch} from "../hooks/useDiscover.ts";
import {useDebounce} from "../hooks/useDebounce.ts";
import MediaGrid from "../components/media/MediaGrid.tsx";
import DiscoverCard from "../components/media/DiscoverCard.tsx";
import type {PlexMediaItem, SearchTag} from "../lib/types.ts";

type Filter = "all" | "library" | "movie" | "show" | "episode" | "collection" | "playlist" | "people" | "genre" | "discover";

const FILTERS: { key: Filter; label: string }[] = [
    {key: "all", label: "All"},
    {key: "library", label: "In Library"},
    {key: "movie", label: "Movies"},
    {key: "show", label: "TV Shows"},
    {key: "episode", label: "Episodes"},
    {key: "collection", label: "Collections"},
    {key: "playlist", label: "Playlists"},
    {key: "people", label: "People"},
    {key: "genre", label: "Genres"},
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

const RECENT_KEY = "playarr-recent-searches";
const RECENT_MAX = 8;

function readRecent(): string[] {
    try {
        const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
        return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").slice(0, RECENT_MAX) : [];
    } catch {
        return [];
    }
}

/** This browser's last searches, newest first. */
function useRecentSearches(): [string[], (q: string) => void, (q?: string) => void] {
    const [recent, setRecent] = useState(readRecent);
    const write = (next: string[]) => {
        setRecent(next);
        try {
            localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        } catch {
            // storage unavailable; keep them for this page only
        }
    };
    const remember = (q: string) => {
        const t = q.trim();
        if (t.length < 2) return;
        write([t, ...readRecent().filter(r => r.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX));
    };
    const forget = (q?: string) => write(q === undefined ? [] : readRecent().filter(r => r !== q));
    return [recent, remember, forget];
}

/** A person found by search: their face and name, opening their profile. */
function PersonResult({person}: { person: SearchTag & { role: string } }) {
    const href = `/person/lookup?${new URLSearchParams({name: person.tag}).toString()}`;
    return (
        <Link to={href} className="group flex flex-col items-center gap-2 text-center w-[110px]">
            <div className="w-24 h-24 rounded-full overflow-hidden bg-content2 ring-1 ring-white/10 group-hover:ring-primary transition">
                {person.thumb ? (
                    <img src={plexImage(person.thumb, 192, 192)} alt="" loading="lazy" className="w-full h-full object-cover"/>
                ) : (
                    <div className="w-full h-full flex items-center justify-center">
                        <Icon icon="mdi:account" width="40" className="text-default-400"/>
                    </div>
                )}
            </div>
            <div className="min-w-0 w-full">
                <p className="text-[13px] font-semibold truncate group-hover:text-primary">{person.tag}</p>
                <p className="text-[11px] text-default-500">{person.role}</p>
            </div>
        </Link>
    );
}

/** A collection or playlist found by search, as a small poster card. */
function ListResult({item, to, icon, note}: { item: PlexMediaItem; to: string; icon: string; note?: string }) {
    const art = item.thumb || item.composite;
    return (
        <Link to={to} className="group block w-[150px]">
            <div className="aspect-[2/3] rounded-xl overflow-hidden bg-content2 ring-1 ring-white/5 group-hover:ring-primary transition">
                {art ? (
                    <img src={plexImage(art, 300, 450)} alt="" loading="lazy" className="w-full h-full object-cover"/>
                ) : (
                    <div className="w-full h-full flex items-center justify-center">
                        <Icon icon={icon} width="40" className="text-default-400"/>
                    </div>
                )}
            </div>
            <p className="mt-2 text-[13px] font-semibold truncate group-hover:text-primary">{item.title}</p>
            {note && <p className="text-[11px] text-default-500 truncate">{note}</p>}
        </Link>
    );
}

export default function Search()
{
    const [searchParams, setSearchParams] = useSearchParams();
    const urlQuery = searchParams.get("q") ?? "";
    const urlFilter = searchParams.get("filter");
    const filter: Filter = FILTERS.some(f => f.key === urlFilter) ? urlFilter as Filter : "all";
    const section = searchParams.get("library") ?? "";
    // The URL holds the search, so going back to this page restores it
    const [query, setQuery] = useState(urlQuery);
    const inputRef = useRef<HTMLInputElement>(null);
    const debouncedQuery = useDebounce(query, 300);
    const {data: libraries} = useLibraries();
    const {data: hubs, isLoading} = useSearch(debouncedQuery, section || undefined);
    // TMDB knows nothing of your libraries, so Discover sits out a library search.
    const {data: tmdbResults, isLoading: tmdbLoading} = useTmdbSearch(section ? "" : debouncedQuery);
    const [recent, remember, forget] = useRecentSearches();

    const updateParams = (q: string, f: Filter, lib = section) =>
    {
        const next: Record<string, string> = {};
        if (q) next.q = q;
        if (f !== "all") next.filter = f;
        if (lib) next.library = lib;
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
        const byType = (type: string) => hubs?.find(h => h.type === type)?.Metadata ?? [];
        const tags = (type: string) => hubs?.find(h => h.type === type)?.Directory ?? [];
        // Someone who acts and directs appears once, as an actor.
        const seen = new Set<string>();
        const people = [
            ...tags("actor").map(t => ({...t, role: "Actor"})),
            ...tags("director").map(t => ({...t, role: "Director"})),
        ].filter(p => !seen.has(p.tag.toLowerCase()) && !!seen.add(p.tag.toLowerCase()));
        return {
            movies: byType("movie"),
            shows: byType("show"),
            episodes: byType("episode"),
            people,
            genres: tags("genre"),
            collections: byType("collection"),
            playlists: byType("playlist"),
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

    const counts: Record<Exclude<Filter, "all">, number> = {
        library: groups.movies.length + groups.shows.length + groups.episodes.length + groups.collections.length + groups.playlists.length,
        movie: groups.movies.length,
        show: groups.shows.length,
        episode: groups.episodes.length,
        people: groups.people.length,
        collection: groups.collections.length,
        playlist: groups.playlists.length,
        genre: groups.genres.length,
        discover: tmdbMovies.length + tmdbTv.length,
    };
    const total = counts.library + counts.people + counts.genre + counts.discover;

    const LIBRARY_SECTIONS: Filter[] = ["movie", "show", "episode", "collection", "playlist"];
    const show = (kind: Filter) => filter === "all" || filter === kind || (filter === "library" && LIBRARY_SECTIONS.includes(kind));

    const showLibrary = LIBRARY_SECTIONS.some(k => show(k) && counts[k as keyof typeof counts] > 0);
    const showDiscover = counts.discover > 0 && show("discover");
    const anyLoading = isLoading || tmdbLoading;
    const hasResults = total > 0;
    const libraryName = libraries?.find(l => l.key === section)?.title;

    return (
        <div className="px-6 md:px-12 lg:px-16 py-6">
            <Input
                ref={inputRef}
                placeholder={libraryName ? `Search ${libraryName}...` : "Search movies, TV shows, people and more..."}
                value={query}
                onValueChange={setQuery}
                onKeyDown={e => { if (e.key === "Enter") remember(query); }}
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

            <div className="mt-4 flex flex-wrap items-center gap-2">
                {hasResults && FILTERS.filter(({key}) => key === "all" || key === filter || counts[key] > 0).map(({key, label}) => (
                    <FilterChip
                        key={key}
                        label={label}
                        count={key === "all" ? total : counts[key]}
                        active={filter === key}
                        onPress={() => setFilter(key)}
                    />
                ))}
                {(libraries?.length ?? 0) > 1 && (
                    <Select
                        aria-label="Library to search"
                        size="sm"
                        className="ml-auto w-48"
                        selectedKeys={[section || "all"]}
                        onSelectionChange={keys => {
                            const key = String([...keys][0] ?? "all");
                            updateParams(query, filter, key === "all" ? "" : key);
                        }}
                        startContent={<Icon icon="mdi:bookshelf" width="16" className="text-default-500"/>}
                        items={[{key: "all", title: "All libraries"}, ...(libraries ?? [])]}
                    >
                        {l => <SelectItem key={l.key}>{l.title}</SelectItem>}
                    </Select>
                )}
            </div>

            {anyLoading && (
                <div className="flex justify-center py-12">
                    <Spinner size="lg"/>
                </div>
            )}

            {/* Opening a result keeps the search among the recent ones. */}
            <div onClickCapture={e => { if ((e.target as HTMLElement).closest("a,[data-href],button")) remember(debouncedQuery); }}>
            {showLibrary && (
                <div className="mt-8">
                    <SectionHeader title={libraryName ? `In ${libraryName}` : "In your library"} count={counts.library}/>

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

                    {show("collection") && groups.collections.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Collections" count={groups.collections.length}/>
                            <div className="flex flex-wrap gap-4">
                                {groups.collections.map(c => (
                                    <ListResult key={c.ratingKey} item={c} to={`/collection/${c.ratingKey}`} icon="mdi:folder-multiple-image"
                                                note={[c.librarySectionTitle, c.childCount ? `${c.childCount} titles` : ""].filter(Boolean).join(" · ")}/>
                                ))}
                            </div>
                        </div>
                    )}

                    {show("playlist") && groups.playlists.length > 0 && (
                        <div className="mb-7">
                            <GroupLabel label="Playlists" count={groups.playlists.length}/>
                            <div className="flex flex-wrap gap-4">
                                {groups.playlists.map(p => (
                                    <ListResult key={p.ratingKey} item={p} to={`/playlist/${p.ratingKey}`} icon="mdi:playlist-play"
                                                note={p.leafCount ? `${p.leafCount} items` : undefined}/>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {show("people") && groups.people.length > 0 && (
                <div className="mt-2 mb-7">
                    <SectionHeader title="People" count={groups.people.length}/>
                    <div className="flex flex-wrap gap-4">
                        {groups.people.map(p => <PersonResult key={`${p.role}-${p.tag}`} person={p}/>)}
                    </div>
                </div>
            )}

            {show("genre") && groups.genres.length > 0 && (
                <div className="mt-2 mb-7">
                    <SectionHeader title="Genres" count={groups.genres.length}/>
                    <div className="flex flex-wrap gap-2">
                        {groups.genres.map(g => {
                            const to = g.librarySectionID && g.id != null
                                // TV libraries filter shows by `show.genre`, as their filter list names it.
                                ? `/library/${g.librarySectionID}?${new URLSearchParams({f: `${g.librarySectionType === 2 ? "show.genre" : "genre"}=${g.id}`}).toString()}`
                                : undefined;
                            const body = (
                                <>
                                    <Icon icon="mdi:tag-outline" width="14"/>
                                    {g.tag}
                                    {g.librarySectionTitle && <span className="text-default-500">· {g.librarySectionTitle}</span>}
                                </>
                            );
                            const cls = "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-default-100 bg-content1 text-xs font-medium";
                            return to ? (
                                <Link key={`${g.librarySectionID}-${g.tag}`} to={to} className={`${cls} hover:border-primary hover:text-primary transition-colors`}>{body}</Link>
                            ) : <span key={g.tag} className={cls}>{body}</span>;
                        })}
                    </div>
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
            </div>

            {debouncedQuery.length >= 2 && !anyLoading && !hasResults && (
                <div className="py-16 text-center">
                    <Icon icon="mdi:magnify" width="48" className="text-default-300 mx-auto mb-3"/>
                    <p className="text-default-400">No results found for "{debouncedQuery}"{libraryName ? ` in ${libraryName}` : ""}</p>
                </div>
            )}

            {!debouncedQuery && recent.length > 0 && (
                <div className="mt-8 max-w-xl">
                    <div className="flex items-baseline gap-3 border-b border-default-100 pb-2.5 mb-1">
                        <h3 className="text-[13px] font-bold uppercase tracking-wide">Recent searches</h3>
                        <button type="button" className="ml-auto text-[11px] text-default-500 hover:text-foreground" onClick={() => forget()}>
                            Clear all
                        </button>
                    </div>
                    <ul>
                        {recent.map(r => (
                            <li key={r} className="group flex items-center gap-3 rounded-lg px-2 hover:bg-content1">
                                <Icon icon="mdi:history" width="18" className="text-default-400"/>
                                <button type="button" className="flex-1 text-left text-sm py-2.5" onClick={() => setQuery(r)}>{r}</button>
                                <button type="button" aria-label={`Remove "${r}" from recent searches`} onClick={() => forget(r)}
                                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-default-400 hover:text-foreground">
                                    <Icon icon="mdi:close" width="16"/>
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {!debouncedQuery && recent.length === 0 && (
                <div className="py-16 text-center">
                    <Icon icon="mdi:magnify" width="48" className="text-default-300 mx-auto mb-3"/>
                    <p className="text-default-400">Search your libraries for titles, people, genres, collections and playlists, and discover new ones</p>
                </div>
            )}
        </div>
    );
}
