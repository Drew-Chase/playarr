// A library as the web's library page has it: Recommended, the Library grid
// (watch state, the full filter rules, saved views, sort, Select and the A–Z
// strip, src/library/grid.tsx), Collections, Playlists, Watchlist,
// Categories, Folders and Clean up, with the Manage menu for people who may
// manage libraries. The tabs swipe. The Movies and TV Shows tabs show it for
// every library of their kind, with a switch when there is more than one.
import {type ReactNode, useEffect, useRef, useState} from "react";
import {ScrollView, type ScrollViewInstance, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView, useSafeAreaInsets} from "react-native-safe-area-context";
import {itemTypesFor, type LibraryView as BrowseView, type PlexLibrary} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, ScrollRow, Skeleton, Tabs} from "@playarr/ui-native";
import {Header} from "./Header";
import {Empty} from "./Page";
import {useCan, useUser} from "./session";
import {WatchlistGrid} from "./WatchlistGrid";
import {LibraryGrid} from "./library/grid";
import {ManageSheet, useLibraryActivity} from "./library/manage";
import {SmartListSheet, type SmartKind} from "./library/smart";
import {CategoriesTab, type Category, CleanupTab, CollectionsTab, FoldersTab, PlaylistsTab, RecommendedTab} from "./library/tabs";
import {fromQuery, plainView} from "./library/view";

type Tab = "recommended" | "library" | "collections" | "playlists" | "watchlist" | "categories" | "folders" | "cleanup";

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

/** The Manage button: Plex's progress on this library while it works on it. */
function ManageButton({library, onPress}: { library: PlexLibrary; onPress: () => void }) {
    const running = useLibraryActivity(library.key, true);
    return running ? (
        <Button size="sm" variant="flat" pill icon="mdi:cog-sync-outline" accessibilityLabel={`Manage library, ${running.title}`} onPress={onPress}>
            {running.progress >= 0 ? `${running.progress}%` : "Working…"}
        </Button>
    ) : <Button variant="light" pill icon="mdi:cog-outline" accessibilityLabel="Manage library" onPress={onPress}/>;
}

/**
 * One or more libraries of a kind. `title` is the tab's large title; with
 * `back` it is a pushed page with a back button instead. `query` opens
 * `queryKey`'s library on a view, in the web's query string form (a saved
 * view, or a deep link such as playarr://library/1?f=genre%3D12).
 */
export function LibraryView({libraries, title, back, loading, emptyText, query, queryKey}: {
    libraries: PlexLibrary[];
    title: string;
    back?: boolean;
    loading?: boolean;
    emptyText?: string;
    query?: string;
    queryKey?: string;
}) {
    const router = useRouter();
    const user = useUser();
    const can = useCan();
    const insets = useSafeAreaInsets();
    const [selected, setSelected] = useState<string>();
    const [tab, setTab] = useState<Tab>("library");
    // Each library keeps its own view while the screen is open
    const [views, setViews] = useState<Record<string, BrowseView>>({});
    const [manage, setManage] = useState(false);
    const [smart, setSmart] = useState<SmartKind | null>(null);
    const library = libraries.find(l => l.key === selected) ?? libraries[0];

    // A library that went away (or a first load) falls back to the first one
    useEffect(() => {
        if (selected && !libraries.some(l => l.key === selected)) setSelected(undefined);
    }, [libraries, selected]);

    const types = itemTypesFor(library?.type);
    const defaultType = types[0].key;
    const view: BrowseView = library ? views[library.key]
        ?? (query && library.key === queryKey ? fromQuery(query, defaultType, types.map(t => t.key)) : plainView(defaultType)) : plainView(defaultType);
    const setView = (v: BrowseView) => library && setViews(vs => ({...vs, [library.key]: v}));

    const video = library?.type === "movie" || library?.type === "show";
    const tabs: { key: Tab; title: string }[] = [{key: "library", title: "Library"}];
    if (video) {
        tabs.unshift({key: "recommended", title: "Recommended"});
        tabs.push({key: "collections", title: "Collections"}, {key: "playlists", title: "Playlists"});
        if (!user.isGuest) tabs.push({key: "watchlist", title: "Watchlist"});
        tabs.push({key: "categories", title: "Categories"}, {key: "folders", title: "Folders"});
        if (can("metadata.edit")) tabs.push({key: "cleanup", title: "Clean up"});
    }
    const pick = (c: Category) => {
        setView({...plainView(defaultType), rules: [{field: c.field, op: "=", value: c.value}]});
        setTab("library");
    };

    const actions = (
        <View className="flex-row items-center">
            {library && can("libraries.manage") ? <ManageButton library={library} onPress={() => setManage(true)}/> : null}
            <Button variant="light" pill icon="mdi:magnify" accessibilityLabel="Search" onPress={() => router.push("/search")}/>
        </View>
    );

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            {back ? <Header title={library?.title ?? title} right={actions}/> : (
                <View className="flex-row items-center justify-between pl-4 pr-2 pt-2 pb-1">
                    <Text className="text-foreground text-3xl font-bold">{title}</Text>
                    {actions}
                </View>
            )}
            {libraries.length > 1 ? (
                <ScrollRow contentContainerClassName="gap-2 px-4 pb-2">
                    {libraries.map(l => (
                        <Button key={l.key} size="sm" pill variant={l.key === library?.key ? "solid" : "flat"}
                                color={l.key === library?.key ? "primary" : "default"} onPress={() => setSelected(l.key)}>{l.title}</Button>
                    ))}
                </ScrollRow>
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
                            case "collections":
                                return <CollectionsTab library={library} onNewSmart={can("collections.manage") ? () => setSmart("collection") : undefined}/>;
                            case "playlists":
                                return <PlaylistsTab library={library} onNewSmart={!user.isGuest ? () => setSmart("playlist") : undefined}/>;
                            case "watchlist": return <WatchlistGrid mediaType={library.type === "show" ? "tv" : "movie"}/>;
                            case "categories": return <CategoriesTab library={library} onPick={pick}/>;
                            case "folders": return <FoldersTab library={library}/>;
                            case "cleanup": return <CleanupTab library={library}/>;
                            default: return <LibraryGrid library={library} view={view} onChange={setView} bottomInset={back ? insets.bottom : 0}/>;
                        }
                    }}
                </Pager>
            )}
            {manage && library ? <ManageSheet library={library} onClose={() => setManage(false)}/> : null}
            {smart && library ? <SmartListSheet kind={smart} library={library} onClose={() => setSmart(null)}/> : null}
        </SafeAreaView>
    );
}
