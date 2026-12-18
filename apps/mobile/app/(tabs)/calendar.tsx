// What Sonarr and Radarr expect, like the web's calendar: a month at a time as
// an agenda of days, the web's status legend to hide what you don't want to
// see, and the calendar link to subscribe to from another calendar app. An
// event opens its title (its Plex page once it's there).
import {useMemo, useState} from "react";
import {ActivityIndicator, Image, Pressable, SectionList, Share, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {CALENDAR_FEED_KEY, type CalendarEvent, type CalendarEventStatus, calendarFeedApi, localDay, useCalendarEvents, useCalendarFeed} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Sheet, toast} from "@playarr/ui-native";
import {Empty} from "../../src/Page";
import {SwipeBetween} from "../../src/item/SwipeBetween";
import {useSession, useUser} from "@playarr/app-native";

/** The web's legend (CalendarEventBar): each entry shows or hides some statuses. */
const LEGEND: { label: string; statuses: CalendarEventStatus[]; color: string }[] = [
    {label: "Downloaded", statuses: ["downloaded", "downloaded_unmonitored"], color: "#34d399"},
    {label: "Upcoming", statuses: ["unaired"], color: "#38bdf8"},
    {label: "Missing", statuses: ["missing_monitored"], color: "#fb7185"},
    {label: "Unmonitored", statuses: ["missing_unmonitored"], color: "#fbbf24"},
    {label: "Unreleased", statuses: ["unreleased"], color: colors.default[500]},
];
const COLOR = Object.fromEntries(LEGEND.flatMap(l => l.statuses.map(s => [s, l.color]))) as Record<CalendarEventStatus, string>;
const LABEL: Record<CalendarEventStatus, string> = {
    downloaded: "Downloaded", downloaded_unmonitored: "Downloaded", missing_monitored: "Missing",
    missing_unmonitored: "Unmonitored", unaired: "Upcoming", unreleased: "Unreleased",
};

function monthRange(month: Date) {
    const start = new Date(month.getFullYear(), month.getMonth(), 1);
    const end = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59, 999);
    return {start: start.toISOString(), end: end.toISOString()};
}

function dayTitle(day: string, today: string): string {
    const [y, m, d] = day.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    const name = date.toLocaleDateString(undefined, {weekday: "long", month: "long", day: "numeric"});
    if (day === today) return `Today · ${name}`;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return day === localDay(tomorrow) ? `Tomorrow · ${name}` : name;
}

function EventRow({event}: { event: CalendarEvent }) {
    const router = useRouter();
    const tmdb = event.type === "movie" ? event.radarrMovie?.tmdbId : event.sonarrEpisode?.series?.tmdbId;
    return (
        <Pressable disabled={!tmdb} accessibilityRole="button"
                   onPress={() => tmdb && router.push({pathname: "/tmdb/[type]/[id]", params: {type: event.type, id: String(tmdb)}})}
                   className="flex-row items-center gap-3 px-4 py-2 active:bg-content1">
            <View className="w-1 self-stretch rounded-full" style={{backgroundColor: COLOR[event.status]}}/>
            <View className="w-11 aspect-[2/3] rounded-small overflow-hidden bg-content2 items-center justify-center">
                {event.posterUrl ? <Image source={{uri: event.posterUrl}} className="w-full h-full"/>
                    : <Icon icon={event.type === "movie" ? "mdi:movie-open" : "mdi:television"} size={20} color={colors.default[400]}/>}
            </View>
            <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{event.title}</Text>
                {event.subtitle ? <Text className="text-default-500 text-xs" numberOfLines={1}>{event.subtitle}</Text> : null}
                <Text className="text-xs" style={{color: COLOR[event.status]}}>
                    {[event.time, LABEL[event.status], event.isSeriesPremiere ? "Series premiere" : event.isSeasonPremiere ? "Season premiere" : null]
                        .filter(Boolean).join(" · ")}
                </Text>
            </View>
        </Pressable>
    );
}

