import {useParams, useSearchParams} from "react-router-dom";
import {Button, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {useLibraries, useLibraryPlaylists} from "../hooks/usePlex.ts";
import {useLibraryMaintenance, usePlexActivities} from "../hooks/useArr.ts";
import {useAuth} from "../providers/AuthProvider.tsx";
import LibraryGrid from "../components/library/LibraryGrid.tsx";
import {CategoriesTab, FoldersTab, RecommendedTab} from "../components/library/LibraryTabs.tsx";
import CleanupTab from "../components/library/CleanupTab.tsx";
import WatchlistTab from "../components/library/WatchlistTab.tsx";
import CollectionsGrid from "../components/media/CollectionsGrid.tsx";
import OptimizeModal from "../components/media/OptimizeModal.tsx";
import SmartListModal from "../components/media/SmartListModal.tsx";
import PlaylistsGrid from "../components/media/PlaylistsGrid.tsx";

/** Scan, refresh and analyze a whole library (owner only). */
function LibraryManageMenu({sectionKey, title, video}: { sectionKey: string; title: string; video: boolean }) {
    const [optimizing, setOptimizing] = useState(false);
    const {refresh, analyze, emptyTrash} = useLibraryMaintenance(sectionKey, title);
    const {data: activities} = usePlexActivities();
    const running = activities?.find(a => a.library_key === sectionKey);
    return (
        <>
        <Dropdown placement="bottom-end">
            <DropdownTrigger>
                <Button size="sm" radius="full" variant="flat" className="h-9 px-4 bg-content2/80 ring-1 ring-white/5 font-semibold"
                        startContent={<Icon icon="mdi:cog-outline" width="16" className="text-default-500"/>}
                        isLoading={refresh.isPending || analyze.isPending || emptyTrash.isPending}>
                    {running ? <span className="tabular-nums" title={running.title}>{running.progress >= 0 ? `${running.progress}%` : "Working…"}</span> : "Manage"}
                </Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="Manage library" onAction={(k) => {
                if (k === "scan") refresh.mutate(false);
                if (k === "refresh") refresh.mutate(true);
                if (k === "analyze") analyze.mutate();
                if (k === "trash") emptyTrash.mutate();
                if (k === "optimize") setOptimizing(true);
            }} disabledKeys={video ? [] : ["optimize"]}>
                <DropdownItem key="scan" startContent={<Icon icon="mdi:folder-search-outline" width="18"/>}
                              description="Find new and removed files">
                    Scan Library Files
                </DropdownItem>
                <DropdownItem key="refresh" startContent={<Icon icon="mdi:database-refresh-outline" width="18"/>}
                              description="Replace details that aren't locked; slow on big libraries">
                    Refresh All Metadata
                </DropdownItem>
                <DropdownItem key="analyze" startContent={<Icon icon="mdi:chart-timeline-variant" width="18"/>}
                              description="Read every file's streams and bitrate">
                    Analyze Library
                </DropdownItem>
                <DropdownItem key="trash" startContent={<Icon icon="mdi:trash-can-outline" width="18"/>}
                              description="Remove items whose files are gone">
                    Empty Trash
                </DropdownItem>
                <DropdownItem key="optimize" startContent={<Icon icon="mdi:movie-cog-outline" width="18"/>}
                              description="Have Plex convert its videos ahead of time">
                    Optimize Library…
                </DropdownItem>
            </DropdownMenu>
        </Dropdown>
        {optimizing && <OptimizeModal title={title} source={{library: sectionKey}} section={sectionKey} many onClose={() => setOptimizing(false)}/>}
        </>
    );
}

type View = "recommended" | "library" | "collections" | "playlists" | "watchlist" | "categories" | "folders" | "cleanup";

export default function Library() {
    const {key = ""} = useParams<{ key: string }>();
    const {can, isGuest} = useAuth();
    const {data: libraries, isLoading} = useLibraries();
    const library = libraries?.find(l => l.key === key);
    const [params, setParams] = useSearchParams();
    const [newSmart, setNewSmart] = useState<"collection" | "playlist" | null>(null);
    const [count, setCount] = useState("");

    const video = library?.type === "movie" || library?.type === "show";
    const tabs: [View, string][] = [["library", "Library"]];
    const musical = library?.type === "artist";
    if (video || musical) tabs.unshift(["recommended", "Recommended"]);
    if (video) tabs.push(["collections", "Collections"]);
    if (video || musical) tabs.push(["playlists", "Playlists"]);
    if (video && !isGuest) tabs.push(["watchlist", "Watchlist"]);
    if (video || musical) tabs.push(["categories", "Categories"], ["folders", "Folders"]);
    if (video && can("metadata.edit")) tabs.push(["cleanup", "Clean up"]);
    const view = tabs.find(([k]) => k === params.get("tab"))?.[0] ?? "library";
    const playlists = useLibraryPlaylists(view === "playlists" ? key : "", musical ? "audio" : "video");

    const libIcon = library?.type === "movie" ? "mdi:movie-open" : library?.type === "show" ? "mdi:television-classic" : musical ? "mdi:music" : "mdi:folder-play";

    return (
        <div className="relative px-4 md:px-12 lg:px-16 pt-6 pb-12">
            {/* Library header */}
            <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
                <div className="flex items-center gap-4 min-w-0">
                    <div className="hidden sm:flex w-12 h-12 rounded-2xl bg-primary/15 text-primary items-center justify-center ring-1 ring-primary/25 shrink-0">
                        <Icon icon={libIcon} width="26"/>
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-2xl md:text-3xl font-extrabold truncate">{library?.title || "Library"}</h1>
                        <p className="text-sm text-default-500 mt-0.5 min-h-5">{view === "library" ? count : ""}</p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    {view === "collections" && can("collections.manage") && (
                        <Button size="sm" radius="full" color="primary" variant="flat" className="h-9 px-4 font-semibold"
                                startContent={<Icon icon="mdi:auto-fix" width="16"/>} onPress={() => setNewSmart("collection")}>
                            New smart collection
                        </Button>
                    )}
                    {view === "playlists" && !isGuest && (
                        <Button size="sm" radius="full" color="primary" variant="flat" className="h-9 px-4 font-semibold"
                                startContent={<Icon icon="mdi:auto-fix" width="16"/>} onPress={() => setNewSmart("playlist")}>
                            New smart playlist
                        </Button>
                    )}
                    {can("libraries.manage") && key && <LibraryManageMenu video={video} sectionKey={key} title={library?.title ?? "the library"}/>}
                </div>
            </div>

            {tabs.length > 1 && (
                <div className="mb-2 -mt-2 overflow-x-auto">
                    <Tabs aria-label="Library view" variant="underlined" color="primary" selectedKey={view}
                          classNames={{tabList: "px-0", tab: "px-0 mr-6 h-10", tabContent: "font-semibold", cursor: "w-full"}}
                          onSelectionChange={k => k !== view && setParams(k === "library" ? {} : {tab: String(k)}, {replace: true})}>
                        {tabs.map(([k, title]) => <Tab key={k} title={title}/>)}
                    </Tabs>
                </div>
            )}

            {!library ? (
                isLoading
                    ? <div className="flex justify-center py-20"><Spinner/></div>
                    : <p className="py-20 text-center text-default-500">There is no library here, or it isn't shared with you.</p>
            ) : view === "collections" ? <CollectionsGrid sectionId={key}/> : view === "playlists" ? (
                <PlaylistsGrid playlists={playlists.data ?? []} isLoading={playlists.isLoading}
                               emptyHint="Choose Select to pick titles and add them to a new playlist, or make a smart playlist that fills itself from rules."/>
            ) : view === "watchlist" ? <WatchlistTab mediaType={library.type === "movie" ? "movie" : "tv"}/>
                : view === "cleanup" ? <CleanupTab key={key} library={library}/>
                : view === "recommended" ? <RecommendedTab key={key} library={library}/>
                : view === "categories" ? <CategoriesTab key={key} library={library}/>
                    : view === "folders" ? <FoldersTab key={key} library={library}/>
                        : <LibraryGrid key={key} library={library} onCount={setCount}/>}

            {newSmart && key && <SmartListModal kind={newSmart} sectionId={key} onClose={() => setNewSmart(null)}/>}
        </div>
    );
}
