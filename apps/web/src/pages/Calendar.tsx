import {useEffect, useMemo, useState} from "react";
import {Spinner} from "@heroui/react";
import {
    startOfMonth,
    endOfMonth,
    startOfWeek,
    endOfWeek,
    startOfDay,
    endOfDay,
    addMonths,
    subMonths,
    addWeeks,
    subWeeks,
    addDays,
    subDays,
} from "date-fns";
import {useCalendarEvents} from "../hooks/useCalendar.ts";
import CalendarToolbar, {type CalendarView} from "../components/calendar/CalendarToolbar.tsx";
import SubscribeModal from "../components/calendar/SubscribeModal.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";
import MonthView from "../components/calendar/MonthView.tsx";
import WeekView from "../components/calendar/WeekView.tsx";
import ForecastView, {forecastDays} from "../components/calendar/ForecastView.tsx";
import DayView from "../components/calendar/DayView.tsx";
import {STATUS_LEGEND} from "../components/calendar/CalendarEventBar.tsx";
import type {CalendarEvent, CalendarEventStatus} from "../lib/types.ts";

const VIEW_KEY = "playarr.calendar.view";
const HIDDEN_KEY = "playarr.calendar.hiddenStatuses";
const VIEWS: CalendarView[] = ["month", "week", "forecast", "day"];

function readStored<T>(key: string, fallback: T): T
{
    try
    {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) as T : fallback;
    } catch
    {
        return fallback;
    }
}

/**
 * The visible range as full local-day ISO timestamps. Sonarr/Radarr treat a bare
 * "yyyy-MM-dd" end as midnight UTC, which silently dropped the last day of the
 * week/forecast — sending endOfDay() keeps that day in range.
 */
function computeDateRange(view: CalendarView, currentDate: Date): { start: string; end: string }
{
    let start: Date;
    let end: Date;
    switch (view)
    {
        case "month":
            start = startOfWeek(startOfMonth(currentDate), {weekStartsOn: 0});
            end = endOfWeek(endOfMonth(currentDate), {weekStartsOn: 0});
            break;
        case "week":
            start = startOfWeek(currentDate, {weekStartsOn: 0});
            end = endOfWeek(currentDate, {weekStartsOn: 0});
            break;
        case "day":
            start = currentDate;
            end = currentDate;
            break;
        case "forecast": {
            const days = forecastDays(currentDate);
            start = days[0];
            end = days[days.length - 1];
            break;
        }
    }
    return {start: startOfDay(start).toISOString(), end: endOfDay(end).toISOString()};
}

export default function Calendar()
{
    const {isGuest} = useAuth();
    const [subscribing, setSubscribing] = useState(false);
    const [view, setView] = useState<CalendarView>(() =>
    {
        const v = readStored<string>(VIEW_KEY, "month");
        return (VIEWS as string[]).includes(v) ? v as CalendarView : "month";
    });
    const [currentDate, setCurrentDate] = useState(() => new Date());
    const [hidden, setHidden] = useState<Set<CalendarEventStatus>>(
        () => new Set(readStored<CalendarEventStatus[]>(HIDDEN_KEY, [])),
    );

    useEffect(() =>
    {
        try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch { /* storage unavailable */ }
    }, [view]);
    useEffect(() =>
    {
        try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])); } catch { /* storage unavailable */ }
    }, [hidden]);

    const {start, end} = useMemo(
        () => computeDateRange(view, currentDate),
        [view, currentDate],
    );

    const {events, isLoading} = useCalendarEvents(start, end);

    const eventsByDate = useMemo(() =>
    {
        const map = new Map<string, CalendarEvent[]>();
        for (const event of events)
        {
            if (hidden.has(event.status)) continue;
            const existing = map.get(event.date) ?? [];
            existing.push(event);
            map.set(event.date, existing);
        }
        return map;
    }, [events, hidden]);

    const step = (dir: 1 | -1) =>
    {
        setCurrentDate(prev =>
        {
            switch (view)
            {
                case "month":
                    return dir > 0 ? addMonths(prev, 1) : subMonths(prev, 1);
                case "week":
                case "forecast":
                    return dir > 0 ? addWeeks(prev, 1) : subWeeks(prev, 1);
                case "day":
                    return dir > 0 ? addDays(prev, 1) : subDays(prev, 1);
            }
        });
    };

    const toggleStatus = (statuses: CalendarEventStatus[]) =>
    {
        setHidden(prev =>
        {
            const next = new Set(prev);
            const allHidden = statuses.every(s => next.has(s));
            for (const s of statuses)
            {
                if (allHidden) next.delete(s);
                else next.add(s);
            }
            return next;
        });
    };

    const openDay = (date: Date) =>
    {
        setCurrentDate(date);
        setView("day");
    };

    return (
        <div className="px-4 md:px-12 lg:px-16 pt-6 pb-8 flex flex-col" style={{minHeight: "calc(100vh - 4rem)"}}>
            <CalendarToolbar
                view={view}
                onViewChange={setView}
                currentDate={currentDate}
                onBack={() => step(-1)}
                onForward={() => step(1)}
                onToday={() => setCurrentDate(new Date())}
                eventCount={events.filter(e => !hidden.has(e.status)).length}
                onSubscribe={isGuest ? undefined : () => setSubscribing(true)}
            />
            {subscribing && <SubscribeModal onClose={() => setSubscribing(false)}/>}

            {/* Status legend doubles as a filter */}
            <div className="flex flex-wrap items-center gap-2 mb-4">
                {STATUS_LEGEND.map(({label, statuses, dot}) =>
                {
                    const off = statuses.every(s => hidden.has(s));
                    return (
                        <button
                            key={label}
                            type="button"
                            onClick={() => toggleStatus(statuses)}
                            aria-pressed={!off}
                            className={`inline-flex items-center gap-2 h-8 px-3 rounded-full text-xs font-semibold ring-1 transition ${
                                off
                                    ? "ring-white/5 text-default-400 bg-transparent line-through decoration-default-400/60"
                                    : "ring-white/10 bg-content2 text-default-700 hover:bg-content3"
                            }`}
                        >
                            <span className={`w-2 h-2 rounded-full ${dot} ${off ? "opacity-40" : ""}`}/>
                            {label}
                        </button>
                    );
                })}
                {hidden.size > 0 && (
                    <button
                        type="button"
                        onClick={() => setHidden(new Set())}
                        className="h-8 px-3 rounded-full text-xs font-semibold text-primary hover:bg-primary/10 transition"
                    >
                        Show all
                    </button>
                )}
            </div>

            {isLoading ? (
                <div className="flex justify-center items-center py-12 flex-1">
                    <Spinner size="lg"/>
                </div>
            ) : (
                <div className="flex flex-col flex-1 min-h-0">
                    {view === "month" && <MonthView currentDate={currentDate} eventsByDate={eventsByDate} onOpenDay={openDay}/>}
                    {view === "week" && <WeekView currentDate={currentDate} eventsByDate={eventsByDate} onOpenDay={openDay}/>}
                    {view === "forecast" && <ForecastView currentDate={currentDate} eventsByDate={eventsByDate} onOpenDay={openDay}/>}
                    {view === "day" && <DayView currentDate={currentDate} eventsByDate={eventsByDate}/>}
                </div>
            )}
        </div>
    );
}
