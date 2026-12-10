import {
    startOfMonth,
    endOfMonth,
    startOfWeek,
    endOfWeek,
    eachDayOfInterval,
    format,
    isSameMonth,
    isToday,
} from "date-fns";
import type {CalendarEvent} from "../../lib/types.ts";
import CalendarDayCell from "./CalendarDayCell.tsx";

interface MonthViewProps
{
    currentDate: Date;
    eventsByDate: Map<string, CalendarEvent[]>;
    onOpenDay: (date: Date) => void;
}

const DAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function MonthView({currentDate, eventsByDate, onOpenDay}: MonthViewProps)
{
    const calendarStart = startOfWeek(startOfMonth(currentDate), {weekStartsOn: 0});
    const calendarEnd = endOfWeek(endOfMonth(currentDate), {weekStartsOn: 0});
    const days = eachDayOfInterval({start: calendarStart, end: calendarEnd});
    const weekCount = days.length / 7;
    const todayCol = isSameMonth(new Date(), currentDate) ? new Date().getDay() : -1;

    return (
        <div className="flex flex-col flex-1 rounded-2xl overflow-hidden ring-1 ring-white/[0.06] bg-white/[0.06] shadow-card">
            <div className="grid grid-cols-7 gap-px">
                {DAY_HEADERS.map((d, i) => (
                    <div
                        key={d}
                        className={`bg-content2 py-2.5 text-center text-[11px] font-bold uppercase tracking-wider ${
                            i === todayCol ? "text-primary" : "text-default-500"
                        }`}
                    >
                        {d}
                    </div>
                ))}
            </div>
            <div
                className="grid grid-cols-7 gap-px flex-1 mt-px"
                style={{gridTemplateRows: `repeat(${weekCount}, minmax(0, 1fr))`}}
            >
                {days.map(day =>
                {
                    const dateStr = format(day, "yyyy-MM-dd");
                    return (
                        <CalendarDayCell
                            key={dateStr}
                            date={day}
                            events={eventsByDate.get(dateStr) ?? []}
                            isCurrentMonth={isSameMonth(day, currentDate) || isToday(day)}
                            onOpenDay={onOpenDay}
                        />
                    );
                })}
            </div>
        </div>
    );
}
