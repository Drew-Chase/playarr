import {useState, useRef, useEffect} from "react";
import {useAuth} from "../../providers/AuthProvider.tsx";
import PosterImage, {PosterFallback} from "./PosterImage.tsx";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {Progress, CircularProgress, Dropdown, DropdownTrigger, DropdownMenu, DropdownItem, DropdownSection, Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useNavigate, useLocation} from "react-router-dom";
import {AnimatePresence, motion} from "framer-motion";
import {useChildren} from "../../hooks/usePlex.ts";
import {useSonarrQueue, useSonarrEpisodes, useTmdbSeason, useServiceUrls, useSonarrSeries} from "../../hooks/useDiscover.ts";
import {plexWebUrl, sonarrSeriesUrl} from "../../lib/serviceLinks.ts";
import {useDownloads} from "../../hooks/useDownloads.ts";
import {useQueryClient} from "@tanstack/react-query";
import {api} from "../../lib/api.ts";
import {toast} from "sonner";
import type {PlexMediaItem, QueueItem, ServiceUrls, SonarrEpisode, TmdbEpisode} from "../../lib/types.ts";
import {formatDuration, plexThumb, tmdbImage} from "../../lib/utils.ts";
import {plexApi} from "../../lib/plex.ts";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import ResumePlaybackModal from "./ResumePlaybackModal.tsx";
import ManualSearchModal from "../discover/ManualSearchModal.tsx";

