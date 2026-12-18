// The browse screens' cards, wired to where they open (useTvNav): a Plex
// title as a poster or a 16:9 card, a TMDB title, and a cast or crew member.
// Holding OK, or the Menu key while one has focus, opens its item menu
// (src/menu); a Plex title's menu can say it is in Continue Watching.
import type {Ref} from "react";
import type {PlexMediaItem, TmdbItem} from "@playarr/core";
import {tv} from "@playarr/theme";
import {type FocusableHandle, LandscapeCard, PersonCard, PosterCard} from "@playarr/ui-native";
import {art, formatDuration, posterOf, progressOf, subtitleOf, tmdbArt} from "@playarr/app-native";
import {type ItemMenuOptions, useMenuTarget} from "../menu";
import {useTvNav} from "./nav";

interface CardBase {
    width?: number;
    onFocus?: () => void;
    /** For a grid's focusRef. */
    ref?: Ref<FocusableHandle>;
    hasTVPreferredFocus?: boolean;
    /** Instead of opening the item's page. */
    onPress?: () => void;
}

const watchedOf = (item: PlexMediaItem) => !!item.viewCount && !item.viewOffset;

/** A Plex title as a poster: episodes show their show's poster and name, with the episode under it. */
export function PlexPoster({item, width = tv.card.poster, onPress, menu, onFocus, ...rest}: CardBase & { item: PlexMediaItem; menu?: ItemMenuOptions }) {
    const nav = useTvNav();
    const target = useMenuTarget({kind: "plex", item, options: menu}, onFocus);
    const episode = item.type === "episode";
    return (
        <PosterCard {...rest} width={width}
                    title={episode ? item.grandparentTitle ?? item.title : item.title}
                    subtitle={episode ? item.title : subtitleOf(item)}
                    detail={episode ? subtitleOf(item) : undefined}
                    image={posterOf(item)} progress={progressOf(item)} watched={watchedOf(item)}
                    onPress={onPress ?? (() => nav.item(item))} {...target}/>
    );
}

/**
 * A Plex title as a 16:9 card (Continue Watching, a season's episodes):
 * an episode's still with its show and "S1 · E4 — Title", a movie's backdrop
 * with its year and length. OK opens its page unless `onPress` plays it.
 */
export function PlexLandscape({item, width = tv.card.landscape, onPress, playMark, menu, onFocus, ...rest}: CardBase & {
    item: PlexMediaItem; playMark?: boolean; menu?: ItemMenuOptions;
}) {
    const nav = useTvNav();
    const target = useMenuTarget({kind: "plex", item, options: menu}, onFocus);
    const episode = item.type === "episode";
    const image = episode ? art(item.thumb, 528, 297) : art(item.art || item.thumb, 528, 297);
    return (
        <LandscapeCard {...rest} width={width} playMark={playMark}
                       title={episode ? item.grandparentTitle ?? item.title : item.title}
                       subtitle={episode ? `${subtitleOf(item)} — ${item.title}` : [item.year, formatDuration(item.duration)].filter(Boolean).join(" · ")}
                       image={image} progress={progressOf(item)} watched={watchedOf(item)}
                       onPress={onPress ?? (() => nav.item(item))} {...target}/>
    );
}

const yearOf = (t: TmdbItem) => (t.release_date || t.first_air_date || "").slice(0, 4);

/** A TMDB title as a poster; it opens its Plex page when Plex has it, else its TMDB page. */
export function TmdbPoster({item, type, width = tv.card.poster, onPress, onFocus, ...rest}: CardBase & { item: TmdbItem; type?: "movie" | "tv" }) {
    const nav = useTvNav();
    const kind = type ?? item.media_type ?? "movie";
    const title = item.title ?? item.name ?? "";
    const target = useMenuTarget({kind: "tmdb", target: {type: kind, id: item.id, title, poster: item.poster_path}}, onFocus);
    return (
        <PosterCard {...rest} width={width} title={title} subtitle={yearOf(item)} image={tmdbArt(item.poster_path)}
                    onPress={onPress ?? (() => nav.tmdb(kind, item.id, title))} {...target}/>
    );
}

/** A cast or crew member: by TMDB id when known, else found on TMDB by name (a Plex cast member). */
export function CastCard({name, role, image, tmdbId, width = tv.card.person, onPress, ...rest}: CardBase & {
    name: string;
    role?: string;
    /** A TMDB profile path ("/abc.jpg"), or a Plex image already resolved with art(). */
    image?: string | ReturnType<typeof art>;
    tmdbId?: number;
}) {
    const nav = useTvNav();
    const picture = typeof image === "string" && image.startsWith("/") ? tmdbArt(image) : image;
    return (
        <PersonCard {...rest} width={width} name={name} role={role} image={picture}
                    onPress={onPress ?? (() => tmdbId ? nav.person(tmdbId, name) : nav.personLookup(name))}/>
    );
}
