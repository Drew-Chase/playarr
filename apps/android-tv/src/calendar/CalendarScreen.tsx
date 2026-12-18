// What Sonarr and Radarr expect, like the phone's and the web's calendar: a
// month (from today on in this one) or a week (every day of it) as rows of
// days, each a row of episodes and movies to move along. The buttons at the
// top take the place of the phone's swipes: Previous, Today and Next move
// by the month or the week, Month and Week switch between them. The web's
// status legend below them hides or shows each kind, and Subscribe shows the
// private calendar link as a QR code to add to another calendar app. An
// event opens its title: its Plex page once Plex has it, else its TMDB page.
//
// Signed out (sample mode) the same screen shows made-up events.
import {useMemo, useRef, useState} from "react";
import {ActivityIndicator, Image, Text, View} from "react-native";
import type {CalendarEvent} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Dialog, Focusable, Icon, QrCode, toast} from "@playarr/ui-native";
import {
    CALENDAR_COLOR, CALENDAR_LEGEND, type CalendarDay, calendarDays, type CalendarPeriod, dayTitle, eventLine, eventTmdbId,
    useCalendarAgenda, useCalendarLink, useCalendarPeriod, useUser,
} from "@playarr/app-native";
import {Empty, Page, textStyle} from "../Page";
import {FocusRow} from "../tv";
import {Failed, Loading, Shelf, useTvNav} from "../ui";
import {sampleEvents} from "./sample";

/** An event card's width: a poster, and room for a show's name and an episode's title. */
const EVENT_WIDTH = 312;
const POSTER = 72;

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
        <Focusable onPress={onPress} rounded={radius.full} accessibilityRole="checkbox" accessibilityState={{checked: !off}}
                   accessibilityLabel={`${label}: ${off ? "hidden" : "shown"}`}>
            {({focused}) => (
                <View className="flex-row items-center gap-2 h-10 px-4 rounded-full"
                      style={{backgroundColor: focused ? colors.content3 : colors.content1, opacity: off && !focused ? 0.5 : 1}}>
                    <View className="w-3 h-3 rounded-full" style={off ? {borderWidth: 2, borderColor: color} : {backgroundColor: color}}/>
                    <Text style={[textStyle("meta"), {color: off ? colors.default[500] : colors.foreground, textDecorationLine: off ? "line-through" : "none"}]}>
                        {label}
                    </Text>
                </View>
            )}
        </Focusable>
    );
}

/** The calendar link: make it, show it as a QR code to scan, or turn it off. */
function SubscribeDialog({onClose}: { onClose: () => void }) {
    const {link, isLoading, create, remove} = useCalendarLink();
    return (
        <Dialog isOpen onClose={onClose} title="Subscribe"
                message="Add this calendar to Google Calendar, Apple Calendar or Outlook with a private link. Anyone with the link can see it, so keep it to yourself."
                actions={link ? [
                    {label: "Turn off", icon: "mdi:link-off", onPress: () => remove.mutate(), isLoading: remove.isPending},
                    {label: "Done", onPress: onClose, primary: true},
                ] : [
                    {label: "Cancel", onPress: onClose},
                    {label: "Make a link", icon: "mdi:link-plus", onPress: () => create.mutate(), primary: true, isLoading: create.isPending || isLoading},
                ]}>
            {isLoading ? <ActivityIndicator color={colors.primary.DEFAULT}/> : link ? (
                <View className="flex-row items-center gap-5">
                    <QrCode value={link} size={176} accessibilityLabel="The calendar link as a QR code"/>
                    <View className="flex-1 gap-2">
                        <Text className="text-foreground" style={textStyle("body")}>Scan it with your phone, then open it in your calendar app.</Text>
                        <Text className="text-default-500" style={textStyle("meta")} numberOfLines={3}>{link}</Text>
                    </View>
                </View>
            ) : null}
        </Dialog>
    );
}

