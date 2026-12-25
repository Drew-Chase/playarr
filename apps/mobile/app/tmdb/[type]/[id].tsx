// A movie or show that isn't in Plex: its TMDB details, and Request (when
// you may) or where its request stands. Opens the Plex page instead once
// Plex has it.
import {useEffect, useState} from "react";
import {FlatList, Image, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useIsFocused, useLocalSearchParams, useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {type TmdbCastMember, type TmdbTvDetail, useTmdbSeason} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Skeleton} from "@playarr/ui-native";
import {Header} from "../../../src/Header";
import {localDate, personHref, REQUEST_STATUS, tmdbArt, useTmdbTitle} from "@playarr/app-native";
import {Empty} from "../../../src/Page";

function Cast({cast}: { cast: TmdbCastMember[] }) {
    const router = useRouter();
    if (!cast.length) return null;
    return (
        <View className="gap-2">
            <Text className="text-foreground text-lg font-bold px-4">Cast</Text>
            <FlatList horizontal data={cast.slice(0, 25)} keyExtractor={c => String(c.id)} showsHorizontalScrollIndicator={false}
                      contentContainerClassName="gap-3 px-4"
                      renderItem={({item: c}) => (
                          <Pressable className="w-20 items-center gap-1" accessibilityRole="link" accessibilityLabel={c.name}
                                     onPress={() => router.push(personHref(c.id))}>
                              <View className="w-20 h-20 rounded-full overflow-hidden bg-content2 items-center justify-center">
                                  {c.profile_path ? <Image source={{uri: tmdbArt(c.profile_path, "w342")}} className="w-full h-full"/>
                                      : <Icon icon="mdi:account" size={36} color={colors.default[400]}/>}
                              </View>
                              <Text className="text-foreground text-xs text-center" numberOfLines={2}>{c.name}</Text>
                              {c.character ? <Text className="text-default-500 text-[11px] text-center" numberOfLines={1}>{c.character}</Text> : null}
                          </Pressable>
                      )}/>
        </View>
    );
}


