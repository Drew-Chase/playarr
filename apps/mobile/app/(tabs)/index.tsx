// Home: what you're in the middle of, your watchlist, what's new, and each
// library's latest, as rows like the web's Home. The libraries themselves are
// the Movies and TV Shows tabs.
import {useState} from "react";
import {RefreshControl, ScrollView, Text, View} from "react-native";
import {useItemMenu} from "../../src/item/ItemMenuProvider";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useQueryClient} from "@tanstack/react-query";
import {type PlexLibrary, type PlexMediaItem, useContinueWatching, useLibraries, useLibraryRecent, useRecentlyAdded} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, HubRow, PosterCard, Skeleton} from "@playarr/ui-native";
import {itemHref, posterOf, progressOf, subtitleOf} from "../../src/media";
import {Empty} from "../../src/Page";
import {useUser} from "../../src/session";
import {useWatchlist} from "../../src/watchlist";
import {entryImage, entrySubtitle, useOpenEntry} from "../../src/WatchlistGrid";

/** A row of posters, as on the web: an episode shows its show's poster, then the episode's title and number. */
function ItemRow({title, items, onSeeAll, continueWatching}: { title: string; items: PlexMediaItem[] | undefined; onSeeAll?: () => void; continueWatching?: boolean }) {
    const router = useRouter();
    const menu = useItemMenu();
    if (!items) {
        return (
            <View className="gap-3 px-4 py-2">
                <Skeleton width={160} height={20}/>
                <View className="flex-row gap-3">
                    {[0, 1, 2].map(i => <Skeleton key={i} width={134} height={200} rounded={14}/>)}
                </View>
            </View>
        );
    }
    if (!items.length) return null;
    return (
        <HubRow title={title} items={items} keyOf={i => i.ratingKey} onSeeAll={onSeeAll}
                renderItem={item => {
                    const episode = item.type === "episode";
                    return (
                        <PosterCard title={episode ? item.grandparentTitle ?? item.title : item.title}
                                    subtitle={episode ? item.title : subtitleOf(item)}
                                    detail={episode ? subtitleOf(item) : undefined}
                                    image={posterOf(item)} progress={progressOf(item)}
                                    watched={!!item.viewCount && !item.viewOffset}
                                    onPress={() => router.push(itemHref(item))}
                                    onLongPress={() => menu(item, {inContinueWatching: continueWatching})}/>
                    );
                }}/>
    );
}

/** Your watchlist, as on the web's Home. */
function WatchlistRow() {
    const router = useRouter();
    const user = useUser();
    const open = useOpenEntry();
    const {data} = useWatchlist();
    if (user.isGuest || !data?.length) return null;
    return (
        <HubRow title="Watchlist" items={data.slice(0, 20)} keyOf={e => String(e.id)} onSeeAll={() => router.push("/watchlist")}
                renderItem={e => <PosterCard title={e.title} subtitle={entrySubtitle(e)} image={entryImage(e)} onPress={() => open(e)}/>}/>
    );
}

function LibraryRow({library}: { library: PlexLibrary }) {
    const router = useRouter();
    const {data} = useLibraryRecent(library.key);
    return (
        <ItemRow title={`New in ${library.title}`} items={data}
                 onSeeAll={() => router.push({pathname: "/library/[key]", params: {key: library.key, title: library.title}})}/>
    );
}

export default function Home() {
    const router = useRouter();
    const qc = useQueryClient();
    const [refreshing, setRefreshing] = useState(false);
    const libraries = useLibraries();
    const continueWatching = useContinueWatching();
    const recent = useRecentlyAdded();

    const refresh = async () => {
        setRefreshing(true);
        await qc.invalidateQueries({queryKey: ["plex"]});
        setRefreshing(false);
    };

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <ScrollView contentContainerClassName="pb-10 gap-2"
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh}
                                                        tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]}
                                                        progressBackgroundColor={colors.content1}/>}>
                <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                    <Text className="text-foreground text-3xl font-bold">Home</Text>
                    <Button variant="light" pill icon="mdi:magnify" accessibilityLabel="Search" onPress={() => router.push("/search")}/>
                </View>
                {libraries.isError ? (
                    <Empty title="Can't reach Playarr" text={(libraries.error as Error).message}/>
                ) : (
                    <>
                        <ItemRow title="Continue watching" items={continueWatching.data} continueWatching/>
                        <WatchlistRow/>
                        <ItemRow title="Recently added" items={recent.data}/>
                        {libraries.data?.map(l => <LibraryRow key={l.key} library={l}/>)}
                    </>
                )}
            </ScrollView>
        </SafeAreaView>
    );
}
