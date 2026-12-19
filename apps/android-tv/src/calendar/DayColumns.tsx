// The Week and Upcoming views, as the web draws them (DayColumns): seven
// columns of days, today outlined (its date on a green disc), each column's events stacked
// under its heading. Up and Down move through a day's events, Left and Right
// to the next day. A column's heading is focusable too, so an empty day can
// be reached: OK on it opens that day in the Day view. OK on an event opens
// its title.
import {Image, Text, useWindowDimensions, View} from "react-native";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable, focusFill, Icon} from "@playarr/ui-native";
import type {CalendarEvent} from "@playarr/core";
import {CALENDAR_COLOR, CALENDAR_LABEL, eventEpisode, relativeDayLabel, releaseCount} from "@playarr/app-native";
import {textStyle} from "../Page";
import {tint} from "./parts";

const GAP = 8;

export interface DayColumn {
    date: Date;
    day: string;
    events: CalendarEvent[];
}

/** An event in a column: a status-tinted card with the title, the episode and the time. */
function ColumnEvent({event, onPress, hasTVPreferredFocus}: { event: CalendarEvent; onPress: () => void; hasTVPreferredFocus?: boolean }) {
    const color = CALENDAR_COLOR[event.status];
    const {code} = eventEpisode(event);
    return (
        <Focusable onPress={onPress} hasTVPreferredFocus={hasTVPreferredFocus} rounded={radius.medium} scale={1.04}
                   accessibilityRole="button"
                   accessibilityLabel={[event.title, event.subtitle, event.time, CALENDAR_LABEL[event.status]].filter(Boolean).join(", ")}>
            {({focused}) => (
                <View className="rounded-medium overflow-hidden flex-row" style={{backgroundColor: focused ? colors.content3 : tint(color)}}>
                    <View style={{width: 3, backgroundColor: color}}/>
                    <View className="flex-1 px-2 py-1.5">
                        <Text className="font-semibold text-foreground" style={textStyle("meta")} numberOfLines={2}>{event.title}</Text>
                        {code ? (
                            <Text style={[textStyle("meta"), {color}]} numberOfLines={1}>{code}</Text>
                        ) : null}
                        <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>
                            {event.time ?? (event.type === "movie" ? "Movie" : CALENDAR_LABEL[event.status])}
                        </Text>
                    </View>
                </View>
            )}
        </Focusable>
    );
}

/** A column's heading: the weekday (or Yesterday, Today, Tomorrow), the date, and how many releases. OK opens the day. */
function ColumnHeading({column, relative, onPress, hasTVPreferredFocus}: {
    column: DayColumn;
    relative: boolean;
    onPress: () => void;
    hasTVPreferredFocus?: boolean;
}) {
    const label = (relative ? relativeDayLabel(column.date) : undefined) ?? column.date.toLocaleDateString(undefined, {weekday: "short"});
    const isToday = relativeDayLabel(column.date) === "Today";
    const n = column.events.length;
    const long = column.date.toLocaleDateString(undefined, {weekday: "long", month: "long", day: "numeric"});
    return (
        <Focusable onPress={onPress} hasTVPreferredFocus={hasTVPreferredFocus} rounded={radius.medium} scale={1.04} look="fill"
                   accessibilityRole="button" accessibilityLabel={`${long}, ${n ? releaseCount(n) : "nothing scheduled"}. Opens the day.`}>
            {({focused}) => (
                <View className="items-center rounded-medium py-1.5 gap-0.5">
                    <Text className="font-bold" numberOfLines={1}
                          style={[textStyle("meta"), {color: focused ? focusFill.ink : isToday ? colors.primary.DEFAULT : colors.default[500], textTransform: "uppercase"}]}>
                        {label}
                    </Text>
                    <View className="items-center justify-center rounded-full"
                          style={{width: 34, height: 34, backgroundColor: isToday ? colors.primary.DEFAULT : "transparent"}}>
                        <Text className="font-bold" style={[textStyle("h2"), {color: isToday ? colors.primary.foreground : focused ? focusFill.ink : colors.foreground}]}>
                            {column.date.getDate()}
                        </Text>
                    </View>
                    <Text className="text-default-400" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{n ? releaseCount(n) : " "}</Text>
                </View>
            )}
        </Focusable>
    );
}

