// A cast or crew member, like the web's person page: portrait, age and
// birthplace, biography, photos, what of theirs is in the library, and their
// filmography (acting or crew, popular or newest). A title in Plex opens its
// page; any other opens its TMDB page, where it can be requested.
// `/person/lookup?name=…&tmdb=…&type=…` finds a Plex cast member on TMDB first.
import {useMemo, useState} from "react";
import {ActivityIndicator, FlatList, Image, Pressable, ScrollView, Text, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {
    age, type CreditSort, creditTitle, creditYear, formatDate, galleryImages, heroBackdrop, isAppearance, mergeCredits, type MergedCredit,
    sortCredits, usePlexTmdbIndex, useRadarrMovies, useResolvePerson, useSonarrSeries, useTmdbPerson,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Chip, HubRow, Icon, PosterCard, Tabs} from "@playarr/ui-native";
import {Header} from "../../src/Header";
import {tmdbArt} from "@playarr/app-native";
import {Empty} from "../../src/Page";

const key = (c: MergedCredit) => `${c.media_type}-${c.id}`;

export default function PersonScreen() {
    const {id, name, tmdb, type} = useLocalSearchParams<{ id: string; name?: string; tmdb?: string; type?: string }>();
    const lookup = id === "lookup";
    const resolved = useResolvePerson(lookup ? name ?? null : null, tmdb ?? null, type ?? null);
    const personId = lookup ? (resolved.data?.id ? String(resolved.data.id) : undefined) : id;
    const insets = useSafeAreaInsets();

    if (lookup && !personId) {
        return (
            <View className="flex-1 bg-background" style={{paddingTop: insets.top}}>
                <Header title={name}/>
                {resolved.isLoading ? (
                    <View className="items-center py-24 gap-3">
                        <ActivityIndicator color={colors.primary.DEFAULT}/>
                        <Text className="text-default-500 text-sm">Finding {name}…</Text>
                    </View>
                ) : <Empty icon={<Icon icon="mdi:account-question-outline" size={40} color={colors.default[400]}/>}
                           title={resolved.error ? "Couldn't reach TMDB" : `Couldn't find ${name ?? "that person"} on TMDB`}/>}
            </View>
        );
    }
    return <Person personId={personId!}/>;
}

function Person({personId}: { personId: string }) {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const {data: person, isLoading, error} = useTmdbPerson(personId);
    const {data: plexIndex} = usePlexTmdbIndex();
    const {data: radarr} = useRadarrMovies();
    const {data: sonarr} = useSonarrSeries();
    const [role, setRole] = useState<"acting" | "crew" | null>(null);
    const [sort, setSort] = useState<CreditSort>("popular");
    const [expanded, setExpanded] = useState(false);

    const acting = useMemo(() => mergeCredits(person?.combined_credits?.cast ?? [], "character"), [person]);
    const crew = useMemo(() => mergeCredits(person?.combined_credits?.crew ?? [], "job"), [person]);
    const images = useMemo(() => person ? galleryImages(person) : [], [person]);
    const radarrIds = useMemo(() => new Set(radarr?.map(m => m.tmdbId)), [radarr]);
    const sonarrIds = useMemo(() => new Set(sonarr?.map(s => s.tmdbId)), [sonarr]);
    const plexKey = (c: MergedCredit) => plexIndex?.[c.media_type]?.[String(c.id)];
    const allTitles = useMemo(() => {
        const byKey = new Map<string, MergedCredit>();
        [...acting, ...crew].filter(c => !isAppearance(c)).forEach(c => {
            if (!byKey.has(key(c))) byKey.set(key(c), c);
        });
        return [...byKey.values()];
    }, [acting, crew]);
    const inLibrary = useMemo(() => sortCredits(allTitles.filter(c => plexKey(c)), "popular"),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [allTitles, plexIndex]);

    const shownRole = role ?? (person?.known_for_department && person.known_for_department !== "Acting" && crew.length ? "crew" : "acting");
    const credits = useMemo(() => sortCredits((shownRole === "crew" ? crew : acting).filter(c => !isAppearance(c)), sort),
        [shownRole, crew, acting, sort]);

    const open = (c: MergedCredit) => {
        const key = plexKey(c);
        if (key) router.push({pathname: "/item/[id]", params: {id: key}});
        else router.push({pathname: "/tmdb/[type]/[id]", params: {type: c.media_type, id: String(c.id)}});
    };

    if (isLoading) return <View className="flex-1 bg-background items-center justify-center"><ActivityIndicator color={colors.primary.DEFAULT}/></View>;
    if (error || !person) {
        return (
            <View className="flex-1 bg-background" style={{paddingTop: insets.top}}>
                <Header/>
                <Empty icon={<Icon icon="mdi:account-question-outline" size={40} color={colors.default[400]}/>} title="Person not found"/>
            </View>
        );
    }

    const years = age(person.birthday, person.deathday);
    const born = [formatDate(person.birthday), person.place_of_birth].filter(Boolean).join(" · ");
    const backdrop = heroBackdrop(person);
    return (
        <View className="flex-1 bg-background">
            <FlatList
                data={credits}
                keyExtractor={key}
                contentContainerClassName="pb-12"
                ListHeaderComponent={
                    <View className="gap-5">
                        <View style={{height: 220 + insets.top}}>
                            {backdrop ? <Image source={{uri: tmdbArt(backdrop, "w1280")}} className="w-full h-full" resizeMode="cover"/> : <View className="flex-1 bg-content1"/>}
                            <LinearGradient colors={["transparent", colors.background]} locations={[0.3, 1]}
                                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                        </View>
                        <View className="flex-row gap-4 px-4 -mt-28 items-end">
                            <View className="w-28 aspect-[2/3] rounded-large overflow-hidden bg-content2 items-center justify-center">
                                {person.profile_path ? <Image source={{uri: tmdbArt(person.profile_path, "w342")}} className="w-full h-full"/>
                                    : <Icon icon="mdi:account" size={48} color={colors.default[400]}/>}
                            </View>
                            <View className="flex-1 gap-1 pb-1">
                                <Text className="text-primary text-xs font-medium uppercase tracking-wide">{person.known_for_department}</Text>
                                <Text className="text-foreground text-2xl font-bold">{person.name}</Text>
                                {born ? <Text className="text-default-500 text-xs">{born}</Text> : null}
                                {years != null ? <Text className="text-default-500 text-xs">{person.deathday ? `Died at ${years}` : `${years} years old`}</Text> : null}
                            </View>
                        </View>
                        <View className="flex-row gap-2 px-4">
                            <Chip icon="mdi:filmstrip">{`${allTitles.length} titles`}</Chip>
                            {inLibrary.length ? <Chip color="primary" icon="mdi:check">{`${inLibrary.length} in your library`}</Chip> : null}
                        </View>
                        {person.biography ? (
                            <Pressable className="px-4" onPress={() => setExpanded(e => !e)} accessibilityRole="button">
                                <Text className="text-default-600 text-sm leading-5" numberOfLines={expanded ? undefined : 5}>{person.biography}</Text>
                                {!expanded ? <Text className="text-primary text-xs mt-1">More</Text> : null}
                            </Pressable>
                        ) : null}
                        {images.length > 1 ? (
                            <View className="gap-2">
                                <Text className="text-foreground text-lg font-bold px-4">Photos</Text>
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-4">
                                    {images.slice(0, 20).map(img => (
                                        <View key={img.file_path} className="h-40 rounded-medium overflow-hidden bg-content2" style={{aspectRatio: img.aspect_ratio || 2 / 3}}>
                                            <Image source={{uri: tmdbArt(img.file_path, "w342")}} className="w-full h-full"/>
                                        </View>
                                    ))}
                                </ScrollView>
                            </View>
                        ) : null}
                        {inLibrary.length ? (
                            <HubRow title="In your library" items={inLibrary} keyOf={key}
                                    renderItem={c => <PosterCard title={creditTitle(c)} subtitle={creditYear(c)} image={tmdbArt(c.poster_path)} onPress={() => open(c)}/>}/>
                        ) : null}
                        <View className="gap-3 px-4">
                            <Text className="text-foreground text-lg font-bold">Filmography</Text>
                            <View className="flex-row items-center justify-between">
                                {acting.length && crew.length ? (
                                    <Tabs tabs={[{key: "acting", title: `Acting ${acting.length}`}, {key: "crew", title: `Crew ${crew.length}`}]}
                                          selected={shownRole} onChange={k => setRole(k as "acting" | "crew")}/>
                                ) : <View/>}
                                <Pressable onPress={() => setSort(s => s === "popular" ? "newest" : "popular")} accessibilityRole="button"
                                           className="flex-row items-center gap-1 h-9 px-3 rounded-full bg-default-100">
                                    <Icon icon={sort === "popular" ? "mdi:fire" : "mdi:calendar"} size={16} color={colors.default[600]}/>
                                    <Text className="text-foreground text-xs font-medium">{sort === "popular" ? "Popular" : "Newest"}</Text>
                                </Pressable>
                            </View>
                        </View>
                    </View>
                }
                renderItem={({item: c}) => {
                    const inPlex = !!plexKey(c);
                    const tracked = c.media_type === "movie" ? radarrIds.has(c.id) : sonarrIds.has(c.id);
                    return (
                        <Pressable onPress={() => open(c)} accessibilityRole="button" className="flex-row items-center gap-3 px-4 py-2 active:bg-content1">
                            <View className="w-12 aspect-[2/3] rounded-small overflow-hidden bg-content2">
                                {c.poster_path ? <Image source={{uri: tmdbArt(c.poster_path)}} className="w-full h-full"/> : null}
                            </View>
                            <View className="flex-1 gap-0.5">
                                <Text className="text-foreground text-sm font-medium" numberOfLines={1}>{creditTitle(c)}</Text>
                                <Text className="text-default-500 text-xs" numberOfLines={1}>
                                    {[creditYear(c), c.media_type === "tv" ? "TV" : "Movie", c.roleLabel].filter(Boolean).join(" · ")}
                                </Text>
                            </View>
                            {inPlex ? <Icon icon="mdi:check-circle" size={20} color={colors.primary.DEFAULT}/>
                                : tracked ? <Icon icon="mdi:clock-outline" size={20} color={colors.warning.DEFAULT}/> : null}
                        </Pressable>
                    );
                }}
            />
            <View className="absolute left-0 right-0" style={{top: insets.top}}>
                <Header floating/>
            </View>
        </View>
    );
}
