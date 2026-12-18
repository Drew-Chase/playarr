// A library on the TV, as the web's library page and the phone's LibraryView
// have it: tabs along the top (Recommended, Library, Collections, Playlists,
// Watchlist, Categories, Folders, and Clean up for people who may edit
// metadata), the Library tab first. Moving onto a tab shows it; a tab once
// shown stays drawn (hidden) while the library is open, so coming back to it
// finds focus, scroll and loaded pages where they were. While focus is deep in
// the grid the tabs fold away to show more posters, and come back as focus
// returns to the first row.
import {type ReactNode, useEffect, useRef, useState} from "react";
import {View} from "react-native";
import {itemTypesFor, type LibraryView, type PlexLibrary} from "@playarr/core";
import {tv} from "@playarr/theme";
import {type Category, plainView, useCan, useUser} from "@playarr/app-native";
import {LibraryTabs, type LibraryTabsHandle} from "./ui";
import {LibraryGrid} from "./LibraryGrid";
import {CategoriesTab, CleanupTab, CollectionsTab, FoldersTab, PlaylistsTab, RecommendedTab, WatchlistTab} from "./tabs";

export type LibraryTab = "recommended" | "library" | "collections" | "playlists" | "watchlist" | "categories" | "folders" | "cleanup";

/** The top of a library screen: under the top bar, with a little room for a focused tab's ring. */
export const LIBRARY_TOP = tv.nav.top - 8;

/** The tabs a library has, as on the web: only the grid for anything but movies and shows. */
export function useLibraryTabs(library: PlexLibrary | undefined) {
    const user = useUser();
    const can = useCan();
    const video = library?.type === "movie" || library?.type === "show";
    const tabs: { key: LibraryTab; title: string }[] = [{key: "library", title: "Library"}];
    if (video) {
        tabs.unshift({key: "recommended", title: "Recommended"});
        tabs.push({key: "collections", title: "Collections"}, {key: "playlists", title: "Playlists"});
        if (!user.isGuest) tabs.push({key: "watchlist", title: "Watchlist"});
        tabs.push({key: "categories", title: "Categories"}, {key: "folders", title: "Folders"});
        if (can("metadata.edit")) tabs.push({key: "cleanup", title: "Clean up"});
    }
    return tabs;
}

/**
 * Tabs that stay drawn once shown, the chosen one visible. A hidden tab can't
 * take focus, and a tab not yet shown loads nothing.
 */
function KeptTabs({tabs, selected, render}: { tabs: LibraryTab[]; selected: LibraryTab; render: (tab: LibraryTab, active: boolean) => ReactNode }) {
    const [seen, setSeen] = useState(() => new Set([selected]));
    if (!seen.has(selected)) setSeen(new Set(seen).add(selected));
    return (
        <>
            {tabs.filter(t => seen.has(t) || t === selected).map(t => (
                <View key={t} style={{flex: 1, display: t === selected ? "flex" : "none"}}>{render(t, t === selected)}</View>
            ))}
        </>
    );
}

export function LibraryScreen({library, initial}: { library: PlexLibrary; initial: LibraryView }) {
    const tabs = useLibraryTabs(library);
    const [tab, setTab] = useState<LibraryTab>("library");
    const [view, setView] = useState(initial);
    const [compact, setCompact] = useState(false);
    const shown = tabs.some(t => t.key === tab) ? tab : "library";
    const types = itemTypesFor(library.type);

    // A category opens the Library tab filtered by it. The value that had focus is hidden with its tab, so
    // focus goes to the Library tab at once, and on to the first title once the filtered grid has some
    const tabStrip = useRef<LibraryTabsHandle>(null);
    const [picked, setPicked] = useState(0);
    const [focusFirst, setFocusFirst] = useState(false);
    const pick = (c: Category) => {
        setView({...plainView(types[0].key), rules: [{field: c.field, op: "=", value: c.value}]});
        setTab("library");
        setFocusFirst(true);
        setPicked(n => n + 1);
    };
    useEffect(() => {
        if (picked) tabStrip.current?.focus("library");
    }, [picked]);

    const folded = compact && shown === "library";
    return (
        <View className="flex-1 bg-background" style={{paddingTop: LIBRARY_TOP}}>
            {tabs.length > 1 ? (
                <View style={{display: folded ? "none" : "flex", paddingBottom: 8}}>
                    <LibraryTabs ref={tabStrip} tabs={tabs} selected={shown} onChange={k => {
                        setCompact(false);
                        setTab(k as LibraryTab);
                    }}/>
                </View>
            ) : null}
            <View className="flex-1">
                <KeptTabs tabs={tabs.map(t => t.key)} selected={shown} render={(t, active) => {
                    switch (t) {
                        case "recommended": return <RecommendedTab library={library}/>;
                        case "collections": return <CollectionsTab library={library}/>;
                        case "playlists": return <PlaylistsTab library={library}/>;
                        case "watchlist": return <WatchlistTab library={library}/>;
                        case "categories": return <CategoriesTab library={library} onPick={pick}/>;
                        case "folders": return <FoldersTab library={library} active={active}/>;
                        case "cleanup": return <CleanupTab library={library}/>;
                        default: return <LibraryGrid library={library} view={view} onChange={setView} active={active} onCompact={setCompact}
                                                     focusFirst={focusFirst} onFocusFirst={setFocusFirst}/>;
                    }
                }}/>
            </View>
        </View>
    );
}
