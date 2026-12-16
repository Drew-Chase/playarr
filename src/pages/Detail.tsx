import {Link, useLocation, useNavigate, useParams, useSearchParams} from "react-router-dom";
import {useRef, useState} from "react";
import {AnimatePresence} from "framer-motion";
import {Button, Chip, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Progress, Spinner, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useAllEpisodes, useChildren, useLibraryCollections, useMetadata, useShowOnDeck, useTmdbTrailer} from "../hooks/usePlex.ts";
import {useRadarrMovieByTmdb, useServiceUrls, useSonarrEpisodes, useSonarrSeries, useSonarrSeriesByTmdb} from "../hooks/useDiscover.ts";
import SeasonCard from "../components/media/SeasonCard.tsx";
import {BreadcrumbTrail, CastRow, type Crumb, DetailHero} from "../components/media/DetailLayout.tsx";
import MissingSeasonCard from "../components/media/MissingSeasonCard.tsx";
import {plexWebUrl, radarrMovieUrl, sonarrSeriesUrl} from "../lib/serviceLinks.ts";
import MetadataInfo from "../components/media/MetadataInfo.tsx";
import EpisodeList from "../components/media/EpisodeList.tsx";
import ContentRow from "../components/layout/ContentRow.tsx";
import MediaCard from "../components/media/MediaCard.tsx";
import ResumePlaybackModal from "../components/media/ResumePlaybackModal.tsx";
import {AddToCollectionModal, AddToPlaylistModal} from "../components/media/SaveToListModal.tsx";
import AddSubtitlesModal from "../components/media/AddSubtitlesModal.tsx";
import EditMetadataModal from "../components/media/EditMetadataModal.tsx";
import FixMatchModal from "../components/media/FixMatchModal.tsx";
import AdvancedSettingsModal from "../components/media/AdvancedSettingsModal.tsx";
import {DeleteArrModal, EditArrModal} from "../components/arr/ArrManageModals.tsx";
import type {ArrService} from "../lib/arr.ts";
import DeleteMediaModal from "../components/media/DeleteMediaModal.tsx";
import FilesModal from "../components/arr/FilesModal.tsx";
import RenameModal from "../components/arr/RenameModal.tsx";
import {HistoryModal} from "../components/arr/ArrHistory.tsx";
import {useItemMaintenance} from "../hooks/useArr.ts";
import ManualSearchModal from "../components/discover/ManualSearchModal.tsx";
import {plexIndexerSearchPath} from "../lib/usenet.ts";
import ExtrasRow from "../components/media/ExtrasRow.tsx";
import TrailerModal, {type TrailerSource} from "../components/media/TrailerModal.tsx";
import WatchlistButton from "../components/media/WatchlistButton.tsx";
import {plexTitle} from "../hooks/useWatchlist.ts";
import {plexApi} from "../lib/plex.ts";
import {findVersion, playerPath} from "../lib/versions.ts";
import VersionPicker from "../components/media/VersionPicker.tsx";
import {api} from "../lib/api.ts";
import {formatDuration, plexImage, plexThumb, shuffleArray} from "../lib/utils.ts";
import {useAuth} from "../providers/AuthProvider.tsx";
import {usePlayer} from "../providers/PlayerProvider.tsx";
import {useQuery} from "@tanstack/react-query";
import {toast} from "sonner";
import type {PlexExtra, PlexMediaItem, PlexReview, PlexRole, RadarrMovie, SonarrSeries, TmdbVideo} from "../lib/types.ts";

function extractTmdbId(item: PlexMediaItem): number | undefined {
    const guid = item.Guid?.find(g => g.id.startsWith("tmdb://"));
    if (!guid) return undefined;
    const num = parseInt(guid.id.replace("tmdb://", ""), 10);
    return isNaN(num) ? undefined : num;
}


function DetailBreadcrumbs({item}: { item: PlexMediaItem }) {
    const crumbs: Crumb[] = [];

    if (item.type === "season") {
        if (item.parentRatingKey && item.parentTitle) {
            crumbs.push({label: item.parentTitle, href: `/detail/${item.parentRatingKey}`});
        }
        crumbs.push({label: item.title});
    }
    if (item.type === "episode") {
        if (item.grandparentRatingKey && item.grandparentTitle) {
            crumbs.push({label: item.grandparentTitle, href: `/detail/${item.grandparentRatingKey}`});
        }
        if (item.parentRatingKey && item.parentTitle) {
            crumbs.push({label: item.parentTitle, href: `/detail/${item.parentRatingKey}`});
        }
        crumbs.push({label: item.title});
    }

    return <BreadcrumbTrail crumbs={crumbs}/>;
}

function SeasonsGrid({showId, sonarrSeriesId, showTmdbId}: { showId: string; sonarrSeriesId?: number; showTmdbId?: string }) {
    const {data: seasons, isLoading} = useChildren(showId);
    const {data: serviceUrls} = useServiceUrls();
    const {data: sonarrSeries} = useSonarrSeries();
    const sonarrEntry = sonarrSeries?.find(s => s.id === sonarrSeriesId);
    const sonarrSeriesLink = sonarrSeriesUrl(serviceUrls, sonarrEntry?.titleSlug);
    // Seasons Sonarr knows about that Plex doesn't have yet
    const plexSeasonNumbers = new Set(seasons?.map(s => s.index));
    const missingSeasonNumbers = (sonarrEntry?.seasons ?? [])
        .map(s => s.seasonNumber)
        .filter(n => n > 0 && !plexSeasonNumbers.has(n))
        .sort((a, b) => a - b);

    if (isLoading) return <Spinner size="sm"/>;
    if (!seasons || seasons.length === 0) return null;

    if (seasons.length === 1 && missingSeasonNumbers.length === 0) {
        return <EpisodeList seasonId={seasons[0].ratingKey} sonarrSeriesId={sonarrSeriesId} showTmdbId={showTmdbId} seasonNumber={seasons[0].index}/>;
    }

    return (
        <div className="grid-posters">
            <AnimatePresence mode="popLayout">
                {seasons.map((season: PlexMediaItem, index: number) => (
                    <SeasonCard
                        key={season.ratingKey}
                        season={season}
                        index={index}
                        sonarrSeriesId={sonarrSeriesId}
                        sonarrSeriesLink={sonarrSeriesLink}
                        plexLink={plexWebUrl(serviceUrls, season.ratingKey)}
                    />
                ))}
                {missingSeasonNumbers.map((seasonNumber, i) => (
                    <MissingSeasonCard
                        key={`missing-${seasonNumber}`}
                        seasonNumber={seasonNumber}
                        showTmdbId={showTmdbId}
                        index={seasons.length + i}
                    />
                ))}
            </AnimatePresence>
        </div>
    );
}

