// A library as a grid of posters, loaded a page at a time with the web's
// sorts, and a Watchlist tab with the movies or shows you've saved, as on the
// web's library page. The Movies and TV Shows tabs show it for every library
// of their kind, with a switch when there is more than one.
import {type ReactNode, useEffect, useRef, useState} from "react";
import {ActivityIndicator, FlatList, Pressable, ScrollView, type ScrollViewInstance, Text, useWindowDimensions, View} from "react-native";
import {useItemMenu} from "./item/ItemMenuProvider";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useInfiniteQuery} from "@tanstack/react-query";
import {plexApi, type PlexLibrary} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, PosterCard, Sheet, Skeleton, Tabs} from "@playarr/ui-native";
import {Header} from "./Header";
import {itemHref, posterOf, progressOf, subtitleOf} from "./media";
import {Empty} from "./Page";
import {useUser} from "./session";
import {WatchlistGrid} from "./WatchlistGrid";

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

type View_ = "library" | "watchlist";

function Grid({library, sortParam}: { library: string; sortParam: string }) {
    const router = useRouter();
    const menu = useItemMenu();
    const {width} = useWindowDimensions();
    // Three posters across a phone, more on a tablet
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    const cardWidth = Math.floor((width - 16 - (columns - 1) * 8) / columns);
    const query = useInfiniteQuery({
        queryKey: ["plex", "library", library, "grid", sortParam],
        queryFn: ({pageParam}) => plexApi.getLibraryItems(library, pageParam, PAGE, sortParam),
        initialPageParam: 0,
        getNextPageParam: (last) => last.offset + last.items.length < last.totalSize ? last.offset + last.items.length : undefined,
    });
    const items = query.data?.pages.flatMap(p => p.items) ?? [];
    const total = query.data?.pages[0]?.totalSize;

    if (query.isError) return <Empty title="Can't load this library" text={(query.error as Error).message}/>;
    return (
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
                            onPress={() => router.push(itemHref(item))}
                            onLongPress={() => menu(item)}/>
            )}
            onEndReachedThreshold={1.5}
            onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
            ListFooterComponent={query.isFetching ? <ActivityIndicator className="py-6" color={colors.primary.DEFAULT}/> : undefined}
        />
    );
}

/**
 * Tabs side by side that a swipe moves between, kept in step with the tab row.
 * A page is drawn once it has been shown, so an unopened tab loads nothing.
 */
function Pager({pages, selected, onChange, children}: {
    pages: string[];
    selected: string;
    onChange: (key: string) => void;
    children: (key: string) => ReactNode;
}) {
    const {width} = useWindowDimensions();
    const ref = useRef<ScrollViewInstance>(null);
    const [seen, setSeen] = useState(() => new Set([selected]));
    const index = Math.max(0, pages.indexOf(selected));
    useEffect(() => {
        setSeen(s => s.has(selected) ? s : new Set(s).add(selected));
        ref.current?.scrollTo({x: index * width, animated: true});
    }, [selected, index, width]);
    if (pages.length < 2) return <View className="flex-1">{children(pages[0] ?? selected)}</View>;
    return (
        <ScrollView ref={ref} horizontal pagingEnabled showsHorizontalScrollIndicator={false} className="flex-1"
                    contentOffset={{x: index * width, y: 0}} keyboardShouldPersistTaps="handled"
                    onMomentumScrollEnd={e => {
                        const key = pages[Math.round(e.nativeEvent.contentOffset.x / width)];
                        if (key && key !== selected) onChange(key);
                    }}>
            {pages.map(key => (
                <View key={key} style={{width}} className="flex-1">{seen.has(key) ? children(key) : null}</View>
            ))}
        </ScrollView>
    );
}

/**
 * One or more libraries of a kind. `title` is the tab's large title; with
 * `back` it is a pushed page with a back button instead.
 */
export function LibraryView({libraries, title, back, loading, emptyText}: {
    libraries: PlexLibrary[];
    title: string;
    back?: boolean;
    loading?: boolean;
    emptyText?: string;
}) {
    const router = useRouter();
    const user = useUser();
    const [selected, setSelected] = useState<string>();
    const [view, setView] = useState<View_>("library");
    const [sort, setSort] = useState(SORTS[0]);
    const [choosing, setChoosing] = useState(false);
    const library = libraries.find(l => l.key === selected) ?? libraries[0];
    const sortParam = sort.desc ? `${sort.key}:desc` : sort.key;

    // A library that went away (or a first load) falls back to the first one
    useEffect(() => {
        if (selected && !libraries.some(l => l.key === selected)) setSelected(undefined);
    }, [libraries, selected]);

    const actions = (
        <View className="flex-row items-center">
            {view === "library" && library ? (
                <Button variant="light" size="sm" icon="mdi:sort" accessibilityLabel={`Sort: ${sort.title}`} onPress={() => setChoosing(true)}>
                    {back ? sort.title : undefined}
                </Button>
            ) : null}
            <Button variant="light" pill icon="mdi:magnify" accessibilityLabel="Search" onPress={() => router.push("/search")}/>
        </View>
    );
    const tabs: { key: View_; title: string }[] = [{key: "library", title: "Library"}];
    if (!user.isGuest) tabs.push({key: "watchlist", title: "Watchlist"});

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            {back ? <Header title={library?.title ?? title} right={actions}/> : (
                <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                    <Text className="text-foreground text-3xl font-bold">{title}</Text>
                    {actions}
                </View>
            )}
            {libraries.length > 1 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0" contentContainerClassName="gap-2 px-4 pb-2">
                    {libraries.map(l => (
                        <Button key={l.key} size="sm" pill variant={l.key === library?.key ? "solid" : "flat"}
                                color={l.key === library?.key ? "primary" : "default"} onPress={() => setSelected(l.key)}>{l.title}</Button>
                    ))}
                </ScrollView>
            ) : null}
            {tabs.length > 1 ? (
                <View className="px-4 pb-3">
                    <Tabs tabs={tabs} selected={view} onChange={k => setView(k as View_)}/>
                </View>
            ) : null}
            {loading ? (
                <View className="flex-row flex-wrap gap-2 px-2">
                    {[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} width={120} height={180} rounded={14}/>)}
                </View>
            ) : !library ? (
                <Empty icon={<Icon icon="mdi:folder-off-outline" size={40} color={colors.default[400]}/>}
                       title="No library here" text={emptyText}/>
            ) : (
                <Pager pages={tabs.map(t => t.key)} selected={view} onChange={k => setView(k as View_)}>
                    {key => key === "watchlist"
                        ? <WatchlistGrid mediaType={library.type === "show" ? "tv" : "movie"}/>
                        : <Grid key={library.key} library={library.key} sortParam={sortParam}/>}
                </Pager>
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
