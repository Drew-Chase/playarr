// Helpers for showing Plex items: artwork with the device token, progress,
// the line under a title, and where tapping an item goes.
import type {ImageURISource} from "react-native";
import {authHeaders, plexImage, type PlexMediaItem, type PlexTmdbIndex} from "@playarr/core";

/** A Plex image through the server's image proxy, sent with this device's token. */
export function art(path: string | undefined, width = 300, height = 450): ImageURISource | undefined {
    const uri = plexImage(path, width, height);
    return uri ? {uri, headers: authHeaders()} : undefined;
}

/** A TMDB image (posters of titles not in Plex). */
export function tmdbArt(path: string | null | undefined, size: "w342" | "w780" | "w1280" = "w342"): string | undefined {
    return path ? `https://image.tmdb.org/t/p/${size}${path}` : undefined;
}

/** The poster to show for an item; episodes and seasons use their show's. */
export function posterOf(item: PlexMediaItem): ImageURISource | undefined {
    if (item.type === "episode") return art(item.grandparentThumb || item.thumb);
    return art(item.thumb);
}

/** How far into an item, 0 to 1, or undefined when not started. */
export function progressOf(item: PlexMediaItem): number | undefined {
    if (!item.viewOffset || !item.duration) return undefined;
    return item.viewOffset / item.duration;
}

/** The line under a title: the year, or a show's episode. */
export function subtitleOf(item: PlexMediaItem): string | undefined {
    if (item.type === "episode") return `S${item.parentIndex ?? 0} · E${item.index ?? 0}`;
    if (item.type === "season") return item.parentTitle;
    return item.year ? String(item.year) : undefined;
}

/** "1 h 52 min", "48 min". */
export function formatDuration(ms: number | undefined): string | undefined {
    if (!ms) return undefined;
    const minutes = Math.round(ms / 60_000);
    const h = Math.floor(minutes / 60);
    return h ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}

/** Where an item opens. */
export function itemHref(item: PlexMediaItem) {
    return plexHref(item.ratingKey);
}

/** A Plex title's page, by rating key. */
export function plexHref(ratingKey: string) {
    return {pathname: "/item/[id]", params: {id: ratingKey}} as const;
}

/** A TMDB title's page: a title not in Plex, which can be requested there. */
export function tmdbHref(type: "movie" | "tv", id: number | string) {
    return {pathname: "/tmdb/[type]/[id]", params: {type, id: String(id)}} as const;
}

/** A cast or crew member's page, by TMDB person id. */
export function personHref(id: number | string) {
    return {pathname: "/person/[id]", params: {id: String(id)}} as const;
}

/** The Plex rating key of a TMDB title when Plex has it. */
export function plexKeyOf(index: PlexTmdbIndex | undefined, type: "movie" | "tv", id: number | string): string | undefined {
    return index?.[type]?.[String(id)];
}

/** Where a TMDB title opens: its Plex page when Plex has it, its TMDB page when not. */
export function tmdbTitleHref(index: PlexTmdbIndex | undefined, type: "movie" | "tv", id: number | string) {
    const key = plexKeyOf(index, type, id);
    return key ? plexHref(key) : tmdbHref(type, id);
}

/** 1.5 GB, 820 MB… */
export function formatBytes(n: number): string {
    if (!n || n < 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    const v = n / 1024 ** i;
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
