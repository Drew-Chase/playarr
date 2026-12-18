// The calendar without its layout, as the web's calendar has it: a month of
// what Sonarr and Radarr expect as an agenda of days, the status legend that
// hides what you don't want to see, and the private calendar link to
// subscribe to from another calendar app. Each app draws it (the phone's
// apps/mobile/app/(tabs)/calendar.tsx).
import {useMemo, useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {
    CALENDAR_FEED_KEY, type CalendarEvent, type CalendarEventStatus, calendarFeedApi, localDay, useCalendarEvents, useCalendarFeed,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {useSession} from "./session";

/** The web's legend (CalendarEventBar): each entry shows or hides some statuses. */
export const CALENDAR_LEGEND: { label: string; statuses: CalendarEventStatus[]; color: string }[] = [
    {label: "Downloaded", statuses: ["downloaded", "downloaded_unmonitored"], color: "#34d399"},
    {label: "Upcoming", statuses: ["unaired"], color: "#38bdf8"},
    {label: "Missing", statuses: ["missing_monitored"], color: "#fb7185"},
    {label: "Unmonitored", statuses: ["missing_unmonitored"], color: "#fbbf24"},
    {label: "Unreleased", statuses: ["unreleased"], color: colors.default[500]},
];

/** Each status's colour, from the legend. */
export const CALENDAR_COLOR = Object.fromEntries(CALENDAR_LEGEND.flatMap(l => l.statuses.map(s => [s, l.color]))) as Record<CalendarEventStatus, string>;

/** Each status in words. */
export const CALENDAR_LABEL: Record<CalendarEventStatus, string> = {
    downloaded: "Downloaded", downloaded_unmonitored: "Downloaded", missing_monitored: "Missing",
    missing_unmonitored: "Unmonitored", unaired: "Upcoming", unreleased: "Unreleased",
};

/** The first and last moment of a month, as ISO strings. */
export function monthRange(month: Date) {
    const start = new Date(month.getFullYear(), month.getMonth(), 1);
    const end = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59, 999);
    return {start: start.toISOString(), end: end.toISOString()};
}

/** A day's heading: "Today · Friday, December 18", "Tomorrow · …", or the date. */
export function dayTitle(day: string, today: string): string {
    const [y, m, d] = day.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    const name = date.toLocaleDateString(undefined, {weekday: "long", month: "long", day: "numeric"});
    if (day === today) return `Today · ${name}`;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return day === localDay(tomorrow) ? `Tomorrow · ${name}` : name;
}

/** The TMDB id an event's title opens by (its show's for an episode). */
export const eventTmdbId = (event: CalendarEvent): number | undefined =>
    event.type === "movie" ? event.radarrMovie?.tmdbId : event.sonarrEpisode?.series?.tmdbId;

/** An event's last line: time, status, premiere. */
export const eventLine = (event: CalendarEvent): string =>
    [event.time, CALENDAR_LABEL[event.status], event.isSeriesPremiere ? "Series premiere" : event.isSeasonPremiere ? "Season premiere" : null]
        .filter(Boolean).join(" · ");

const firstOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);

/** How much of the calendar shows at once: a month (the phone's, from today on in this month) or a week (Sunday to Saturday, every day). */
export type CalendarSpan = "month" | "week";

/** The Sunday a day's week starts on, at midnight. */
export function weekStart(d: Date) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
}

/** The first and last moment of the week a day falls in (Sunday to Saturday), as ISO strings. */
export function weekRange(day: Date) {
    const start = weekStart(day);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    return {start: start.toISOString(), end: end.toISOString()};
}

/** "December 13 – 19, 2026", or "December 27, 2026 – January 2, 2027" across a year. */
export function weekTitle(day: Date) {
    const start = weekStart(day);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const sameYear = start.getFullYear() === end.getFullYear();
    const from = start.toLocaleDateString(undefined, {month: "long", day: "numeric", ...sameYear ? {} : {year: "numeric"}});
    const to = end.toLocaleDateString(undefined, start.getMonth() === end.getMonth() ? {day: "numeric", year: "numeric"} : {month: "long", day: "numeric", year: "numeric"});
    return `${from} – ${to}`;
}

/**
 * The part of the calendar on screen and the legend's hidden statuses,
 * without fetching anything (so a sample calendar can use it too).
 */