function CrewInfo({item}: { item: PlexMediaItem }) {
    const directors = item.Director;
    const writers = item.Writer;

    if (!directors?.length && !writers?.length) return null;

    return (
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm mt-3">
            {directors && directors.length > 0 && (
                <div className="flex gap-2">
                    <span className="text-default-500">Directed by</span>
                    <span className="text-default-600 font-bold">{directors.map(d => d.tag).join(", ")}</span>
                </div>
            )}
            {writers && writers.length > 0 && (
                <div className="flex gap-2">
                    <span className="text-default-500">Written by</span>
                    <span className="text-default-600 font-bold">{writers.map(w => w.tag).join(", ")}</span>
                </div>
            )}
        </div>
    );
}

function GenreTags({item}: { item: PlexMediaItem }) {
    if (!item.Genre?.length) return null;

    return (
        <div className="flex flex-wrap gap-2 mt-3">
            {item.Genre.map((genre, i) => (
                <Chip key={i} size="sm" variant="flat" className="text-xs">
                    {genre.tag}
                </Chip>
            ))}
        </div>
    );
}

/** The collections a movie or show is in, each linking to its page. */
function CollectionTags({item}: { item: PlexMediaItem }) {
    const navigate = useNavigate();
    const tags = item.Collection ?? [];
    const {data: collections} = useLibraryCollections(tags.length && item.librarySectionID ? String(item.librarySectionID) : "");
    if (!tags.length) return null;
    return (
        <div className="flex flex-wrap items-center gap-2 mt-2">
            <Icon icon="mdi:folder-multiple-image" width="16" className="text-default-400" aria-label="Collections"/>
            {tags.map(tag => {
                const match = collections?.find(c => c.title.toLowerCase() === tag.tag.toLowerCase());
                const cls = "inline-flex items-center h-6 px-2.5 rounded-full border border-white/10 text-xs";
                return match ? (
                    <button key={tag.tag} type="button" onClick={() => navigate(`/collection/${match.ratingKey}`)}
                            className={`${cls} hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors`}>
                        {tag.tag}
                    </button>
                ) : <span key={tag.tag} className={`${cls} text-default-500`}>{tag.tag}</span>;
            })}
        </div>
    );
}

/** The version picked on this page (`v`), if it is one of the item's. */
function useChosenVersion(item: PlexMediaItem): string | null {
    const [params] = useSearchParams();
    const id = params.get("v");
    return item.Media?.some(m => String(m.id) === id) ? id : null;
}

/** Which edition this is, with links to the movie's other ones. */
function Editions({item}: { item: PlexMediaItem }) {
    const {data} = useQuery({
        queryKey: ["plex", "editions", item.ratingKey],
        queryFn: () => plexApi.getEditions(item.ratingKey),
        enabled: item.type === "movie",
        staleTime: 5 * 60_000,
    });
    // The same movie in two libraries isn't an edition
    if (!item.editionTitle && !data?.some(e => e.editionTitle)) return null;
    return (
        <nav aria-label="Editions" className="flex flex-wrap items-center gap-2 mt-3 text-sm">
            <span aria-current="page" className="rounded-full bg-primary/15 text-primary font-semibold px-3 py-1">{item.editionTitle || "Standard edition"}</span>
            {data?.map(e => (
                <Link key={e.ratingKey} to={`/detail/${e.ratingKey}`} className="rounded-full bg-content2 hover:bg-content3 font-medium px-3 py-1 transition-colors">
                    {e.editionTitle || "Standard edition"}
                </Link>
            ))}
        </nav>
    );
}

function MediaInfo({item}: { item: PlexMediaItem }) {
    const version = useChosenVersion(item);
    const media = findVersion(item, Number(version));
    if (!media) return null;

    const resolution = media.height >= 2160 ? "4K" :
        media.height >= 1080 ? "1080p" :
            media.height >= 720 ? "720p" :
                media.height ? `${media.height}p` : null;

    const videoCodec = media.videoCodec?.toUpperCase();
    const audioCodec = media.audioCodec?.toUpperCase();
    const audioStream = media.Part?.[0]?.Stream?.find(s => s.streamType === 2);
    const audioTitle = audioStream?.displayTitle;

    return (
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm mt-4">
            {resolution && (
                <div className="flex gap-2">
                    <span className="text-default-500">Video</span>
                    <span className="text-default-600 font-bold">{resolution} ({videoCodec})</span>
                </div>
            )}
            {(audioTitle || audioCodec) && (
                <div className="flex gap-2">
                    <span className="text-default-500">Audio</span>
                    <span className="text-default-600 font-bold">{audioTitle || audioCodec}</span>
                </div>
            )}
        </div>
    );
}