/** Formats Sonarr's "YYYY-MM-DD" air date without timezone shifting. */
function formatAirDate(airDate: string | null): string | null {
    if (!airDate) return null;
    const [y, m, d] = airDate.split("-").map(Number);
    if (!y || !m || !d) return airDate;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

interface EpisodeListProps {
    seasonId: string;
    sonarrSeriesId?: number;
    showTmdbId?: string;
    seasonNumber?: number;
}

function EpisodeCard({episode, index, downloadItem, sonarrEpisode, realtimeProgress, serviceUrls, sonarrSeriesLink}: { episode: PlexMediaItem; index: number; downloadItem?: QueueItem; sonarrEpisode?: SonarrEpisode; realtimeProgress?: number; serviceUrls?: ServiceUrls; sonarrSeriesLink?: string }) {
    const navigate = useNavigate();
    const location = useLocation();
    const [showResumeModal, setShowResumeModal] = useState(false);
    const [manualSearchOpen, setManualSearchOpen] = useState(false);
    const {can} = useAuth();
    const canSearch = !!sonarrEpisode && can("arr.manage");
    const [watchedOverride, setWatchedOverride] = useState<boolean | null>(null);
    const {addToQueue, playNext, requestPlay} = usePlayer();

    const progress = episode.viewOffset && episode.duration
        ? (episode.viewOffset / episode.duration) * 100
        : 0;
    const isWatched = watchedOverride !== null ? watchedOverride : !!episode.viewCount;
    const isInProgress = progress > 0 && !isWatched;
    const thumbUrl = plexThumb(episode.ratingKey, episode.thumb);

    // Download progress — prefer real-time from download client
    const downloadProgress = realtimeProgress
        ?? (downloadItem ? ((downloadItem.size - downloadItem.sizeleft) / downloadItem.size) * 100 : 0);
    const isDownloading = !!downloadItem && downloadItem.sizeleft > 0;

    const plexLink = plexWebUrl(serviceUrls, episode.ratingKey);

    const handlePlay = (e: React.MouseEvent) => {
        e.stopPropagation();
        requestPlay(episode, () => {
            if (episode.viewOffset && episode.duration) {
                setShowResumeModal(true);
            } else {
                navigate(`/player/${episode.ratingKey}?from=${encodeURIComponent(location.pathname)}`);
            }
        });
    };

    const handleAutoSearch = async () => {
        if (!sonarrEpisode) return;
        try {
            await api.post("/sonarr/command", {
                name: "EpisodeSearch",
                episodeIds: [sonarrEpisode.id],
            });
            toast.success(`Searching for E${episode.index?.toString().padStart(2, "0")}`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    const cardMenu = useCardMenu(!isDownloading);

    const handleMarkWatched = () => {
        setWatchedOverride(true);
        plexApi.scrobble(episode.ratingKey);
    };

    const handleMarkUnwatched = () => {
        setWatchedOverride(false);
        plexApi.unscrobble(episode.ratingKey);
    };

    return (
        <>
            <motion.div
                key={episode.ratingKey}
                initial={{opacity: 0, y: 10}}
                animate={{opacity: 1, y: 0}}
                transition={{delay: index * 0.05, duration: 0.3}}
                className="cursor-pointer group"
                onClick={() => navigate(`/detail/${episode.ratingKey}`)}
                onContextMenu={cardMenu.onContextMenu}
                data-href={`/detail/${episode.ratingKey}`}
            >
                <div className={`relative rounded-xl overflow-hidden bg-content1 ring-1 ring-white/5 shadow-card group-hover:ring-primary/60 group-hover:bg-content2 transition ${isWatched ? "opacity-60" : ""}`}>
                    {/* 16:9 thumbnail */}
                    <div className="relative aspect-video">
                        <PosterImage src={thumbUrl} alt={episode.title} variant="wide"/>

                        {/* Episode number badge */}
                        <div className="absolute top-2 left-2 bg-black/60 backdrop-blur-md text-white text-xs font-bold px-2 py-1 rounded-md flex items-center gap-1">
                            E{episode.index?.toString().padStart(2, "0")}
                            {isWatched && (
                                <Icon icon="mdi:check-circle" width="14" className="text-success"/>
                            )}
                        </div>

                        {/* Download progress radial (top-right) */}
                        {isDownloading && (
                            <div className="absolute top-1.5 right-1.5">
                                <CircularProgress
                                    size="md"
                                    value={downloadProgress}
                                    color="success"
                                    showValueLabel
                                    classNames={{
                                        svg: "w-10 h-10",
                                        value: "text-[9px] font-bold text-white",
                                        track: "stroke-black/40",
                                    }}
                                    aria-label="Download progress"
                                />
                            </div>
                        )}

                        {/* Unwatched indicator (only if not downloading) */}
                        {!isWatched && !isInProgress && !isDownloading && (
                            <div className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-primary shadow-md"/>
                        )}

                        {/* 3-dot dropdown (top-right, visible on hover) */}
                        {!isDownloading && (
                            <div className={`absolute top-1 right-1 transition-opacity z-10 ${cardMenu.visibility}`} onClick={(e) => e.stopPropagation()}>
                                <Dropdown {...cardMenu.dropdownProps}>
                                    <DropdownTrigger>
                                        <Button isIconOnly size="sm" variant="flat" radius="full" className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7">
                                            <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                                        </Button>
                                    </DropdownTrigger>
                                    <DropdownMenu aria-label="Episode actions" onAction={(key) => {
                                        if (key === "auto-search") handleAutoSearch();
                                        if (key === "manual-search") setManualSearchOpen(true);
                                        if (key === "mark-watched") handleMarkWatched();
                                        if (key === "mark-unwatched") handleMarkUnwatched();
                                        if (key === "open-sonarr" && sonarrSeriesLink) window.open(sonarrSeriesLink, "_blank");
                                        if (key === "open-plex" && plexLink) window.open(plexLink, "_blank");
                                        if (key === "play-next") {
                                            playNext([episode]);
                                            toast.success(`Playing ${episode.title} next`);
                                        }
                                        if (key === "add-to-queue") {
                                            addToQueue([episode]);
                                            toast.success(`Added ${episode.title} to queue`);
                                        }
                                    }}>
                                        {(canSearch || sonarrSeriesLink) ? (
                                            <DropdownSection title="Sonarr" showDivider>
                                                {canSearch ? (
                                                    <DropdownItem key="auto-search" startContent={<Icon icon="mdi:magnify" width="16"/>}>
                                                        Auto Search
                                                    </DropdownItem>
                                                ) : null}
                                                {canSearch ? (
                                                    <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="16"/>}>
                                                        Manual Search
                                                    </DropdownItem>
                                                ) : null}
                                                {sonarrSeriesLink ? (
                                                    <DropdownItem key="open-sonarr" startContent={<Icon icon="mdi:open-in-new" width="16"/>}>
                                                        Open in Sonarr
                                                    </DropdownItem>
                                                ) : null}
                                            </DropdownSection>
                                        ) : null}
                                        <DropdownSection title="Queue" showDivider>
                                            <DropdownItem key="play-next" startContent={<Icon icon="mdi:playlist-play" width="16"/>}>
                                                Play Next
                                            </DropdownItem>
                                            <DropdownItem key="add-to-queue" startContent={<Icon icon="mdi:playlist-plus" width="16"/>}>
                                                Add to Queue
                                            </DropdownItem>
                                        </DropdownSection>
                                        <DropdownSection title="Plex">
                                            {isWatched ? (
                                                <DropdownItem key="mark-unwatched" startContent={<Icon icon="mdi:eye-off" width="16"/>}>
                                                    Mark Unwatched
                                                </DropdownItem>
                                            ) : (
                                                <DropdownItem key="mark-watched" startContent={<Icon icon="mdi:eye" width="16"/>}>
                                                    Mark Watched
                                                </DropdownItem>
                                            )}
                                            {plexLink ? (
                                                <DropdownItem key="open-plex" startContent={<Icon icon="mdi:open-in-new" width="16"/>}>
                                                    Open in Plex
                                                </DropdownItem>
                                            ) : null}
                                        </DropdownSection>
                                    </DropdownMenu>
                                </Dropdown>
                            </div>
                        )}

                        {/* Play overlay */}
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                            <button className="opacity-0 group-hover:opacity-100 transition-opacity" onClick={handlePlay}>
                                <Icon icon="mdi:play-circle" width="40" className="text-white"/>
                            </button>
                        </div>

                        {/* Duration */}
                        {episode.duration && (
                            <div className="absolute bottom-2 right-2 bg-black/60 backdrop-blur-md text-white text-xs font-medium px-1.5 py-0.5 rounded-md">
                                {formatDuration(episode.duration)}
                            </div>
                        )}

                        {/* Download progress bar (bottom, green) */}
                        {isDownloading && (
                            <div className="absolute bottom-0 left-0 right-0">
                                <Progress
                                    size="sm"
                                    value={downloadProgress}
                                    className="rounded-none"
                                    classNames={{
                                        indicator: "bg-success",
                                        track: "bg-black/50 rounded-none",
                                    }}
                                />
                            </div>
                        )}

                        {/* Watch progress bar (only if not downloading) */}
                        {!isDownloading && progress > 0 && (
                            <div className="absolute bottom-0 left-0 right-0">
                                <Progress
                                    size="sm"
                                    value={progress}
                                    className="rounded-none"
                                    classNames={{
                                        indicator: "bg-primary",
                                        track: "bg-black/50 rounded-none",
                                    }}
                                />
                            </div>
                        )}
                    </div>

                    {/* Title */}
                    <div className="p-3">
                        <p className={`text-sm font-medium truncate ${isWatched ? "text-default-400" : ""}`}>{episode.title}</p>
                        {episode.summary && (
                            <p className="text-xs text-default-400 line-clamp-2 mt-1">
                                {episode.summary}
                            </p>
                        )}
                    </div>
                </div>
            </motion.div>
            <ResumePlaybackModal
                isOpen={showResumeModal}
                onClose={() => setShowResumeModal(false)}
                ratingKey={episode.ratingKey}
                viewOffset={episode.viewOffset!}
                duration={episode.duration!}
            />
            {sonarrEpisode && (
                <ManualSearchModal
                    isOpen={manualSearchOpen}
                    onClose={() => setManualSearchOpen(false)}
                    title={`Search: E${episode.index?.toString().padStart(2, "0")} - ${episode.title}`}
                    sonarrEpisodeId={sonarrEpisode.id}
                />
            )}
        </>
    );
}

function MissingEpisodeCard({sonarrEpisode, tmdbEpisode, index, downloadItem, realtimeProgress, sonarrSeriesLink}: { sonarrEpisode: SonarrEpisode; tmdbEpisode?: TmdbEpisode; index: number; downloadItem?: QueueItem; realtimeProgress?: number; sonarrSeriesLink?: string }) {
    const [manualSearchOpen, setManualSearchOpen] = useState(false);
    const {can} = useAuth();
    const canSearch = can("arr.manage");

    const stillUrl = tmdbEpisode?.still_path ? tmdbImage(tmdbEpisode.still_path, "w780") : "";

    // Prefer real-time progress from download client, fall back to Sonarr queue data
    const downloadProgress = realtimeProgress
        ?? (downloadItem ? ((downloadItem.size - downloadItem.sizeleft) / downloadItem.size) * 100 : 0);
    const isDownloading = !!downloadItem && downloadItem.sizeleft > 0;

    // Unreleased = no air date yet, or the air date is still in the future
    const isUnreleased = !sonarrEpisode.airDateUtc || new Date(sonarrEpisode.airDateUtc) > new Date();
    const airDateLabel = formatAirDate(sonarrEpisode.airDate);
    const statusTooltip = isUnreleased
        ? (airDateLabel ? `Unreleased — airs ${airDateLabel}` : "Unreleased — air date TBA")
        : "Missing — not downloaded";

    const cardMenu = useCardMenu();

    const handleAutoSearch = async () => {
        try {
            await api.post("/sonarr/command", {
                name: "EpisodeSearch",
                episodeIds: [sonarrEpisode.id],
            });
            toast.success(`Searching for E${sonarrEpisode.episodeNumber.toString().padStart(2, "0")}`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    return (
        <>
            <motion.div
                initial={{opacity: 0, y: 10}}
                animate={{opacity: 1, y: 0}}
                transition={{delay: index * 0.05, duration: 0.3}}
                className="group"
                onContextMenu={cardMenu.onContextMenu}
            >
                <div className="relative rounded-xl overflow-hidden bg-content2 ring-1 ring-white/5">
                    {/* 16:9 thumbnail — blurred */}
                    <div className="relative aspect-video">
                        {stillUrl ? (
                            <img
                                src={stillUrl}
                                alt={sonarrEpisode.title}
                                className="object-cover w-full h-full blur-sm brightness-50 scale-105"
                                loading="lazy"
                            />
                        ) : (
                            <>
                                <PosterFallback variant="wide"/>
                                {isUnreleased && (
                                    <span className="absolute bottom-3 inset-x-0 text-center text-xs font-semibold text-white/80">Coming Soon</span>
                                )}
                            </>
                        )}
                        {stillUrl && isUnreleased && (
                            <div className="absolute inset-0 flex items-center justify-center">
                                <span className="text-sm font-semibold text-white drop-shadow-md">Coming Soon</span>
                            </div>
                        )}

                        {/* Episode number badge */}
                        <div className="absolute top-2 left-2 bg-black/60 backdrop-blur-md text-white text-xs font-bold px-2 py-1 rounded-md">
                            E{sonarrEpisode.episodeNumber.toString().padStart(2, "0")}
                        </div>

                        {/* Caution triangle / download progress + always-visible dropdown */}
                        <div className="absolute top-1 right-1 flex items-center gap-1 z-10" onClick={(e) => e.stopPropagation()}>
                            {isDownloading ? (
                                <CircularProgress
                                    size="sm"
                                    value={downloadProgress}
                                    color="success"
                                    showValueLabel
                                    classNames={{
                                        svg: "w-8 h-8",
                                        value: "text-[8px] font-bold text-white",
                                        track: "stroke-black/40",
                                    }}
                                    aria-label="Download progress"
                                />
                            ) : (
                                <Tooltip content={statusTooltip} placement="bottom" showArrow>
                                    <span className="inline-flex" aria-label={statusTooltip}>
                                        <Icon icon="mdi:alert" width="20" className="text-warning drop-shadow-md"/>
                                    </span>
                                </Tooltip>
                            )}
                            {(canSearch || sonarrSeriesLink) && <Dropdown {...cardMenu.dropdownProps}>
                                <DropdownTrigger>
                                    <Button isIconOnly size="sm" variant="flat" radius="full" className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7">
                                        <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                                    </Button>
                                </DropdownTrigger>
                                <DropdownMenu aria-label="Missing episode actions" onAction={(key) => {
                                    if (key === "auto-search") handleAutoSearch();
                                    if (key === "manual-search") setManualSearchOpen(true);
                                    if (key === "open-sonarr" && sonarrSeriesLink) window.open(sonarrSeriesLink, "_blank");
                                }}>
                                    <DropdownSection title="Sonarr">
                                        {canSearch ? (
                                            <DropdownItem key="auto-search" startContent={<Icon icon="mdi:magnify" width="16"/>}>
                                                Auto Search
                                            </DropdownItem>
                                        ) : null}
                                        {canSearch ? (
                                            <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="16"/>}>
                                                Manual Search
                                            </DropdownItem>
                                        ) : null}
                                        {sonarrSeriesLink ? (
                                            <DropdownItem key="open-sonarr" startContent={<Icon icon="mdi:open-in-new" width="16"/>}>
                                                Open in Sonarr
                                            </DropdownItem>
                                        ) : null}
                                    </DropdownSection>
                                </DropdownMenu>
                            </Dropdown>}
                        </div>

                        {/* Download progress bar (bottom, green) */}
                        {isDownloading && (
                            <div className="absolute bottom-0 left-0 right-0">
                                <Progress
                                    size="sm"
                                    value={downloadProgress}
                                    className="rounded-none"
                                    classNames={{
                                        indicator: "bg-success",
                                        track: "bg-black/50 rounded-none",
                                    }}
                                />
                            </div>
                        )}
                    </div>

                    {/* Title */}
                    <div className="p-3">
                        <p className="text-sm font-medium truncate text-default-400">{sonarrEpisode.title}</p>
                        {airDateLabel && (
                            <p className="text-xs text-default-500 mt-1">
                                {airDateLabel}
                            </p>
                        )}
                    </div>
                </div>
            </motion.div>
            <ManualSearchModal
                isOpen={manualSearchOpen}
                onClose={() => setManualSearchOpen(false)}
                title={`Search: E${sonarrEpisode.episodeNumber.toString().padStart(2, "0")} - ${sonarrEpisode.title}`}
                sonarrEpisodeId={sonarrEpisode.id}
            />
        </>
    );
}

export default function EpisodeList({seasonId, sonarrSeriesId, showTmdbId, seasonNumber}: EpisodeListProps) {
    const {data: episodes} = useChildren(seasonId);
    const {data: sonarrQueue} = useSonarrQueue();
    const {data: sonarrEpisodes} = useSonarrEpisodes(sonarrSeriesId);
    const {data: tmdbSeason} = useTmdbSeason(showTmdbId, seasonNumber);
    const {data: downloads} = useDownloads();
    const {data: serviceUrls} = useServiceUrls();
    const {data: sonarrSeries} = useSonarrSeries();
    const sonarrSeriesLink = sonarrSeriesUrl(serviceUrls, sonarrSeries?.find(s => s.id === sonarrSeriesId)?.titleSlug);
    const queryClient = useQueryClient();

    // Track downloading episode IDs — when one disappears, a download completed
    const currentDownloadingIds = sonarrQueue?.records?.filter(r => r.episodeId).map(r => r.episodeId!) ?? [];
    const downloadingKey = currentDownloadingIds.sort().join(",");
    const prevDownloadingKey = useRef(downloadingKey);

    useEffect(() => {
        const prev = prevDownloadingKey.current;
        if (prev && prev !== downloadingKey) {
            // Queue changed — check if an item was removed (download completed)
            const prevIds = new Set(prev.split(",").filter(Boolean).map(Number));
            const currentIds = new Set(currentDownloadingIds);
            for (const id of prevIds) {
                if (!currentIds.has(id)) {
                    // A download completed — refetch Plex children and Sonarr episodes
                    queryClient.invalidateQueries({queryKey: ["plex", "children", seasonId]});
                    if (sonarrSeriesId) {
                        queryClient.invalidateQueries({queryKey: ["sonarr", "episodes", sonarrSeriesId]});
                    }
                    break;
                }
            }
        }
        prevDownloadingKey.current = downloadingKey;
    }, [downloadingKey, seasonId, sonarrSeriesId, queryClient]);

    // Build map of Sonarr episodeId -> queue item for matching
    const queueByEpisodeId = new Map<number, QueueItem>();
    sonarrQueue?.records?.forEach((item) => {
        if (item.episodeId) {
            queueByEpisodeId.set(item.episodeId, item);
        }
    });

    // Build map of release name -> real-time progress from download clients
    const realtimeProgressByName = new Map<string, number>();
    downloads?.queue?.forEach((item) => {
        realtimeProgressByName.set(item.name.toLowerCase(), item.progress);
    });

    // Build set of Plex episode numbers for this season
    const plexEpisodeNumbers = new Set<number>();
    episodes?.forEach(ep => {
        if (ep.index != null) plexEpisodeNumbers.add(ep.index);
    });

    // Find missing episodes: in Sonarr for this season but not in Plex
    const missingEpisodes = sonarrEpisodes
        ?.filter(se => se.seasonNumber === seasonNumber && !se.hasFile && !plexEpisodeNumbers.has(se.episodeNumber))
        ?? [];

    // Build TMDB episode map for missing episode stills
    const tmdbEpisodeMap = new Map<number, TmdbEpisode>();
    tmdbSeason?.episodes?.forEach(ep => {
        tmdbEpisodeMap.set(ep.episode_number, ep);
    });

    // Build a unified sorted list: Plex episodes + missing episodes by episode number
    type EpisodeEntry =
        | { type: "plex"; episode: PlexMediaItem; sonarrEpisode?: SonarrEpisode; downloadItem?: QueueItem; realtimeProgress?: number }
        | { type: "missing"; sonarrEpisode: SonarrEpisode; tmdbEpisode?: TmdbEpisode; downloadItem?: QueueItem; realtimeProgress?: number };

    const entries: EpisodeEntry[] = [];

    // Add Plex episodes
    episodes?.forEach(ep => {
        const matchedSonarrEp = sonarrEpisodes?.find(
            se => se.seasonNumber === ep.parentIndex && se.episodeNumber === ep.index
        );
        const downloadItem = matchedSonarrEp ? queueByEpisodeId.get(matchedSonarrEp.id) : undefined;
        const realtimeProgress = downloadItem ? realtimeProgressByName.get(downloadItem.title.toLowerCase()) : undefined;
        entries.push({type: "plex", episode: ep, sonarrEpisode: matchedSonarrEp, downloadItem, realtimeProgress});
    });

    // Add missing episodes
    missingEpisodes.forEach(se => {
        const tmdbEp = tmdbEpisodeMap.get(se.episodeNumber);
        const downloadItem = queueByEpisodeId.get(se.id);
        const realtimeProgress = downloadItem ? realtimeProgressByName.get(downloadItem.title.toLowerCase()) : undefined;
        entries.push({type: "missing", sonarrEpisode: se, tmdbEpisode: tmdbEp, downloadItem, realtimeProgress});
    });

    // Sort by episode number
    entries.sort((a, b) => {
        const numA = a.type === "plex" ? (a.episode.index ?? 0) : a.sonarrEpisode.episodeNumber;
        const numB = b.type === "plex" ? (b.episode.index ?? 0) : b.sonarrEpisode.episodeNumber;
        return numA - numB;
    });

    return (
        <div className="grid-episodes">
            <AnimatePresence mode="popLayout">
                {entries.map((entry, index) => {
                    if (entry.type === "plex") {
                        return (
                            <motion.div
                                key={`plex-${entry.episode.ratingKey}`}
                                layout
                                initial={{opacity: 0, scale: 0.95}}
                                animate={{opacity: 1, scale: 1}}
                                exit={{opacity: 0, scale: 0.95}}
                                transition={{duration: 0.3, layout: {duration: 0.3}}}
                            >
                                <EpisodeCard
                                    episode={entry.episode}
                                    index={index}
                                    downloadItem={entry.downloadItem}
                                    sonarrEpisode={entry.sonarrEpisode}
                                    serviceUrls={serviceUrls}
                                    sonarrSeriesLink={sonarrSeriesLink}
                                    realtimeProgress={entry.realtimeProgress}
                                />
                            </motion.div>
                        );
                    } else {
                        return (
                            <motion.div
                                key={`missing-${entry.sonarrEpisode.id}`}
                                layout
                                initial={{opacity: 0, scale: 0.95}}
                                animate={{opacity: 1, scale: 1}}
                                exit={{opacity: 0, scale: 0.95}}
                                transition={{duration: 0.3, layout: {duration: 0.3}}}
                            >
                                <MissingEpisodeCard
                                    sonarrEpisode={entry.sonarrEpisode}
                                    tmdbEpisode={entry.tmdbEpisode}
                                    sonarrSeriesLink={sonarrSeriesLink}
                                    index={index}
                                    downloadItem={entry.downloadItem}
                                    realtimeProgress={entry.realtimeProgress}
                                />
                            </motion.div>
                        );
                    }
                })}
            </AnimatePresence>
        </div>
    );
}
