// A library as the web's library page has it: Recommended, the grid of
// posters (watch state, filters and the web's sorts, loaded a page at a time
// through the same browse API), Collections, Playlists, Watchlist,
// Categories, Folders and Clean up. The tabs swipe. The Movies and TV Shows
// tabs show it for every library of their kind, with a switch when there is
// more than one.
import {type ReactNode, useEffect, useRef, useState} from "react";
import {ActivityIndicator, FlatList, Pressable, ScrollView, type ScrollViewInstance, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {browseApi, DEFAULT_SORT, type LibraryView as BrowseView, type PlexLibrary, smartApi, type SmartRule, type Watch} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, PosterCard, Sheet, Skeleton, Tabs} from "@playarr/ui-native";
import {useItemMenu} from "./item/ItemMenuProvider";
import {Header} from "./Header";
import {itemHref, posterOf, progressOf, subtitleOf} from "./media";
import {Empty} from "./Page";
import {useCan, useUser} from "./session";
import {WatchlistGrid} from "./WatchlistGrid";
import {CategoriesTab, type Category, CleanupTab, CollectionsTab, FoldersTab, PlaylistsTab, RecommendedTab} from "./library/tabs";

const PAGE = 60;

/** The web's sorts (LibraryGrid), each with the direction it starts in. */
const SORTS: { key: string; title: string; desc?: boolean }[] = [
    {key: "titleSort", title: "Title"},
    {key: "year", title: "Year", desc: true},
    {key: "originallyAvailableAt", title: "Release date", desc: true},
    {key: "rating", title: "Critic rating", desc: true},
    {key: "audienceRating", title: "Audience rating", desc: true},
    {key: "userRating", title: "Your rating", desc: true},
    {key: "contentRating", title: "Content rating"},
    {key: "duration", title: "Duration", desc: true},
    {key: "addedAt", title: "Date added", desc: true},
    {key: "lastViewedAt", title: "Date viewed", desc: true},
    {key: "mediaHeight", title: "Resolution", desc: true},
    {key: "mediaBitrate", title: "Bitrate", desc: true},
    {key: "random", title: "Randomly"},
];

const WATCH: { key: "all" | Watch; title: string }[] = [
    {key: "all", title: "All"}, {key: "unwatched", title: "Unwatched"}, {key: "inProgress", title: "In progress"},
];

type Tab = "recommended" | "library" | "collections" | "playlists" | "watchlist" | "categories" | "folders" | "cleanup";

/** A filter as the phone shows it: the rule, and the names Plex gave its field and value. */
export interface Filter {
    rule: SmartRule;
    label: string;
}

function Grid({library, view}: { library: PlexLibrary; view: BrowseView }) {
    const router = useRouter();
    const menu = useItemMenu();
    const {width} = useWindowDimensions();
    // Three posters across a phone, more on a tablet
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    const cardWidth = Math.floor((width - 16 - (columns - 1) * 8) / columns);
    const random = view.sort === "random";
    const query = useInfiniteQuery({
        queryKey: ["plex", "library", library.key, "browse", "phone", JSON.stringify(view)],
        queryFn: ({pageParam}) => browseApi.page(library.key, view, pageParam, PAGE),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length && loaded < last.total ? loaded : undefined;
        },
        // A shuffled list stays as it is until it is shuffled again
        ...(random ? {staleTime: Infinity} : {}),
    });
    const items = query.data?.pages.flatMap(p => p.items) ?? [];
    const total = query.data?.pages[0]?.total;

    if (query.isError) {
        return <Empty title="Can't load this library"
                      text={view.rules.length ? "Plex may not know one of these filters." : (query.error as Error).message}/>;
    }
    return (
        <FlatList
            data={items}
            key={columns}
            numColumns={columns}
            keyExtractor={(i, n) => `${i.ratingKey}-${n}`}
            columnWrapperClassName="gap-2"
            contentContainerClassName="gap-3 px-2 pb-10"
            ListHeaderComponent={total != null ? <Text className="text-default-500 text-xs px-2">{total.toLocaleString()} titles</Text> : undefined}
            ListEmptyComponent={query.isLoading ? <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>
                : <Empty icon={<Icon icon="mdi:filter-off-outline" size={40} color={colors.default[400]}/>} title="Nothing here"
                         text={view.rules.length || view.watch ? "Nothing matches these filters." : undefined}/>}
            renderItem={({item}) => (
                <PosterCard width={cardWidth} title={item.title} subtitle={subtitleOf(item)} image={posterOf(item)}
                            progress={progressOf(item)} watched={!!item.viewCount && !item.viewOffset}
                            onPress={() => router.push(itemHref(item))}
                            onLongPress={() => menu(item)}/>
            )}
            onEndReachedThreshold={1.5}
            onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
            ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator className="py-6" color={colors.primary.DEFAULT}/> : undefined}
        />
    );
}

