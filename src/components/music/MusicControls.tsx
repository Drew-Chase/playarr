import {useRef, useState} from "react";
import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Link} from "react-router-dom";
import {music, trackArtist, useMusic, useMusicClock} from "../../lib/music.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import {formatTimestamp} from "../../lib/utils.ts";

/** The running time and the bar to move through the track. The only part that draws as time passes. */
export function MusicSeek({thin}: { thin?: boolean }) {
    const {time, duration} = useMusicClock();
    const [dragged, setDragged] = useState<number | null>(null);
    // Letting go also blurs, and only the first of the two may seek
    const pending = useRef<number | null>(null);
    const at = dragged ?? Math.min(time, duration);
    const drop = () => {
        if (pending.current !== null) music.seek(pending.current);
        pending.current = null;
        setDragged(null);
    };
    if (thin) {
        return (
            <div className="h-0.5 bg-white/10" aria-hidden>
                <div className="h-full bg-primary" style={{width: `${duration ? at / duration * 100 : 0}%`}}/>
            </div>
        );
    }
    return (
        <div className="flex items-center gap-3 w-full text-xs text-default-500 tabular-nums">
            <span className="w-11 text-right">{formatTimestamp(at * 1000)}</span>
            <input type="range" min={0} max={duration || 1} step={1} value={at} disabled={!duration} className="music-range flex-1 min-w-0"
                   aria-label="Position" aria-valuetext={`${formatTimestamp(at * 1000)} of ${formatTimestamp(duration * 1000)}`}
                   style={{"--at": `${duration ? at / duration * 100 : 0}%`} as React.CSSProperties}
                   onChange={e => {
                       pending.current = Number(e.target.value);
                       setDragged(pending.current);
                   }}
                   onPointerUp={drop} onKeyUp={drop} onBlur={drop}/>
            <span className="w-11">{formatTimestamp(duration * 1000)}</span>
        </div>
    );
}

export function MusicVolume({className = ""}: { className?: string }) {
    const volume = useMusic(s => s.volume);
    const muted = useMusic(s => s.muted);
    const shown = muted ? 0 : volume;
    return (
        <div className={`flex items-center gap-2 ${className}`}>
            <Button isIconOnly size="sm" radius="full" variant="light" aria-label={muted ? "Unmute" : "Mute"} onPress={music.toggleMute}>
                <Icon icon={shown === 0 ? "mdi:volume-off" : shown < 0.5 ? "mdi:volume-medium" : "mdi:volume-high"} width="20"/>
            </Button>
            <input type="range" min={0} max={1} step={0.02} value={shown} aria-label="Volume" aria-valuetext={`${Math.round(shown * 100)}%`}
                   className="music-range w-24" style={{"--at": `${shown * 100}%`} as React.CSSProperties}
                   onChange={e => music.setVolume(Number(e.target.value))}/>
        </div>
    );
}

const REPEAT = {
    off: {icon: "mdi:repeat", label: "Repeat: off"},
    all: {icon: "mdi:repeat", label: "Repeat: the queue"},
    one: {icon: "mdi:repeat-once", label: "Repeat: this track"},
};

/** Shuffle, previous, play, next and repeat. */
export function MusicButtons({large}: { large?: boolean }) {
    const playing = useMusic(s => s.playing);
    const loading = useMusic(s => s.loading);
    const shuffled = useMusic(s => s.shuffled);
    const repeat = useMusic(s => s.repeat);
    const atEnd = useMusic(s => s.repeat !== "all" && s.index >= s.queue.length - 1);
    const size = large ? "md" : "sm";
    const icon = large ? 28 : 22;
    return (
        <div className={`flex items-center justify-center ${large ? "gap-4" : "gap-2"}`}>
            <Tooltip content={shuffled ? "Shuffle: on" : "Shuffle: off"} delay={600} closeDelay={0}>
                <Button isIconOnly size={size} radius="full" variant="light" aria-label="Shuffle" aria-pressed={shuffled} className={shuffled ? "text-primary" : "text-default-500"}
                        onPress={music.toggleShuffle}>
                    <Icon icon="mdi:shuffle-variant" width={icon - 4}/>
                </Button>
            </Tooltip>
            <Button isIconOnly size={size} radius="full" variant="light" aria-label="Previous track" onPress={music.previous}>
                <Icon icon="mdi:skip-previous" width={icon}/>
            </Button>
            <PlayPause playing={playing} loading={loading} large={large}/>
            <Button isIconOnly size={size} radius="full" variant="light" aria-label="Next track" isDisabled={atEnd} onPress={music.next}>
                <Icon icon="mdi:skip-next" width={icon}/>
            </Button>
            <Tooltip content={REPEAT[repeat].label} delay={600} closeDelay={0}>
                <Button isIconOnly size={size} radius="full" variant="light" aria-label={REPEAT[repeat].label} className={repeat === "off" ? "text-default-500" : "text-primary"}
                        onPress={music.cycleRepeat}>
                    <Icon icon={REPEAT[repeat].icon} width={icon - 4}/>
                </Button>
            </Tooltip>
        </div>
    );
}

export function PlayPause({playing, loading, large}: { playing: boolean; loading: boolean; large?: boolean }) {
    return (
        <Button isIconOnly radius="full" color="primary" aria-label={playing ? "Pause" : "Play"} onPress={music.toggle}
                className={large ? "w-16 h-16 min-w-16" : "w-10 h-10 min-w-10"}>
            <Icon icon={loading ? "mdi:loading" : playing ? "mdi:pause" : "mdi:play"} width={large ? 36 : 24} className={loading ? "animate-spin" : undefined}/>
        </Button>
    );
}

/** Title and artist, leading to the album and the artist. */
export function TrackText({track, large, onNavigate}: { track: PlexMediaItem; large?: boolean; onNavigate?: () => void }) {
    const artist = trackArtist(track);
    return (
        <div className="min-w-0">
            <p className={`font-semibold truncate ${large ? "text-2xl md:text-3xl" : "text-sm"}`} title={track.title}>
                {track.parentRatingKey
                    ? <Link to={`/detail/${track.parentRatingKey}`} className="hover:underline" onClick={onNavigate}>{track.title}</Link>
                    : track.title}
            </p>
            <p className={`text-default-500 truncate ${large ? "text-base md:text-lg mt-1" : "text-xs"}`} title={artist}>
                {track.grandparentRatingKey
                    ? <Link to={`/detail/${track.grandparentRatingKey}`} className="hover:underline hover:text-foreground" onClick={onNavigate}>{artist}</Link>
                    : artist}
            </p>
        </div>
    );
}
