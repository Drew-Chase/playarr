import {toast} from "sonner";
import {arrApi, type ArrService} from "../lib/arr.ts";
import {radarrMovieUrl, sonarrSeriesUrl} from "../lib/serviceLinks.ts";
import type {PlexMediaItem, RadarrMovie, SonarrSeries} from "../lib/types.ts";
import {useRadarrMovies, useServiceUrls, useSonarrEpisodes, useSonarrSeries} from "./useDiscover.ts";
import {useMetadata} from "./usePlex.ts";

export function extractTmdbId(item: PlexMediaItem): number | undefined {
    const guid = item.Guid?.find(g => g.id.startsWith("tmdb://"));
    if (!guid) return undefined;
    const num = parseInt(guid.id.replace("tmdb://", ""), 10);
    return isNaN(num) ? undefined : num;
}

const pad = (n?: number) => String(n ?? 0).padStart(2, "0");

/**
 * The series or movie in Sonarr or Radarr behind a Plex item, and searching
 * for the item there. Items from a list are completed first: lists don't
 * always carry the ids the match needs.
 */
export function useItemArr(item: PlexMediaItem | undefined) {
    const type = item?.type;
    const title = type === "movie" || type === "show";
    const own = useMetadata(item && title && !item.Guid ? item.ratingKey : "");
    const parent = useMetadata((type === "episode" ? item?.grandparentRatingKey : type === "season" ? item?.parentRatingKey : undefined) ?? "");
    const source = title ? (item?.Guid ? item : own.data) : parent.data;
    const tmdbId = source && extractTmdbId(source);

    const allSeries = useSonarrSeries(!!type && type !== "movie");
    const allMovies = useRadarrMovies(type === "movie");
    const series = type !== "movie" && tmdbId ? allSeries.data?.find(s => s.tmdbId === tmdbId) : undefined;
    const movie = type === "movie" && tmdbId ? allMovies.data?.find(m => m.tmdbId === tmdbId) : undefined;
    const {data: episodes, isLoading: episodesLoading} = useSonarrEpisodes(type === "episode" ? series?.id : undefined);
    const episode = episodes?.find(e => e.seasonNumber === item?.parentIndex && e.episodeNumber === item?.index);
    const {data: urls} = useServiceUrls();

    const arr: { svc: ArrService; media: SonarrSeries | RadarrMovie } | undefined =
        movie ? {svc: "radarr", media: movie} : series ? {svc: "sonarr", media: series} : undefined;

    // What to search for: the interactive search's target and the arr's own command
    const search = !item ? undefined
        : movie ? {props: {radarrMovieId: movie.id}, name: item.title, command: {name: "MoviesSearch", movieIds: [movie.id]}}
            : !series ? undefined
                : type === "show" ? {props: {sonarrSeriesId: series.id}, name: item.title, command: {name: "SeriesSearch", seriesId: series.id}}
                    : type === "season" ? {
                        props: {sonarrSeriesId: series.id, sonarrSeasonNumber: item.index},
                        name: `${item.parentTitle ?? series.title} - ${item.title}`,
                        command: {name: "SeasonSearch", seriesId: series.id, seasonNumber: item.index},
                    } : episode ? {
                        props: {sonarrEpisodeId: episode.id},
                        name: `S${pad(item.parentIndex)}E${pad(item.index)} - ${item.title}`,
                        command: {name: "EpisodeSearch", episodeIds: [episode.id]},
                    } : undefined;

    const autoSearch = async () => {
        if (!arr || !search) return;
        try {
            await arrApi.command(arr.svc, search.command);
            toast.success(`Searching for ${search.name}`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    return {
        arr,
        series,
        search,
        autoSearch,
        /** Still finding out whether there is one. */
        isLoading: own.isLoading || parent.isLoading || allSeries.isLoading || allMovies.isLoading || episodesLoading,
        tmdbId,
        url: type === "movie" ? radarrMovieUrl(urls, movie?.titleSlug) : sonarrSeriesUrl(urls, series?.titleSlug),
    };
}