/** Watch state, filters and sort above the grid, as on the web's toolbar. */
function Toolbar({filters, watch, sort, onWatch, onFilters, onSort, onRemove}: {
    filters: Filter[]; watch?: Watch; sort: string;
    onWatch: (w?: Watch) => void; onFilters: () => void; onSort: () => void; onRemove: (i: number) => void;
}) {
    const [key] = sort.split(":");
    const title = SORTS.find(s => s.key === key)?.title ?? "Title";
    return (
        <View className="gap-2 pb-2">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-3 items-center">
                {WATCH.map(w => {
                    const on = (watch ?? "all") === w.key;
                    return <Button key={w.key} size="sm" pill variant={on ? "solid" : "flat"} color={on ? "primary" : "default"}
                                   onPress={() => onWatch(w.key === "all" ? undefined : w.key)}>{w.title}</Button>;
                })}
                <Button size="sm" pill variant="flat" icon="mdi:filter-variant" onPress={onFilters}>
                    {filters.length ? `Filters (${filters.length})` : "Filters"}
                </Button>
                <Button size="sm" pill variant="flat" icon="mdi:sort" onPress={onSort}>{title}</Button>
            </ScrollView>
            {filters.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-3">
                    {filters.map((f, i) => (
                        <Pressable key={`${f.rule.field}${f.rule.op}${f.rule.value}`} onPress={() => onRemove(i)} accessibilityRole="button"
                                   accessibilityLabel={`Remove filter ${f.label}`}
                                   className="flex-row items-center gap-1 h-8 pl-3 pr-2 rounded-full bg-primary/20">
                            <Text className="text-primary text-xs font-medium">{f.label}</Text>
                            <Icon icon="mdi:close" size={14} color={colors.primary.DEFAULT}/>
                        </Pressable>
                    ))}
                </ScrollView>
            ) : null}
        </View>
    );
}