/** The calendar link: turn it on, share it, or turn it off. */
function SubscribeSheet({onClose}: { onClose: () => void }) {
    const qc = useQueryClient();
    const {state} = useSession();
    const base = state.status === "signed-in" ? state.server.url : "";
    const {data: feed, isLoading} = useCalendarFeed(true);
    const create = useMutation({mutationFn: calendarFeedApi.create, onSuccess: f => qc.setQueryData(CALENDAR_FEED_KEY, f), onError: (e: Error) => toast.error(e.message)});
    const remove = useMutation({
        mutationFn: calendarFeedApi.remove,
        onSuccess: () => {
            qc.setQueryData(CALENDAR_FEED_KEY, null);
            toast.success("Calendar link turned off");
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const link = feed ? `${base}${feed.path}` : null;
    return (
        <Sheet isOpen onClose={onClose} title="Subscribe"
               actions={link ? (
                   <>
                       <Button variant="flat" color="danger" isLoading={remove.isPending} onPress={() => remove.mutate()}>Turn off</Button>
                       <Button color="primary" icon="mdi:share-variant" onPress={() => void Share.share({message: link})}>Share link</Button>
                   </>
               ) : <Button color="primary" isLoading={create.isPending} onPress={() => create.mutate()}>Make a link</Button>}>
            <Text className="text-default-600 text-sm">
                Add this calendar to Google Calendar, Apple Calendar or Outlook with a private link. Anyone with the link can see it, so keep it to yourself.
            </Text>
            {isLoading ? <ActivityIndicator color={colors.primary.DEFAULT}/> : link ? (
                <Text selectable className="text-foreground text-xs bg-content2 rounded-medium p-3">{link}</Text>
            ) : null}
        </Sheet>
    );
}

export default function Calendar() {
    const user = useUser();
    const [month, setMonth] = useState(() => {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), 1);
    });
    const [hidden, setHidden] = useState<Set<CalendarEventStatus>>(new Set());
    const [subscribing, setSubscribing] = useState(false);
    const {start, end} = useMemo(() => monthRange(month), [month]);
    const {events, isLoading, isError, refetch} = useCalendarEvents(start, end);
    const today = localDay(new Date());
    const thisMonth = month.getFullYear() === new Date().getFullYear() && month.getMonth() === new Date().getMonth();

    const sections = useMemo(() => {
        const byDay = new Map<string, CalendarEvent[]>();
        for (const e of events) {
            if (hidden.has(e.status)) continue;
            // This month's agenda starts today; other months show every day
            if (thisMonth && e.date < today) continue;
            byDay.set(e.date, [...byDay.get(e.date) ?? [], e]);
        }
        return [...byDay.entries()].map(([day, data]) => ({day, data}));
    }, [events, hidden, thisMonth, today]);

    const shift = (by: number) => setMonth(m => new Date(m.getFullYear(), m.getMonth() + by, 1));
    const toggle = (statuses: CalendarEventStatus[]) => setHidden(h => {
        const next = new Set(h);
        const off = statuses.every(s => h.has(s));
        statuses.forEach(s => off ? next.delete(s) : next.add(s));
        return next;
    });

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                <Text className="text-foreground text-3xl font-bold">Calendar</Text>
                {user.isGuest ? null : <Button variant="light" pill icon="mdi:calendar-sync" accessibilityLabel="Subscribe" onPress={() => setSubscribing(true)}/>}
            </View>
            <View className="flex-row items-center justify-between px-2 pb-2">
                <Button variant="light" pill icon="mdi:chevron-left" accessibilityLabel="Previous month" onPress={() => shift(-1)}/>
                <Pressable onPress={() => {
                    const now = new Date();
                    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                }} accessibilityRole="button" accessibilityHint="Back to this month">
                    <Text className="text-foreground text-lg font-semibold">{month.toLocaleDateString(undefined, {month: "long", year: "numeric"})}</Text>
                </Pressable>
                <Button variant="light" pill icon="mdi:chevron-right" accessibilityLabel="Next month" onPress={() => shift(1)}/>
            </View>
            <View className="flex-row flex-wrap gap-2 px-4 pb-2">
                {LEGEND.map(l => {
                    const off = l.statuses.every(s => hidden.has(s));
                    return (
                        <Pressable key={l.label} onPress={() => toggle(l.statuses)} accessibilityRole="checkbox" accessibilityState={{checked: !off}}
                                   className="flex-row items-center gap-1.5 h-7 px-2.5 rounded-full bg-default-100" style={{opacity: off ? 0.4 : 1}}>
                            <View className="w-2 h-2 rounded-full" style={{backgroundColor: l.color}}/>
                            <Text className="text-foreground text-xs">{l.label}</Text>
                        </Pressable>
                    );
                })}
            </View>
            <SwipeBetween fill page={`${month.getFullYear()}-${month.getMonth()}`} onPrev={() => shift(-1)} onNext={() => shift(1)}>
            {isError ? <Empty title="Can't load the calendar" text="Sonarr or Radarr didn't answer."/> : (
                <SectionList
                    sections={sections}
                    keyExtractor={e => e.id}
                    stickySectionHeadersEnabled
                    contentContainerClassName="pb-10"
                    onRefresh={() => void refetch()}
                    refreshing={false}
                    renderSectionHeader={({section}) => (
                        <View className="bg-background px-4 pt-4 pb-1">
                            <Text className={section.day === today ? "text-primary text-sm font-semibold" : "text-foreground text-sm font-semibold"}>
                                {dayTitle(section.day, today)}
                            </Text>
                        </View>
                    )}
                    renderItem={({item}) => <EventRow event={item}/>}
                    ListEmptyComponent={isLoading ? <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>
                        : <Empty icon={<Icon icon="mdi:calendar-blank-outline" size={40} color={colors.default[400]}/>}
                                 title="Nothing this month" text={hidden.size ? "Some kinds are hidden." : undefined}/>}
                />
            )}
            </SwipeBetween>
            {subscribing ? <SubscribeSheet onClose={() => setSubscribing(false)}/> : null}
        </SafeAreaView>
    );
}
