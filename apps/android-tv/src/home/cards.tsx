// Home's cards: the browse screens' cards (src/ui/cards.tsx) marked for the
// Menu key, plus the ones only Home has (a watchlist entry, a playlist, a
// Discover title that holds OK for the item menu). Holding OK or pressing
// Menu on any of them is the item menu, which comes in a later phase.
import type {PlexMediaItem, PlexPlaylist, TmdbItem, WatchlistEntry} from "@playarr/core";
import {tv} from "@playarr/theme";
import {PosterCard} from "@playarr/ui-native";
import {art, entryImage, entrySubtitle, tmdbArt} from "@playarr/app-native";
import {comingLater, LATER, PlexLandscape, PlexPoster, useTvNav} from "../ui";
import {useMarkCard} from "./Rows";

const menu = () => comingLater(LATER.menu);

export function HomePoster({item}: { item: PlexMediaItem }) {
    return <PlexPoster item={item} onFocus={useMarkCard()}/>;
}

/** Continue Watching: an episode's still or a movie's backdrop. */
export function HomeLandscape({item}: { item: PlexMediaItem }) {
    return <PlexLandscape item={item} onFocus={useMarkCard()}/>;
}

/** A Discover title: its Plex page when Plex has it, else its TMDB page (with Request). */
export function HomeTmdbPoster({item, type}: { item: TmdbItem; type: "movie" | "tv" }) {
    const nav = useTvNav();
    const title = item.title ?? item.name ?? "";
    return (
        <PosterCard width={tv.card.poster} title={title} subtitle={(item.release_date || item.first_air_date || "").slice(0, 4) || undefined}
                    image={tmdbArt(item.poster_path)} onFocus={useMarkCard()} onLongPress={menu}
                    onPress={() => nav.tmdb(item.media_type ?? type, item.id, title)}/>
    );
}

export function WatchlistPoster({entry}: { entry: WatchlistEntry }) {
    const nav = useTvNav();
    return (
        <PosterCard width={tv.card.poster} title={entry.title} subtitle={entrySubtitle(entry)} image={entryImage(entry)}
                    onFocus={useMarkCard()} onLongPress={menu} onPress={() => nav.entry(entry)}/>
    );
}

export function PlaylistPoster({playlist}: { playlist: PlexPlaylist }) {
    const nav = useTvNav();
    const count = playlist.leafCount ?? 0;
    return (
        <PosterCard width={tv.card.poster} title={playlist.title} subtitle={`${count} item${count === 1 ? "" : "s"}`}
                    image={art(playlist.composite || playlist.thumb)} onFocus={useMarkCard()} onLongPress={menu}
                    onPress={() => nav.playlist(playlist.ratingKey, playlist.title)}/>
    );
}
