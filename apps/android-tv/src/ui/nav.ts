// Where things open on the TV, for every browse screen: a Plex item's page
// (seasons have their own, a numbered list of episodes), a TMDB title's
// (its Plex page instead when Plex has it), a person's, a playlist's, a
// collection's, a library, and the player. All of them are pushed over the
// screen they open from, without the top bar, and Back pops them (NavProvider).
import {useMemo} from "react";
import {type Href, useRouter} from "expo-router";
import {useQueryClient} from "@tanstack/react-query";
import type {PlexTmdbIndex, WatchlistEntry} from "@playarr/core";
import {plexKeyOf} from "@playarr/app-native";

/**
 * What a Plex item needs to open: its key, and its type for seasons,
 * collections and playlists (a PlexMediaItem, a PlexCollection or a hub's
 * entry, whose type can be any of Plex's).
 */
export interface TvItemRef {
    ratingKey: string;
    type?: string;
    title?: string;
}

export interface PlayOptions {
    /** Start from the beginning instead of resuming. */
    fromStart?: boolean;
    /** Which version (Media index) to play. */
    version?: number;
}

/** The page a Plex item opens: its own, a season's, a collection's or a playlist's. */
export function tvItemHref(item: TvItemRef): Href {
    const title = item.title ? {title: item.title} : {};
    switch (item.type) {
        case "season":
            return {pathname: "/season/[id]", params: {id: item.ratingKey, ...title}};
        case "collection":
            return {pathname: "/collection/[id]", params: {id: item.ratingKey, ...title}};
        case "playlist":
            return {pathname: "/playlist/[id]", params: {id: item.ratingKey, ...title}};
        default:
            return {pathname: "/item/[id]", params: {id: item.ratingKey, ...title}};
    }
}

export function tvTmdbHref(type: "movie" | "tv", id: number | string, title?: string): Href {
    return {pathname: "/tmdb/[type]/[id]", params: {type, id: String(id), ...title ? {title} : {}}};
}

export function tvPlayerHref(item: TvItemRef | string, options: PlayOptions = {}): Href {
    const ref = typeof item === "string" ? {ratingKey: item} : item;
    return {
        pathname: "/player/[id]",
        params: {
            id: ref.ratingKey,
            ...ref.title ? {title: ref.title} : {},
            ...options.fromStart ? {start: "0"} : {},
            ...options.version !== undefined ? {v: String(options.version)} : {},
        },
    };
}

/**
 * Opening things from a browse screen. The TMDB index (which TMDB titles Plex
 * has) is read from the cache, not fetched, so sample mode makes no request:
 * a TMDB page whose title Plex turns out to have replaces itself with the
 * Plex page, as on the phone.
 */
export function useTvNav() {
    const router = useRouter();
    const qc = useQueryClient();
    return useMemo(() => {
        const index = () => qc.getQueryData<PlexTmdbIndex>(["plex", "library-tmdb"]);
        const tmdbTarget = (type: "movie" | "tv", id: number | string, title?: string): Href => {
            const key = plexKeyOf(index(), type, id);
            return key ? tvItemHref({ratingKey: key, title}) : tvTmdbHref(type, id, title);
        };
        return {
            /** A Plex item's page (a season's, a collection's or a playlist's for those). */
            item: (item: TvItemRef) => router.push(tvItemHref(item)),
            /** A TMDB title: its Plex page when Plex has it, its TMDB page (with Request) when not. */
            tmdb: (type: "movie" | "tv", id: number | string, title?: string) => router.push(tmdbTarget(type, id, title)),
            /** A watchlist entry: its Plex page, or its TMDB page when Plex lacks it. */
            entry: (e: WatchlistEntry) => {
                const key = e.plex?.ratingKey ?? e.ratingKey;
                if (key) router.push(tvItemHref({ratingKey: key, type: e.plex?.type, title: e.title}));
                else if (e.tmdbId) router.push(tvTmdbHref(e.mediaType, e.tmdbId, e.title));
            },
            /** A cast or crew member, by TMDB person id. */
            person: (id: number | string, name?: string) =>
                router.push({pathname: "/person/[id]", params: {id: String(id), ...name ? {name} : {}}}),
            /** A Plex cast member, found on TMDB by name first (the person page resolves it). */
            personLookup: (name: string, from?: { tmdb?: string; type?: string }) =>
                router.push({pathname: "/person/[id]", params: {id: "lookup", name, ...from?.tmdb ? {tmdb: from.tmdb} : {}, ...from?.type ? {type: from.type} : {}}}),
            playlist: (id: string, title?: string) => router.push(tvItemHref({ratingKey: id, type: "playlist", title})),
            collection: (id: string, title?: string) => router.push(tvItemHref({ratingKey: id, type: "collection", title})),
            /** A library (a top-level screen with the bar), optionally on a saved view. */
            library: (key: string, title: string, view?: string) =>
                router.push({pathname: "/library/[key]", params: view ? {key, title, view} : {key, title}}),
            watchlist: () => router.push("/watchlist"),
            playlists: () => router.push("/playlists"),
            /** The player (a placeholder until the player phase): a movie or episode, or a rating key. */
            play: (item: TvItemRef | string, options?: PlayOptions) => router.push(tvPlayerHref(item, options)),
        };
    }, [qc, router]);
}

export type TvNav = ReturnType<typeof useTvNav>;
