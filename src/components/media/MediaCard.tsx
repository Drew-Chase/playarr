import React, {memo, useEffect, useRef, useState} from "react";
import PosterImage from "./PosterImage.tsx";
import {plexTitle, useOnWatchlist} from "../../hooks/useWatchlist.ts";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {Progress, Dropdown, DropdownTrigger, DropdownMenu, DropdownItem, DropdownSection, Button} from "@heroui/react";
import {useNavigate, useLocation} from "react-router-dom";
import {Icon} from "@iconify-icon/react";
import {toast} from "sonner";
import type {PlexMediaItem} from "../../lib/types.ts";
import {plexImage, shuffleArray} from "../../lib/utils.ts";
import {plexApi} from "../../lib/plex.ts";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import ResumePlaybackModal from "./ResumePlaybackModal.tsx";
import {AddToCollectionModal, AddToPlaylistModal} from "./SaveToListModal.tsx";
import EditMetadataModal from "./EditMetadataModal.tsx";
import {useAuth} from "../../providers/AuthProvider.tsx";

interface MediaCardProps
{
    item: PlexMediaItem;
    showProgress?: boolean;
    showAirDate?: boolean;
    variant?: "portrait" | "landscape";
    width?: number;
    lazy?: boolean;
}

/** Resolve an item to playable queue items. Shows/seasons fetch all child episodes. */
async function resolveQueueItems(item: PlexMediaItem): Promise<PlexMediaItem[]> {
    if (item.type === "movie" || item.type === "episode") {
        return [item];
    }
    if (item.type === "show") {
        try {
            return await plexApi.getAllEpisodes(item.ratingKey);
        } catch {
            toast.error("Failed to fetch episodes");
            return [];
        }
    }
    if (item.type === "season") {
        try {
            return await plexApi.getChildren(item.ratingKey);
        } catch {
            toast.error("Failed to fetch episodes");
            return [];
        }
    }
    return [item];
}

