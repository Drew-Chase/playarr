// The calendar's four views without their layout, as the web's calendar page
// has them (apps/web/src/pages/Calendar.tsx): Month, Week, Upcoming (the
// forecast: yesterday and the next five days around the day in view) and
// Day. Which view is open and which statuses the legend hides are kept on
// the device, as the web keeps them in the browser, so the calendar opens
// the way it was left. The date in view isn't kept (the web's isn't).
// The TV draws it (apps/android-tv/src/calendar); the phone can build on it.
import {useEffect, useMemo, useState, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";
import {type CalendarEvent, type CalendarEventStatus, localDay} from "@playarr/core";
import {calendarDays, type CalendarDay, monthRange, weekStart, weekTitle} from "./calendar";

/** The calendar's views, as the web names them ("forecast" shows as Upcoming). */
export type CalendarViewKind = "month" | "week" | "forecast" | "day";

/** The views in the web's order, with their names and icons. */
export const CALENDAR_VIEWS: { key: CalendarViewKind; label: string; icon: string }[] = [
    {key: "month", label: "Month", icon: "mdi:calendar-month"},
    {key: "week", label: "Week", icon: "mdi:calendar-week"},
    {key: "forecast", label: "Upcoming", icon: "mdi:calendar-arrow-right"},
    {key: "day", label: "Day", icon: "mdi:calendar-today"},
];

const isView = (v: unknown): v is CalendarViewKind => CALENDAR_VIEWS.some(x => x.key === v);

const at = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** The Upcoming view's days: the one before `anchor`, `anchor`, and the five after it (the web's forecastDays). */
export function calendarForecastDays(anchor: Date): Date[] {
    return Array.from({length: 7}, (_, i) => at(anchor, i - 1));
}

/** The days a Week, Upcoming or Day view shows, at midnight; none for a month (an agenda of only the days with something on). */
export function calendarViewDays(view: CalendarViewKind, date: Date): Date[] {
    switch (view) {
        case "week": {
            const start = weekStart(date);
            return Array.from({length: 7}, (_, i) => at(start, i));
        }
        case "forecast":
            return calendarForecastDays(date);
        case "day":
            return [at(date, 0)];
        case "month":
            return [];
    }
}

/**
 * The range a view fetches, as full local days in ISO timestamps (Sonarr and
 * Radarr read a bare date as midnight UTC, which drops the last day), with a
 * day more on each side for Week, Upcoming and Day. A movie's release is a
 * date (midnight UTC) that the calendar puts on that date: west of UTC that
 * instant falls on the evening before, outside a range of local days, so a
 * Day view would leave out a movie the Week view shows on it. The columns
 * keep only the view's own days, so `days` (the view's own first and last
 * local day) is what a movie's date is chosen from (useCalendarEvents'
 * third argument): a release on a padding day must not win over one in view.
 */
export function calendarViewRange(view: CalendarViewKind, date: Date): { start: string; end: string; days?: { from: string; to: string } } {
    if (view === "month") return monthRange(date);
    const days = calendarViewDays(view, date);
    const first = days[0];
    const last = days[days.length - 1];
    return {
        start: new Date(first.getFullYear(), first.getMonth(), first.getDate() - 1).toISOString(),
        end: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1, 23, 59, 59, 999).toISOString(),
        days: {from: localDay(first), to: localDay(last)},
    };
}

/** The day `date` moves to with Previous (-1) or Next (1): a month, a week (Week and Upcoming) or a day. */
export function calendarViewStep(view: CalendarViewKind, date: Date, dir: 1 | -1): Date {
    switch (view) {
        case "month": {
            // Keep the day of the month where the new month has it (January 31 → February 28)
            const last = new Date(date.getFullYear(), date.getMonth() + dir + 1, 0).getDate();
            return new Date(date.getFullYear(), date.getMonth() + dir, Math.min(date.getDate(), last));
        }
        case "week":
        case "forecast":
            return at(date, 7 * dir);
        case "day":
            return at(date, dir);
    }
}

