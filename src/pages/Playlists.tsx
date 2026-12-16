import {useState} from "react";
import {Button, Tab, Tabs} from "@heroui/react";
import {useSearchParams} from "react-router-dom";
import SmartListModal from "../components/media/SmartListModal.tsx";
import {Icon} from "@iconify-icon/react";
import {useLibraries, usePlaylists} from "../hooks/usePlex.ts";
import PlaylistsGrid from "../components/media/PlaylistsGrid.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";

/** All of the signed-in user's playlists. Plex keeps video and music apart. */
export default function Playlists() {
    const {isGuest} = useAuth();
    const [params, setParams] = useSearchParams();
    const {data: libraries} = useLibraries();
    const musical = !!libraries?.some(l => l.type === "artist");
    const kind = musical && params.get("show") === "music" ? "audio" : "video";
    const {data: playlists, isLoading} = usePlaylists(kind);
    const list = (playlists ?? []).filter(p => !p.playlistType || p.playlistType === kind);
    const [newSmart, setNewSmart] = useState(false);

    return (
        <div className="px-6 md:px-12 lg:px-16 pt-24 pb-12">
            <div className="flex items-center gap-3 mb-8">
                <span className="w-11 h-11 rounded-xl bg-primary/15 text-primary flex items-center justify-center">
                    <Icon icon="mdi:playlist-play" width="26"/>
                </span>
                <div>
                    <h1 className="text-2xl font-bold">Playlists</h1>
                    {!isLoading && <p className="text-sm text-default-500">{list.length} {list.length === 1 ? "playlist" : "playlists"}</p>}
                </div>
                {!isGuest && (
                    <Button className="ml-auto font-semibold" radius="full" color="primary" variant="flat"
                            startContent={<Icon icon="mdi:auto-fix" width="18"/>} onPress={() => setNewSmart(true)}>
                        New smart playlist
                    </Button>
                )}
            </div>
            {newSmart && <SmartListModal kind="playlist" onClose={() => setNewSmart(false)}/>}

            {musical && (
                <Tabs aria-label="Kind" radius="full" size="sm" color="primary" className="mb-6" selectedKey={kind}
                      onSelectionChange={k => k !== kind && setParams(k === "audio" ? {show: "music"} : {}, {replace: true})}
                      classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                    <Tab key="video" title="Video"/>
                    <Tab key="audio" title="Music"/>
                </Tabs>
            )}
            <PlaylistsGrid playlists={list} isLoading={isLoading}/>
        </div>
    );
}
