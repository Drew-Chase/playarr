import {startOfWeek, endOfWeek, eachDayOfInterval} from "date-fns";
import type {CalendarEvent} from "../../lib/types.ts";
import DayColumns from "./DayColumns.tsx";

interface WeekViewProps
{
    currentDate: Date;
    eventsByDate: Map<string, CalendarEvent[]>;
    onOpenDay: (date: Date) => void;
}

export default function WeekView({currentDate, eventsByDate, onOpenDay}: WeekViewProps)
{
    const days = eachDayOfInterval({
        start: startOfWeek(currentDate, {weekStartsOn: 0}),
        end: endOfWeek(currentDate, {weekStartsOn: 0}),
    });
    return <DayColumns days={days} eventsByDate={eventsByDate} onOpenDay={onOpenDay}/>;
}
