import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {useMemo} from "react";
import {api} from "../lib/api.ts";
import type {
    SonarrCalendarEpisode,
    RadarrCalendarMovie,
    CalendarEvent,
    CalendarEventStatus,
} from "../lib/types.ts";
import {arrPosterUrl} from "../lib/utils.ts";
import {format, isBefore} from "date-fns";

export function useSonarrCalendar(start: string, end: string) {
    return useQuery({
        queryKey: ["sonarr", "calendar", start, end],
        queryFn: () => api.get<SonarrCalendarEpisode[]>("/sonarr/calendar", {start, end}),
        staleTime: 60_000,
    });
}

export function useRadarrCalendar(start: string, end: string) {
    return useQuery({
        queryKey: ["radarr", "calendar", start, end],
        queryFn: () => api.get<RadarrCalendarMovie[]>("/radarr/calendar", {start, end}),
        staleTime: 60_000,
    });
}

export function useCalendarEvents(start: string, end: string) {
    const sonarr = useSonarrCalendar(start, end);
    const radarr = useRadarrCalendar(start, end);

    const events = useMemo(() => {
        const result: CalendarEvent[] = [];
        const now = new Date();

        for (const ep of sonarr.data ?? []) {
            // Bucket by the viewer's local day. Sonarr's airDate is the network's
            // local date, which can be a day off from when it actually airs here.
            const airUtc = ep.airDateUtc ? new Date(ep.airDateUtc) : null;
            const airDate = airUtc ? format(airUtc, "yyyy-MM-dd") : ep.airDate ?? null;
            if (!airDate) continue;

            let status: CalendarEventStatus;
            if (ep.hasFile) {
                status = "downloaded";
            } else if (isBefore(airUtc ?? new Date(airDate + "T23:59:59"), now)) {
                status = ep.monitored ? "missing_monitored" : "missing_unmonitored";
            } else {
                status = "unaired";
            }

            result.push({
                id: `sonarr-${ep.id}`,
                type: "tv",
                date: airDate,
                time: airUtc ? format(airUtc, "p") : undefined,
                title: ep.series?.title ?? "Unknown Series",
                subtitle: `S${String(ep.seasonNumber).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")} - ${ep.title}`,
                status,
                posterUrl: ep.series ? arrPosterUrl(ep.series.images) : null,
                isSeasonPremiere: ep.episodeNumber === 1,
                isSeriesPremiere: ep.seasonNumber === 1 && ep.episodeNumber === 1,
                sonarrEpisode: ep,
            });
        }

        for (const movie of radarr.data ?? []) {
            const releaseDate = movie.digitalRelease?.slice(0, 10)
                ?? movie.physicalRelease?.slice(0, 10)
                ?? movie.inCinemas?.slice(0, 10)
                ?? null;
            if (!releaseDate) continue;

            let status: CalendarEventStatus;
            if (movie.hasFile && movie.monitored) {
                status = "downloaded";
            } else if (movie.hasFile && !movie.monitored) {
                status = "downloaded_unmonitored";
            } else if (!movie.hasFile && movie.status === "released") {
                status = movie.monitored ? "missing_monitored" : "missing_unmonitored";
            } else {
                status = "unreleased";
            }

            result.push({
                id: `radarr-${movie.id}`,
                type: "movie",
                date: releaseDate,
                title: movie.title,
                status,
                posterUrl: arrPosterUrl(movie.images),
                radarrMovie: movie,
            });
        }

        result.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
        return result;
    }, [sonarr.data, radarr.data]);

    return {
        events,
        isLoading: sonarr.isLoading || radarr.isLoading,
        isError: sonarr.isError || radarr.isError,
    };
}

/** The signed-in user's calendar feed link; null when they have none. */
export interface CalendarFeed {
    /** Path on this server; prefix the origin for a full link. */
    path: string;
    created_at: number;
    last_used_at: number | null;
}

const FEED_KEY = ["calendar", "feed"];

export function useCalendarFeed(enabled: boolean) {
    return useQuery({queryKey: FEED_KEY, queryFn: () => api.get<CalendarFeed | null>("/calendar/feed"), enabled, retry: false});
}

export function useCalendarFeedActions() {
    const qc = useQueryClient();
    const done = (data: CalendarFeed | null) => qc.setQueryData(FEED_KEY, data);
    const fail = (e: Error) => toast.error(e.message);
    return {
        create: useMutation({mutationFn: () => api.post<CalendarFeed>("/calendar/feed"), onSuccess: done, onError: fail}),
        remove: useMutation({
            mutationFn: () => api.delete<{ success: boolean }>("/calendar/feed"),
            onSuccess: () => { done(null); toast.success("Calendar link turned off"); },
            onError: fail,
        }),
    };
}