/** The TMDB title a cast list belongs to, so a name resolves to the right person. */
interface CastContext {
    tmdbId?: number;
    type: "movie" | "tv";
}

/** Plex roles carry no TMDB id, so faces link to a lookup that resolves the name. */
function personLookupHref(name: string, context?: CastContext): string {
    const params = new URLSearchParams({name});
    if (context?.tmdbId) {
        params.set("tmdb", String(context.tmdbId));
        params.set("type", context.type);
    }
    return `/person/lookup?${params.toString()}`;
}

function CastSection({roles, context}: { roles: PlexRole[]; context?: CastContext }) {
    return (
        <CastRow people={roles.map(role => ({
            key: `${role.tag}-${role.role}`,
            name: role.tag,
            role: role.role,
            imageUrl: role.thumb ? plexImage(role.thumb, 240, 240) : undefined,
            href: personLookupHref(role.tag, context),
        }))}/>
    );
}

function ReviewsSection({reviews}: { reviews: PlexReview[] }) {
    const scrollRef = useRef<HTMLDivElement>(null);

    if (!reviews || reviews.length === 0) return null;

    const scroll = (direction: "left" | "right") => {
        if (!scrollRef.current) return;
        const amount = scrollRef.current.clientWidth * 0.8;
        scrollRef.current.scrollBy({
            left: direction === "left" ? -amount : amount,
            behavior: "smooth",
        });
    };

    return (
        <section className="mt-10">
            <h2 className="text-xl font-semibold mb-4">Ratings & Reviews</h2>
            <div className="relative group/reviews">
                <button
                    onClick={() => scroll("left")}
                    className="absolute -left-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/reviews:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-left" width="28" className="text-white"/>
                </button>

                <div
                    ref={scrollRef}
                    className="flex gap-4 overflow-x-auto pb-2"
                    style={{scrollbarWidth: "none"}}
                >
                    {reviews.map((review, i) => (
                        <div
                            key={i}
                            className="flex-shrink-0 w-[300px] bg-content2 rounded-lg p-4"
                        >
                            <div className="flex items-center gap-3 mb-3">
                                {review.image ? (
                                    <img
                                        src={review.image}
                                        alt={review.source}
                                        className="w-8 h-8 rounded-full object-cover"
                                    />
                                ) : (
                                    <div
                                        className="w-8 h-8 rounded-full bg-content3 flex items-center justify-center text-xs font-bold">
                                        {review.tag?.[0]?.toUpperCase() || "?"}
                                    </div>
                                )}
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-medium truncate">{review.tag}</p>
                                    {review.source && (
                                        <p className="text-xs text-default-400">{review.source}</p>
                                    )}
                                </div>
                            </div>
                            <p className="text-sm text-default-300 line-clamp-4 leading-relaxed">
                                {review.text}
                            </p>
                            {review.link && (
                                <a
                                    href={review.link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-xs text-primary hover:text-primary/80 mt-2 inline-block transition-colors"
                                >
                                    Read full review
                                </a>
                            )}
                        </div>
                    ))}
                </div>

                <button
                    onClick={() => scroll("right")}
                    className="absolute -right-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/reviews:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-right" width="28" className="text-white"/>
                </button>
            </div>
        </section>
    );
}

/** Find the on-deck episode: first partially-watched, or first unwatched. */
function findOnDeckEpisode(episodes: PlexMediaItem[]): PlexMediaItem | undefined {
    // Prefer a partially-watched episode (has viewOffset)
    const inProgress = episodes.find(ep => ep.viewOffset && ep.viewOffset > 0);
    if (inProgress) return inProgress;
    // Otherwise the first unwatched episode
    const unwatched = episodes.find(ep => !ep.viewCount);
    if (unwatched) return unwatched;
    // Everything watched — return the first episode so user can rewatch
    return episodes[0];
}

function PlayablePoster({src, alt, playTarget, className, containerClassName}: {
    src: string;
    alt: string;
    playTarget: PlexMediaItem;
    className?: string;
    containerClassName?: string;
}) {
    const navigate = useNavigate();
    const location = useLocation();
    const version = useChosenVersion(playTarget);
    const [showResumeModal, setShowResumeModal] = useState(false);

    const {requestPlay} = usePlayer();
    const handlePlay = () => {
        requestPlay(playTarget, () => {
            if (playTarget.viewOffset && playTarget.duration) {
                setShowResumeModal(true);
            } else {
                navigate(playerPath(playTarget.ratingKey, {version, from: location.pathname}));
            }
        });
    };

    return (
        <>
            <div className={`relative cursor-pointer group/poster ${containerClassName ?? ""}`} onClick={handlePlay}>
                <img src={src} alt={alt} className={className}/>
                <div className="absolute inset-0 bg-black/0 group-hover/poster:bg-black/40 transition-colors flex items-center justify-center rounded-lg">
                    <div className="opacity-0 group-hover/poster:opacity-100 transition-opacity">
                        <Icon icon="mdi:play-circle" width="64" className="text-white drop-shadow-lg"/>
                    </div>
                </div>
            </div>
            <ResumePlaybackModal
                isOpen={showResumeModal}
                onClose={() => setShowResumeModal(false)}
                ratingKey={playTarget.ratingKey}
                viewOffset={playTarget.viewOffset!}
                duration={playTarget.duration!}
                version={version}
            />
        </>
    );
}

function formatEpisodeCode(ep: PlexMediaItem): string {
    const s = ep.parentIndex?.toString().padStart(2, "0") ?? "?";
    const e = ep.index?.toString().padStart(2, "0") ?? "?";
    return `S${s}E${e}`;
}

// @ts-ignore
function ActionButtons({item, progress, onDeckEpisode, plexTrailer, tmdbTrailer, onAutoSearch, onManualSearch, serviceName, plexUrl, serviceUrl, arr}: {
    item: PlexMediaItem;
    progress: number;
    onDeckEpisode?: PlexMediaItem;
    plexTrailer?: PlexExtra;
    tmdbTrailer?: TmdbVideo | null;
    onAutoSearch?: () => void;
    onManualSearch?: () => void;
    serviceName?: "Sonarr" | "Radarr";
    plexUrl?: string;
    serviceUrl?: string;
    /** The series or movie in Sonarr/Radarr, for the owner's edit and delete actions. */
    arr?: { svc: ArrService; media: SonarrSeries | RadarrMovie };
}) {
    const navigate = useNavigate();
    const location = useLocation();
    const {isGuest, can} = useAuth();
    const {addToQueue, clearQueue, requestPlay} = usePlayer();
    const [dialog, setDialog] = useState<"playlist" | "collection" | "edit" | "match" | "advanced" | "arr-edit" | "arr-files" | "arr-rename" | "arr-delete" | "arr-history" | "delete-files" | "subtitles" | null>(null);
    const maintenance = useItemMaintenance(item.ratingKey, item.title);
    const isTitle = item.type === "movie" || item.type === "show";
    const canCollect = can("collections.manage") && isTitle;
    // Plex matches and advanced settings belong to movies and shows, not seasons or episodes.
    const canMatch = can("metadata.edit") && isTitle;
    const canManageArr = can("arr.manage") && !!arr && isTitle;
    const canSeeHistory = can("activity.view") && !!arr;
    const canMaintain = can("metadata.edit");
    const canAddSubtitles = can("subtitles.add") && (item.type === "movie" || item.type === "episode");
    const canDeleteFiles = can("media.delete");
    // Where to go once the item is deleted: its parent, or its library.
    const afterDelete = () => {
        const parent = item.type === "episode" ? item.parentRatingKey : item.type === "season" ? item.parentRatingKey : undefined;
        navigate(parent ? `/detail/${parent}` : item.librarySectionID ? `/library/${item.librarySectionID}` : "/", {replace: true});
    };
    const [showResumeModal, setShowResumeModal] = useState(false);
    const [watchedOverride, setWatchedOverride] = useState<boolean | null>(null);
    const [trailerOpen, setTrailerOpen] = useState(false);
    const trailerSource: TrailerSource | null = plexTrailer
        ? {kind: "plex", ratingKey: plexTrailer.ratingKey}
        : tmdbTrailer
            ? {kind: "youtube", videoKey: tmdbTrailer.key}
            : null;

    // For shows/seasons, use the on-deck episode for playback
    const playTarget = onDeckEpisode ?? item;
    const version = useChosenVersion(playTarget);
    const playProgress = playTarget.viewOffset && playTarget.duration
        ? (playTarget.viewOffset / playTarget.duration) * 100
        : 0;

    const isWatched = watchedOverride !== null ? watchedOverride : !!item.viewCount;
    const effectiveProgress = watchedOverride !== null ? 0 : (onDeckEpisode ? playProgress : progress);
    const showResume = watchedOverride !== null ? false : !!playTarget.viewOffset;

    const handlePlay = () => {
        requestPlay(playTarget, () => {
            if (showResume && playTarget.duration) {
                setShowResumeModal(true);
            } else {
                navigate(playerPath(playTarget.ratingKey, {version, from: location.pathname}));
            }
        });
    };

    const handleMarkWatched = () => {
        setWatchedOverride(true);
        plexApi.scrobble(item.ratingKey);
    };

    const handleMarkUnwatched = () => {
        setWatchedOverride(false);
        plexApi.unscrobble(item.ratingKey);
    };

    const isCollectionType = item.type === "show" || item.type === "season";

    const handleShufflePlay = async () => {
        try {
            const episodes = item.type === "show"
                ? await plexApi.getAllEpisodes(item.ratingKey)
                : await plexApi.getChildren(item.ratingKey);
            if (episodes.length === 0) return;
            const shuffled = shuffleArray(episodes);
            clearQueue();
            addToQueue(shuffled);
            navigate(`/player/${shuffled[0].ratingKey}?from=${encodeURIComponent(location.pathname)}`);
        } catch {
            toast.error("Failed to fetch episodes");
        }
    };

    // Build the play button label
    let playLabel: string;
    if (onDeckEpisode) {
        const code = formatEpisodeCode(onDeckEpisode);
        if (showResume && onDeckEpisode.viewOffset && onDeckEpisode.duration) {
            const remaining = onDeckEpisode.duration - onDeckEpisode.viewOffset;
            playLabel = `Resume ${code} - ${onDeckEpisode.title} (${formatDuration(remaining)} left)`;
        } else {
            playLabel = `Play ${code} - ${onDeckEpisode.title}`;
        }
    } else {
        playLabel = showResume ? "Resume" : "Play";
    }

    return (
        <div className="flex flex-wrap gap-3 mt-5">
            <Button
                color="primary"
                radius="sm"
                size="lg"
                startContent={<Icon icon="mdi:play" width="24"/>}
                onPress={handlePlay}
                className="font-semibold"
            >
                {playLabel}
            </Button>
            {playTarget === item && <VersionPicker item={item}/>}
            {isTitle && <WatchlistButton title={plexTitle(item)}/>}
            {isCollectionType && (
                <Tooltip content="Shuffle and play">
                    <Button
                        variant="ghost"
                        radius="sm"
                        size="lg"
                        isIconOnly
                        className="border-2 border-white/90"
                        onPress={handleShufflePlay}
                    >
                        <Icon icon="mdi:shuffle-variant" width="22"/>
                    </Button>
                </Tooltip>
            )}
            {trailerSource && (
                <Button
                    variant="ghost"
                    radius="sm"
                    size="lg"
                    startContent={<Icon icon="mdi:play-outline" width="20"/>}
                    onPress={() => setTrailerOpen(true)}
                    className="border-2 border-white/90"
                >
                    Trailer
                </Button>
            )}
            {!isGuest && effectiveProgress > 0 && (
                <div className="flex items-center">
                    <Progress
                        size="sm"
                        value={effectiveProgress}
                        className="w-32"
                        classNames={{indicator: "bg-primary"}}
                    />
                    <span className="text-xs text-default-400 ml-2">{Math.round(effectiveProgress)}%</span>
                </div>
            )}
            {(!isGuest || onAutoSearch || onManualSearch || can("indexers.search")) && (
                <Dropdown>
                    <DropdownTrigger>
                        <Button
                            variant="ghost"
                            radius="sm"
                            size="lg"
                            isIconOnly
                            aria-label="More actions"
                            className="border-2 border-white/90"
                        >
                            <Icon icon="mdi:dots-vertical" width="22"/>
                        </Button>
                    </DropdownTrigger>
                    <DropdownMenu aria-label="Actions" onAction={(key) => {
                        if (key === "auto-search") onAutoSearch?.();
                        if (key === "manual-search") onManualSearch?.();
                        if (key === "indexer-search") navigate(plexIndexerSearchPath(item));
                        if (key === "mark-watched") handleMarkWatched();
                        if (key === "mark-unwatched") handleMarkUnwatched();
                        if (key === "open-plex" && plexUrl) window.open(plexUrl, "_blank");
                        if (key === "open-service" && serviceUrl) window.open(serviceUrl, "_blank");
                        if (key === "add-to-playlist") setDialog("playlist");
                        if (key === "add-to-collection") setDialog("collection");
                        if (key === "edit") setDialog("edit");
                        if (key === "fix-match") setDialog("match");
                        if (key === "advanced") setDialog("advanced");
                        if (key === "arr-edit") setDialog("arr-edit");
                        if (key === "arr-files") setDialog("arr-files");
                        if (key === "arr-rename") setDialog("arr-rename");
                        if (key === "arr-delete") setDialog("arr-delete");
                        if (key === "arr-history") setDialog("arr-history");
                        if (key === "refresh") maintenance.refresh.mutate(false);
                        if (key === "refresh-all") maintenance.refresh.mutate(true);
                        if (key === "analyze") maintenance.analyze.mutate();
                        if (key === "subtitles") setDialog("subtitles");
                        if (key === "delete-files") setDialog("delete-files");
                    }}>
                        {can("indexers.search") ? (
                            <DropdownSection title="Indexers" showDivider>
                                <DropdownItem key="indexer-search" startContent={<Icon icon="mdi:database-search-outline" width="18"/>}>
                                    Search indexers
                                </DropdownItem>
                            </DropdownSection>
                        ) : null}
                        {(onAutoSearch || onManualSearch || canManageArr || canSeeHistory) ? (
                            <DropdownSection title={serviceName || "Search"} showDivider>
                                {onAutoSearch ? (
                                    <DropdownItem key="auto-search" startContent={<Icon icon="mdi:magnify" width="18"/>}>
                                        Auto Search
                                    </DropdownItem>
                                ) : null}
                                {onManualSearch ? (
                                    <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="18"/>}>
                                        Manual Search
                                    </DropdownItem>
                                ) : null}
                                {canSeeHistory ? (
                                    <DropdownItem key="arr-history" startContent={<Icon icon="mdi:history" width="18"/>}>
                                        History…
                                    </DropdownItem>
                                ) : null}
                                {canManageArr ? (
                                    <DropdownItem key="arr-files" startContent={<Icon icon="mdi:file-multiple-outline" width="18"/>}>
                                        Manage files…
                                    </DropdownItem>
                                ) : null}
                                {canManageArr ? (
                                    <DropdownItem key="arr-rename" startContent={<Icon icon="mdi:rename-outline" width="18"/>}>
                                        Rename files…
                                    </DropdownItem>
                                ) : null}
                                {canManageArr ? (
                                    <DropdownItem key="arr-edit" startContent={<Icon icon="mdi:cog-outline" width="18"/>}>
                                        Edit in {serviceName}…
                                    </DropdownItem>
                                ) : null}
                                {canManageArr ? (
                                    <DropdownItem key="arr-delete" className="text-danger" color="danger" startContent={<Icon icon="mdi:trash-can-outline" width="18"/>}>
                                        Delete from {serviceName}…
                                    </DropdownItem>
                                ) : null}
                                {serviceUrl ? (
                                    <DropdownItem key="open-service" startContent={<Icon icon="mdi:open-in-new" width="18"/>}>
                                        Open in {serviceName}
                                    </DropdownItem>
                                ) : null}
                            </DropdownSection>
                        ) : null}
                        {!isGuest ? (
                            <DropdownSection title="Library" showDivider>
                                <DropdownItem key="add-to-playlist" startContent={<Icon icon="mdi:playlist-plus" width="18"/>}>
                                    Add to Playlist…
                                </DropdownItem>
                                {canCollect ? (
                                    <DropdownItem key="add-to-collection" startContent={<Icon icon="mdi:folder-multiple-image" width="18"/>}>
                                        Collections…
                                    </DropdownItem>
                                ) : null}
                                {canAddSubtitles ? (
                                    <DropdownItem key="subtitles" startContent={<Icon icon="mdi:subtitles-outline" width="18"/>}>
                                        Add Subtitles…
                                    </DropdownItem>
                                ) : null}
                                {can("metadata.edit") ? (
                                    <DropdownItem key="edit" startContent={<Icon icon="mdi:pencil" width="18"/>}>
                                        Edit Details &amp; Artwork…
                                    </DropdownItem>
                                ) : null}
                                {canMatch ? (
                                    <DropdownItem key="fix-match" startContent={<Icon icon="mdi:link-variant" width="18"/>}>
                                        Fix Match…
                                    </DropdownItem>
                                ) : null}
                                {canMatch ? (
                                    <DropdownItem key="advanced" startContent={<Icon icon="mdi:tune-variant" width="18"/>}>
                                        Advanced Settings…
                                    </DropdownItem>
                                ) : null}
                            </DropdownSection>
                        ) : null}
                        {!isGuest ? (
                            <DropdownSection title="Plex" showDivider={canMaintain || canDeleteFiles}>
                                {isCollectionType || !isWatched ? (
                                    <DropdownItem key="mark-watched" startContent={<Icon icon="mdi:eye" width="18"/>}>
                                        Mark Watched
                                    </DropdownItem>
                                ) : null}
                                {isCollectionType || isWatched ? (
                                    <DropdownItem key="mark-unwatched" startContent={<Icon icon="mdi:eye-off" width="18"/>}>
                                        Mark Unwatched
                                    </DropdownItem>
                                ) : null}
                                {plexUrl ? (
                                    <DropdownItem key="open-plex" startContent={<Icon icon="mdi:open-in-new" width="18"/>}>
                                        Open in Plex
                                    </DropdownItem>
                                ) : null}
                            </DropdownSection>
                        ) : null}
                        {canMaintain || canDeleteFiles ? (
                            <DropdownSection title="Manage" showDivider={false}>
                                {canMaintain ? <DropdownItem key="refresh" startContent={<Icon icon="mdi:refresh" width="18"/>}
                                              description="Fill in missing details and artwork">
                                    Refresh Metadata
                                </DropdownItem> : null}
                                {canMaintain ? <DropdownItem key="refresh-all" startContent={<Icon icon="mdi:database-refresh-outline" width="18"/>}
                                              description="Replace all details that aren't locked">
                                    Refresh All Metadata
                                </DropdownItem> : null}
                                {canMaintain ? <DropdownItem key="analyze" startContent={<Icon icon="mdi:chart-timeline-variant" width="18"/>}
                                              description="Read the files' streams and bitrate">
                                    Analyze Media
                                </DropdownItem> : null}
                                {canDeleteFiles ? <DropdownItem key="delete-files" className="text-danger" color="danger"
                                              startContent={<Icon icon="mdi:delete-forever-outline" width="18"/>}>
                                    Delete from Disk…
                                </DropdownItem> : null}
                            </DropdownSection>
                        ) : null}
                    </DropdownMenu>
                </Dropdown>
            )}
            <ResumePlaybackModal
                isOpen={showResumeModal}
                onClose={() => setShowResumeModal(false)}
                ratingKey={playTarget.ratingKey}
                viewOffset={playTarget.viewOffset!}
                duration={playTarget.duration!}
                version={version}
            />
            <TrailerModal
                isOpen={trailerOpen}
                onClose={() => setTrailerOpen(false)}
                title={`${item.title} · Trailer`}
                source={trailerSource}
            />
            {dialog === "playlist" && <AddToPlaylistModal isOpen onClose={() => setDialog(null)} items={[item]}/>}
            {dialog === "collection" && <AddToCollectionModal isOpen onClose={() => setDialog(null)} items={[item]}/>}
            {dialog === "subtitles" && <AddSubtitlesModal item={item} onClose={() => setDialog(null)}/>}
            {dialog === "edit" && <EditMetadataModal isOpen onClose={() => setDialog(null)} item={item}/>}
            {dialog === "match" && <FixMatchModal item={item} onClose={() => setDialog(null)}/>}
            {dialog === "advanced" && <AdvancedSettingsModal item={item} onClose={() => setDialog(null)}/>}
            {dialog === "arr-edit" && arr && <EditArrModal svc={arr.svc} media={arr.media} onClose={() => setDialog(null)}/>}
            {dialog === "arr-files" && arr && <FilesModal svc={arr.svc} media={arr.media} onClose={() => setDialog(null)} onRename={() => setDialog("arr-rename")}/>}
            {dialog === "arr-rename" && arr && <RenameModal svc={arr.svc} media={arr.media} onClose={() => setDialog(null)}/>}
            {dialog === "arr-delete" && arr && <DeleteArrModal svc={arr.svc} media={arr.media} onClose={() => setDialog(null)}/>}
            {dialog === "arr-history" && arr && (
                <HistoryModal svc={arr.svc} mediaId={arr.media.id} title={arr.media.title} canManage={can("arr.manage")} onClose={() => setDialog(null)}/>
            )}
            {dialog === "delete-files" && (
                <DeleteMediaModal item={item} arr={can("arr.manage") ? arr : undefined} onClose={() => setDialog(null)} onDeleted={afterDelete}/>
            )}
        </div>
    );
}

