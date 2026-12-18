// Search: your libraries first, then titles from TMDB that aren't in Plex yet
// (which can be requested). A TMDB title Plex has opens its Plex page.
import {useEffect, useState} from "react";
import {ActivityIndicator, Keyboard, ScrollView, Text, View} from "react-native";
import {useItemMenu} from "../src/item/ItemMenuProvider";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../src/Header";
import {useQuery} from "@tanstack/react-query";
import {plexApi, type PlexMediaItem, type TmdbItem, usePlexTmdbIndex, useTmdbSearch} from "@playarr/core";
import {colors} from "@playarr/theme";
import {HubRow, Icon, Input, PosterCard} from "@playarr/ui-native";
import {itemHref, posterOf, progressOf, subtitleOf, tmdbArt} from "@playarr/app-native";
import {Empty} from "../src/Page";

function useDebounced(value: string, ms = 350) {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setDebounced(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return debounced;
}

const yearOf = (t: TmdbItem) => (t.release_date || t.first_air_date || "").slice(0, 4);

export default function Search() {
    const router = useRouter();
    const menu = useItemMenu();
    const [text, setText] = useState("");
    const query = useDebounced(text.trim());
    const plex = useQuery({
        queryKey: ["plex", "search", query],
        queryFn: () => plexApi.search(query),
        enabled: query.length >= 2,
    });
    const tmdb = useTmdbSearch(query);
    const {data: index} = usePlexTmdbIndex();

    const hubs = (plex.data ?? []).filter(h => h.Metadata?.length && ["movie", "show", "episode"].includes(h.type));
    const openTmdb = (t: TmdbItem, type: "movie" | "tv") => {
        const ratingKey = index?.[type]?.[String(t.id)];
        if (ratingKey) router.push({pathname: "/item/[id]", params: {id: ratingKey}});
        else router.push({pathname: "/tmdb/[type]/[id]", params: {type, id: String(t.id)}});
    };
    const notInPlex = (list: TmdbItem[] | undefined, type: "movie" | "tv") =>
        (list ?? []).filter(t => !index?.[type]?.[String(t.id)]).slice(0, 20);
    const tmdbMovies = notInPlex(tmdb.data?.movies, "movie");
    const tmdbShows = notInPlex(tmdb.data?.tv, "tv");
    const searching = query.length >= 2 && (plex.isFetching || tmdb.isFetching);
    const nothing = query.length >= 2 && !searching && !hubs.length && !tmdbMovies.length && !tmdbShows.length;

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title="Search"/>
            <View className="px-4 pb-3">
                <Input value={text} onChangeText={setText} placeholder="Movies, shows, episodes" autoFocus
                       autoCorrect={false} returnKeyType="search" onSubmitEditing={() => Keyboard.dismiss()}/>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerClassName="pb-10 gap-2">
                {query.length < 2 ? (
                    <Empty icon={<Icon icon="mdi:magnify" size={40} color={colors.default[400]}/>} title="Find something to watch"
                           text="Search your libraries, and titles you could request."/>
                ) : null}
                {searching && !hubs.length ? <ActivityIndicator className="py-8" color={colors.primary.DEFAULT}/> : null}
                {hubs.map(h => (
                    <HubRow key={h.hubIdentifier} title={h.title} items={h.Metadata as PlexMediaItem[]} keyOf={i => i.ratingKey}
                            renderItem={item => (
                                <PosterCard title={item.type === "episode" ? item.title : item.title}
                                            subtitle={item.type === "episode" ? `${item.grandparentTitle} · ${subtitleOf(item)}` : subtitleOf(item)}
                                            image={posterOf(item)} progress={progressOf(item)}
                                            onPress={() => router.push(itemHref(item))}
                                            onLongPress={() => menu(item)}/>
                            )}/>
                ))}
                {tmdbMovies.length ? (
                    <HubRow title="Movies not in your libraries" items={tmdbMovies} keyOf={t => `m${t.id}`}
                            renderItem={t => <PosterCard title={t.title ?? ""} subtitle={yearOf(t)} image={tmdbArt(t.poster_path)}
                                                         onPress={() => openTmdb(t, "movie")}/>}/>
                ) : null}
                {tmdbShows.length ? (
                    <HubRow title="Shows not in your libraries" items={tmdbShows} keyOf={t => `t${t.id}`}
                            renderItem={t => <PosterCard title={t.name ?? ""} subtitle={yearOf(t)} image={tmdbArt(t.poster_path)}
                                                         onPress={() => openTmdb(t, "tv")}/>}/>
                ) : null}
                {nothing ? <Empty title={`Nothing found for "${query}"`} text="Check the spelling, or try fewer words."/> : null}
            </ScrollView>
        </SafeAreaView>
    );
}