/** Whether the view already shows today, so Today has nothing to do. */
export function calendarViewShowsToday(view: CalendarViewKind, date: Date, now = new Date()): boolean {
    switch (view) {
        case "month":
            return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
        case "week":
            return localDay(weekStart(date)) === localDay(weekStart(now));
        case "forecast":
        case "day":
            return localDay(date) === localDay(now);
    }
}

/** "Dec 17 – 23, 2026", "Dec 27 – Jan 2, 2027", "Dec 27, 2026 – Jan 2, 2027". */
function shortRange(a: Date, b: Date): string {
    const md = {month: "short", day: "numeric"} as const;
    if (a.getFullYear() !== b.getFullYear()) {
        return `${a.toLocaleDateString(undefined, {...md, year: "numeric"})} – ${b.toLocaleDateString(undefined, {...md, year: "numeric"})}`;
    }
    const to = a.getMonth() === b.getMonth() ? `${b.getDate()}, ${b.getFullYear()}` : b.toLocaleDateString(undefined, {...md, year: "numeric"});
    return `${a.toLocaleDateString(undefined, md)} – ${to}`;
}

/** The view's heading: "December 2026", "December 13 – 19, 2026", "Upcoming · Dec 17 – 23, 2026", "Friday, December 18, 2026". */
export function calendarViewTitle(view: CalendarViewKind, date: Date): string {
    switch (view) {
        case "month":
            return date.toLocaleDateString(undefined, {month: "long", year: "numeric"});
        case "week":
            return weekTitle(date);
        case "forecast": {
            const days = calendarForecastDays(date);
            return `Upcoming · ${shortRange(days[0], days[days.length - 1])}`;
        }
        case "day":
            return date.toLocaleDateString(undefined, {weekday: "long", month: "long", day: "numeric", year: "numeric"});
    }
}

/** "Yesterday", "Today" or "Tomorrow" for those days, else nothing (the Upcoming view puts it in place of the weekday). */
export function relativeDayLabel(day: Date, now = new Date()): string | undefined {
    const diff = Math.round((at(day, 0).getTime() - at(now, 0).getTime()) / 86_400_000);
    return diff === -1 ? "Yesterday" : diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : undefined;
}

/** "2 releases", "1 release". */
export const releaseCount = (n: number) => `${n} ${n === 1 ? "release" : "releases"}`;

/** Events by their local day, leaving out the statuses the legend hides. */
export function calendarEventsByDay(events: CalendarEvent[], hidden: Set<CalendarEventStatus>): Map<string, CalendarEvent[]> {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of events) {
        if (hidden.has(e.status)) continue;
        const list = map.get(e.date);
        if (list) list.push(e);
        else map.set(e.date, [e]);
    }
    return map;
}

/** An episode's code and title from its subtitle ("S02E04 - Title"), as the web's event cards split it. */
export function eventEpisode(event: CalendarEvent): { code?: string; title?: string } {
    if (event.type !== "tv" || !event.subtitle) return {};
    const [code, ...rest] = event.subtitle.split(" - ");
    return {code, title: rest.join(" - ") || undefined};
}

// The kept view and hidden statuses, read once from the device's storage.

interface CalendarPrefs {
    view: CalendarViewKind;
    hidden: CalendarEventStatus[];
}

const KEY = "playarr.calendar";
const STATUSES: CalendarEventStatus[] = ["downloaded", "downloaded_unmonitored", "missing_monitored", "missing_unmonitored", "unaired", "unreleased"];
const DEFAULT_PREFS: CalendarPrefs = {view: "month", hidden: []};

let prefs = DEFAULT_PREFS;
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

function parse(text: string | null): CalendarPrefs {
    try {
        const raw = text ? JSON.parse(text) as Partial<CalendarPrefs> : {};
        return {
            view: isView(raw.view) ? raw.view : DEFAULT_PREFS.view,
            hidden: Array.isArray(raw.hidden) ? raw.hidden.filter((s): s is CalendarEventStatus => STATUSES.includes(s)) : [],
        };
    } catch {
        return DEFAULT_PREFS;
    }
}