/** The calendar itself, from live or sample events. */
function CalendarView({period, days, isLoading, isError, onRetry, onOpen, onSubscribe}: {
    period: CalendarPeriod;
    days: CalendarDay[];
    isLoading?: boolean;
    isError?: boolean;
    onRetry?: () => void;
    onOpen: (event: CalendarEvent) => void;
    /** Unset: no Subscribe (guests, sample mode). */
    onSubscribe?: () => void;
}) {
    // The first event takes focus when the calendar opens, and never again (moving
    // to another month mustn't pull focus off the Next button)
    const opened = useRef(false);
    const week = period.span === "week";
    const anything = days.some(d => d.data.length);
    // The month or week is the page's title (the bar already says Calendar): on a
    // line of its own, a week across two months or years ("December 27, 2026 –
    // January 2, 2027") fits whole, which it wouldn't beside the buttons
    return (
        <Page title={period.title}>
            <View onFocusCapture={() => (opened.current = true)} style={{gap: tv.gap.row}}>
                <View className="flex-row items-center" style={{paddingHorizontal: tv.safe.horizontal}}>
                    <FocusRow style={{flexDirection: "row", alignItems: "center", gap: 12}}>
                        <Button size="lg" variant="flat" pill icon="mdi:chevron-left" accessibilityLabel={week ? "Previous week" : "Previous month"}
                                onPress={() => period.shift(-1)}/>
                        <Button size="lg" variant="flat" icon="mdi:calendar-today" onPress={period.reset}>Today</Button>
                        <Button size="lg" variant="flat" pill icon="mdi:chevron-right" accessibilityLabel={week ? "Next week" : "Next month"}
                                onPress={() => period.shift(1)}/>
                        <View className="w-px h-8 bg-divider mx-1"/>
                        <Button size="lg" variant={week ? "flat" : "solid"} color={week ? "default" : "primary"} icon="mdi:calendar-month"
                                onPress={() => period.setSpan("month")}>Month</Button>
                        <Button size="lg" variant={week ? "solid" : "flat"} color={week ? "primary" : "default"} icon="mdi:calendar-week"
                                onPress={() => period.setSpan("week")}>Week</Button>
                        {/* Named, not a bare icon: a remote has no hover to explain one */}
                        {onSubscribe ? <Button size="lg" variant="flat" icon="mdi:calendar-sync" onPress={onSubscribe}>Subscribe</Button> : null}
                    </FocusRow>
                </View>
                <FocusRow style={{flexDirection: "row", flexWrap: "wrap", gap: 12, paddingHorizontal: tv.safe.horizontal}}>
                    {CALENDAR_LEGEND.map(l => (
                        <LegendChip key={l.label} label={l.label} color={l.color} off={period.isHidden(l.statuses)} onPress={() => period.toggle(l.statuses)}/>
                    ))}
                </FocusRow>
                {isError ? <Failed title="Can't load the calendar" error={new Error("Sonarr or Radarr didn't answer.")} onRetry={onRetry}/>
                    : isLoading && !anything ? <Loading/>
                        : !anything ? (
                            <Empty icon="mdi:calendar-blank-outline" title={week ? "Nothing this week" : "Nothing this month"}
                                   text={period.hidden.size ? "Some kinds are hidden." : undefined}/>
                        ) : days.map((d, row) => (
                            <Shelf key={d.day} title={dayTitle(d.day, period.today)} items={d.data} keyOf={e => e.id}
                                   empty="Nothing on this day"
                                   renderItem={e => (
                                       <EventCard event={e} onPress={() => onOpen(e)}
                                                  hasTVPreferredFocus={!opened.current && row === days.findIndex(x => x.data.length) && e === d.data[0]}/>
                                   )}/>
                        ))}
            </View>
        </Page>
    );
}

function LiveCalendar() {
    const user = useUser();
    const nav = useTvNav();
    const agenda = useCalendarAgenda("month");
    const [subscribing, setSubscribing] = useState(false);
    return (
        <>
            <CalendarView period={agenda} days={agenda.sections} isLoading={agenda.isLoading} isError={agenda.isError}
                          onRetry={() => void agenda.refetch()}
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
    const period = useCalendarPeriod("month");
    const {start, end, span, date, hidden, thisMonth, today} = period;
    const days = useMemo(() => calendarDays(sampleEvents(start, end), {span, date, hidden, thisMonth, today}), [start, end, span, date, hidden, thisMonth, today]);
    return <CalendarView period={period} days={days} onOpen={e => toast(`${e.title} is a sample. Connect to a server to see yours.`)}/>;
}

export function CalendarScreen({signedIn}: { signedIn: boolean }) {
    return signedIn ? <LiveCalendar/> : <SampleCalendar/>;
}
