// A library with made-up titles, for looking around before signing in: the
// tabs, the buttons, the poster grid and the A–Z rail, laid out as the real
// one, so focus, the rail's jump and Back can be tried without a server. The
// buttons say what they do once a server is connected.
import {useMemo, useRef, useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {tv} from "@playarr/theme";
import {Button, type FocusGridHandle, PosterCard, toast} from "@playarr/ui-native";
import {Empty} from "../Page";
import {FocusRow} from "../tv";
import {comingLater, LATER, PosterGrid} from "../ui";
import {SAMPLE_LIBRARY} from "../home/sample";
import {LetterRail, RAIL_WIDTH, railActive, railIndex} from "./LetterRail";
import {LIBRARY_TOP} from "./LibraryScreen";
import {LibraryTabs} from "./ui";

const TABS = [
    {key: "recommended", title: "Recommended"}, {key: "library", title: "Library"}, {key: "collections", title: "Collections"},
    {key: "playlists", title: "Playlists"}, {key: "watchlist", title: "Watchlist"}, {key: "categories", title: "Categories"},
    {key: "folders", title: "Folders"},
];

const needsServer = () => toast("Sample titles can't be filtered or sorted. Connect to a server to browse your own.");

export function SampleLibrary({libraryKey}: { libraryKey: string }) {
    const router = useRouter();
    const [tab, setTab] = useState("library");
    const [top, setTop] = useState(0);
    const grid = useRef<FocusGridHandle>(null);
    const titles = useMemo(() => [...SAMPLE_LIBRARY].sort((a, b) => a.title.localeCompare(b.title)), []);
    // Where each first letter starts, as Plex reports it for a real library
    const letters = useMemo(() => {
        const out: { letter: string; index: number }[] = [];
        titles.forEach((m, i) => {
            const letter = m.title.replace(/^(the|a|an)\s+/i, "").charAt(0).toUpperCase();
            if (out[out.length - 1]?.letter !== letter) out.push({letter, index: i});
        });
        return out;
    }, [titles]);
    const railAt = useMemo(() => railIndex(letters), [letters]);
    return (
        <View className="flex-1 bg-background" style={{paddingTop: LIBRARY_TOP}}>
            <View style={{paddingBottom: 8}}><LibraryTabs tabs={TABS} selected={tab} onChange={setTab}/></View>
            {tab !== "library" ? (
                <Empty icon="mdi:lan-connect" title="Nothing here in the sample" text="Connect to a server to see this tab for your own library."/>
            ) : (
                <View className="flex-1">
                    <FocusRow style={{flexDirection: "row", gap: 12, paddingHorizontal: tv.safe.horizontal, paddingBottom: 4}}>
                        <Button variant="flat" pill icon="mdi:filter-variant" onPress={needsServer}>Filters</Button>
                        <Button variant="flat" pill icon="mdi:sort-ascending" onPress={needsServer}>Title</Button>
                        <Button variant="flat" pill icon="mdi:eye-outline" onPress={needsServer}>All</Button>
                        <Button variant="flat" pill icon="mdi:bookmark-outline" onPress={needsServer}>Views</Button>
                        <Button variant="flat" pill icon="mdi:checkbox-multiple-marked-outline" onPress={needsServer}>Select</Button>
                    </FocusRow>
                    <View className="flex-1">
                        <PosterGrid ref={grid} data={titles} keyOf={m => m.id} trailing={RAIL_WIDTH} restoreKey={`library:${libraryKey}:sample`}
                                    onViewableRange={first => setTop(first)}
                                    renderItem={({item: m, width, focusRef, preferredFocus}) => (
                                        <PosterCard ref={focusRef} hasTVPreferredFocus={preferredFocus} width={width} title={m.title} subtitle={String(m.year)}
                                                    progress={m.progress} watched={m.watched} onLongPress={() => comingLater(LATER.menu)}
                                                    onPress={() => router.push({pathname: "/item/[id]", params: {id: `sample-${m.id}`, title: m.title}})}/>
                                    )}/>
                        <View className="absolute top-0 bottom-0" style={{right: tv.safe.horizontal - 8, width: RAIL_WIDTH}}>
                            <LetterRail index={railAt} active={railActive(letters, top)}
                                        onPreview={at => grid.current?.scrollToIndex(at, false)}
                                        onJump={at => grid.current?.focusIndex(at)}/>
                        </View>
                    </View>
                </View>
            )}
        </View>
    );
}
