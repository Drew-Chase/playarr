// Your watchlist: what's in Plex opens its page; what isn't yet opens its
// TMDB page, where it can be requested.
import {RefreshControl, FlatList, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import type {WatchlistEntry} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon, PosterCard} from "@playarr/ui-native";
import {art, tmdbArt} from "../../src/media";
import {Empty} from "../../src/Page";
import {useUser} from "../../src/session";
import {useWatchlist} from "../../src/watchlist";

export default function Watchlist() {
    const router = useRouter();
    const user = useUser();
    const {width} = useWindowDimensions();
    const {data, isLoading, isRefetching, refetch, error} = useWatchlist();
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    const cardWidth = Math.floor((width - 16 - (columns - 1) * 8) / columns);

    const open = (e: WatchlistEntry) => {
        const key = e.plex?.ratingKey ?? e.ratingKey;
        if (key) router.push({pathname: "/item/[id]", params: {id: key}});
        else if (e.tmdbId) router.push({pathname: "/tmdb/[type]/[id]", params: {type: e.mediaType, id: String(e.tmdbId)}});
    };

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <View className="px-4 pt-2 pb-3">
                <Text className="text-foreground text-3xl font-bold">Watchlist</Text>
            </View>
            {user.isGuest ? (
                <Empty icon={<Icon icon="mdi:bookmark-off-outline" size={40} color={colors.default[400]}/>}
                       title="Guests don't have a watchlist" text="Sign in with your own Plex account to keep one."/>
            ) : error ? <Empty title="Can't load your watchlist" text={(error as Error).message}/> : (
                <FlatList
                    data={data ?? []}
                    key={columns}
                    numColumns={columns}
                    keyExtractor={e => String(e.id)}
                    columnWrapperClassName="gap-2"
                    contentContainerClassName="gap-3 px-2 pb-10"
                    refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()}
                                                    tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]}
                                                    progressBackgroundColor={colors.content1}/>}
                    ListEmptyComponent={isLoading ? undefined : (
                        <Empty icon={<Icon icon="mdi:bookmark-plus-outline" size={40} color={colors.default[400]}/>}
                               title="Nothing saved yet" text="Tap the bookmark on a movie or show to save it for later."/>
                    )}
                    renderItem={({item: e}) => (
                        <PosterCard width={cardWidth} title={e.title}
                                    subtitle={e.plex || e.ratingKey ? (e.year ? String(e.year) : undefined) : "Not in Plex yet"}
                                    image={e.plex?.thumb ? art(e.plex.thumb) : tmdbArt(e.poster)}
                                    onPress={() => open(e)}/>
                    )}
                />
            )}
        </SafeAreaView>
    );
}
