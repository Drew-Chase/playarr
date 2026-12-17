// A movie or show that isn't in Plex: its TMDB details, and Request (when
// you may) or where its request stands. Opens the Plex page instead once
// Plex has it.
import {useEffect, useState} from "react";
import {FlatList, Image, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {requestedMessage, requestsApi, requestTitle, type TmdbCastMember, type TmdbTvDetail, usePlexTmdbIndex, useTmdbMovieDetail, useTmdbSeason, useTmdbTvDetail} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Skeleton, toast} from "@playarr/ui-native";
import {Header} from "../../../src/Header";
import {tmdbArt} from "../../../src/media";
import {Empty} from "../../../src/Page";
import {useCan, useUser} from "../../../src/session";
import {useOnWatchlist} from "../../../src/watchlist";

const STATUS: Record<string, string> = {
    pending: "Requested, waiting for approval",
    adding: "Being added",
    approved: "Requested, on its way",
    available: "Available",
    denied: "Request denied",
};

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
                                     onPress={() => router.push({pathname: "/person/[id]", params: {id: String(c.id)}})}>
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


/** "YYYY-MM-DD" as a local date, so it doesn't shift a day in some time zones. */
function localDate(date: string | null): Date | null {
    if (!date) return null;
    const [y, m, d] = date.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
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
    const qc = useQueryClient();
    const can = useCan();
    const user = useUser();
    const insets = useSafeAreaInsets();
    const {width} = useWindowDimensions();
    const movie = useTmdbMovieDetail(type === "movie" ? id : undefined);
    const tv = useTmdbTvDetail(type === "tv" ? id : undefined);
    const detail = type === "movie" ? movie.data : tv.data;
    const error = type === "movie" ? movie.error : tv.error;
    const {data: index} = usePlexTmdbIndex();
    const inPlex = index?.[type]?.[id];
    const [expanded, setExpanded] = useState(false);

    // Plex has it now: show its own page
    useEffect(() => {
        if (inPlex) router.replace({pathname: "/item/[id]", params: {id: inPlex}});
    }, [inPlex, router]);

    const title = movie.data?.title ?? tv.data?.name ?? "";
    const date = movie.data?.release_date ?? tv.data?.first_air_date ?? "";
    const year = date.slice(0, 4);
    const mine = useQuery({queryKey: ["requests", "mine"], queryFn: requestsApi.mine, enabled: !user.isGuest});
    const existing = mine.data?.find(r => r.mediaType === type && r.tmdbId === Number(id));
    const watchlist = useOnWatchlist(detail ? {mediaType: type, tmdbId: Number(id), title, year: Number(year) || undefined, poster: detail.poster_path ?? undefined} : undefined);

    const request = useMutation({
        mutationFn: () => requestTitle(type, Number(id), detail?.poster_path),
        onSuccess: r => {
            toast.success(requestedMessage(r));
            return qc.invalidateQueries({queryKey: ["requests"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });

    if (error) return <View className="flex-1 bg-background" style={{paddingTop: insets.top}}><Header/><Empty title="Can't load this title" text={(error as Error).message}/></View>;

    const meta = [year, movie.data?.runtime ? `${movie.data.runtime} min` : undefined,
        tv.data ? `${tv.data.number_of_seasons} season${tv.data.number_of_seasons === 1 ? "" : "s"}` : undefined,
        detail?.vote_average ? `★ ${detail.vote_average.toFixed(1)}` : undefined].filter(Boolean).join("  ·  ");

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
                            <Text className="text-default-500 text-sm">{meta}</Text>
                            {detail.genres?.length ? <Text className="text-default-500 text-xs">{detail.genres.slice(0, 4).map(g => g.name).join(" · ")}</Text> : null}
                            <View className="flex-row items-center gap-2">
                                <View className="flex-1">
                                    {existing ? (
                                        <View className="h-12 rounded-medium bg-content2 flex-row items-center justify-center gap-2 px-4">
                                            <Icon icon={existing.status === "denied" ? "mdi:close-circle-outline" : "mdi:clock-outline"} size={18}
                                                  color={existing.status === "denied" ? colors.danger.DEFAULT : colors.primary.DEFAULT}/>
                                            <Text className="text-foreground text-sm font-medium">{STATUS[existing.status] ?? existing.status}</Text>
                                        </View>
                                    ) : can("arr.request") ? (
                                        <Button color="primary" size="lg" icon="mdi:plus" isLoading={request.isPending}
                                                onPress={() => request.mutate()}>{can("requests.auto") ? "Add" : "Request"}</Button>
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
