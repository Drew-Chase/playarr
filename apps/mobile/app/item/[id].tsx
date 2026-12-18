// A Plex title: movie, show, season or episode. Artwork at the top, then
// Play (or Resume), the watchlist and watched toggles, the summary, seasons
// and episodes, and the cast, like the web's detail page.
import {useEffect, useMemo, useRef, useState} from "react";
import {FlatList, Image, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useLocalSearchParams, useNavigation, useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {extractTmdbId, plexApi, type PlexMediaItem, useAllEpisodes, useChildren, useMetadata, useShowOnDeck} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, ScrollRow, type ScrollRowHandle, Skeleton, toast} from "@playarr/ui-native";
import {Header} from "../../src/Header";
import {useItemMenu} from "../../src/item/ItemMenuProvider";
import {neighbours, SwipeBetween} from "../../src/item/SwipeBetween";
import {art, formatDuration, progressOf} from "../../src/media";
import {Empty} from "../../src/Page";
import {useParty} from "../../src/party";
import {plexTitle, useOnWatchlist} from "../../src/watchlist";

/** "1:02:03" or "12:34". */
function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function metaLine(item: PlexMediaItem): string {
    const parts: string[] = [];
    if (item.type === "episode") parts.push(`S${item.parentIndex} · E${item.index}`);
    if (item.year) parts.push(String(item.year));
    if (item.contentRating) parts.push(item.contentRating);
    if (item.type === "movie" || item.type === "episode") {
        const d = formatDuration(item.duration);
        if (d) parts.push(d);
    }
    if (item.type === "show" && item.childCount) parts.push(`${item.childCount} season${item.childCount === 1 ? "" : "s"}`);
    if (item.type === "season" && item.leafCount) parts.push(`${item.leafCount} episodes`);
    return parts.join("  ·  ");
}

/** An episode in a season's list: still, number and title, length and progress. */
function EpisodeRow({episode, onPress}: { episode: PlexMediaItem; onPress: () => void }) {
    const menu = useItemMenu();
    const progress = progressOf(episode);
    const watched = !!episode.viewCount && !episode.viewOffset;
    return (
        <Pressable onPress={onPress} onLongPress={() => menu(episode)} className="flex-row gap-3 px-4 py-2 active:bg-content1" accessibilityRole="button"
                   accessibilityLabel={`Episode ${episode.index}, ${episode.title}`}>
            <View className="w-36 rounded-medium overflow-hidden bg-content2" style={{aspectRatio: 16 / 9}}>
                {episode.thumb ? <Image source={art(episode.thumb, 320, 180)} className="w-full h-full"/> : null}
                {progress ? (
                    <View className="absolute left-1.5 right-1.5 bottom-1.5 h-1 rounded-full bg-black/60 overflow-hidden">
                        <View className="h-full bg-primary" style={{width: `${Math.max(2, progress * 100)}%`}}/>
                    </View>
                ) : null}
                {watched ? (
                    <View className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-primary items-center justify-center">
                        <Icon icon="mdi:check" size={14} color={colors.primary.foreground}/>
                    </View>
                ) : null}
            </View>
            <View className="flex-1 justify-center gap-0.5">
                <Text className="text-foreground text-sm font-medium" numberOfLines={2}>{episode.index}. {episode.title}</Text>
                <Text className="text-default-500 text-xs">{formatDuration(episode.duration)}</Text>
                {episode.summary ? <Text className="text-default-500 text-xs" numberOfLines={2}>{episode.summary}</Text> : null}
            </View>
        </Pressable>
    );
}

