import {Icon} from "@iconify-icon/react";
import {Spinner} from "@heroui/react";
import type {PlexMediaItem} from "@playarr/core";
import {formatTimestamp} from "../../lib/utils.ts";

/** A title's name in two lines: the show and the episode, or the movie and its year. */
export function nowPlaying(item: PlexMediaItem): { title: string; detail: string | null } {
    if (item.type !== "episode") return {title: item.title, detail: item.year ? String(item.year) : null};
    const code = item.parentIndex != null && item.index != null
        ? `S${String(item.parentIndex).padStart(2, "0")}E${String(item.index).padStart(2, "0")} · `
        : "";
    return {title: item.grandparentTitle || item.title, detail: `${code}${item.title}`};
}

function RoundButton({icon, label, onClick, large}: { icon: string; label: string; onClick: () => void; large?: boolean }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            title={label}
            className={`pointer-events-auto flex shrink-0 items-center justify-center rounded-full bg-black/60 text-white outline-none transition-[background-color,transform] hover:bg-black/80 hover:scale-105 focus-visible:ring-2 focus-visible:ring-primary motion-reduce:hover:scale-100 ${
                large ? "h-12 w-12" : "h-9 w-9"
            }`}
        >
            <Icon icon={icon} width={large ? 28 : 20}/>
        </button>
    );
}

interface MiniPlayerControlsProps {
    title: string;
    detail?: string | null;
    isPlaying: boolean;
    /** Waiting for the stream. */
    busy?: boolean;
    /** Both in seconds. */
    currentTime: number;
    duration: number;
    onTogglePlay: () => void;
    onPrevious?: () => void;
    onNext?: () => void;
    onExpand: () => void;
    onClose: () => void;
}

/**
 * What lies over the video in the mini player. The picture itself goes back to
 * the full player; the controls show on hover, while paused, and always on
 * screens without a pointer to hover with.
 */
export default function MiniPlayerControls({title, detail, isPlaying, busy, currentTime, duration, onTogglePlay, onPrevious, onNext, onExpand, onClose}: MiniPlayerControlsProps) {
    const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
    return (
        <div className="group absolute inset-0 z-10">
            <button type="button" onClick={onExpand} aria-label="Back to the full player"
                    className="absolute inset-0 cursor-[inherit] rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"/>
            <div className={`pointer-events-none absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/70 via-black/20 to-black/75 p-2.5 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 ${
                isPlaying ? "opacity-0" : "opacity-100"
            }`}>
                <div className="flex items-start gap-1.5">
                    <div className="min-w-0 flex-1 pl-1 pt-0.5 text-white">
                        <p className="truncate text-sm font-semibold leading-tight">{title}</p>
                        {detail && <p className="truncate text-xs text-white/70">{detail}</p>}
                    </div>
                    <RoundButton icon="mdi:arrow-expand" label="Full player (I)" onClick={onExpand}/>
                    <RoundButton icon="mdi:close" label="Stop and close" onClick={onClose}/>
                </div>
                <div className="flex items-center justify-center gap-3">
                    {onPrevious && <RoundButton icon="mdi:skip-previous" label="Previous" onClick={onPrevious}/>}
                    <RoundButton icon={isPlaying ? "mdi:pause" : "mdi:play"} label={isPlaying ? "Pause" : "Play"} onClick={onTogglePlay} large/>
                    {onNext && <RoundButton icon="mdi:skip-next" label="Next" onClick={onNext}/>}
                </div>
                <p className="px-1 pb-0.5 text-xs text-white/80 tabular-nums">
                    {formatTimestamp(currentTime * 1000)} / {formatTimestamp(duration * 1000)}
                </p>
            </div>
            {busy && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center group-hover:hidden">
                    <Spinner size="md" color="white"/>
                </div>
            )}
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
                <div className="h-full bg-primary" style={{width: `${progress}%`}}/>
            </div>
        </div>
    );
}
