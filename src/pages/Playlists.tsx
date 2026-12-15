import {useState} from "react";
import {useNavigate} from "react-router-dom";
import {Button} from "@heroui/react";
import SmartListModal from "../components/media/SmartListModal.tsx";
import {Icon} from "@iconify-icon/react";
import {usePlaylists} from "../hooks/usePlex.ts";
import {formatDuration, plexImage} from "../lib/utils.ts";
import {useAuth} from "../providers/AuthProvider.tsx";

/** All of the signed-in user's video playlists. */
export default function Playlists() {
    const navigate = useNavigate();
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

            {isLoading ? (
                <div className="grid-posters">
                    {Array.from({length: 8}).map((_, i) => (
                        <div key={i}>
                            <div className="aspect-[2/3] rounded-xl bg-content2 animate-pulse"/>
                            <div className="mt-2 h-3 w-3/4 rounded-full bg-content2 animate-pulse"/>
                        </div>
                    ))}
                </div>
            ) : list.length === 0 ? (
                <div className="flex flex-col items-center text-center py-20 gap-2">
                    <Icon icon="mdi:playlist-plus" width="40" className="text-default-400"/>
                    <p className="font-semibold">No playlists yet</p>
                    {!isGuest && (
                        <p className="text-sm text-default-500 max-w-sm">
                            Open the ⋮ menu on any movie or episode and choose "Add to Playlist…", then "New playlist".
                        </p>
                    )}
                </div>
            ) : (
                <div className="grid-posters">
                    {list.map(p => {
                        const img = plexImage(p.composite || p.thumb, 300, 450);
                        return (
                            <button
                                key={p.ratingKey}
                                type="button"
                                onClick={() => navigate(`/playlist/${p.ratingKey}`)}
                                className="group text-left transition-transform duration-200 hover:scale-105 focus-visible:outline-none"
                            >
                                <span className="relative block aspect-[2/3] rounded-xl overflow-hidden bg-content2 shadow-card ring-1 ring-white/5 group-focus-visible:ring-2 group-focus-visible:ring-primary">
                                    {img ? (
                                        <img src={img} alt="" loading="lazy" className="w-full h-full object-cover"/>
                                    ) : (
                                        <span className="flex items-center justify-center w-full h-full text-default-400">
                                            <Icon icon={p.smart ? "mdi:playlist-star" : "mdi:playlist-play"} width="56"/>
                                        </span>
                                    )}
                                    <span className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>
                                </span>
                                <span className="block mt-2 px-1">
                                    <span className="block text-sm font-semibold truncate">{p.title}</span>
                                    <span className="block text-xs text-default-400 truncate">
                                        {p.leafCount ?? 0} {p.leafCount === 1 ? "item" : "items"}
                                        {p.duration ? ` · ${formatDuration(p.duration)}` : ""}
                                        {p.smart ? " · Smart" : ""}
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