/** A show's seasons as pills; the chosen one stays in view. */
function SeasonPills({seasons, selected, onSelect}: { seasons: PlexMediaItem[]; selected?: string; onSelect: (key: string) => void }) {
    const row = useRef<ScrollRowHandle>(null);
    const places = useRef(new Map<string, { x: number; width: number }>());
    useEffect(() => {
        const at = selected ? places.current.get(selected) : undefined;
        if (at) row.current?.reveal(at.x, at.width);
    }, [selected]);
    if (seasons.length < 2) return null;
    return (
        <ScrollRow ref={row} contentContainerClassName="gap-2 px-4">
            {seasons.map(s => (
                <View key={s.ratingKey} onLayout={e => {
                    places.current.set(s.ratingKey, {x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width});
                    if (s.ratingKey === selected) row.current?.reveal(e.nativeEvent.layout.x, e.nativeEvent.layout.width, false);
                }}>
                    <Button size="sm" pill variant={s.ratingKey === selected ? "solid" : "flat"}
                            color={s.ratingKey === selected ? "primary" : "default"}
                            onPress={() => s.ratingKey !== selected && onSelect(s.ratingKey)}>{s.title}</Button>
                </View>
            ))}
        </ScrollRow>
    );
}

/** A season's episodes; a sideways swipe moves to the season before or after. */
function SeasonEpisodes({season, episodes, seasons, onSeason}: {
    season?: string; episodes?: PlexMediaItem[]; seasons?: PlexMediaItem[]; onSeason: (key: string) => void;
}) {
    const router = useRouter();
    const {prev, next} = neighbours(seasons, season);
    return (
        <SwipeBetween page={season ?? ""} onPrev={prev ? () => onSeason(prev.ratingKey) : undefined}
                      onNext={next ? () => onSeason(next.ratingKey) : undefined}>
            <View style={{minHeight: 240}}>
                {episodes?.map(e => (
                    <EpisodeRow key={e.ratingKey} episode={e}
                                onPress={() => router.push({pathname: "/item/[id]", params: {id: e.ratingKey}})}/>
                ))}
            </View>
        </SwipeBetween>
    );
}

/** A show's seasons as pills, and the chosen season's episodes. */
function Seasons({show, initialSeason}: { show: PlexMediaItem; initialSeason?: string }) {
    const {data: seasons} = useChildren(show.ratingKey);
    const [chosen, setChosen] = useState<string>();
    const season = seasons?.find(s => s.ratingKey === (chosen ?? initialSeason)) ?? seasons?.[0];
    const {data: episodes} = useChildren(season?.ratingKey ?? "");
    if (!seasons?.length) return null;
    return (
        <View className="gap-2">
            {seasons.length > 1 ? <SeasonPills seasons={seasons} selected={season?.ratingKey} onSelect={setChosen}/>
                : <Text className="text-foreground text-lg font-bold px-4">{season?.title}</Text>}
            <SeasonEpisodes season={season?.ratingKey} episodes={episodes} seasons={seasons} onSeason={setChosen}/>
        </View>
    );
}

function Cast({item}: { item: PlexMediaItem }) {
    const router = useRouter();
    if (!item.Role?.length) return null;
    // Plex has no TMDB ids for people: the person page looks the name up, with this title's credits to tell namesakes apart
    const tmdb = item.type === "movie" || item.type === "show" ? extractTmdbId(item) : undefined;
    const person = (name: string) => router.push({
        pathname: "/person/[id]",
        params: {id: "lookup", name, ...(tmdb ? {tmdb: String(tmdb), type: item.type === "movie" ? "movie" : "tv"} : {})},
    });
    return (
        <View className="gap-2">
            <Text className="text-foreground text-lg font-bold px-4">Cast</Text>
            <FlatList horizontal data={item.Role.slice(0, 30)} keyExtractor={(r, i) => `${r.id}-${i}`}
                      showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3 px-4"
                      renderItem={({item: role}) => (
                          <Pressable className="w-20 items-center gap-1" onPress={() => person(role.tag)} accessibilityRole="link" accessibilityLabel={role.tag}>
                              <View className="w-20 h-20 rounded-full overflow-hidden bg-content2 items-center justify-center">
                                  {role.thumb ? <Image source={art(role.thumb, 160, 160)} className="w-full h-full"/>
                                      : <Icon icon="mdi:account" size={36} color={colors.default[400]}/>}
                              </View>
                              <Text className="text-foreground text-xs text-center" numberOfLines={2}>{role.tag}</Text>
                              {role.role ? <Text className="text-default-500 text-[11px] text-center" numberOfLines={1}>{role.role}</Text> : null}
                          </Pressable>
                      )}/>
        </View>
    );
}

