import {useEffect, useState} from "react";
import {Icon} from "@iconify-icon/react";
import {coverUrl} from "../../lib/music.ts";
import type {PlexMediaItem} from "../../lib/types.ts";

/** Square cover art (round for artists), or a note in its place. Fills its parent. */
export default function Cover({item, size}: {
    item: PlexMediaItem;
    /** Pixels to ask Plex for. */
    size: number;
}) {
    const src = coverUrl(item, size);
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);
    return (
        <span className={`relative block w-full aspect-square overflow-hidden bg-content2 ring-1 ring-white/5 ${item.type === "artist" ? "rounded-full" : size <= 120 ? "rounded-md" : "rounded-xl"}`}>
            {src && !failed ? (
                <img src={src} alt="" loading="lazy" className="w-full h-full object-cover" onError={() => setFailed(true)}/>
            ) : (
                <span className="absolute inset-0 flex items-center justify-center text-default-400">
                    <Icon icon={item.type === "artist" ? "mdi:account-music" : item.type === "album" ? "mdi:album" : "mdi:music-note"} style={{fontSize: size <= 120 ? 22 : 56}}/>
                </span>
            )}
        </span>
    );
}
