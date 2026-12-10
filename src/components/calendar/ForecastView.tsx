import {addDays, differenceInCalendarDays, eachDayOfInterval, subDays} from "date-fns";
import type {CalendarEvent} from "../../lib/types.ts";
import DayColumns from "./DayColumns.tsx";

/** The upcoming window: the day before the anchor plus the next six days. */
export function forecastDays(anchor: Date): Date[]
{
    return eachDayOfInterval({start: subDays(anchor, 1), end: addDays(anchor, 5)});
}

function relativeLabel(day: Date): string | undefined
{
    switch (differenceInCalendarDays(day, new Date()))
    {
        case -1:
            return "Yesterday";
        case 0:
            return "Today";
        case 1:
            return "Tomorrow";
        default:
            return undefined;
    }
}

interface ForecastViewProps
{
    currentDate: Date;
    eventsByDate: Map<string, CalendarEvent[]>;
    onOpenDay: (date: Date) => void;
}

export default function ForecastView({currentDate, eventsByDate, onOpenDay}: ForecastViewProps)
{
    return (
        <DayColumns
            days={forecastDays(currentDate)}
            eventsByDate={eventsByDate}
            onOpenDay={onOpenDay}
            labelFor={relativeLabel}
        />
    );
}