function load() {
    loading ??= SecureStore.getItemAsync(KEY).then(text => {
        prefs = parse(text);
    }).catch(() => {}).finally(() => {
        loaded = true;
        emit();
    });
    return loading;
}

function save(next: CalendarPrefs) {
    prefs = next;
    emit();
    SecureStore.setItemAsync(KEY, JSON.stringify(next)).catch(() => {});
}

const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
};

/**
 * The calendar's view and the day in it, with moving between them and the
 * legend, kept like the web's. Fetches nothing, so a sample calendar can use
 * it too. `ready` is false for the moment the kept view is being read; draw
 * nothing until then, or the calendar would fetch the month first.
 */
export function useCalendarViews() {
    useEffect(() => {
        void load();
    }, []);
    const ready = useSyncExternalStore(subscribe, () => loaded);
    const kept = useSyncExternalStore(subscribe, () => prefs);
    const [date, setDate] = useState(() => new Date());
    const {view} = kept;
    const hidden = useMemo(() => new Set(kept.hidden), [kept.hidden]);
    const {start, end, days: pick} = useMemo(() => calendarViewRange(view, date), [view, date]);
    const today = localDay(new Date());
    return {
        ready, view, date, start, end, hidden, today,
        /** The view's own days, to choose a movie's date from: pass as useCalendarEvents' third argument. */
        pick,
        title: calendarViewTitle(view, date),
        /** The view shows today already. */
        current: calendarViewShowsToday(view, date),
        /** The days a Week, Upcoming or Day view draws (none for Month). */
        days: useMemo(() => calendarViewDays(view, date), [view, date]),
        setView: (v: CalendarViewKind) => save({...prefs, view: v}),
        /** Previous (-1) or Next (1) by the view's step. */
        step: (dir: 1 | -1) => setDate(d => calendarViewStep(view, d, dir)),
        /** Back to today. */
        reset: () => setDate(new Date()),
        /** Open one day in the Day view (a Week or Upcoming column's heading). */
        openDay: (day: Date) => {
            setDate(day);
            save({...prefs, view: "day"});
        },
        /** Show or hide a legend entry's statuses. */
        toggle: (statuses: CalendarEventStatus[]) => {
            const next = new Set(prefs.hidden);
            const off = statuses.every(s => next.has(s));
            statuses.forEach(s => off ? next.delete(s) : next.add(s));
            save({...prefs, hidden: [...next]});
        },
        /** Show every status again. */
        showAll: () => save({...prefs, hidden: []}),
        /** Whether a legend entry is hidden. */
        isHidden: (statuses: CalendarEventStatus[]) => statuses.every(s => hidden.has(s)),
    };
}

export type CalendarViews = ReturnType<typeof useCalendarViews>;

/** What a view draws from its events: the Month's agenda of days, or the days of a Week, Upcoming or Day view with their events. */
export function calendarViewContent(events: CalendarEvent[], v: Pick<CalendarViews, "view" | "date" | "days" | "hidden" | "today">): {
    /** Month: only the days with something on (this month's from today on). */
    agenda: CalendarDay[];
    /** Week, Upcoming, Day: every day, with or without events. */
    columns: { date: Date; day: string; events: CalendarEvent[] }[];
    /** How many events show (not hidden). */
    count: number;
} {
    if (v.view === "month") {
        const now = new Date();
        const thisMonth = v.date.getFullYear() === now.getFullYear() && v.date.getMonth() === now.getMonth();
        const agenda = calendarDays(events, {span: "month", date: v.date, hidden: v.hidden, thisMonth, today: v.today});
        return {agenda, columns: [], count: agenda.reduce((n, d) => n + d.data.length, 0)};
    }
    const byDay = calendarEventsByDay(events, v.hidden);
    const columns = v.days.map(date => {
        const day = localDay(date);
        return {date, day, events: byDay.get(day) ?? []};
    });
    return {agenda: [], columns, count: columns.reduce((n, c) => n + c.events.length, 0)};
}
