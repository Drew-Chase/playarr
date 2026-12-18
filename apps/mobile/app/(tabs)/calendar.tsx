// What Sonarr and Radarr expect, like the web's calendar: a month at a time as
// an agenda of days, the web's status legend to hide what you don't want to
// see, and the calendar link to subscribe to from another calendar app. An
// event opens its title (its Plex page once it's there).
import {useState} from "react";
import {ActivityIndicator, Image, Pressable, SectionList, Share, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import type {CalendarEvent} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Sheet} from "@playarr/ui-native";
import {Empty} from "../../src/Page";
import {SwipeBetween} from "../../src/item/SwipeBetween";
import {
    CALENDAR_COLOR, CALENDAR_LEGEND, dayTitle, eventLine, eventTmdbId, tmdbHref, useCalendarLink, useCalendarMonth, useUser,
} from "@playarr/app-native";

function EventRow({event}: { event: CalendarEvent }) {
    const router = useRouter();
    const tmdb = eventTmdbId(event);
    return (
        <Pressable disabled={!tmdb} accessibilityRole="button"
                   onPress={() => tmdb && router.push(tmdbHref(event.type, tmdb))}
                   className="flex-row items-center gap-3 px-4 py-2 active:bg-content1">
            <View className="w-1 self-stretch rounded-full" style={{backgroundColor: CALENDAR_COLOR[event.status]}}/>
            <View className="w-11 aspect-[2/3] rounded-small overflow-hidden bg-content2 items-center justify-center">
                {event.posterUrl ? <Image source={{uri: event.posterUrl}} className="w-full h-full"/>
                    : <Icon icon={event.type === "movie" ? "mdi:movie-open" : "mdi:television"} size={20} color={colors.default[400]}/>}
            </View>
            <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{event.title}</Text>
                {event.subtitle ? <Text className="text-default-500 text-xs" numberOfLines={1}>{event.subtitle}</Text> : null}
                <Text className="text-xs" style={{color: CALENDAR_COLOR[event.status]}}>
                    {eventLine(event)}
                </Text>
            </View>
        </Pressable>
    );
}

/** The calendar link: turn it on, share it, or turn it off. */
function SubscribeSheet({onClose}: { onClose: () => void }) {
    const {link, isLoading, create, remove} = useCalendarLink();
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
    const {month, today, sections, hidden, isLoading, isError, refetch, monthTitle, shift, reset, toggle, isHidden} = useCalendarMonth();
    const [subscribing, setSubscribing] = useState(false);

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                <Text className="text-foreground text-3xl font-bold">Calendar</Text>
                {user.isGuest ? null : <Button variant="light" pill icon="mdi:calendar-sync" accessibilityLabel="Subscribe" onPress={() => setSubscribing(true)}/>}
            </View>
            <View className="flex-row items-center justify-between px-2 pb-2">
                <Button variant="light" pill icon="mdi:chevron-left" accessibilityLabel="Previous month" onPress={() => shift(-1)}/>
                <Pressable onPress={reset} accessibilityRole="button" accessibilityHint="Back to this month">
                    <Text className="text-foreground text-lg font-semibold">{monthTitle}</Text>
                </Pressable>
                <Button variant="light" pill icon="mdi:chevron-right" accessibilityLabel="Next month" onPress={() => shift(1)}/>
            </View>
            <View className="flex-row flex-wrap gap-2 px-4 pb-2">
                {CALENDAR_LEGEND.map(l => {
                    const off = isHidden(l.statuses);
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