export default function ItemScreen() {
    const {id} = useLocalSearchParams<{ id: string }>();
    const menu = useItemMenu();
    const router = useRouter();
    const qc = useQueryClient();
    const insets = useSafeAreaInsets();
    const {width} = useWindowDimensions();
    const {data: item, isLoading, error} = useMetadata(id);
    const isShow = item?.type === "show";
    const {data: onDeck} = useShowOnDeck(isShow ? id : "");
    const {data: seasonEpisodes} = useChildren(item?.type === "season" ? id : "");
    // A season's page swipes between the show's seasons
    const {data: siblings} = useChildren(item?.type === "season" ? item.parentRatingKey ?? "" : "");
    // A show nobody has started has no On deck episode: its first unwatched one
    const {data: showEpisodes} = useAllEpisodes(isShow && onDeck === null ? id : "");
    const watchlist = useOnWatchlist(item && (item.type === "movie" || item.type === "show") ? plexTitle(item) : undefined);
    const [expanded, setExpanded] = useState(false);

    // What Play plays: the item itself, or a show's or season's next episode
    const target = useMemo<PlexMediaItem | undefined>(() => {
        if (!item) return undefined;
        if (item.type === "movie" || item.type === "episode") return item;
        if (item.type === "show") return onDeck ?? showEpisodes?.find(e => !e.viewCount) ?? showEpisodes?.[0];
        return seasonEpisodes?.find(e => !e.viewCount || e.viewOffset) ?? seasonEpisodes?.[0];
    }, [item, onDeck, seasonEpisodes, showEpisodes]);

    const watched = !!item && (item.type === "show" || item.type === "season"
        ? !!item.leafCount && (item as PlexMediaItem & { viewedLeafCount?: number }).viewedLeafCount === item.leafCount
        : !!item.viewCount && !item.viewOffset);
    const markWatched = useMutation({
        mutationFn: () => watched ? plexApi.unscrobble(id) : plexApi.scrobble(id),
        onSuccess: () => {
            toast.success(watched ? "Marked unwatched" : "Marked watched");
            return qc.invalidateQueries({queryKey: ["plex"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });

    useEffect(() => setExpanded(false), [id]);
    const party = useParty();
    const [starting, setStarting] = useState(false);
    // The title to open once the party is connected
    const [opening, setOpening] = useState<string | null>(null);
    const navigation = useNavigation();
    // The player tells the room what it plays as it opens, and nothing reaches
    // a room before its connection is up: open it once connected (or after 5 s).
    // Not over another screen opened meanwhile (a cast member's page)
    useEffect(() => {
        if (!opening) return;
        const open = () => {
            setOpening(null);
            if (navigation.isFocused()) router.push({pathname: "/player/[id]", params: {id: opening}});
        };
        if (party.connected) return open();
        const timer = setTimeout(open, 5000);
        return () => clearTimeout(timer);
    }, [opening, party.connected, navigation, router]);

    if (error) return <View className="flex-1 bg-background" style={{paddingTop: insets.top}}><Header/><Empty title="Can't load this title" text={(error as Error).message}/></View>;

    // A watch party with this title, open to everyone, and the player paused
    // on it (the room holds its first start for the host to press play).
    // Already in one, the party switches to this title instead.
    const watchTogether = async () => {
        if (!item || starting || opening) return;
        setStarting(true);
        try {
            if (!party.room) await party.create({accessMode: "everyone", startPaused: true});
            setOpening(item.ratingKey);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Couldn't start a watch party");
        } finally {
            setStarting(false);
        }
    };

    const play = (from?: "start") => target && router.push({
        pathname: "/player/[id]",
        params: {id: target.ratingKey, ...(from ? {start: "0"} : {})},
    });
    const resumeAt = target?.viewOffset && target.type !== "show" ? target.viewOffset : 0;
    const heroHeight = Math.round(width * 9 / 16) + insets.top;

    return (
        <View className="flex-1 bg-background">
            <ScrollView contentContainerClassName="pb-12 gap-5">
                <View style={{height: heroHeight}}>
                    {item?.art || item?.thumb ? (
                        <Image source={art(item.art || item.thumb, 1280, 720)} className="w-full h-full" resizeMode="cover"/>
                    ) : <View className="w-full h-full bg-content1"/>}
                    <LinearGradient colors={["transparent", colors.background]} locations={[0.45, 1]}
                                    style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                </View>

                <View className="px-4 gap-3 -mt-16">
                    {isLoading || !item ? (
                        <View className="gap-3"><Skeleton width={220} height={28}/><Skeleton width={160} height={16}/></View>
                    ) : (
                        <>
                            {item.type === "episode" || item.type === "season" ? (
                                <Pressable accessibilityRole="link"
                                           onPress={() => router.push({pathname: "/item/[id]", params: {id: (item.grandparentRatingKey ?? item.parentRatingKey)!}})}>
                                    <Text className="text-primary text-sm font-medium">{item.grandparentTitle ?? item.parentTitle}</Text>
                                </Pressable>
                            ) : null}
                            <Text className="text-foreground text-3xl font-bold">{item.title}</Text>
                            <Text className="text-default-500 text-sm">{metaLine(item)}</Text>
                            {item.Genre?.length ? (
                                <Text className="text-default-500 text-xs">{item.Genre.slice(0, 4).map(g => g.tag).join(" · ")}</Text>
                            ) : null}

                            <View className="flex-row gap-2 items-center">
                                <View className="flex-1">
                                    <Button color="primary" size="lg" icon="mdi:play" isDisabled={!target} onPress={() => play()}>
                                        {!target ? "Play"
                                            : resumeAt ? `Resume from ${clock(resumeAt)}`
                                                : target !== item ? `Play S${target.parentIndex} · E${target.index}` : "Play"}
                                    </Button>
                                </View>
                                {resumeAt ? <Button size="lg" variant="flat" icon="mdi:restart" accessibilityLabel="Play from the start" onPress={() => play("start")}/> : null}
                                {watchlist.available && (item.type === "movie" || item.type === "show") ? (
                                    <Button size="lg" variant="flat" isLoading={watchlist.busy}
                                            icon={watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline"}
                                            accessibilityLabel={watchlist.onList ? "Remove from watchlist" : "Add to watchlist"}
                                            onPress={watchlist.toggle}/>
                                ) : null}
                                <Button size="lg" variant="flat" isLoading={markWatched.isPending}
                                        icon={watched ? "mdi:eye-check" : "mdi:eye-outline"}
                                        accessibilityLabel={watched ? "Mark unwatched" : "Mark watched"}
                                        onPress={() => markWatched.mutate()}/>
                            </View>

                            {item.tagline ? <Text className="text-foreground text-base italic">{item.tagline}</Text> : null}
                            {item.summary ? (
                                <Pressable onPress={() => setExpanded(e => !e)} accessibilityRole="button"
                                           accessibilityHint={expanded ? "Shows less" : "Shows the whole summary"}>
                                    <Text className="text-default-600 text-sm leading-5" numberOfLines={expanded ? undefined : 4}>{item.summary}</Text>
                                </Pressable>
                            ) : null}
                        </>
                    )}
                </View>

                {item?.type === "show" ? <Seasons show={item} initialSeason={onDeck?.parentRatingKey}/> : null}
                {item?.type === "season" ? (
                    <View className="gap-2">
                        <SeasonPills seasons={siblings ?? []} selected={id} onSelect={key => router.setParams({id: key})}/>
                        <SeasonEpisodes season={id} episodes={seasonEpisodes} seasons={siblings} onSeason={key => router.setParams({id: key})}/>
                    </View>
                ) : null}
                {item ? <Cast item={item}/> : null}
            </ScrollView>
            <View className="absolute left-0 right-0" style={{top: insets.top}}>
                <Header floating right={item ? (
                    <View className="flex-row items-center gap-2">
                        {item.type === "movie" || item.type === "episode" ? (
                            <Button variant="flat" pill icon="mdi:account-group" accessibilityLabel="Watch together" isLoading={starting || !!opening} onPress={() => void watchTogether()}/>
                        ) : null}
                        <Button variant="flat" pill icon="mdi:dots-vertical" accessibilityLabel="More" onPress={() => menu(item)}/>
                    </View>
                ) : undefined}/>
            </View>
        </View>
    );
}
