import {Button, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format, startOfWeek, endOfWeek, isSameDay, isSameMonth, isSameWeek} from "date-fns";
import {forecastDays} from "./ForecastView.tsx";

export type CalendarView = "month" | "week" | "forecast" | "day";

interface CalendarToolbarProps
{
    view: CalendarView;
    onViewChange: (view: CalendarView) => void;
    currentDate: Date;
    onBack: () => void;
    onForward: () => void;
    onToday: () => void;
    eventCount: number;
    /** Opens the calendar feed link; left out for the guest account. */
    onSubscribe?: () => void;
}

function rangeLabel(a: Date, b: Date): string
{
    if (a.getFullYear() !== b.getFullYear()) return `${format(a, "MMM d, yyyy")} – ${format(b, "MMM d, yyyy")}`;
    if (a.getMonth() !== b.getMonth()) return `${format(a, "MMM d")} – ${format(b, "MMM d, yyyy")}`;
    return `${format(a, "MMM d")} – ${format(b, "d, yyyy")}`;
}

function getTitle(view: CalendarView, currentDate: Date): { title: string; subtitle?: string }
{
    switch (view)
    {
        case "month":
            return {title: format(currentDate, "MMMM"), subtitle: format(currentDate, "yyyy")};
        case "week":
            return {
                title: "Week",
                subtitle: rangeLabel(startOfWeek(currentDate, {weekStartsOn: 0}), endOfWeek(currentDate, {weekStartsOn: 0})),
            };
        case "day":
            return {title: format(currentDate, "EEEE"), subtitle: format(currentDate, "MMMM d, yyyy")};
        case "forecast": {
            const days = forecastDays(currentDate);
            return {title: "Upcoming", subtitle: rangeLabel(days[0], days[days.length - 1])};
        }
    }
}

/** Whether the current range already contains today, so "Today" can show as inactive. */
function showsToday(view: CalendarView, d: Date): boolean
{
    const now = new Date();
    switch (view)
    {
        case "month":
            return isSameMonth(d, now);
        case "week":
            return isSameWeek(d, now, {weekStartsOn: 0});
        case "day":
        case "forecast":
            return isSameDay(d, now);
    }
}

export default function CalendarToolbar({view, onViewChange, currentDate, onBack, onForward, onToday, eventCount, onSubscribe}: CalendarToolbarProps)
{
    const {title, subtitle} = getTitle(view, currentDate);
    const atToday = showsToday(view, currentDate);

    return (
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-5">
            <div className="flex items-end gap-4">
                <div>
                    <h1 className="text-3xl md:text-4xl font-extrabold leading-none">
                        {title}
                        {subtitle && <span className="text-default-400 font-semibold text-xl md:text-2xl ml-3">{subtitle}</span>}
                    </h1>
                    <p className="text-sm text-default-500 mt-2">
                        {eventCount} {eventCount === 1 ? "release" : "releases"} · Today is {format(new Date(), "EEEE, MMM d")}
                    </p>
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 rounded-full bg-content2/80 ring-1 ring-white/5">
                    <Button isIconOnly radius="full" variant="light" size="sm" onPress={onBack} aria-label="Previous">
                        <Icon icon="mdi:chevron-left" width="20"/>
                    </Button>
                    <Button
                        radius="full"
                        size="sm"
                        variant={atToday ? "light" : "solid"}
                        color={atToday ? "default" : "primary"}
                        onPress={onToday}
                        className="font-semibold px-4"
                    >
                        Today
                    </Button>
                    <Button isIconOnly radius="full" variant="light" size="sm" onPress={onForward} aria-label="Next">
                        <Icon icon="mdi:chevron-right" width="20"/>
                    </Button>
                </div>

                <Tabs
                    aria-label="Calendar view"
                    radius="full"
                    size="sm"
                    color="primary"
                    selectedKey={view}
                    onSelectionChange={(k) => onViewChange(k as CalendarView)}
                    classNames={{
                        tabList: "bg-content2/80 ring-1 ring-white/5 p-1",
                        cursor: "shadow-glow",
                        tab: "px-4 h-8",
                        tabContent: "font-semibold text-default-600",
                    }}
                >
                    <Tab key="month" title="Month"/>
                    <Tab key="week" title="Week"/>
                    <Tab key="forecast" title="Upcoming"/>
                    <Tab key="day" title="Day"/>
                </Tabs>
                {onSubscribe && (
                    <Button radius="full" size="sm" variant="flat" className="h-10 bg-content2/80 ring-1 ring-white/5 font-semibold"
                            onPress={onSubscribe} startContent={<Icon icon="mdi:calendar-sync-outline" width="18"/>}>
                        Subscribe
                    </Button>
                )}
            </div>
        </div>
    );
}
