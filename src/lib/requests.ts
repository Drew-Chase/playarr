import type {QueryClient} from "@tanstack/react-query";
import {api} from "./api.ts";
import type {QualityProfile, RadarrMovie, RootFolder, SonarrSeries, TmdbTvDetail} from "./types.ts";

/**
 * Add a title to Radarr or Sonarr with the request dialog's defaults: the first
 * quality profile and root folder, everything monitored and searched for.
 * Resolves to false when it is there already.
 */
export async function requestTitle(qc: QueryClient, mediaType: "movie" | "tv", tmdbId: number, title: string): Promise<boolean> {
    const movie = mediaType === "movie";
    const svc = movie ? "radarr" : "sonarr";
    const existing = movie
        ? await qc.fetchQuery({queryKey: ["radarr", "movies"], queryFn: () => api.get<RadarrMovie[]>("/radarr/movie"), staleTime: 60_000})
        : await qc.fetchQuery({queryKey: ["sonarr", "series"], queryFn: () => api.get<SonarrSeries[]>("/sonarr/series"), staleTime: 60_000});
    if (existing.some(m => m.tmdbId === tmdbId)) return false;

    const [profiles, folders] = await Promise.all([
        api.get<QualityProfile[]>(`/${svc}/qualityprofile`),
        api.get<RootFolder[]>(`/${svc}/rootfolder`),
    ]);
    if (!profiles[0] || !folders[0]) throw new Error(`${movie ? "Radarr" : "Sonarr"} has no quality profile or root folder`);
    const common = {title, qualityProfileId: profiles[0].id, rootFolderPath: folders[0].path, monitored: true};

    if (movie) {
        await api.post("/radarr/movie", {
            ...common, tmdbId, minimumAvailability: "released",
            addOptions: {searchForMovie: true, monitor: "movieOnly"},
        });
    } else {
        // Sonarr knows shows by their TVDB id
        const tv = await api.get<TmdbTvDetail>(`/discover/tv/${tmdbId}`);
        const tvdbId = tv.external_ids?.tvdb_id;
        if (!tvdbId) throw new Error("TMDB has no TVDB id for this show");
        if ((existing as SonarrSeries[]).some(s => s.tvdbId === tvdbId)) return false;
        await api.post("/sonarr/series", {
            ...common, tvdbId, seriesType: "standard", seasonFolder: true,
            addOptions: {monitor: "all", searchForMissingEpisodes: true, searchForCutoffUnmetEpisodes: false},
        });
    }
    void qc.invalidateQueries({queryKey: movie ? ["radarr", "movies"] : ["sonarr", "series"]});
    return true;
}
