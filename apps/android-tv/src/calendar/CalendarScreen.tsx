// What Sonarr and Radarr expect, in the web calendar's four views: Month (an
// agenda of the month's days, from today on in this one, each a row of
// episodes and movies), Week and Upcoming (seven day columns; Upcoming runs
// from yesterday to five days on), and Day (that day's releases as wide
// cards). The header's buttons take the place of the web's toolbar:
// Previous, Today and Next move by the view's step, the switcher changes
// the view (kept on the TV like the web keeps it), and Subscribe shows the
// private calendar link as a QR code. The status legend below hides or
// shows each kind, and is kept too. A day's heading in Week or Upcoming
// opens it in the Day view. An event opens its title: its Plex page once
// Plex has it, else its TMDB page.
//
// Signed out (sample mode) the same screen shows made-up events.
import {useMemo, useRef, useState} from "react";
import {Image, Text, View} from "react-native";
import {type CalendarEvent, useCalendarEvents, useRadarrCalendar, useSonarrCalendar} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Focusable, focusFill, Icon, toast} from "@playarr/ui-native";
import {
    CALENDAR_COLOR, CALENDAR_LEGEND, calendarViewContent, type CalendarViews, dayTitle, eventLine, eventTmdbId, releaseCount,
    useCalendarViews, useUser,
} from "@playarr/app-native";
import {Empty, Page, textStyle} from "../Page";
import {FocusRow} from "../tv";
import {Failed, Loading, Shelf, useTvNav} from "../ui";
import {DayColumns, DayList} from "./DayColumns";
import {ViewSwitch} from "./parts";
import {sampleEvents} from "./sample";
import {SubscribeDialog} from "./Subscribe";

/** An event card's width: a poster, and room for a show's name and an episode's title. */
const EVENT_WIDTH = 312;
const POSTER = 72;

/** An event in the Month agenda's rows. */
function EventCard({event, onPress, hasTVPreferredFocus}: { event: CalendarEvent; onPress: () => void; hasTVPreferredFocus?: boolean }) {
    const color = CALENDAR_COLOR[event.status];
    const line = eventLine(event);
    return (
        <Focusable onPress={onPress} hasTVPreferredFocus={hasTVPreferredFocus} rounded={radius.large} style={{width: EVENT_WIDTH}}
                   accessibilityRole="button" accessibilityLabel={[event.title, event.subtitle, line].filter(Boolean).join(", ")}>
            {({focused}) => (
                <View className="flex-row rounded-large overflow-hidden" style={{backgroundColor: focused ? colors.content3 : colors.content1}}>
                    <View style={{width: 4, backgroundColor: color}}/>
                    <View className="bg-content2 items-center justify-center" style={{width: POSTER, height: POSTER * 1.5}}>
                        {event.posterUrl ? <Image source={{uri: event.posterUrl}} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                            : <Icon icon={event.type === "movie" ? "mdi:movie-open" : "mdi:television"} size={28} color={colors.default[400]}/>}
                    </View>
                    <View className="flex-1 justify-center gap-0.5 px-3 py-2">
                        <Text className="font-semibold" style={[textStyle("body"), {color: focused ? colors.foreground : colors.default[700]}]} numberOfLines={1}>
                            {event.title}
                        </Text>
                        {event.subtitle ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={2}>{event.subtitle}</Text> : null}
                        <Text style={[textStyle("meta"), {color}]} numberOfLines={1}>{line}</Text>
                    </View>
                </View>
            )}
        </Focusable>
    );
}

/** A legend entry: OK hides or shows its statuses; a hidden one is dimmed with its dot hollow. */
function LegendChip({label, color, off, onPress}: { label: string; color: string; off: boolean; onPress: () => void }) {
    return (
        <Focusable onPress={onPress} rounded={radius.full} look="fill" accessibilityRole="checkbox" accessibilityState={{checked: !off}}
                   accessibilityLabel={`${label}: ${off ? "hidden" : "shown"}`}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="flex-row items-center gap-2 h-10 px-4 rounded-full"
                      style={{backgroundColor: focused ? "transparent" : colors.content1, opacity: off && !focused ? 0.5 : 1}}>
                    <View className="w-3 h-3 rounded-full" style={off ? {borderWidth: 2, borderColor: color} : {backgroundColor: color}}/>
                    <Text style={[textStyle("meta"), {color: focused ? focusFill.ink : off ? colors.default[500] : colors.foreground, textDecorationLine: off ? "line-through" : "none"}]}>
                        {label}
                    </Text>
                </View>
            )}
        </Focusable>
    );
}

