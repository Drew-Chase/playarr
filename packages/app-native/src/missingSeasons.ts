// The seasons of a show in Plex that Plex doesn't have yet, as the web's
// MissingSeasonCard shows them on a show's page: the ones TMDB lists (and
// Sonarr knows, for a season TMDB hasn't caught up on) that aren't among
// Plex's. Specials and seasons without episodes are left out. What can be
// done about one, by permission:
// - The show is in Sonarr and you may manage downloads (arr.manage): search
//   for the season, and monitor or unmonitor it, as the web's season page does.
// - The show isn't in Sonarr and you may request (arr.request): request the
//   show through the usual requests flow (it waits for approval unless you
//   have requests.auto).
// - Otherwise nothing: the app says who can.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    api, arrApi, extractTmdbId, type PlexMediaItem, requestedMessage, requestsApi, requestTitle, type SonarrSeries, useSonarrSeries, useTmdbTvDetail,
} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useCan, useUser} from "./session";
import {localDate} from "./tmdbTitle";

export interface MissingSeason {
    /** The season's number (1 and up). */
    number: number;
    /** "Season 3", or TMDB's own name for it. */
    name: string;
    /** Episodes TMDB lists for it, when it knows. */
    episodes?: number;
    /** When it first aired (or airs). */
    airDate: Date | null;
    overview?: string;
    poster?: string | null;
    /** Sonarr monitors it (undefined when Sonarr doesn't have the show). */
    monitored?: boolean;
}

/** The states of a request that is still open; any other (denied, available) allows a new one. */
const OPEN_REQUEST: string[] = ["pending", "adding", "approved"];

/** What can be done about a missing season. */
export type MissingSeasonAction = "search" | "request" | "none";

/**
 * The missing seasons of `show` (a Plex show), given the seasons Plex has,
 * and what this person can do about them.
 */
export function useMissingSeasons(show: PlexMediaItem | undefined, plexSeasons: PlexMediaItem[] | undefined) {
    const qc = useQueryClient();
    const can = useCan();
    const user = useUser();
    const tmdbId = show?.type === "show" ? extractTmdbId(show) : undefined;
    const tmdb = useTmdbTvDetail(tmdbId ? String(tmdbId) : undefined);
    const sonarr = useSonarrSeries(!!tmdbId);
    const series: SonarrSeries | undefined = tmdbId ? sonarr.data?.find(s => s.tmdbId === tmdbId) : undefined;
    const mine = useQuery({queryKey: ["requests", "mine"], queryFn: requestsApi.mine, enabled: !!tmdbId && !user.isGuest});
    // Only a request still open blocks a new one: after a denied or an available one
    // (the show since taken out of Sonarr) the server takes a new request
    const request = mine.data?.find(r => r.mediaType === "tv" && r.tmdbId === tmdbId && OPEN_REQUEST.includes(r.status));

    const missing: MissingSeason[] = [];
    if (plexSeasons && tmdbId) {
        const have = new Set(plexSeasons.map(s => s.index));
        for (const s of tmdb.data?.seasons ?? []) {
            if (s.season_number < 1 || !s.episode_count || have.has(s.season_number)) continue;
            missing.push({
                number: s.season_number, name: s.name || `Season ${s.season_number}`, episodes: s.episode_count,
                airDate: localDate(s.air_date), overview: s.overview || undefined, poster: s.poster_path,
                monitored: series?.seasons.find(x => x.seasonNumber === s.season_number)?.monitored,
            });
        }
        for (const s of series?.seasons ?? []) {
            if (s.seasonNumber < 1 || have.has(s.seasonNumber) || missing.some(m => m.number === s.seasonNumber)) continue;
            missing.push({number: s.seasonNumber, name: `Season ${s.seasonNumber}`, episodes: s.statistics?.totalEpisodeCount || undefined, airDate: null, monitored: s.monitored});
        }
        missing.sort((a, b) => a.number - b.number);
    }

    const action: MissingSeasonAction = series ? (can("arr.manage") ? "search" : "none") : can("arr.request") ? "request" : "none";

    const search = useMutation({
        mutationFn: (season: number) => arrApi.command("sonarr", {name: "SeasonSearch", seriesId: series!.id, seasonNumber: season}),
        onSuccess: (_d, season) => toast.success(`Searching for season ${season}`),
        onError: (e: Error) => toast.error(`Couldn't start the search: ${e.message}`),
    });
    const monitor = useMutation({
        mutationFn: ({season, on}: { season: number; on: boolean }) => api.put(`/sonarr/series/${series!.id}`, {
            ...series,
            seasons: series!.seasons.map(s => s.seasonNumber === season ? {...s, monitored: on} : s),
        }),
        onSuccess: (_d, {season, on}) => {
            toast.success(`${on ? "Monitoring" : "Stopped monitoring"} season ${season}`);
            return qc.invalidateQueries({queryKey: ["sonarr", "series"]});
        },
        onError: (e: Error) => toast.error(`Couldn't change monitoring: ${e.message}`),
    });
    const requestShow = useMutation({
        mutationFn: () => requestTitle("tv", tmdbId!, tmdb.data?.poster_path),
        onSuccess: r => {
            toast.success(requestedMessage(r));
            // An approved request adds the show to Sonarr: the season's actions become Search and Monitor
            return Promise.all([qc.invalidateQueries({queryKey: ["requests"]}), qc.invalidateQueries({queryKey: ["sonarr", "series"]})]);
        },
        onError: (e: Error) => toast.error(e.message),
    });

    return {
        missing,
        tmdbId,
        series,
        /** What this person can do about a missing season. */
        action,
        /** Their request for the show, if any (only when the show isn't in Sonarr yet). */
        request: series ? undefined : request,
        /** Requests skip approval for them ("Add" rather than "Request"). */
        autoApproved: can("requests.auto"),
        search,
        monitor,
        requestShow,
    };
}
