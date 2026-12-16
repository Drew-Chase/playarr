import React, {memo, useEffect, useRef, useState} from "react";
import PosterImage from "./PosterImage.tsx";
import {usePlayActions} from "../../hooks/usePlayActions.ts";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {Progress, Button} from "@heroui/react";
import {Link, useNavigate, useLocation} from "react-router-dom";
import {Icon} from "@iconify-icon/react";
import type {PlexMediaItem} from "../../lib/types.ts";
import {plexImage} from "../../lib/utils.ts";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import ResumePlaybackModal from "./ResumePlaybackModal.tsx";
import ItemMenu from "./ItemMenu.tsx";

interface MediaCardProps
{
    item: PlexMediaItem;
    showProgress?: boolean;
    showAirDate?: boolean;
    variant?: "portrait" | "landscape";
    width?: number;
    lazy?: boolean;
    /** A card in Home's Continue Watching row. */
    inContinueWatching?: boolean;
}

/** A part of the card's caption that goes somewhere other than the card itself. */
function CardLink({to, children, className = ""}: { to?: string; children: React.ReactNode; className?: string })
{
    if (!to) return <span className={className}>{children}</span>;
    return (
        <Link to={to} onClick={e => e.stopPropagation()} className={`hover:text-primary transition-colors ${className}`}>
            {children}
        </Link>
    );
}

/** How far in you are, floating just inside the artwork's bottom edge. */
function CardProgress({value}: { value: number })
{
    return (
        <Progress
            size="sm"
            value={value}
            aria-label="Watched so far"
            className="absolute bottom-2 left-2 right-2 w-auto pointer-events-none"
            classNames={{
                track: "bg-black/60 backdrop-blur-sm rounded-full shadow-md",
                indicator: "bg-primary rounded-full",
            }}
        />
    );
}

const MediaCardInner = memo(function MediaCardInner({item, showProgress, showAirDate, width, inContinueWatching, variant = "portrait"}: Omit<MediaCardProps, "lazy">)
{
    const navigate = useNavigate();
    const location = useLocation();
    const [showResumeModal, setShowResumeModal] = useState(false);
    const {requestPlay} = usePlayer();

    const detailPath = `/detail/${item.ratingKey}`;
    // An episode's caption links its show and season; the rest of the card is the episode.
    const isEpisode = item.type === "episode";
    const showPath = isEpisode && item.grandparentRatingKey ? `/detail/${item.grandparentRatingKey}` : undefined;
    const seasonPath = isEpisode && item.parentRatingKey ? `/detail/${item.parentRatingKey}` : undefined;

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
            <ItemMenu item={item} isWatched={!!item.viewCount} playback={playback} inContinueWatching={inContinueWatching} dropdownProps={cardMenu.dropdownProps}>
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
                            <button className="group/play opacity-0 group-hover:opacity-100 transition hover:scale-110" onClick={handlePlay} aria-label={`Play ${item.title}`}>
                                <Icon icon="mdi:play-circle" width="48" className="text-white group-hover/play:text-primary transition-colors drop-shadow-lg"/>
                            </button>
                        </div>
                        {/* Bottom gradient for title */}
                        <div className={`absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-3 ${showProgress && progress > 0 ? "pb-6" : ""}`}>
                            <p className="text-sm font-semibold text-white truncate"><CardLink to={showPath}>{title}</CardLink></p>
                            {isEpisode ? (
                                <p className="text-xs text-white/70 truncate">
                                    <CardLink to={seasonPath}>S{item.parentIndex?.toString().padStart(2, "0")}</CardLink>
                                    <CardLink to={detailPath}>E{item.index?.toString().padStart(2, "0")} {item.title}</CardLink>
                                </p>
                            ) : subtitle && <p className="text-xs text-white/70 truncate">{subtitle}</p>}
                        </div>
                        {showProgress && progress > 0 && <CardProgress value={progress}/>}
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
                        <button className="group/play opacity-0 group-hover:opacity-100 transition hover:scale-110" onClick={handlePlay} aria-label={`Play ${item.title}`}>
                            <Icon icon="mdi:play-circle" width="48" className="text-white group-hover/play:text-primary transition-colors drop-shadow-lg"/>
                        </button>
                    </div>
                    {/* Hover ring glow; lets clicks through to the play button */}
                    <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all pointer-events-none"/>
                    {showProgress && progress > 0 && <CardProgress value={progress}/>}
                </div>
                <div className="mt-2 px-1" style={{maxWidth: width ?? "unset"}}>
                    {isEpisode ? (
                        <>
                            <p className="text-sm font-semibold truncate"><CardLink to={showPath}>{title}</CardLink></p>
                            <p className="text-xs text-default-400 truncate"><CardLink to={detailPath}>{item.title}</CardLink></p>
                            <p className="text-xs text-default-500 truncate">
                                <CardLink to={seasonPath}>S{item.parentIndex}</CardLink> · <CardLink to={detailPath}>E{item.index}</CardLink>
                            </p>
                        </>
                    ) : (
                        <>
                            <p className="text-sm font-semibold truncate">{title}</p>
                            <p className="text-xs text-default-400 truncate">{subtitle}</p>
                        </>
                    )}
                </div>
            </div>
            {resumeModal}
        </>
    );
});

export default function MediaCard({lazy, ...props}: MediaCardProps)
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