export function DayColumns({columns, today, relative, onOpen, onOpenDay, focusFirst}: {
    columns: DayColumn[];
    /** Today's local day, to ring its column and dim the days before it. */
    today: string;
    /** Upcoming: Yesterday, Today and Tomorrow in place of their weekdays. */
    relative?: boolean;
    onOpen: (event: CalendarEvent) => void;
    onOpenDay: (date: Date) => void;
    /** Focus the first event (or with none, today's or the first heading) as the view appears. */
    focusFirst?: boolean;
}) {
    const firstWith = columns.findIndex(c => c.events.length);
    const todayIndex = columns.findIndex(c => c.day === today);
    const headingFocus = firstWith < 0 ? Math.max(0, todayIndex) : -1;
    return (
        <View className="flex-row items-start" style={{paddingHorizontal: tv.safe.horizontal, gap: GAP}}>
            {columns.map((c, i) => {
                const isToday = c.day === today;
                const past = c.day < today;
                return (
                    <View key={c.day} className="flex-1 rounded-large"
                          style={{
                              backgroundColor: isToday ? tint(colors.primary.DEFAULT, 0.07) : colors.content1,
                              // Not green: that is the focus ring's colour, and the date's green disc already says Today
                              borderWidth: isToday ? 2 : 0, borderColor: colors.default[400],
                              padding: isToday ? 4 : 6, gap: 6, minHeight: 200,
                          }}>
                        <ColumnHeading column={c} relative={!!relative} onPress={() => onOpenDay(c.date)}
                                       hasTVPreferredFocus={focusFirst && i === headingFocus}/>
                        <View style={{gap: 6, opacity: past ? 0.75 : 1}}>
                            {c.events.length ? c.events.map((e, j) => (
                                <ColumnEvent key={e.id} event={e} onPress={() => onOpen(e)} hasTVPreferredFocus={focusFirst && i === firstWith && j === 0}/>
                            )) : (
                                <View className="items-center gap-1 py-4">
                                    <Icon icon="mdi:calendar-blank-outline" size={20} color={colors.default[300]}/>
                                    <Text className="text-default-400 text-center" style={textStyle("meta")}>Nothing</Text>
                                </View>
                            )}
                        </View>
                    </View>
                );
            })}
        </View>
    );
}

/** The Day view (the web's DayView): the day's events as wide cards, two to a row, with the poster and everything the event says. */
export function DayList({events, onOpen, focusFirst}: { events: CalendarEvent[]; onOpen: (event: CalendarEvent) => void; focusFirst?: boolean }) {
    const {width} = useWindowDimensions();
    const cardWidth = Math.floor((width - tv.safe.horizontal * 2 - tv.gap.card) / 2);
    return (
        <View className="flex-row flex-wrap" style={{paddingHorizontal: tv.safe.horizontal, gap: tv.gap.card}}>
            {events.map((e, i) => (
                <View key={e.id} style={{width: cardWidth}}>
                    <DayEvent event={e} onPress={() => onOpen(e)} hasTVPreferredFocus={focusFirst && i === 0}/>
                </View>
            ))}
        </View>
    );
}

const POSTER = 64;

function DayEvent({event, onPress, hasTVPreferredFocus}: { event: CalendarEvent; onPress: () => void; hasTVPreferredFocus?: boolean }) {
    const color = CALENDAR_COLOR[event.status];
    const premiere = event.isSeriesPremiere ? "Series premiere" : event.isSeasonPremiere ? "Season premiere" : null;
    const movie = event.radarrMovie;
    const meta = [
        event.type === "tv" ? "Episode" : "Movie",
        event.time,
        movie?.certification,
        movie?.genres?.length ? movie.genres.slice(0, 3).join(" · ") : null,
    ].filter(Boolean).join(" · ");
    return (
        <Focusable onPress={onPress} hasTVPreferredFocus={hasTVPreferredFocus} rounded={radius.large}
                   accessibilityRole="button" accessibilityLabel={[event.title, event.subtitle, CALENDAR_LABEL[event.status], premiere, meta].filter(Boolean).join(", ")}>
            {({focused}) => (
                <View className="flex-row items-center rounded-large overflow-hidden" style={{backgroundColor: focused ? colors.content3 : tint(color), padding: 10, gap: 14}}>
                    <View style={{position: "absolute", left: 0, top: 10, bottom: 10, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: color}}/>
                    <View className="bg-content2 items-center justify-center rounded-medium overflow-hidden" style={{width: POSTER, height: POSTER * 1.5, marginLeft: 4}}>
                        {event.posterUrl ? <Image source={{uri: event.posterUrl}} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                            : <Icon icon={event.type === "movie" ? "mdi:movie-open" : "mdi:television"} size={24} color={colors.default[400]}/>}
                    </View>
                    <View className="flex-1 gap-0.5">
                        <View className="flex-row gap-2">
                            <Text className="font-bold" style={[textStyle("meta"), {color, textTransform: "uppercase"}]}>{CALENDAR_LABEL[event.status]}</Text>
                            {premiere ? <Text className="font-bold text-primary" style={[textStyle("meta"), {textTransform: "uppercase"}]}>{premiere}</Text> : null}
                        </View>
                        <Text className="font-bold text-foreground" style={textStyle("h2")} numberOfLines={1}>{event.title}</Text>
                        {event.subtitle ? <Text className="text-default-600" style={textStyle("body")} numberOfLines={1}>{event.subtitle}</Text> : null}
                        <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{meta}</Text>
                    </View>
                    <Icon icon="mdi:chevron-right" size={22} color={focused ? colors.foreground : colors.default[400]}/>
                </View>
            )}
        </Focusable>
    );
}