/** Sort by a field, and which way. */
function SortSheet({sort, onChange, onClose}: { sort: string; onChange: (sort: string) => void; onClose: () => void }) {
    const [key, dir = "asc"] = sort.split(":");
    return (
        <Sheet isOpen onClose={onClose} title="Sort by">
            {key !== "random" ? (
                <Tabs tabs={[{key: "asc", title: "Ascending"}, {key: "desc", title: "Descending"}]} selected={dir}
                      onChange={d => onChange(`${key}:${d}`)}/>
            ) : null}
            <ScrollView style={{maxHeight: 420}}>
                {SORTS.map(s => (
                    <Pressable key={s.key} className="flex-row items-center justify-between py-3" accessibilityRole="button"
                               onPress={() => {
                                   onChange(s.key === "random" ? "random" : `${s.key}:${s.desc ? "desc" : "asc"}`);
                                   onClose();
                               }}>
                        <Text className={s.key === key ? "text-primary text-base font-medium" : "text-foreground text-base"}>{s.title}</Text>
                        {s.key === key ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                    </Pressable>
                ))}
            </ScrollView>
        </Sheet>
    );
}

const FIELDS: Record<string, { field: string; title: string }[]> = {
    movie: [{field: "genre", title: "Genre"}, {field: "decade", title: "Decade"}, {field: "year", title: "Year"},
        {field: "contentRating", title: "Content rating"}, {field: "collection", title: "Collection"}, {field: "director", title: "Director"},
        {field: "actor", title: "Actor"}, {field: "studio", title: "Studio"}, {field: "country", title: "Country"}, {field: "resolution", title: "Resolution"}],
    show: [{field: "show.genre", title: "Genre"}, {field: "show.network", title: "Network"}, {field: "show.decade", title: "Decade"},
        {field: "show.year", title: "Year"}, {field: "show.contentRating", title: "Content rating"}, {field: "show.actor", title: "Actor"},
        {field: "show.studio", title: "Studio"}, {field: "show.country", title: "Country"}],
};

/** Add a filter: a field, then one of its values. Several filters must all match, or any one of them. */
function FilterSheet({library, filters, matchAny, onAdd, onMatchAny, onClear, onClose}: {
    library: PlexLibrary; filters: Filter[]; matchAny: boolean;
    onAdd: (f: Filter) => void; onMatchAny: (any: boolean) => void; onClear: () => void; onClose: () => void;
}) {
    const fields = FIELDS[library.type] ?? [];
    const [field, setField] = useState(fields[0]?.field ?? "");
    const itemType = library.type === "show" ? "show" : "movie";
    const {data: values, isLoading} = useQuery({
        queryKey: ["plex", "filter-values", library.key, itemType, field],
        queryFn: () => smartApi.values(library.key, itemType, field),
        enabled: !!field,
        retry: false,
        staleTime: 300_000,
    });
    const fieldTitle = fields.find(f => f.field === field)?.title ?? field;
    const taken = new Set(filters.map(f => `${f.rule.field}=${f.rule.value}`));
    return (
        <Sheet isOpen onClose={onClose} title="Filters"
               actions={filters.length ? <Button variant="flat" color="danger" onPress={() => {
                   onClear();
                   onClose();
               }}>Clear all</Button> : undefined}>
            {filters.length > 1 ? (
                <Tabs tabs={[{key: "all", title: "Match all"}, {key: "any", title: "Match any"}]} selected={matchAny ? "any" : "all"}
                      onChange={k => onMatchAny(k === "any")}/>
            ) : null}
            <Tabs tabs={fields.map(f => ({key: f.field, title: f.title}))} selected={field} onChange={setField}/>
            {isLoading ? <ActivityIndicator className="py-8" color={colors.primary.DEFAULT}/> : (
                <FlatList style={{maxHeight: 360}} data={(values ?? []).slice(0, 300)} keyExtractor={v => v.value}
                          ListEmptyComponent={<Text className="text-default-500 text-sm text-center py-6">Nothing to filter by.</Text>}
                          renderItem={({item: v}) => {
                              const on = taken.has(`${field}=${v.value}`);
                              return (
                                  <Pressable disabled={on} className="flex-row items-center justify-between py-3" accessibilityRole="button"
                                             onPress={() => {
                                                 onAdd({rule: {field, op: "=", value: v.value}, label: `${fieldTitle}: ${v.title}`});
                                                 onClose();
                                             }}>
                                      <Text className={on ? "text-primary text-base" : "text-foreground text-base"} numberOfLines={1}>{v.title}</Text>
                                      {on ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                                  </Pressable>
                              );
                          }}/>
            )}
        </Sheet>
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
    const can = useCan();
    const [selected, setSelected] = useState<string>();
    const [tab, setTab] = useState<Tab>("library");
    const [sort, setSort] = useState(DEFAULT_SORT);
    const [watch, setWatch] = useState<Watch>();
    const [filters, setFilters] = useState<Filter[]>([]);
    const [matchAny, setMatchAny] = useState(false);
    const [sheet, setSheet] = useState<"sort" | "filters" | null>(null);
    const library = libraries.find(l => l.key === selected) ?? libraries[0];

    // A library that went away (or a first load) falls back to the first one
    useEffect(() => {
        if (selected && !libraries.some(l => l.key === selected)) setSelected(undefined);
    }, [libraries, selected]);
    // Filters belong to one library
    useEffect(() => setFilters([]), [library?.key]);

    const video = library?.type === "movie" || library?.type === "show";
    const tabs: { key: Tab; title: string }[] = [{key: "library", title: "Library"}];
    if (video) {
        tabs.unshift({key: "recommended", title: "Recommended"});
        tabs.push({key: "collections", title: "Collections"}, {key: "playlists", title: "Playlists"});
        if (!user.isGuest) tabs.push({key: "watchlist", title: "Watchlist"});
        tabs.push({key: "categories", title: "Categories"}, {key: "folders", title: "Folders"});
        if (can("metadata.edit")) tabs.push({key: "cleanup", title: "Clean up"});
    }
    const view: BrowseView = {
        itemType: library?.type === "show" ? "show" : "movie",
        rules: filters.map(f => f.rule),
        matchAny,
        watch,
        sort,
    };
    const pick = (c: Category) => {
        const fieldTitle = c.field.replace(/^show\./, "");
        setFilters([{rule: {field: c.field, op: "=", value: c.value}, label: `${fieldTitle[0].toUpperCase()}${fieldTitle.slice(1)}: ${c.title}`}]);
        setTab("library");
    };

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            {back ? <Header title={library?.title ?? title}
                            right={<Button variant="light" pill icon="mdi:magnify" accessibilityLabel="Search" onPress={() => router.push("/search")}/>}/> : (
                <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                    <Text className="text-foreground text-3xl font-bold">{title}</Text>
                    <Button variant="light" pill icon="mdi:magnify" accessibilityLabel="Search" onPress={() => router.push("/search")}/>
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
                <View className="px-3 pb-3">
                    <Tabs tabs={tabs} selected={tab} onChange={k => setTab(k as Tab)}/>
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
                <Pager key={library.key} pages={tabs.map(t => t.key)} selected={tab} onChange={k => setTab(k as Tab)}>
                    {key => {
                        switch (key as Tab) {
                            case "recommended": return <RecommendedTab library={library}/>;
                            case "collections": return <CollectionsTab library={library}/>;
                            case "playlists": return <PlaylistsTab library={library}/>;
                            case "watchlist": return <WatchlistGrid mediaType={library.type === "show" ? "tv" : "movie"}/>;
                            case "categories": return <CategoriesTab library={library} onPick={pick}/>;
                            case "folders": return <FoldersTab library={library}/>;
                            case "cleanup": return <CleanupTab library={library}/>;
                            default: return (
                                <View className="flex-1">
                                    <Toolbar filters={filters} watch={watch} sort={sort} onWatch={setWatch}
                                             onFilters={() => setSheet("filters")} onSort={() => setSheet("sort")}
                                             onRemove={i => setFilters(fs => fs.filter((_, n) => n !== i))}/>
                                    <Grid library={library} view={view}/>
                                </View>
                            );
                        }
                    }}
                </Pager>
            )}
            {sheet === "sort" ? <SortSheet sort={sort} onChange={setSort} onClose={() => setSheet(null)}/> : null}
            {sheet === "filters" && library ? (
                <FilterSheet library={library} filters={filters} matchAny={matchAny} onMatchAny={setMatchAny}
                             onAdd={f => setFilters(fs => [...fs, f])} onClear={() => setFilters([])} onClose={() => setSheet(null)}/>
            ) : null}
        </SafeAreaView>
    );
}
