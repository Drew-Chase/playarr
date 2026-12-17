// A library as a grid of posters, loaded a page at a time, with the web's sorts.
import {useState} from "react";
import {ActivityIndicator, FlatList, Pressable, Text, useWindowDimensions, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useInfiniteQuery} from "@tanstack/react-query";
import {plexApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, PosterCard, Sheet} from "@playarr/ui-native";
import {Header} from "../../src/Header";
import {itemHref, posterOf, progressOf, subtitleOf} from "../../src/media";
import {Empty} from "../../src/Page";

const PAGE = 60;

const SORTS: { key: string; title: string; desc?: boolean }[] = [
    {key: "addedAt", title: "Date added", desc: true},
    {key: "titleSort", title: "Title"},
    {key: "year", title: "Year", desc: true},
    {key: "originallyAvailableAt", title: "Release date", desc: true},
    {key: "rating", title: "Critic rating", desc: true},
    {key: "audienceRating", title: "Audience rating", desc: true},
    {key: "lastViewedAt", title: "Date viewed", desc: true},
    {key: "duration", title: "Duration", desc: true},
    {key: "random", title: "Randomly"},
];

export default function Library() {
    const {key, title} = useLocalSearchParams<{ key: string; title?: string }>();
    const router = useRouter();
    const {width} = useWindowDimensions();
    const [sort, setSort] = useState(SORTS[0]);
    const [choosing, setChoosing] = useState(false);
    // Three posters across a phone, more on a tablet
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    const cardWidth = Math.floor((width - 16 - (columns - 1) * 8) / columns);
    const sortParam = sort.desc ? `${sort.key}:desc` : sort.key;

    const query = useInfiniteQuery({
        queryKey: ["plex", "library", key, "grid", sortParam],
        queryFn: ({pageParam}) => plexApi.getLibraryItems(key, pageParam, PAGE, sortParam),
        initialPageParam: 0,
        getNextPageParam: (last) => last.offset + last.items.length < last.totalSize ? last.offset + last.items.length : undefined,
        enabled: !!key,
    });
    const items = query.data?.pages.flatMap(p => p.items) ?? [];
    const total = query.data?.pages[0]?.totalSize;

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={title ?? "Library"}
                    right={<Button variant="light" size="sm" icon="mdi:sort" onPress={() => setChoosing(true)}>{sort.title}</Button>}/>
            {query.isError ? <Empty title="Can't load this library" text={(query.error as Error).message}/> : (
                <FlatList
                    data={items}
                    key={columns}
                    numColumns={columns}
                    keyExtractor={i => i.ratingKey}
                    columnWrapperClassName="gap-2"
                    contentContainerClassName="gap-3 px-2 pb-10"
                    ListHeaderComponent={total != null ? <Text className="text-default-500 text-xs px-2">{total} titles</Text> : undefined}
                    renderItem={({item}) => (
                        <PosterCard width={cardWidth} title={item.title} subtitle={subtitleOf(item)} image={posterOf(item)}
                                    progress={progressOf(item)} watched={!!item.viewCount && !item.viewOffset}
                                    onPress={() => router.push(itemHref(item))}/>
                    )}
                    onEndReachedThreshold={1.5}
                    onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
                    ListFooterComponent={query.isFetching ? <ActivityIndicator className="py-6" color={colors.primary.DEFAULT}/> : undefined}
                />
            )}
            <Sheet isOpen={choosing} onClose={() => setChoosing(false)} title="Sort by">
                <View>
                    {SORTS.map(s => (
                        <Pressable key={s.key} className="flex-row items-center justify-between py-3" accessibilityRole="button"
                                   onPress={() => {
                                       setSort(s);
                                       setChoosing(false);
                                   }}>
                            <Text className={s.key === sort.key ? "text-primary text-base font-medium" : "text-foreground text-base"}>{s.title}</Text>
                            {s.key === sort.key ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                        </Pressable>
                    ))}
                </View>
            </Sheet>
        </SafeAreaView>
    );
}