export function useCalendarPeriod(initialSpan: CalendarSpan = "month") {
    const [span, setSpan] = useState<CalendarSpan>(initialSpan);
    // Any day in the period: today at first, the 1st after moving by months
    const [date, setDate] = useState(() => new Date());
    const [hidden, setHidden] = useState<Set<CalendarEventStatus>>(new Set());
    const {start, end} = useMemo(() => span === "week" ? weekRange(date) : monthRange(date), [span, date]);
    const now = new Date();
    const today = localDay(now);
    const thisMonth = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
    const current = span === "week" ? localDay(weekStart(date)) === localDay(weekStart(now)) : thisMonth;
    return {
        span, setSpan, date, start, end, today, hidden, thisMonth,
        /** The period on screen is the one with today in it. */
        current,
        /** The first of the month `date` is in. */
        month: firstOfMonth(date),
        /** "December 2026". */
        monthTitle: date.toLocaleDateString(undefined, {month: "long", year: "numeric"}),
        /** The month's title, or the week's ("December 13 – 19, 2026"). */
        title: span === "week" ? weekTitle(date) : date.toLocaleDateString(undefined, {month: "long", year: "numeric"}),
        /** Move by `by` months or weeks. */
        shift: (by: number) => setDate(d => span === "week"
            ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + by * 7)
            : new Date(d.getFullYear(), d.getMonth() + by, 1)),
        /** Back to today's month or week. */
        reset: () => setDate(new Date()),
        /** Show or hide a legend entry's statuses. */
        toggle: (statuses: CalendarEventStatus[]) => setHidden(h => {
            const next = new Set(h);
            const off = statuses.every(s => h.has(s));
            statuses.forEach(s => off ? next.delete(s) : next.add(s));
            return next;
        }),
        /** Whether a legend entry is hidden. */
        isHidden: (statuses: CalendarEventStatus[]) => statuses.every(s => hidden.has(s)),
    };
}

export type CalendarPeriod = ReturnType<typeof useCalendarPeriod>;

/** A calendar day and what lands on it. */
export interface CalendarDay {
    day: string;
    data: CalendarEvent[];
}

/**
 * Events as days, leaving out hidden statuses. A month shows only days with
 * something on them (this month's from today on); a week shows all seven.
 */
export function calendarDays(events: CalendarEvent[], period: Pick<CalendarPeriod, "span" | "date" | "hidden" | "thisMonth" | "today">): CalendarDay[] {
    const byDay = new Map<string, CalendarEvent[]>();
    if (period.span === "week") {
        const start = weekStart(period.date);
        for (let i = 0; i < 7; i++) byDay.set(localDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)), []);
    }
    for (const e of events) {
        if (period.hidden.has(e.status)) continue;
        if (period.span === "week") {
            byDay.get(e.date)?.push(e);
            continue;
        }
        // This month's agenda starts today; other months show every day
        if (period.thisMonth && e.date < period.today) continue;
        byDay.set(e.date, [...byDay.get(e.date) ?? [], e]);
    }
    const days = [...byDay.entries()].map(([day, data]) => ({day, data}));
    return period.span === "week" ? days : days.sort((a, b) => a.day.localeCompare(b.day));
}

/** A month or a week of what Sonarr and Radarr expect, as days, with the period to move between and the legend. */
export function useCalendarAgenda(initialSpan: CalendarSpan = "month") {
    const period = useCalendarPeriod(initialSpan);
    const {events, isLoading, isError, refetch} = useCalendarEvents(period.start, period.end);
    const {span, date, hidden, thisMonth, today} = period;
    const sections = useMemo(() => calendarDays(events, {span, date, hidden, thisMonth, today}), [events, span, date, hidden, thisMonth, today]);
    return {...period, sections, isLoading, isError, refetch};
}

/** A month of events as days, with the month to move between and the legend's hidden statuses. */
export function useCalendarMonth() {
    return useCalendarAgenda("month");
}

/** The private calendar link: the address, and turning it on or off. */
export function useCalendarLink() {
    const qc = useQueryClient();
    const {state} = useSession();
    const base = state.status === "signed-in" ? state.server.url : "";
    const {data: feed, isLoading} = useCalendarFeed(true);
    const create = useMutation({mutationFn: calendarFeedApi.create, onSuccess: f => qc.setQueryData(CALENDAR_FEED_KEY, f), onError: (e: Error) => toast.error(e.message)});
    const remove = useMutation({
        mutationFn: calendarFeedApi.remove,
        onSuccess: () => {
            qc.setQueryData(CALENDAR_FEED_KEY, null);
            toast.success("Calendar link turned off");
        },
        onError: (e: Error) => toast.error(e.message),
    });
    return {link: feed ? `${base}${feed.path}` : null, isLoading, create, remove};
}
