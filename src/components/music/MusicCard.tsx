import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Link} from "react-router-dom";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {usePlayActions} from "../../hooks/usePlayActions.ts";
import {musicPath, trackArtist} from "../../lib/music.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import ItemMenu from "../media/ItemMenu.tsx";
import Cover from "./Cover.tsx";

/** An artist, album or track as a card: square cover, round for artists. */
export default function MusicCard({item, width, byYear}: {
    item: PlexMediaItem;
    width?: number;
    /** On the artist's own page, where albums are told apart by year. */
    byYear?: boolean;
}) {
    const menu = useCardMenu();
    const playback = usePlayActions(item);
    const round = item.type === "artist";
    const below = item.type === "album" ? (byYear ? String(item.year || "") : [item.parentTitle, item.year].filter(Boolean).join(" · "))
        : item.type === "track" ? trackArtist(item) : "Artist";
    const path = musicPath(item);
    return (
        <div className="group relative" style={{width}} onContextMenu={menu.onContextMenu} data-href={path}>
            <div className="relative">
                <Link to={path} aria-label={item.title} className={`block focus-visible:outline-2 focus-visible:outline-primary ${round ? "rounded-full" : "rounded-xl"}`}>
                    <Cover item={item} size={400}/>
                    <span className={`absolute inset-0 transition-all bg-black/0 group-hover:bg-black/30 group-hover:ring-2 ring-primary/70 ${round ? "rounded-full" : "rounded-xl"}`}/>
                </Link>
                <button type="button" onClick={() => void playback.play()} aria-label={`Play ${item.title}`}
                        className={`absolute w-11 h-11 rounded-full bg-primary text-black flex items-center justify-center shadow-lg transition opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0 focus-visible:outline-2 focus-visible:outline-white ${round ? "bottom-[6%] right-[6%]" : "bottom-2 right-2"}`}>
                    <Icon icon="mdi:play" width="26"/>
                </button>
                <div className={`absolute top-1 right-1 z-10 transition-opacity focus-within:opacity-100 ${menu.visibility}`}>
                    <ItemMenu item={item} isWatched={false} playback={playback} dropdownProps={menu.dropdownProps}>
                        <Button isIconOnly size="sm" variant="flat" radius="full" aria-label={`Actions for ${item.title}`} className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7">
                            <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                        </Button>
                    </ItemMenu>
                </div>
            </div>
            <div className={`mt-2 px-1 ${round ? "text-center" : ""}`}>
                <p className="text-sm font-semibold truncate" title={item.title}>{item.title}</p>
                <p className="text-xs text-default-400 truncate">{below}</p>
            </div>
        </div>
    );
}
