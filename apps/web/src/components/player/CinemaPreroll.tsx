import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import Hls from "hls.js";
import {useEffect, useRef, useState} from "react";
import type {CinemaItem} from "../../lib/cinema.ts";
import {plexApi} from "@playarr/core";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import MiniPlayerControls from "./MiniPlayerControls.tsx";
import PlayerFrame from "./PlayerFrame.tsx";

/**
 * Plays Plex's cinema trailers and pre-roll videos one after another before a
 * movie, like a cinema does, then hands over to the movie. Any one that won't
 * play is skipped.
 */
export default function CinemaPreroll({items, onDone}: {
    items: CinemaItem[];
    /** All played or skipped: start the movie. */
    onDone: () => void;
}) {
    const {isMini, minimizePlayer, expandPlayer, closePlayer} = usePlayer();
    const videoRef = useRef<HTMLVideoElement>(null);
    const [index, setIndex] = useState(0);
    const [transcode, setTranscode] = useState(false);
    const [paused, setPaused] = useState(false);
    const [progress, setProgress] = useState({time: 0, duration: 0});
    const current = items[index];
    const onDoneRef = useRef(onDone);
    onDoneRef.current = onDone;

    const next = () => {
        setTranscode(false);
        setProgress({time: 0, duration: 0});
        if (index + 1 >= items.length) onDoneRef.current();
        else setIndex(index + 1);
    };
    const nextRef = useRef(next);
    nextRef.current = next;

    useEffect(() => {
        const video = videoRef.current;
        if (!video || !current) return;
        let hls: Hls | null = null;
        let cancelled = false;
        // Same volume as the movie, never above full
        const saved = Number(localStorage.getItem("playarr-volume") ?? 1);
        video.volume = Math.min(1, Number.isFinite(saved) ? saved : 1);
        video.muted = localStorage.getItem("playarr-muted") === "true";

        const failed = () => {
            if (cancelled) return;
            // The file as it is first; if the browser can't play that, a transcode; then give up on this one
            if (!transcode) setTranscode(true);
            else nextRef.current();
        };
        plexApi.getStreamUrl(current.ratingKey, transcode ? "1080p" : undefined, !transcode)
            .then(info => {
                if (cancelled) return;
                if (info.type === "direct" || !Hls.isSupported()) {
                    video.src = info.url;
                } else {
                    hls = new Hls();
                    hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) failed(); });
                    hls.loadSource(info.url);
                    hls.attachMedia(video);
                }
                video.play().catch(() => setPaused(true));
            })
            .catch(failed);
        video.addEventListener("error", failed);
        return () => {
            cancelled = true;
            video.removeEventListener("error", failed);
            hls?.destroy();
            video.removeAttribute("src");
            video.load();
        };
    }, [current, transcode]);

    const togglePlay = () => {
        const video = videoRef.current;
        if (video?.paused) video.play().catch(() => {});
        else video?.pause();
    };

    useEffect(() => {
        if (isMini) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === "Escape") minimizePlayer();
            else if (e.key === " " || e.key === "k") {
                e.preventDefault();
                togglePlay();
            } else if (e.key === "ArrowRight" || e.key === "n") nextRef.current();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [isMini, minimizePlayer]);

    if (!current) return null;
    const label = current.kind === "trailer" ? "Coming attraction" : "Before the movie";

    return (
        <PlayerFrame isMini={isMini}>
            <video ref={videoRef} className="w-full h-full" playsInline
                   onEnded={() => nextRef.current()}
                   onPlay={() => setPaused(false)}
                   onPause={() => setPaused(true)}
                   onTimeUpdate={e => {
                       const v = e.currentTarget;
                       if (v.duration) setProgress({time: v.currentTime, duration: v.duration});
                   }}
                   onClick={togglePlay}/>

            {isMini ? (
                <MiniPlayerControls title={current.title} detail={label} isPlaying={!paused} currentTime={progress.time} duration={progress.duration}
                                    onTogglePlay={togglePlay} onNext={() => nextRef.current()} onExpand={expandPlayer} onClose={closePlayer}/>
            ) : <>
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-4 p-6 bg-gradient-to-b from-black/70 to-transparent">
                <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">{label}</p>
                    <p className="text-lg font-semibold text-white truncate">
                        {current.title}{current.year ? <span className="text-white/60 font-normal"> ({current.year})</span> : null}
                    </p>
                </div>
                {items.length > 1 && (
                    <span className="shrink-0 rounded-full bg-black/60 px-3 py-1 text-xs text-white/80 tabular-nums">
                        {index + 1} of {items.length}
                    </span>
                )}
            </div>

            {paused && (
                <button type="button" aria-label="Play" onClick={() => videoRef.current?.play().catch(() => {})}
                        className="absolute inset-0 m-auto h-20 w-20 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80">
                    <Icon icon="mdi:play" width="44"/>
                </button>
            )}

            <div className="absolute bottom-8 right-6 z-20 flex items-center gap-2">
                {index + 1 < items.length && (
                    <Button variant="bordered" className="bg-black/70 text-white border-white/50 hover:bg-white/20 backdrop-blur-sm font-medium"
                            endContent={<Icon icon="mdi:skip-next" width="20"/>} onPress={() => nextRef.current()}>
                        Next trailer
                    </Button>
                )}
                <Button variant="bordered" className="bg-black/70 text-white border-white/50 hover:bg-white/20 backdrop-blur-sm font-medium"
                        endContent={<Icon icon="mdi:skip-forward" width="20"/>} onPress={() => onDoneRef.current()}>
                    Skip to movie
                </Button>
            </div>

            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">
                <div className="h-full bg-primary transition-[width] duration-300 ease-linear" style={{width: `${progress.duration ? (progress.time / progress.duration) * 100 : 0}%`}}/>
            </div>
            </>}
        </PlayerFrame>
    );
}