const STEP_NAME = {month: "month", week: "week", forecast: "week", day: "day"} as const;

/** The calendar itself, from live or sample events. */
function CalendarView({cal, events, isLoading, isError, onRetry, onOpen, onSubscribe}: {
    cal: CalendarViews;
    events: CalendarEvent[];
    isLoading?: boolean;
    isError?: boolean;
    onRetry?: () => void;
    onOpen: (event: CalendarEvent) => void;
    /** Unset: no Subscribe (guests, sample mode). */
    onSubscribe?: () => void;
}) {
    const {view, date, days, hidden, today} = cal;
    const content = useMemo(() => calendarViewContent(events, {view, date, days, hidden, today}), [events, view, date, days, hidden, today]);
    // The first event takes focus when the calendar opens and when a day is
    // opened from a column's heading (which goes away), and never otherwise:
    // moving to another week mustn't pull focus off the Next button. It waits
    // while the view loads, since focus lands somewhere in the meantime.
    const want = useRef(true);
    const loading = useRef(false);
    loading.current = !!isLoading;
    // The view a day was opened from, for the empty day's way back
    const [from, setFrom] = useState<"week" | "forecast" | null>(null);
    const openDay = (day: Date) => {
        if (view === "week" || view === "forecast") setFrom(view);
        want.current = true;
        cal.openDay(day);
    };
    const step = STEP_NAME[view];
    const focusFirst = want.current;
    const anything = view === "month" ? content.agenda.some(d => d.data.length) : content.columns.length > 0;
    const sub = releaseCount(content.count);

    let body;
    if (isError) body = <Failed title="Can't load the calendar" error={new Error("Sonarr or Radarr didn't answer.")} onRetry={onRetry}/>;
    else if (isLoading && !events.length) body = <Loading/>;
    else if (view === "month") {
        body = !anything ? (
            <Empty icon="mdi:calendar-blank-outline" title={cal.current ? "Nothing more this month" : "Nothing this month"}
                   text={hidden.size ? "Some kinds are hidden." : undefined}/>
        ) : content.agenda.map((d, row) => (
            <Shelf key={d.day} title={dayTitle(d.day, today)} items={d.data} keyOf={e => e.id}
                   renderItem={e => (
                       <EventCard event={e} onPress={() => onOpen(e)}
                                  hasTVPreferredFocus={focusFirst && row === 0 && e === d.data[0]}/>
                   )}/>
        ));
    } else if (view === "day") {
        const dayEvents = content.columns[0]?.events ?? [];
        body = dayEvents.length ? <DayList events={dayEvents} onOpen={onOpen} focusFirst={focusFirst}/> : (
            <Empty icon="mdi:calendar-blank-outline" title="Nothing scheduled"
                   text={`No releases on ${date.toLocaleDateString(undefined, {month: "long", day: "numeric"})}.${hidden.size ? " Some kinds are hidden." : ""}`}>
                {from ? (
                    <Button size="lg" variant="flat" icon="mdi:arrow-left" hasTVPreferredFocus={focusFirst} onPress={() => cal.setView(from)}>
                        {from === "week" ? "Back to the week" : "Back to Upcoming"}
                    </Button>
                ) : null}
            </Empty>
        );
    } else {
        body = <DayColumns columns={content.columns} today={today} relative={view === "forecast"} onOpen={onOpen} onOpenDay={openDay} focusFirst={focusFirst}/>;
    }

    // The period is the page's title (the bar already says Calendar): on a line
    // of its own, a week across two years fits whole, which it wouldn't beside the buttons
    return (
        <Page title={cal.title} topOn={view}>
            <View onFocusCapture={() => {
                if (!loading.current) want.current = false;
            }} style={{gap: tv.gap.row}}>
                <View className="flex-row items-center" style={{paddingHorizontal: tv.safe.horizontal}}>
                    <FocusRow trapRight style={{flexDirection: "row", alignItems: "center", gap: 12}}>
                        <Button size="lg" variant="flat" pill icon="mdi:chevron-left" accessibilityLabel={`Previous ${step}`} onPress={() => cal.step(-1)}/>
                        <Button size="lg" variant={cal.current ? "flat" : "solid"} color={cal.current ? "default" : "primary"} icon="mdi:calendar-today"
                                onPress={cal.reset}>Today</Button>
                        <Button size="lg" variant="flat" pill icon="mdi:chevron-right" accessibilityLabel={`Next ${step}`} onPress={() => cal.step(1)}/>
                        <View className="w-px h-8 bg-divider mx-1"/>
                        <ViewSwitch view={view} onChange={v => {
                            setFrom(null);
                            cal.setView(v);
                        }}/>
                        {/* Named, not a bare icon: a remote has no hover to explain one */}
                        {onSubscribe ? <Button size="lg" variant="flat" icon="mdi:calendar-sync" onPress={onSubscribe}>Subscribe</Button> : null}
                    </FocusRow>
                </View>
                <View className="flex-row items-center" style={{paddingHorizontal: tv.safe.horizontal, gap: 16}}>
                    <FocusRow trapRight style={{flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 12}}>
                        {CALENDAR_LEGEND.map(l => (
                            <LegendChip key={l.label} label={l.label} color={l.color} off={cal.isHidden(l.statuses)} onPress={() => cal.toggle(l.statuses)}/>
                        ))}
                        {hidden.size ? <Button size="md" variant="light" color="primary" onPress={cal.showAll}>Show all</Button> : null}
                    </FocusRow>
                    <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{sub}</Text>
                </View>
                {body}
            </View>
        </Page>
    );
}

