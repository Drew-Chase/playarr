import {useState} from "react";
import {Button} from "@heroui/react";
import SmartListModal from "../components/media/SmartListModal.tsx";
import {Icon} from "@iconify-icon/react";
import {usePlaylists} from "../hooks/usePlex.ts";
import PlaylistsGrid from "../components/media/PlaylistsGrid.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";

/** All of the signed-in user's video playlists. */
export default function Playlists() {
    const {isGuest} = useAuth();
    const {data: playlists, isLoading} = usePlaylists();
    const list = (playlists ?? []).filter(p => !p.playlistType || p.playlistType === "video");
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

            <PlaylistsGrid playlists={list} isLoading={isLoading}/>
        </div>
    );
}
