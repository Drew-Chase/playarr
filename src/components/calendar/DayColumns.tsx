import {format, isBefore, isToday, startOfDay} from "date-fns";
import {Icon} from "@iconify-icon/react";
import type {CalendarEvent} from "../../lib/types.ts";
import CalendarEventBar from "./CalendarEventBar.tsx";

interface DayColumnsProps
{
    days: Date[];
    eventsByDate: Map<string, CalendarEvent[]>;
    onOpenDay: (date: Date) => void;
    /** Optional relative label ("Yesterday", "Tomorrow") shown instead of the weekday */
    labelFor?: (day: Date) => string | undefined;
}

/**
 * Seven day columns (week + upcoming views). Each column fills the available
 * height and scrolls on its own, so busy days never stretch the page. On
 * narrow screens the columns stack into an agenda list.
 */
export default function DayColumns({days, eventsByDate, onOpenDay, labelFor}: DayColumnsProps)
{
    const todayStart = startOfDay(new Date());

    return (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-2 md:gap-3 flex-1 min-h-0 md:min-h-[520px]">
            {days.map(day =>
            {
                const dateStr = format(day, "yyyy-MM-dd");
                const events = eventsByDate.get(dateStr) ?? [];
                const today = isToday(day);
                const past = isBefore(day, todayStart);
                const relative = labelFor?.(day);

                return (
                    <section
                        key={dateStr}
                        className={`flex flex-col min-h-0 rounded-2xl overflow-hidden ring-1 transition-colors ${
                            today
                                ? "bg-primary/[0.07] ring-2 ring-primary/70 shadow-glow"
                                : past
                                    ? "bg-content1/60 ring-white/5"
                                    : "bg-content1 ring-white/[0.06]"
                        }`}
                    >
                        <button
                            type="button"
                            onClick={() => onOpenDay(day)}
                            className="flex md:flex-col items-center md:items-center gap-3 md:gap-1 px-3 py-3 border-b border-white/5 hover:bg-white/[0.03] transition-colors text-left md:text-center"
                        >
                            <span className={`text-[11px] font-bold uppercase tracking-wider ${today ? "text-primary" : "text-default-500"}`}>
                                {relative ?? format(day, "EEE")}
                            </span>
                            <span
                                className={`text-lg font-extrabold w-10 h-10 rounded-full inline-flex items-center justify-center ${
                                    today ? "bg-primary text-black" : past ? "text-default-400" : "text-foreground"
                                }`}
                            >
                                {format(day, "d")}
                            </span>
                            <span className="md:hidden text-sm text-default-500">{format(day, "MMMM")}</span>
                            <span className="ml-auto md:ml-0 text-[11px] font-semibold text-default-400">
                                {events.length > 0 ? `${events.length} ${events.length === 1 ? "release" : "releases"}` : " "}
                            </span>
                        </button>
                        <div className={`flex-1 min-h-0 overflow-y-auto scrollbar-hide p-2 flex flex-col gap-2 ${past && !today ? "opacity-75" : ""}`}>
                            {events.length === 0 ? (
                                <div className="hidden md:flex flex-1 flex-col items-center justify-center gap-1 text-default-300 py-6">
                                    <Icon icon="mdi:calendar-blank-outline" width="20"/>
                                    <span className="text-[11px] font-medium">Nothing scheduled</span>
                                </div>
                            ) : events.map(event => (
                                <CalendarEventBar key={event.id} event={event} variant="card"/>
                            ))}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}
