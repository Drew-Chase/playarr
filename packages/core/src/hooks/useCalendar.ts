// Sonarr's and Radarr's calendars as one list of events, and the signed-in
// user's calendar feed link. Shared by the web's and the apps' calendars.
import {useMemo} from "react";
import {useQuery} from "@tanstack/react-query";
import {api} from "../api.ts";
import type {CalendarEvent, CalendarEventStatus, RadarrCalendarMovie, SonarrCalendarEpisode} from "../types.ts";

const pad = (n: number) => String(n).padStart(2, "0");

/** A date as its local calendar day, yyyy-MM-dd. */
export function localDay(d: Date): string {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function posterOf(images: { coverType: string; url?: string; remoteUrl?: string }[] | undefined): string | null {
    const poster = images?.find(img => img.coverType === "poster");
    return poster?.remoteUrl || poster?.url || null;
}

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

/**
 * Episodes and movies between two ISO timestamps, by local day, with what state each is in.
 * `days` (local yyyy-MM-dd, both ends included) is the range a movie's date is chosen from
 * when the fetched range is wider than the days drawn; it defaults to `start`..`end`.
 */
export function useCalendarEvents(start: string, end: string, days?: { from: string; to: string }) {
    const sonarr = useSonarrCalendar(start, end);
    const radarr = useRadarrCalendar(start, end);

    const events = useMemo(() => {
        const result: CalendarEvent[] = [];
        const now = new Date();

        for (const ep of sonarr.data ?? []) {
            // Bucket by the viewer's local day. Sonarr's airDate is the network's
            // local date, which can be a day off from when it actually airs here.
            const airUtc = ep.airDateUtc ? new Date(ep.airDateUtc) : null;
            const airDate = airUtc ? localDay(airUtc) : ep.airDate ?? null;
            if (!airDate) continue;

            let status: CalendarEventStatus;
            if (ep.hasFile) {
                status = "downloaded";
            } else if ((airUtc ?? new Date(airDate + "T23:59:59")) < now) {
                status = ep.monitored ? "missing_monitored" : "missing_unmonitored";
            } else {
                status = "unaired";
            }

            result.push({
                id: `sonarr-${ep.id}`,
                type: "tv",
                date: airDate,
                time: airUtc ? airUtc.toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"}) : undefined,
                title: ep.series?.title ?? "Unknown Series",
                subtitle: `S${pad(ep.seasonNumber)}E${pad(ep.episodeNumber)} - ${ep.title}`,
                status,
                posterUrl: posterOf(ep.series?.images),
                isSeasonPremiere: ep.episodeNumber === 1,
                isSeriesPremiere: ep.seasonNumber === 1 && ep.episodeNumber === 1,
                sonarrEpisode: ep,
            });
        }

        for (const movie of radarr.data ?? []) {
            // Radarr lists a movie when any of its release dates falls in the range: show it on that one
            // (digital first, then physical, then cinemas), not on a date outside the range
            const dates = [movie.digitalRelease, movie.physicalRelease, movie.inCinemas]
                .filter((d): d is string => !!d).map(d => d.slice(0, 10));
            const from = days?.from ?? localDay(new Date(start)), to = days?.to ?? localDay(new Date(end));
            const releaseDate = dates.find(d => d >= from && d <= to) ?? dates[0] ?? null;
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
                posterUrl: posterOf(movie.images),
                radarrMovie: movie,
            });
        }

        result.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
        return result;
    }, [sonarr.data, radarr.data, start, end, days?.from, days?.to]);

    return {
        events,
        isLoading: sonarr.isLoading || radarr.isLoading,
        isError: sonarr.isError || radarr.isError,
        refetch: () => Promise.all([sonarr.refetch(), radarr.refetch()]),
    };
}

/** The signed-in user's calendar feed link; null when they have none. */
export interface CalendarFeed {
    /** Path on this server; prefix the origin for a full link. */
    path: string;
    created_at: number;
    last_used_at: number | null;
}

export const CALENDAR_FEED_KEY = ["calendar", "feed"];

export function useCalendarFeed(enabled: boolean) {
    return useQuery({queryKey: CALENDAR_FEED_KEY, queryFn: () => api.get<CalendarFeed | null>("/calendar/feed"), enabled, retry: false});
}

export const calendarFeedApi = {
    create: () => api.post<CalendarFeed>("/calendar/feed"),
    remove: () => api.delete<{ success: boolean }>("/calendar/feed"),
};