function LiveCalendar() {
    const cal = useCalendarViews();
    // Nothing is fetched until the kept view is known, or the month would be fetched first
    return cal.ready ? <LiveView cal={cal}/> : <Page title="Calendar"><Loading/></Page>;
}

function LiveView({cal}: { cal: CalendarViews }) {
    const user = useUser();
    const nav = useTvNav();
    const {events, isLoading, refetch} = useCalendarEvents(cal.start, cal.end, cal.pick);
    // Failed only when neither answers, as the web shows whatever came back: a
    // server with Radarr and no Sonarr (or the other way round) errors on one
    // of the two every time. The same queries, so nothing is fetched twice.
    const sonarr = useSonarrCalendar(cal.start, cal.end);
    const radarr = useRadarrCalendar(cal.start, cal.end);
    const isError = sonarr.isError && radarr.isError;
    const [subscribing, setSubscribing] = useState(false);
    return (
        <>
            <CalendarView cal={cal} events={events} isLoading={isLoading} isError={isError} onRetry={() => void refetch()}
                          onOpen={e => {
                              const tmdb = eventTmdbId(e);
                              if (tmdb) nav.tmdb(e.type, tmdb, e.title);
                              else toast(`${e.title} has no TMDB id in ${e.type === "movie" ? "Radarr" : "Sonarr"}`);
                          }}
                          onSubscribe={user.isGuest ? undefined : () => setSubscribing(true)}/>
            {subscribing ? <SubscribeDialog onClose={() => setSubscribing(false)}/> : null}
        </>
    );
}

function SampleCalendar() {
    const cal = useCalendarViews();
    const events = useMemo(() => sampleEvents(cal.start, cal.end), [cal.start, cal.end]);
    if (!cal.ready) return <Page title="Calendar"><Loading/></Page>;
    return <CalendarView cal={cal} events={events} onOpen={e => toast(`${e.title} is a sample. Connect to a server to see yours.`)}/>;
}

export function CalendarScreen({signedIn}: { signedIn: boolean }) {
    return signedIn ? <LiveCalendar/> : <SampleCalendar/>;
}
