import {Link, useLocation, useNavigate, useParams, useSearchParams} from "react-router-dom";
import {useRef, useState} from "react";
import {AnimatePresence} from "framer-motion";
import {Button, Chip, Progress, Spinner, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useAllEpisodes, useChildren, useLibraryCollections, useMetadata, useShowOnDeck, useTmdbTrailer} from "../hooks/usePlex.ts";
import {useSonarrSeries} from "../hooks/useDiscover.ts";
import {useItemArr} from "../hooks/useItemArr.ts";
import ItemMenu, {useHasItemMenu} from "../components/media/ItemMenu.tsx";
import SeasonCard from "../components/media/SeasonCard.tsx";
import {BreadcrumbTrail, CastRow, type Crumb, DetailHero} from "../components/media/DetailLayout.tsx";
import MissingSeasonCard from "../components/media/MissingSeasonCard.tsx";
import MetadataInfo from "../components/media/MetadataInfo.tsx";
import EpisodeList from "../components/media/EpisodeList.tsx";
import ContentRow from "../components/layout/ContentRow.tsx";
import MediaCard from "../components/media/MediaCard.tsx";
import ResumePlaybackModal from "../components/media/ResumePlaybackModal.tsx";
import ExtrasRow from "../components/media/ExtrasRow.tsx";
import TrailerModal, {type TrailerSource} from "../components/media/TrailerModal.tsx";
import WatchlistButton from "../components/media/WatchlistButton.tsx";
import {plexTitle} from "../hooks/useWatchlist.ts";
import {plexApi} from "../lib/plex.ts";
import {findVersion, playerPath} from "../lib/versions.ts";
import VersionPicker from "../components/media/VersionPicker.tsx";
import {formatDuration, plexImage, plexThumb, shuffleArray} from "../lib/utils.ts";
import {isMusic} from "../lib/music.ts";
import Music from "./Music.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";
import {usePlayer} from "../providers/PlayerProvider.tsx";
import {useQuery} from "@tanstack/react-query";
import {toast} from "sonner";
import type {PlexExtra, PlexMediaItem, PlexReview, PlexRole, TmdbVideo} from "../lib/types.ts";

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
    const {data: sonarrSeries} = useSonarrSeries();
    const sonarrEntry = sonarrSeries?.find(s => s.id === sonarrSeriesId);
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
function ActionButtons({item, progress, onDeckEpisode, plexTrailer, tmdbTrailer}: {
    item: PlexMediaItem;
    progress: number;
    onDeckEpisode?: PlexMediaItem;
    plexTrailer?: PlexExtra;
    tmdbTrailer?: TmdbVideo | null;
}) {
    const navigate = useNavigate();
    const location = useLocation();
    const {isGuest} = useAuth();
    const {addToQueue, clearQueue, requestPlay} = usePlayer();
    const hasMenu = useHasItemMenu();
    const isTitle = item.type === "movie" || item.type === "show";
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
            {hasMenu && (
                <ItemMenu item={item} isWatched={isWatched} onWatchedChange={setWatchedOverride} onDeleted={afterDelete}>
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
                </ItemMenu>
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
        </div>
    );
}

function EpisodeDetail({item, castContext}: { item: PlexMediaItem; castContext?: CastContext }) {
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
                    <ActionButtons item={item} progress={progress}/>
                </div>
            </div>

            {/* Cast & Crew */}
            {item.Role && item.Role.length > 0 && (
                <CastSection roles={item.Role} context={castContext}/>
            )}
        </div>
    );
}

/** The page of anything in Plex. */
export default function Detail() {
    const {id} = useParams<{ id: string }>();
    const {data: item} = useMetadata(id || "");
    return item && isMusic(item) ? <Music item={item}/> : <VideoDetail/>;
}

function VideoDetail() {
    const {id} = useParams<{ id: string }>();
    const {data: item, isLoading} = useMetadata(id || "");
    const {data: related} = useQuery({
        queryKey: ["plex", "related", id],
        queryFn: () => plexApi.getRelated(id!),
        enabled: !!id && item?.type !== "season",
    });

    // The series or movie behind it, for the season and episode lists
    const {series: sonarrSeries, tmdbId} = useItemArr(item);
    const castContext: CastContext = item?.type === "movie"
        ? {tmdbId, type: "movie"}
        : {tmdbId, type: "tv"};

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
                    <EpisodeDetail item={item} castContext={castContext}/>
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
                                    <ActionButtons item={item} progress={progress} onDeckEpisode={onDeckEpisode} plexTrailer={plexTrailer} tmdbTrailer={tmdbTrailer}/>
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
                            <EpisodeList seasonId={item.ratingKey} sonarrSeriesId={sonarrSeries?.id} showTmdbId={tmdbId?.toString()} seasonNumber={item.index}/>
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

        </div>
    );
}
