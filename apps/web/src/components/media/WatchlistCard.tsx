import type {WatchlistEntry} from "../../lib/types.ts";
import DiscoverCard from "./DiscoverCard.tsx";
import MediaCard from "./MediaCard.tsx";

/** A watchlist title: its Plex card when Plex has it, otherwise a dimmed TMDB one. */
export default function WatchlistCard({entry, width}: { entry: WatchlistEntry; width?: number }) {
    if (entry.plex) return <MediaCard item={entry.plex} showProgress width={width}/>;
    return (
        <DiscoverCard
            dimmed
            width={width ?? null}
            mediaType={entry.mediaType}
            item={{
                // A title that left Plex before its TMDB id was known has none
                id: entry.tmdbId ?? 0, title: entry.title, overview: "", poster_path: entry.poster, backdrop_path: null,
                release_date: entry.year ? String(entry.year) : "", vote_average: 0,
            }}
        />
    );
}
