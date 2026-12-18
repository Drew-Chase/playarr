// Plex's search hubs sorted into the TV's rows, as the web's search page
// groups them: movies, shows, episodes, people (an actor who also directs
// once, as an actor), collections and playlists; and TMDB's results without
// the titles Plex already has.
import type {PlexMediaItem, PlexTmdbIndex, SearchHub, SearchTag, TmdbItem} from "@playarr/core";
import {plexKeyOf} from "@playarr/app-native";

export interface SearchPerson extends SearchTag {
    role: "Actor" | "Director";
}

export interface SearchGroups {
    movies: PlexMediaItem[];
    shows: PlexMediaItem[];
    episodes: PlexMediaItem[];
    people: SearchPerson[];
    collections: PlexMediaItem[];
    playlists: PlexMediaItem[];
}

export function groupSearch(hubs: SearchHub[] | undefined): SearchGroups {
    const items = (type: string) => hubs?.find(h => h.type === type)?.Metadata ?? [];
    const tags = (type: string) => hubs?.find(h => h.type === type)?.Directory ?? [];
    const seen = new Set<string>();
    const people: SearchPerson[] = [
        ...tags("actor").map(t => ({...t, role: "Actor" as const})),
        ...tags("director").map(t => ({...t, role: "Director" as const})),
    ].filter(p => !seen.has(p.tag.toLowerCase()) && !!seen.add(p.tag.toLowerCase()));
    return {
        movies: items("movie"),
        shows: items("show"),
        episodes: items("episode"),
        people,
        collections: items("collection"),
        playlists: items("playlist"),
    };
}

/** TMDB results Plex lacks: by the TMDB index, and by the Plex results' own TMDB guids (the index may be loading). */
export function notInPlex(list: TmdbItem[] | undefined, type: "movie" | "tv", index: PlexTmdbIndex | undefined, hubs: SearchHub[] | undefined): TmdbItem[] {
    const guids = new Set<string>();
    hubs?.forEach(h => h.Metadata?.forEach(i => i.Guid?.forEach(g => guids.add(g.id))));
    return (list ?? []).filter(t => !plexKeyOf(index, type, t.id) && !guids.has(`tmdb://${t.id}`)).slice(0, 20);
}
