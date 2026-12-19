// Home's cards: the browse screens' cards (src/ui/cards.tsx) marked for the
// Menu key, plus the ones only Home has (a watchlist entry, a playlist, a
// Discover title that holds OK for the item menu). Holding OK or pressing
// Menu on any of them opens its item menu (src/menu); a playlist has none.
import type {PlexMediaItem, PlexPlaylist, TmdbItem, WatchlistEntry} from "@playarr/core";
import {tv} from "@playarr/theme";
import {PosterCard} from "@playarr/ui-native";
import {art, type ContinueWatchingArt, entryImage, entrySubtitle, tmdbArt} from "@playarr/app-native";
import {entryTarget, useMenuTarget} from "../menu";
import {PlexContinueCard, PlexPoster, useTvNav} from "../ui";
import {useMarkCard} from "./Rows";

export function HomePoster({item}: { item: PlexMediaItem }) {
    return <PlexPoster item={item} onFocus={useMarkCard()}/>;
}

/**
 * Continue Watching: the show's poster for an episode (a movie's poster), or
 * the episode's still (a movie's backdrop) when This TV › Appearance says so;
 * its menu can take it off the row.
 */
export function HomeContinue({item, look}: { item: PlexMediaItem; look: ContinueWatchingArt }) {
    return <PlexContinueCard item={item} look={look} onFocus={useMarkCard()} menu={{inContinueWatching: true}}/>;
}

/** A Discover title: its Plex page when Plex has it, else its TMDB page (with Request). */
export function HomeTmdbPoster({item, type}: { item: TmdbItem; type: "movie" | "tv" }) {
    const nav = useTvNav();
    const title = item.title ?? item.name ?? "";
    const kind = item.media_type ?? type;
    const target = useMenuTarget({kind: "tmdb", target: {type: kind, id: item.id, title, poster: item.poster_path}}, useMarkCard());
    return (
        <PosterCard width={tv.card.poster} title={title} subtitle={(item.release_date || item.first_air_date || "").slice(0, 4) || undefined}
                    image={tmdbArt(item.poster_path)} {...target}
                    onPress={() => nav.tmdb(kind, item.id, title)}/>
    );
}

export function WatchlistPoster({entry}: { entry: WatchlistEntry }) {
    const nav = useTvNav();
    const target = useMenuTarget(entryTarget(entry), useMarkCard());
    return (
        <PosterCard width={tv.card.poster} title={entry.title} subtitle={entrySubtitle(entry)} image={entryImage(entry)}
                    {...target} onPress={() => nav.entry(entry)}/>
    );
}

export function PlaylistPoster({playlist}: { playlist: PlexPlaylist }) {
    const nav = useTvNav();
    const count = playlist.leafCount ?? 0;
    return (
        <PosterCard width={tv.card.poster} title={playlist.title} subtitle={`${count} item${count === 1 ? "" : "s"}`}
                    image={art(playlist.composite || playlist.thumb)} onFocus={useMarkCard()}
                    onPress={() => nav.playlist(playlist.ratingKey, playlist.title)}/>
    );
}