function EpisodeDetail({item, castContext, onAutoSearch, onManualSearch, serviceName, plexUrl, serviceUrl, arr}: { item: PlexMediaItem; castContext?: CastContext; onAutoSearch?: () => void; onManualSearch?: () => void; serviceName?: "Sonarr" | "Radarr"; plexUrl?: string; serviceUrl?: string; arr?: { svc: ArrService; media: SonarrSeries | RadarrMovie } }) {
    const thumbUrl = plexThumb(item.ratingKey, item.thumb);
    const progress = item.viewOffset && item.duration
        ? (item.viewOffset / item.duration) * 100
        : 0;

    return (
        <div>
            <div className="flex flex-col md:flex-row gap-6">
                {/* Episode thumbnail */}
                {thumbUrl && (
                    <PlayablePoster
                        src={thumbUrl}
                        alt={item.title}
                        playTarget={item}
                        className="object-cover w-full h-full"
                        containerClassName="shrink-0 max-w-2xl rounded-lg overflow-hidden aspect-video"
                    />
                )}

                {/* Info */}
                <div className="flex-1">
                    <MetadataInfo item={item}/>
                    <CrewInfo item={item}/>
                    <MediaInfo item={item}/>
                    <ActionButtons item={item} progress={progress} onAutoSearch={onAutoSearch} onManualSearch={onManualSearch} serviceName={serviceName} plexUrl={plexUrl} serviceUrl={serviceUrl} arr={arr}/>
                </div>
            </div>

            {/* Cast & Crew */}
            {item.Role && item.Role.length > 0 && (
                <CastSection roles={item.Role} context={castContext}/>
            )}
        </div>
    );
}

