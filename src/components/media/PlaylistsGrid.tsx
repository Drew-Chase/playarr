import {useNavigate} from "react-router-dom";
import {Icon} from "@iconify-icon/react";
import {formatDuration, plexImage} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import type {PlexPlaylist} from "../../lib/types.ts";

/** Playlists as a poster grid; each opens its playlist page. */
export default function PlaylistsGrid({playlists, isLoading, emptyHint}: {
    playlists: PlexPlaylist[];
    isLoading: boolean;
    /** What to say when there are none, for signed-in users. */
    emptyHint?: string;
}) {
    const navigate = useNavigate();
    const {isGuest} = useAuth();
    const list = playlists;
    const square = !!list.length && list.every(p => p.playlistType === "audio");
    return (
        <>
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
                            {emptyHint ?? "Open the ⋮ menu on any movie or episode and choose \"Add to Playlist…\", then \"New playlist\"."}
                        </p>
                    )}
                </div>
            ) : (
                <div className="grid-posters">
                    {list.map(p => {
                        const img = plexImage(p.composite || p.thumb, 300, square ? 300 : 450);
                        return (
                            <button
                                key={p.ratingKey}
                                type="button"
                                onClick={() => navigate(`/playlist/${p.ratingKey}`)}
                                className="group text-left transition-transform duration-200 hover:scale-105 focus-visible:outline-none"
                            >
                                <span className={`relative block rounded-xl overflow-hidden bg-content2 shadow-card ring-1 ring-white/5 group-focus-visible:ring-2 group-focus-visible:ring-primary ${square ? "aspect-square" : "aspect-[2/3]"}`}>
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
        </>
    );
}
