import {useEffect, useRef, useState} from "react";
import {format, isBefore, isToday, startOfDay} from "date-fns";
import type {CalendarEvent} from "../../lib/types.ts";
import CalendarEventBar from "./CalendarEventBar.tsx";

interface CalendarDayCellProps
{
    date: Date;
    events: CalendarEvent[];
    isCurrentMonth?: boolean;
    onOpenDay?: (date: Date) => void;
}

/** One month-grid cell. Shows as many event pills as fit, then a "+N more" link to the day. */
export default function CalendarDayCell({date, events, isCurrentMonth = true, onOpenDay}: CalendarDayCellProps)
{
    const today = isToday(date);
    const past = isBefore(date, startOfDay(new Date()));
    const listRef = useRef<HTMLDivElement>(null);
    const [hiddenCount, setHiddenCount] = useState(0);

    useEffect(() =>
    {
        const el = listRef.current;
        if (!el)
        {
            setHiddenCount(0);
            return;
        }
        const check = () =>
        {
            const children = Array.from(el.children) as HTMLElement[];
            let count = 0;
            for (const child of children)
            {
                if (child.offsetTop + child.offsetHeight > el.clientHeight + 1) count++;
            }
            setHiddenCount(count);
        };
        check();
        const observer = new ResizeObserver(check);
        observer.observe(el);
        return () => observer.disconnect();
    }, [events]);

    return (
        <div
            className={`relative flex flex-col min-h-[96px] md:min-h-[120px] p-1.5 md:p-2 overflow-hidden transition-colors ${
                today
                    ? "bg-primary/[0.07] ring-2 ring-inset ring-primary/70 z-[1]"
                    : isCurrentMonth
                        ? past ? "bg-content1/60" : "bg-content1"
                        : "bg-background"
            }`}
        >
            <div className="flex items-center justify-between mb-1.5">
                <button
                    type="button"
                    onClick={() => onOpenDay?.(date)}
                    className={`text-xs md:text-sm font-bold w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors ${
                        today
                            ? "bg-primary text-black shadow-glow"
                            : isCurrentMonth
                                ? past ? "text-default-400 hover:bg-white/10" : "text-foreground hover:bg-white/10"
                                : "text-default-300 hover:bg-white/5"
                    }`}
                    aria-label={format(date, "EEEE, MMMM d")}
                >
                    {format(date, "d")}
                </button>
                {today && <span className="hidden md:inline text-[10px] font-extrabold uppercase tracking-wider text-primary pr-1">Today</span>}
            </div>

            <div className={`relative flex-1 min-h-0 ${past && !today ? "opacity-75" : ""}`}>
                <div ref={listRef} className="absolute inset-0 flex flex-col gap-1 overflow-hidden">
                    {events.map(event => <CalendarEventBar key={event.id} event={event}/>)}
                </div>
            </div>
            {hiddenCount > 0 && (
                <button
                    type="button"
                    onClick={() => onOpenDay?.(date)}
                    className="mt-1 self-start text-[11px] font-semibold text-default-500 hover:text-primary px-1"
                >
                    +{hiddenCount} more
                </button>
            )}
        </div>
    );
}
