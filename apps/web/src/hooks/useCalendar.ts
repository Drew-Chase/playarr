import {useMutation, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {CALENDAR_FEED_KEY, type CalendarFeed, calendarFeedApi} from "@playarr/core";

// The calendar's queries live in @playarr/core; these keep the web's imports working.
export {useCalendarEvents, useCalendarFeed, useRadarrCalendar, useSonarrCalendar, type CalendarFeed} from "@playarr/core";

export function useCalendarFeedActions() {
    const qc = useQueryClient();
    const done = (data: CalendarFeed | null) => qc.setQueryData(CALENDAR_FEED_KEY, data);
    const fail = (e: Error) => toast.error(e.message);
    return {
        create: useMutation({mutationFn: calendarFeedApi.create, onSuccess: done, onError: fail}),
        remove: useMutation({
            mutationFn: calendarFeedApi.remove,
            onSuccess: () => { done(null); toast.success("Calendar link turned off"); },
            onError: fail,
        }),
    };
}