/** A show's seasons as pills and the chosen season's episodes, as on the web's TMDB season page. */
function TmdbSeasons({show}: { show: TmdbTvDetail }) {
    const seasons = show.seasons.filter(s => s.season_number > 0 || show.seasons.length === 1);
    const [season, setSeason] = useState(seasons[0]?.season_number);
    const {data, isLoading} = useTmdbSeason(String(show.id), season);
    if (!seasons.length) return null;
    const now = new Date();
    return (
        <View className="gap-3">
            <Text className="text-foreground text-lg font-bold px-4">Seasons</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-4">
                {seasons.map(s => (
                    <Button key={s.id} size="sm" pill variant={s.season_number === season ? "solid" : "flat"}
                            color={s.season_number === season ? "primary" : "default"} onPress={() => setSeason(s.season_number)}>{s.name}</Button>
                ))}
            </ScrollView>
            {isLoading ? <Skeleton width={300} height={80}/> : data?.episodes.map(e => {
                const aired = localDate(e.air_date);
                const coming = !aired || aired > now;
                return (
                    <View key={e.id} className="flex-row gap-3 px-4">
                        <View className="w-36 rounded-medium overflow-hidden bg-content2 items-center justify-center" style={{aspectRatio: 16 / 9}}>
                            {e.still_path ? <Image source={{uri: tmdbArt(e.still_path, "w342")}} className="w-full h-full" style={{opacity: coming ? 0.4 : 1}}/>
                                : <Icon icon="mdi:television" size={28} color={colors.default[400]}/>}
                            {coming ? <Text className="absolute text-foreground text-xs font-semibold">Coming soon</Text> : null}
                        </View>
                        <View className="flex-1 gap-0.5">
                            <Text className="text-foreground text-sm font-medium" numberOfLines={2}>{e.episode_number}. {e.name}</Text>
                            <Text className="text-default-500 text-xs">
                                {[aired?.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"}), e.runtime ? `${e.runtime} min` : null].filter(Boolean).join(" · ")}
                            </Text>
                            {e.overview ? <Text className="text-default-500 text-xs" numberOfLines={2}>{e.overview}</Text> : null}
                        </View>
                    </View>
                );
            })}
        </View>
    );
}

export default function TmdbScreen() {
    const {type, id} = useLocalSearchParams<{ type: "movie" | "tv"; id: string }>();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const {width} = useWindowDimensions();
    const {tv, detail, error, title, meta, inPlex, existing, canRequest, autoApproved, request, watchlist} = useTmdbTitle(type, id);
    const [expanded, setExpanded] = useState(false);

    // Plex has it now: show its own page. Only in front: replace would take
    // the screen opened over this one (a cast member's page)
    const isFocused = useIsFocused();
    useEffect(() => {
        if (inPlex && isFocused) router.replace({pathname: "/item/[id]", params: {id: inPlex}});
    }, [inPlex, isFocused, router]);

    if (error) return <View className="flex-1 bg-background" style={{paddingTop: insets.top}}><Header/><Empty title="Can't load this title" text={(error as Error).message}/></View>;

    return (
        <View className="flex-1 bg-background">
            <ScrollView contentContainerClassName="pb-12 gap-5">
                <View style={{height: Math.round(width * 9 / 16) + insets.top}}>
                    {detail?.backdrop_path ? <Image source={{uri: tmdbArt(detail.backdrop_path, "w1280")}} className="w-full h-full"/>
                        : <View className="w-full h-full bg-content1"/>}
                    <LinearGradient colors={["transparent", colors.background]} locations={[0.45, 1]}
                                    style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                </View>
                <View className="px-4 gap-3 -mt-16">
                    {!detail ? <View className="gap-3"><Skeleton width={220} height={28}/><Skeleton width={160} height={16}/></View> : (
                        <>
                            <Text className="text-foreground text-3xl font-bold">{title}</Text>
                            <Text className="text-default-500 text-sm">{meta.join("  ·  ")}</Text>
                            {detail.genres?.length ? <Text className="text-default-500 text-xs">{detail.genres.slice(0, 4).map(g => g.name).join(" · ")}</Text> : null}
                            <View className="flex-row items-center gap-2">
                                <View className="flex-1">
                                    {existing ? (
                                        <View className="h-12 rounded-medium bg-content2 flex-row items-center justify-center gap-2 px-4">
                                            <Icon icon={existing.status === "denied" ? "mdi:close-circle-outline" : "mdi:clock-outline"} size={18}
                                                  color={existing.status === "denied" ? colors.danger.DEFAULT : colors.primary.DEFAULT}/>
                                            <Text className="text-foreground text-sm font-medium">{REQUEST_STATUS[existing.status] ?? existing.status}</Text>
                                        </View>
                                    ) : canRequest ? (
                                        <Button color="primary" size="lg" icon="mdi:plus" isLoading={request.isPending}
                                                onPress={() => request.mutate()}>{autoApproved ? "Add" : "Request"}</Button>
                                    ) : (
                                        <View className="h-12 rounded-medium bg-content2 items-center justify-center px-4">
                                            <Text className="text-default-500 text-sm">Not in your libraries</Text>
                                        </View>
                                    )}
                                </View>
                                {watchlist.available ? (
                                    <Button size="lg" variant="flat" isLoading={watchlist.busy}
                                            icon={watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline"}
                                            accessibilityLabel={watchlist.onList ? "Remove from watchlist" : "Add to watchlist"}
                                            onPress={watchlist.toggle}/>
                                ) : null}
                            </View>
                            {detail.tagline ? <Text className="text-foreground text-base italic">{detail.tagline}</Text> : null}
                            {detail.overview ? (
                                <Pressable onPress={() => setExpanded(e => !e)} accessibilityRole="button">
                                    <Text className="text-default-600 text-sm leading-5" numberOfLines={expanded ? undefined : 4}>{detail.overview}</Text>
                                </Pressable>
                            ) : null}
                        </>
                    )}
                </View>
                {tv.data ? <TmdbSeasons show={tv.data}/> : null}
                {detail ? <Cast cast={detail.credits?.cast ?? []}/> : null}
            </ScrollView>
            <View className="absolute left-0 right-0" style={{top: insets.top}}>
                <Header floating/>
            </View>
        </View>
    );
}
