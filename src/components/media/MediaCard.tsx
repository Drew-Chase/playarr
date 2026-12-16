import React, {memo, useEffect, useRef, useState} from "react";
import PosterImage from "./PosterImage.tsx";
import {usePlayActions} from "../../hooks/usePlayActions.ts";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {Progress, Button} from "@heroui/react";
import {useNavigate, useLocation} from "react-router-dom";
import {Icon} from "@iconify-icon/react";
import type {PlexMediaItem} from "../../lib/types.ts";
import {plexImage} from "../../lib/utils.ts";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import ResumePlaybackModal from "./ResumePlaybackModal.tsx";
import ItemMenu from "./ItemMenu.tsx";
import MusicCard from "../music/MusicCard.tsx";
import {isMusic} from "../../lib/music.ts";

interface MediaCardProps
{
    item: PlexMediaItem;
    showProgress?: boolean;
    showAirDate?: boolean;
    variant?: "portrait" | "landscape";
    width?: number;
    lazy?: boolean;
}

const MediaCardInner = memo(function MediaCardInner({item, showProgress, showAirDate, width, variant = "portrait"}: Omit<MediaCardProps, "lazy">)
{
    const navigate = useNavigate();
    const location = useLocation();
    const [showResumeModal, setShowResumeModal] = useState(false);
    const {requestPlay} = usePlayer();

    const detailPath = `/detail/${item.ratingKey}`;

    const handleClick = () =>
    {
        navigate(detailPath);
    };

    const handlePlay = (e?: React.MouseEvent) =>
    {
        e?.stopPropagation();
        requestPlay(item, () =>
        {
            if (item.viewOffset && item.duration)
            {
                setShowResumeModal(true);
            }
            else
            {
                navigate(`/player/${item.ratingKey}?from=${encodeURIComponent(location.pathname)}`);
            }
        });
    };

    // Mounted only while open, like the library dialogs below
    const resumeModal = showResumeModal && (
        <ResumePlaybackModal
            isOpen
            onClose={() => setShowResumeModal(false)}
            ratingKey={item.ratingKey}
            viewOffset={item.viewOffset!}
            duration={item.duration!}
        />
    );

    const progress = item.viewOffset && item.duration
        ? (item.viewOffset / item.duration) * 100
        : 0;

    const title = item.type === "episode" && item.grandparentTitle
        ? item.grandparentTitle
        : item.type === "season" && item.parentTitle
            ? item.parentTitle
            : item.title;

    const subtitle = item.type === "episode"
        ? `S${item.parentIndex?.toString().padStart(2, "0")}E${item.index?.toString().padStart(2, "0")} ${item.title}`
        : item.type === "season"
            ? item.title
            : item.year?.toString() || "";

    const cardMenu = useCardMenu();
    const playback = usePlayActions(item, () => handlePlay());

    const queueMenu = (
        <div className={`absolute top-1 right-1 transition-opacity z-10 ${cardMenu.visibility}`} onClick={(e) => e.stopPropagation()}>
            <ItemMenu item={item} isWatched={!!item.viewCount} playback={playback} dropdownProps={cardMenu.dropdownProps}>
                <Button isIconOnly size="sm" variant="flat" radius="full" aria-label={`Actions for ${item.title}`} className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7">
                    <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                </Button>
            </ItemMenu>
        </div>
    );

    if (variant === "landscape")
    {
        const artUrl = item.type === "episode"
            ? (plexImage(item.thumb, 560, 316) || plexImage(item.art, 560, 316))
            : (plexImage(item.art, 560, 316) || plexImage(item.thumb, 560, 316));

        return (
            <>
                <div
                    className="shrink-0 cursor-pointer group scroll-snap-start transition-transform duration-200 hover:scale-105"
                    onClick={handleClick}
                    onContextMenu={cardMenu.onContextMenu}
                    data-href={detailPath}
                >
                    <div className="relative aspect-[3/1.5] rounded-xl shadow-card ring-1 ring-white/5 overflow-hidden bg-content2" style={{width: width ? `${width}px` : "100%"}}>
                        <PosterImage alt={item.title} src={artUrl} variant="wide"/>
                        {queueMenu}
                        {showAirDate && item.originallyAvailableAt && (
                            <div className="absolute top-2 left-2 z-10 flex items-center gap-1 bg-black/70 rounded-md px-2 py-1">
                                <Icon icon="mdi:calendar" width="14" className="text-white/80"/>
                                <span className="text-xs text-white/90 font-medium">
                                    {new Date(item.originallyAvailableAt + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                                </span>
                            </div>
                        )}
                        {/* Hover play overlay */}
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                            <button className="opacity-0 group-hover:opacity-100 transition-opacity" onClick={handlePlay}>
                                <Icon icon="mdi:play-circle" width="48" className="text-white"/>
                            </button>
                        </div>
                        {/* Bottom gradient for title */}
                        <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-3">
                            <p className="text-sm font-semibold text-white truncate">{title}</p>
                            {subtitle && <p className="text-xs text-white/70 truncate">{subtitle}</p>}
                        </div>
                        {/* Progress bar */}
                        {showProgress && progress > 0 && (
                            <div className="absolute bottom-0 left-0 right-0">
                                <Progress
                                    size="sm"
                                    value={progress}
                                    className="rounded-none"
                                    classNames={{
                                        indicator: "bg-primary",
                                        track: "bg-black/50 rounded-none"
                                    }}
                                />
                            </div>
                        )}
                    </div>
                </div>
                {resumeModal}
            </>
        );
    }

    // Portrait variant (default)
    const portraitKey = item.type === "episode" && item.grandparentRatingKey
        ? item.grandparentRatingKey
        : item.ratingKey;
    // The thumb path ends in a timestamp that changes when the artwork does; adding it
    // to the URL keeps the day-long image cache from showing a replaced poster.
    const thumbVersion = item.type === "episode" ? item.grandparentThumb : item.thumb;
    const thumbUrl = item.thumb
        ? `/api/media/${portraitKey}/thumb${thumbVersion ? `?v=${encodeURIComponent(thumbVersion)}` : ""}`
        : "";

    return (
        <>
            <div
                className="cursor-pointer group transition-transform duration-200 hover:scale-105"
                onClick={handleClick}
                onContextMenu={cardMenu.onContextMenu}
                data-href={detailPath}
            >
                <div className="relative rounded-xl overflow-hidden bg-content2 aspect-[2/3] shadow-card ring-1 ring-white/5" style={{width: width ?? "unset"}}>
                    <PosterImage alt={item.title} src={thumbUrl} title={title}/>
                    {/* Watched indicator */}
                    {item.viewCount != null && item.viewCount > 0 && !progress && (
                        <div className="absolute top-1.5 right-1.5 z-10">
                            <Icon icon="mdi:check-circle" width="20" className="text-primary drop-shadow-md"/>
                        </div>
                    )}
                    {queueMenu}
                    {/* Hover play overlay */}
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                        <button className="opacity-0 group-hover:opacity-100 transition-opacity" onClick={handlePlay}>
                            <Icon icon="mdi:play-circle" width="48" className="text-white"/>
                        </button>
                    </div>
                    {/* Hover ring glow */}
                    <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>
                    {/* Progress bar */}
                    {showProgress && progress > 0 && (
                        <div className="absolute bottom-0 left-0 right-0">
                            <Progress
                                size="sm"
                                value={progress}
                                className="rounded-none"
                                classNames={{
                                    indicator: "bg-primary",
                                    track: "bg-black/50 rounded-none"
                                }}
                            />
                        </div>
                    )}
                </div>
                <div className="mt-2 px-1" style={{maxWidth: width ?? "unset"}}>
                    <p className="text-sm font-semibold truncate">{title}</p>
                    {item.type === "episode" ? (
                        <>
                            <p className="text-xs text-default-400 truncate">{item.title}</p>
                            <p className="text-xs text-default-500 truncate">
                                S{item.parentIndex} · E{item.index}
                            </p>
                        </>
                    ) : (
                        <p className="text-xs text-default-400 truncate">{subtitle}</p>
                    )}
                </div>
            </div>
            {resumeModal}
        </>
    );
});

export default function MediaCard(props: MediaCardProps)
{
    return isMusic(props.item) ? <MusicCard item={props.item} width={props.width}/> : <VideoCard {...props}/>;
}

function VideoCard({lazy, ...props}: MediaCardProps)
{
    const containerRef = useRef<HTMLDivElement>(null);
    const [isVisible, setIsVisible] = useState(!lazy);

    useEffect(() => {
        if (!lazy) return;
        const el = containerRef.current;
        if (!el) return;
        const observer = new IntersectionObserver(
            ([entry]) => {
                setIsVisible(entry.isIntersecting);
            },
            {rootMargin: "400px"},
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [lazy]);

    if (!lazy) {
        return <MediaCardInner {...props} />;
    }

    const {variant = "portrait", width} = props;
    const w = width ?? "100%";

    return (
        <div
            ref={containerRef}
            style={{
                width: typeof w === "number" ? `${w}px` : w,
                aspectRatio: variant === "landscape" ? "3/1.5" : "2/3",
            }}
        >
            {isVisible ? <MediaCardInner {...props} /> : (
                <div
                    className="rounded-xl bg-content2 w-full h-full animate-pulse"
                />
            )}
        </div>
    );
}
