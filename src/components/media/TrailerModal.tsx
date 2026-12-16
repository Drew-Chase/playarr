import {useEffect, useRef, useState} from "react";
import Hls from "hls.js";
import {Modal, ModalBody, ModalContent, ModalHeader} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {music} from "../../lib/music.ts";
import {plexApi} from "../../lib/plex.ts";
import {formatTimestamp} from "../../lib/utils.ts";
import type {StreamInfo} from "../../lib/types.ts";
import SeekBar from "../player/SeekBar.tsx";

/** Where a trailer comes from: a Plex extra, or a TMDB YouTube video. */
export type TrailerSource =
    | { kind: "plex"; ratingKey: string }
    | { kind: "youtube"; videoKey: string };

interface TrailerModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    source: TrailerSource | null;
}

const youtubeEmbedUrl = (key: string) =>
    `https://www.youtube.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0`;

/**
 * Minimal player for trailers and other extras. It has no timeline reporting or scrobbling,
 * so trailers never count as watched or show up as "continue watching".
 */
function TrailerPlayer({source}: { source: TrailerSource }) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [useEmbed, setUseEmbed] = useState(false);
    // Plex converts the clip when the browser can't play the file itself
    const [transcode, setTranscode] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [playing, setPlaying] = useState(false);
    const [muted, setMuted] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);

    const plexKey = source.kind === "plex" ? source.ratingKey : null;
    const youtubeKey = source.kind === "youtube" ? source.videoKey : null;

    useEffect(() => music.pause(), []);

    // Load the stream for this source; clean up the previous one when it changes
    useEffect(() => {
        const video = videoRef.current;
        if (!video || useEmbed) return;

        let hls: Hls | null = null;
        let cancelled = false;
        setError(null);
        setCurrentTime(0);
        setDuration(0);

        if (plexKey) {
            plexApi.getStreamUrl(plexKey, undefined, !transcode)
                .then((info: StreamInfo) => {
                    if (cancelled || !videoRef.current) return;
                    if (info.type === "direct" || !Hls.isSupported()) {
                        video.src = info.url;
                    } else {
                        hls = new Hls();
                        hls.on(Hls.Events.ERROR, (_, data) => {
                            if (data.fatal && !cancelled) setError("Couldn't play this video.");
                        });
                        hls.loadSource(info.url);
                        hls.attachMedia(video);
                    }
                    video.play().catch(() => {});
                })
                .catch(() => {
                    if (!cancelled) setError("Couldn't load this video.");
                });
        } else if (youtubeKey) {
            video.src = `/api/discover/youtube-stream/${youtubeKey}`;
            video.play().catch(() => {});
        }

        return () => {
            cancelled = true;
            hls?.destroy();
            video.removeAttribute("src");
            video.load();
        };
    }, [plexKey, youtubeKey, useEmbed, transcode]);

    const togglePlay = () => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) video.play().catch(() => {});
        else video.pause();
    };

    const toggleMute = () => {
        const video = videoRef.current;
        if (!video) return;
        video.muted = !video.muted;
        setMuted(video.muted);
    };

    const toggleFullscreen = () => {
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else {
            containerRef.current?.requestFullscreen().catch(() => {});
        }
    };

    // The proxy failed for a YouTube trailer: fall back to YouTube's own player
    if (useEmbed && youtubeKey) {
        return (
            <iframe
                title="Trailer"
                src={youtubeEmbedUrl(youtubeKey)}
                className="w-full aspect-video rounded-lg"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                // YouTube rejects embeds that send no referrer (error 153)
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
            />
        );
    }

    return (
        <div ref={containerRef} className="relative bg-black rounded-lg overflow-hidden group">
            <video
                ref={videoRef}
                className="w-full aspect-video"
                playsInline
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onError={() => {
                    if (youtubeKey) setUseEmbed(true);
                    else if (!transcode) setTranscode(true);
                    else setError("Couldn't play this video.");
                }}
            />

            {error ? (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-white/80">{error}</div>
            ) : (
                <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent px-4 pb-3 pt-8">
                    <SeekBar
                        currentTime={currentTime}
                        bufferedTime={0}
                        duration={duration}
                        bifData={null}
                        onSeek={(t) => {
                            if (videoRef.current) videoRef.current.currentTime = t;
                            setCurrentTime(t);
                        }}
                    />
                    <div className="flex items-center gap-3 text-white">
                        <button type="button" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
                            <Icon icon={playing ? "mdi:pause" : "mdi:play"} width="24"/>
                        </button>
                        <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"}>
                            <Icon icon={muted ? "mdi:volume-off" : "mdi:volume-high"} width="22"/>
                        </button>
                        <span className="text-xs tabular-nums text-white/80">
                            {formatTimestamp(currentTime * 1000)} / {formatTimestamp(duration * 1000)}
                        </span>
                        <button type="button" className="ml-auto" onClick={toggleFullscreen} aria-label="Fullscreen">
                            <Icon icon="mdi:fullscreen" width="22"/>
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

export default function TrailerModal({isOpen, onClose, title, source}: TrailerModalProps) {
    return (
        <Modal isOpen={isOpen} onClose={onClose} size="5xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="pb-2 text-base truncate">{title}</ModalHeader>
                <ModalBody className="p-0 pb-4">
                    {isOpen && source && <TrailerPlayer source={source}/>}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