export default function Detail() {
    const {id} = useParams<{ id: string }>();
    const {can} = useAuth();
    const {data: item, isLoading} = useMetadata(id || "");
    const {data: related} = useQuery({
        queryKey: ["plex", "related", id],
        queryFn: () => plexApi.getRelated(id!),
        enabled: !!id && item?.type !== "season",
    });

    // Manual search modal state
    const [searchModalOpen, setSearchModalOpen] = useState(false);

    // Service URLs for external links
    const {data: serviceUrls} = useServiceUrls();

    // Extract TMDB ID from Plex Guid for Sonarr/Radarr matching
    const tmdbId = item ? extractTmdbId(item) : undefined;
    // For episodes/seasons, get the show's TMDB ID from parent
    const {data: parentMeta} = useMetadata(
        item?.type === "episode" ? (item.grandparentRatingKey || "") :
        item?.type === "season" ? (item.parentRatingKey || "") : ""
    );
    const showTmdbId = parentMeta ? extractTmdbId(parentMeta) : undefined;

    // Lookup matching Sonarr/Radarr items
    const sonarrSeries = useSonarrSeriesByTmdb(
        item?.type === "show" ? tmdbId :
        (item?.type === "season" || item?.type === "episode") ? showTmdbId :
        undefined
    );
    const radarrMovie = useRadarrMovieByTmdb(item?.type === "movie" ? tmdbId : undefined);
    const castContext: CastContext = item?.type === "movie"
        ? {tmdbId, type: "movie"}
        : {tmdbId: item?.type === "show" ? tmdbId : showTmdbId, type: "tv"};

    // Fetch Sonarr episodes for episode-level search
    const {data: sonarrEpisodes} = useSonarrEpisodes(sonarrSeries?.id);

    // Find matching Sonarr episode for the current Plex episode
    const matchingSonarrEpisode = item?.type === "episode" && sonarrEpisodes
        ? sonarrEpisodes.find(ep =>
            ep.seasonNumber === item.parentIndex && ep.episodeNumber === item.index
        )
        : undefined;

    // Build search modal props
    const searchModalProps = item?.type === "movie" && radarrMovie
        ? { radarrMovieId: radarrMovie.id, title: `Search: ${item.title}` }
        : item?.type === "episode" && sonarrSeries && matchingSonarrEpisode
        ? { sonarrEpisodeId: matchingSonarrEpisode.id, title: `Search: S${item.parentIndex?.toString().padStart(2, "0")}E${item.index?.toString().padStart(2, "0")} - ${item.title}` }
        : item?.type === "season" && sonarrSeries
        ? { sonarrSeriesId: sonarrSeries.id, sonarrSeasonNumber: item.index, title: `Search: ${item.parentTitle} - ${item.title}` }
        : item?.type === "show" && sonarrSeries
        ? { sonarrSeriesId: sonarrSeries.id, title: `Search: ${item.title}` }
        : null;

    const canSearch = !!searchModalProps && can("arr.manage");
    const searchService: "Sonarr" | "Radarr" | undefined = radarrMovie ? "Radarr" : sonarrSeries ? "Sonarr" : undefined;
    const arrEntry: { svc: ArrService; media: SonarrSeries | RadarrMovie } | undefined =
        radarrMovie ? {svc: "radarr", media: radarrMovie} : sonarrSeries ? {svc: "sonarr", media: sonarrSeries} : undefined;

    // "Open in Plex" / "Open in Sonarr/Radarr" for every item type (episodes and seasons open their series)
    const plexExternalUrl = item ? plexWebUrl(serviceUrls, item.ratingKey) : undefined;
    const serviceExternalUrl = item?.type === "movie"
        ? radarrMovieUrl(serviceUrls, radarrMovie?.titleSlug)
        : sonarrSeriesUrl(serviceUrls, sonarrSeries?.titleSlug);

    const handleAutoSearch = async () => {
        try {
            if (item?.type === "movie" && radarrMovie) {
                await api.post("/radarr/command", {name: "MoviesSearch", movieIds: [radarrMovie.id]});
                toast.success(`Searching for "${item.title}"`);
            } else if (item?.type === "episode" && matchingSonarrEpisode) {
                await api.post("/sonarr/command", {name: "EpisodeSearch", episodeIds: [matchingSonarrEpisode.id]});
                toast.success(`Searching for S${item.parentIndex?.toString().padStart(2, "0")}E${item.index?.toString().padStart(2, "0")}`);
            } else if (item?.type === "season" && sonarrSeries) {
                await api.post("/sonarr/command", {name: "SeasonSearch", seriesId: sonarrSeries.id, seasonNumber: item.index});
                toast.success(`Searching for ${item.title}`);
            } else if (item?.type === "show" && sonarrSeries) {
                await api.post("/sonarr/command", {name: "SeriesSearch", seriesId: sonarrSeries.id});
                toast.success(`Searching for "${item.title}"`);
            }
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    // Use Plex's on-deck API for shows (handles specials correctly)
    const {data: showOnDeck} = useShowOnDeck(
        item?.type === "show" || item?.type === "season" ? (item?.ratingKey || "") : ""
    );
    // Fallback: fetch all episodes so we can pick the first unwatched locally
    const {data: allEpisodes} = useAllEpisodes(
        item?.type === "show" && !showOnDeck ? (item?.ratingKey || "") : ""
    );
    const {data: seasonEpisodes} = useChildren(
        item?.type === "season" && !showOnDeck ? (item?.ratingKey || "") : ""
    );
    const onDeckEpisode = showOnDeck
        ? showOnDeck
        : item?.type === "show" && allEpisodes
            ? findOnDeckEpisode(allEpisodes)
            : item?.type === "season" && seasonEpisodes
                ? findOnDeckEpisode(seasonEpisodes)
                : undefined;

    // Trailer: prefer Plex extras, fall back to TMDB YouTube trailer
    const plexTrailer = item?.Extras?.Metadata?.find(v => v.subtype === "trailer");
    const {data: tmdbTrailer} = useTmdbTrailer(item);

    if (isLoading) {
        return (
            <div className="flex justify-center items-center h-64">
                <Spinner size="lg"/>
            </div>
        );
    }

    if (!item) {
        return <p className="text-center text-default-400 py-12">Item not found</p>;
    }

    const progress = item.viewOffset && item.duration
        ? (item.viewOffset / item.duration) * 100
        : 0;

    const artSource = item.type === "episode" || item.type === "season"
        ? item.art || item.thumb
        : item.art;

    return (
        <div>
            {/* Full-bleed art background */}
            <DetailHero imageUrl={artSource ? plexImage(artSource, 1920, 1080) : undefined}/>

            {/* Content area */}
            <div className="relative z-10 -mt-96 px-6 md:px-12 lg:px-16">
                <DetailBreadcrumbs item={item}/>

                {item.type === "episode" ? (
                    <EpisodeDetail item={item} castContext={castContext} onAutoSearch={canSearch ? handleAutoSearch : undefined} onManualSearch={canSearch ? () => setSearchModalOpen(true) : undefined} serviceName={searchService} plexUrl={plexExternalUrl} serviceUrl={serviceExternalUrl} arr={arrEntry}/>
                ) : (
                    /* Movie / Show / Season — poster + metadata layout */
                    <div>
                        <div className="flex flex-col md:flex-row gap-6">
                            {/* Poster */}
                            <PlayablePoster
                                src={plexThumb(item.ratingKey, item.thumb)}
                                alt={item.title}
                                playTarget={onDeckEpisode ?? item}
                                className="h-[600px] object-cover rounded-lg shadow-2xl"
                                containerClassName="shrink-0"
                            />

                            {/* Info */}
                            <div className="flex-1 pt-4 md:pt-12">
                                <MetadataInfo item={item}/>
                                <Editions item={item}/>
                                {item.studio && (
                                    <p className="text-sm text-default-400 mt-1">{item.studio}</p>
                                )}
                                <CrewInfo item={item}/>
                                <GenreTags item={item}/>
                                <CollectionTags item={item}/>
                                <MediaInfo item={item}/>
                                {(item.type === "movie" || item.type === "show" || item.type === "season") && (
                                    <ActionButtons item={item} progress={progress} onDeckEpisode={onDeckEpisode} plexTrailer={plexTrailer} tmdbTrailer={tmdbTrailer} onAutoSearch={canSearch ? handleAutoSearch : undefined} onManualSearch={canSearch ? () => setSearchModalOpen(true) : undefined} serviceName={searchService} plexUrl={plexExternalUrl} serviceUrl={serviceExternalUrl} arr={arrEntry}/>
                                )}
                            </div>
                        </div>

                        {/* Cast & Crew */}
                        {item.Role && item.Role.length > 0 && (
                            <CastSection roles={item.Role} context={castContext}/>
                        )}

                        {/* Reviews */}
                        {item.Review && item.Review.length > 0 && (
                            <ReviewsSection reviews={item.Review}/>
                        )}
                    </div>
                )}

                {/* Type-specific content sections */}
                <div className="mt-8">
                    {item.type === "show" && (
                        <div>
                            <h2 className="text-xl font-semibold mb-4">Seasons</h2>
                            <SeasonsGrid showId={item.ratingKey} sonarrSeriesId={sonarrSeries?.id} showTmdbId={tmdbId?.toString()}/>
                        </div>
                    )}

                    {item.type === "season" && (
                        <div>
                            <h2 className="text-xl font-semibold mb-4">Episodes</h2>
                            <EpisodeList seasonId={item.ratingKey} sonarrSeriesId={sonarrSeries?.id} showTmdbId={showTmdbId?.toString()} seasonNumber={item.index}/>
                        </div>
                    )}
                </div>

                <ExtrasRow extras={item.Extras?.Metadata}/>

                {/* You May Also Like — always shown below all content */}
                {related && related.length > 0 && (
                    <section className="mt-10 -mx-6 md:-mx-12 lg:-mx-16">
                        <ContentRow title="You May Also Like">
                            {related.map((r: PlexMediaItem) => (
                                <MediaCard key={r.ratingKey} item={r} width={256}/>
                            ))}
                        </ContentRow>
                    </section>
                )}

                {/* Bottom spacer */}
                <div className="h-8"/>
            </div>

            {/* Manual Search Modal */}
            {searchModalProps && (
                <ManualSearchModal
                    isOpen={searchModalOpen}
                    onClose={() => setSearchModalOpen(false)}
                    {...searchModalProps}
                />
            )}
        </div>
    );
}