const MediaCardInner = memo(function MediaCardInner({item, showProgress, showAirDate, width, variant = "portrait"}: Omit<MediaCardProps, "lazy">)
{
    const navigate = useNavigate();
    const location = useLocation();
    const [showResumeModal, setShowResumeModal] = useState(false);
    const {addToQueue, playNext, clearQueue, requestPlay} = usePlayer();
    const isOnPlayerPage = location.pathname.startsWith("/player/");

    const detailPath = `/detail/${item.ratingKey}`;

    const handleClick = () =>
    {
        navigate(detailPath);
    };

    const handlePlay = (e: React.MouseEvent) =>
    {
        e.stopPropagation();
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

    const navigateToPlayerIfNeeded = (ratingKey: string) => {
        if (!isOnPlayerPage) {
            navigate(`/player/${ratingKey}?from=${encodeURIComponent(location.pathname)}`);
        }
    };

    const handleAddToQueue = async () => {
        const items = await resolveQueueItems(item);
        addToQueue(items);
        toast.success(`Added ${items.length > 1 ? `${items.length} episodes` : item.title} to queue`);
        navigateToPlayerIfNeeded(items[0].ratingKey);
    };

    const handlePlayNext = async () => {
        const items = await resolveQueueItems(item);
        playNext(items);
        toast.success(`Playing ${items.length > 1 ? `${items.length} episodes` : item.title} next`);
        navigateToPlayerIfNeeded(items[0].ratingKey);
    };

    const handleShuffleAndPlay = async () => {
        const items = await resolveQueueItems(item);
        if (items.length === 0) return;
        const shuffled = items.length > 1 ? shuffleArray(items) : items;
        clearQueue();
        addToQueue(shuffled);
        toast.success(items.length > 1 ? `Shuffled ${items.length} episodes into queue` : `Added ${item.title} to queue`);
        navigate(`/player/${shuffled[0].ratingKey}?from=${encodeURIComponent(location.pathname)}`);
    };

    const isMultiItem = item.type === "show" || item.type === "season";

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

    const {can, isGuest} = useAuth();
    // Which library dialog is open; each mounts only while open, so a grid of
    // cards does not run their queries.
    const [dialog, setDialog] = useState<"playlist" | "collection" | "edit" | null>(null);
    const canCollect = can("collections.manage") && (item.type === "movie" || item.type === "show");

    const watchlist = useOnWatchlist(plexTitle(item));
    const canWatchlist = watchlist.available && (item.type === "movie" || item.type === "show");

    const cardMenu = useCardMenu();

    const queueMenu = (
        <div className={`absolute top-1 right-1 transition-opacity z-10 ${cardMenu.visibility}`} onClick={(e) => e.stopPropagation()}>
            <Dropdown {...cardMenu.dropdownProps}>
                <DropdownTrigger>
                    <Button isIconOnly size="sm" variant="flat" radius="full" className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7">
                        <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                    </Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="Media actions" onAction={(key) => {
                    if (key === "play") handlePlay({stopPropagation: () => {}} as React.MouseEvent);
                    if (key === "play-next") handlePlayNext();
                    if (key === "add-to-queue") handleAddToQueue();
                    if (key === "shuffle-and-play") handleShuffleAndPlay();
                    if (key === "watchlist") watchlist.toggle();
                    if (key === "add-to-playlist") setDialog("playlist");
                    if (key === "add-to-collection") setDialog("collection");
                    if (key === "edit") setDialog("edit");
                }}>
                    <DropdownSection title="Playback">
                        <DropdownItem key="play" startContent={<Icon icon="mdi:play" width="16"/>}>
                            Play
                        </DropdownItem>
                    </DropdownSection>
                    <DropdownSection title="Queue">
                        <DropdownItem key="play-next" startContent={<Icon icon="mdi:playlist-play" width="16"/>}>
                            Play Next
                        </DropdownItem>
                        <DropdownItem key="add-to-queue" startContent={<Icon icon="mdi:playlist-plus" width="16"/>}>
                            Add to Queue
                        </DropdownItem>
                        {isMultiItem ? (
                            <DropdownItem key="shuffle-and-play" startContent={<Icon icon="mdi:shuffle-variant" width="16"/>}>
                                Shuffle & Play
                            </DropdownItem>
                        ) : null}
                    </DropdownSection>
                    {!isGuest ? (
                        <DropdownSection title="Library">
                            {canWatchlist ? (
                                <DropdownItem key="watchlist" startContent={<Icon icon={watchlist.listed ? "mdi:bookmark" : "mdi:bookmark-outline"} width="16"/>}>
                                    {watchlist.listed ? "Remove from Watchlist" : "Add to Watchlist"}
                                </DropdownItem>
                            ) : null}
                            <DropdownItem key="add-to-playlist" startContent={<Icon icon="mdi:playlist-plus" width="16"/>}>
                                Add to Playlist…
                            </DropdownItem>
                            {canCollect ? (
                                <DropdownItem key="add-to-collection" startContent={<Icon icon="mdi:folder-multiple-image" width="16"/>}>
                                    Collections…
                                </DropdownItem>
                            ) : null}
                            {can("metadata.edit") ? (
                                <DropdownItem key="edit" startContent={<Icon icon="mdi:pencil" width="16"/>}>
                                    Edit…
                                </DropdownItem>
                            ) : null}
                        </DropdownSection>
                    ) : null}
                </DropdownMenu>
            </Dropdown>
        </div>
    );

    // Rendered beside the card (not inside it), so clicks in a dialog never reach the card's onClick.
    const libraryDialogs = dialog && (
        <>
            {dialog === "playlist" && <AddToPlaylistModal isOpen onClose={() => setDialog(null)} items={[item]}/>}
            {dialog === "collection" && <AddToCollectionModal isOpen onClose={() => setDialog(null)} items={[item]}/>}
            {dialog === "edit" && <EditMetadataModal isOpen onClose={() => setDialog(null)} item={item}/>}
        </>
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
                {libraryDialogs}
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
            {libraryDialogs}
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
