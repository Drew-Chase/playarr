import {format} from "date-fns";
import {Icon} from "@iconify-icon/react";
import type {CalendarEvent} from "../../lib/types.ts";
import CalendarEventBar from "./CalendarEventBar.tsx";

interface DayViewProps
{
    currentDate: Date;
    eventsByDate: Map<string, CalendarEvent[]>;
}

export default function DayView({currentDate, eventsByDate}: DayViewProps)
{
    const dayEvents = eventsByDate.get(format(currentDate, "yyyy-MM-dd")) ?? [];

    if (dayEvents.length === 0)
    {
        return (
            <div className="flex flex-col items-center text-center py-20 gap-3 rounded-2xl bg-content1 ring-1 ring-white/5">
                <div className="w-14 h-14 rounded-2xl bg-content2 flex items-center justify-center">
                    <Icon icon="mdi:calendar-blank-outline" width="28" className="text-default-400"/>
                </div>
                <p className="font-semibold">Nothing scheduled</p>
                <p className="text-sm text-default-500">No releases on {format(currentDate, "MMMM d")}.</p>
            </div>
        );
    }

    return (
        <div className="grid gap-3 lg:grid-cols-2">
            {dayEvents.map(event => <CalendarEventBar key={event.id} event={event} variant="expanded"/>)}
        </div>
    );
}
