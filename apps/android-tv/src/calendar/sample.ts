// Made-up calendar events for looking around before signing in: a few
// episodes and movies spread over whatever month or week is on screen, so
// moving between periods and the legend can be tried with no server.
import {type CalendarEvent, type CalendarEventStatus, localDay} from "@playarr/core";
import {SAMPLE_EPISODES, SAMPLE_MOVIES} from "../home/sample";

const TIMES = ["8:00 PM", "9:00 PM", "9:30 PM", "10:00 PM"];

/** Sample events between two ISO timestamps (the period on screen). */
export function sampleEvents(start: string, end: string): CalendarEvent[] {
    const today = localDay(new Date());
    const events: CalendarEvent[] = [];
    const from = new Date(start);
    const to = new Date(end);
    for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); d <= to; d.setDate(d.getDate() + 1)) {
        const day = localDay(d);
        const n = d.getDate();
        const past = day < today;
        // An episode most days, a movie now and then, so some days are empty
        if (n % 4 !== 0) {
            const e = SAMPLE_EPISODES[n % SAMPLE_EPISODES.length];
            const status: CalendarEventStatus = past ? (n % 3 === 0 ? "missing_monitored" : "downloaded") : "unaired";
            events.push({
                id: `sample-tv-${day}`, type: "tv", date: day, time: TIMES[n % TIMES.length],
                title: e.show, subtitle: `S${String(e.season).padStart(2, "0")}E${String(n % 12 + 1).padStart(2, "0")} - ${e.title}`,
                status, posterUrl: null, isSeasonPremiere: n % 12 === 0, isSeriesPremiere: false,
            });
        }
        if (n % 5 === 0) {
            const m = SAMPLE_MOVIES[n % SAMPLE_MOVIES.length];
            const status: CalendarEventStatus = past ? (n % 2 ? "downloaded" : "missing_unmonitored") : "unreleased";
            events.push({id: `sample-movie-${day}`, type: "movie", date: day, title: m.title, status, posterUrl: null});
        }
    }
    return events;
}
