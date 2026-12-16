import {useEffect, useRef} from "react";
import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Link} from "react-router-dom";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {usePlayActions} from "../../hooks/usePlayActions.ts";
import {music, trackArtist, useMusic} from "../../lib/music.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import {formatTimestamp} from "../../lib/utils.ts";
import ItemMenu from "../media/ItemMenu.tsx";
import Cover from "./Cover.tsx";

/** Height of a row with a cover, for lists that only draw what's on screen. */
export const TRACK_ROW = 56;

/** One track: a click plays it, ⋮ and right-click open its menu. */
export function TrackRow({track, number, cover, album, artist = true, highlight, onPlay}: {
    track: PlexMediaItem;
    /** Shown in front; its track number or place in the list. */
    number?: number;
    cover?: boolean;
    /** Name the album, for lists that aren't one. */
    album?: boolean;
    /** Name the performer under the title. */
    artist?: boolean;
    /** Scrolled to and marked, when a link points at this track. */
    highlight?: boolean;
    onPlay: () => void;
}) {
    const current = useMusic(s => s.queue[s.index]?.track.ratingKey === track.ratingKey);
    const playing = useMusic(s => s.playing) && current;
    const menu = useCardMenu();
    const toggle = () => current ? music.toggle() : onPlay();
    const playback = usePlayActions(track, onPlay);
    const row = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (highlight) row.current?.scrollIntoView({block: "center"});
    }, [highlight]);

    const icon = <Icon icon={playing ? "mdi:pause" : "mdi:play"} width="20"/>;
    return (
        <div ref={row} onContextMenu={menu.onContextMenu} style={{height: cover ? TRACK_ROW : 48}}
             className={`group flex items-center gap-3 px-2 rounded-lg transition-colors ${highlight ? "bg-white/10" : menu.isOpen ? "bg-white/5" : "hover:bg-white/5"}`}>
            <button type="button" onClick={toggle} aria-label={`${playing ? "Pause" : "Play"} ${track.title}`}
                    className="flex items-center gap-3 self-stretch flex-1 min-w-0 text-left rounded focus-visible:outline-2 focus-visible:outline-primary">
                {number !== undefined && (
                    <span className={`w-7 shrink-0 flex justify-center text-sm tabular-nums ${current ? "text-primary" : "text-default-500"}`}>
                        <span className="group-hover:hidden">{playing ? <Icon icon="mdi:volume-high" width="18"/> : number}</span>
                        <span className="hidden group-hover:block text-foreground">{icon}</span>
                    </span>
                )}
                {cover && (
                    <span className="relative w-10 shrink-0">
                        <Cover item={track} size={80}/>
                        {number === undefined && (
                            <span className={`absolute inset-0 flex items-center justify-center rounded-md bg-black/50 text-white ${current ? "" : "opacity-0 group-hover:opacity-100"}`}>{icon}</span>
                        )}
                    </span>
                )}
                <span className="min-w-0">
                    <span className={`block truncate text-sm font-medium ${current ? "text-primary" : ""}`} title={track.title}>{track.title}</span>
                    {artist && <span className="block truncate text-xs text-default-500">{trackArtist(track)}</span>}
                </span>
            </button>
            {album && track.parentRatingKey && (
                <Link to={`/detail/${track.parentRatingKey}`} title={track.parentTitle}
                      className="hidden md:block w-[34%] truncate text-sm text-default-500 hover:text-foreground hover:underline">{track.parentTitle}</Link>
            )}
            <span className="w-12 text-right text-sm text-default-500 tabular-nums">{track.duration ? formatTimestamp(track.duration) : ""}</span>
            <div className={`transition-opacity focus-within:opacity-100 [@media(hover:none)]:opacity-100 ${menu.visibility}`}>
                    <ItemMenu item={track} isWatched={false} playback={playback} dropdownProps={menu.dropdownProps}>
                        <Button isIconOnly size="sm" radius="full" variant="light" aria-label={`Actions for ${track.title}`}>
                            <Icon icon="mdi:dots-vertical" width="18"/>
                        </Button>
                    </ItemMenu>
            </div>
        </div>
    );
}
