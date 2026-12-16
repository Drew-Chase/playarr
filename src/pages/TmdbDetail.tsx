import {useState} from "react";
import {useAuth} from "../providers/AuthProvider.tsx";
import PosterImage from "../components/media/PosterImage.tsx";
import {useCardMenu} from "../hooks/useCardMenu.ts";
import {tmdbTitle} from "../hooks/useWatchlist.ts";
import WatchlistButton from "../components/media/WatchlistButton.tsx";
import {Navigate, useNavigate, useParams} from "react-router-dom";
import {AnimatePresence, motion} from "framer-motion";
import {Button, Chip, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "../lib/api.ts";
import {formatDuration, tmdbImage} from "../lib/utils.ts";
import {radarrMovieUrl, sonarrSeriesUrl} from "../lib/serviceLinks.ts";
import {useRadarrMovieByTmdb, useServiceUrls, useSonarrSeriesByTmdb, useTmdbMovieDetail, useTmdbTvDetail} from "../hooks/useDiscover.ts";
import {usePlexByTmdb} from "../hooks/usePlexMatch.ts";
import {useTmdbLogoById} from "../hooks/useTmdbLogo.ts";
import RequestModal from "../components/discover/RequestModal.tsx";
import ManualSearchModal from "../components/discover/ManualSearchModal.tsx";
import {indexerSearchPath} from "../lib/usenet.ts";
import TrailerModal from "../components/media/TrailerModal.tsx";
import {CastRow, DetailHero, DetailPoster, DetailTitle, MetaLine, Summary} from "../components/media/DetailLayout.tsx";
import type {SonarrSeries, TmdbCrewMember, TmdbSeasonSummary} from "../lib/types.ts";
import {pickTrailer, tmdbCastPeople} from "../lib/tmdb.ts";

function crewNames(crew: TmdbCrewMember[] | undefined, jobs: string[]): string {
    return [...new Set((crew ?? []).filter(c => jobs.includes(c.job)).map(c => c.name))].join(", ");
}

/** "Directed by" / "Written by", styled like the Plex detail page. */
function TmdbCrew({crew}: { crew: TmdbCrewMember[] | undefined }) {
    const directors = crewNames(crew, ["Director"]);
    const writers = crewNames(crew, ["Screenplay", "Writer"]);
    if (!directors && !writers) return null;

    return (
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm mt-3">
            {directors && (
                <div className="flex gap-2">
                    <span className="text-default-500">Directed by</span>
                    <span className="text-default-600 font-bold">{directors}</span>
                </div>
            )}
            {writers && (
                <div className="flex gap-2">
                    <span className="text-default-500">Written by</span>
                    <span className="text-default-600 font-bold">{writers}</span>
                </div>
            )}
        </div>
    );
}

/** A TMDB season tile, matching the Plex season grid. Opens the season page. */
function TmdbSeasonCard({season, tmdbId, index, sonarrSeries}: {
    season: TmdbSeasonSummary;
    tmdbId: string;
    index: number;
    sonarrSeries?: SonarrSeries;
}) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [manualSearchOpen, setManualSearchOpen] = useState(false);
    const path = `/detail/tmdb/tv/${tmdbId}/season/${season.season_number}`;
    const sonarrSeason = sonarrSeries?.seasons.find(s => s.seasonNumber === season.season_number);
    const cardMenu = useCardMenu(!!sonarrSeries);

    const handleAction = async (key: React.Key) => {
        if (!sonarrSeries) return;
        try {
            if (key === "auto-search") {
                await api.post("/sonarr/command", {name: "SeasonSearch", seriesId: sonarrSeries.id, seasonNumber: season.season_number});
                toast.success(`Searching for ${season.name}`);
            } else if (key === "manual-search") {
                setManualSearchOpen(true);
            } else if (key === "toggle-monitor") {
                const monitored = !sonarrSeason?.monitored;
                await api.put(`/sonarr/series/${sonarrSeries.id}`, {
                    ...sonarrSeries,
                    seasons: sonarrSeries.seasons.map(s => s.seasonNumber === season.season_number ? {...s, monitored} : s),
                });
                await queryClient.invalidateQueries({queryKey: ["sonarr", "series"]});
                toast.success(`${monitored ? "Monitoring" : "Unmonitored"} ${season.name}`);
            }
        } catch {
            toast.error("Failed to update Sonarr");
        }
    };

    return (
        <>
            <motion.div
                layout
                initial={{opacity: 0, scale: 0.95}}
                animate={{opacity: 1, scale: 1}}
                exit={{opacity: 0, scale: 0.95}}
                transition={{duration: 0.3, delay: index * 0.03}}
                className="cursor-pointer group"
                onClick={() => navigate(path)}
                onContextMenu={cardMenu.onContextMenu}
                data-href={path}
            >
                <div className="relative rounded-xl overflow-hidden bg-content2 aspect-[2/3] shadow-card ring-1 ring-white/5">
                    <PosterImage src={season.poster_path ? tmdbImage(season.poster_path, "w342") : ""} alt={season.name} className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-200"/>
                    <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>

                    {sonarrSeason && !sonarrSeason.monitored && (
                        <div className="absolute bottom-2 left-2 bg-black/70 text-white text-[10px] font-semibold px-2 py-0.5 rounded">
                            Unmonitored
                        </div>
                    )}

                    {sonarrSeries && (
                        <div className={`absolute top-1 right-1 transition-opacity z-10 ${cardMenu.visibility}`} onClick={(e) => e.stopPropagation()}>
                            <Dropdown {...cardMenu.dropdownProps}>
                                <DropdownTrigger>
                                    <Button isIconOnly size="sm" variant="flat" radius="full" className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7" aria-label="Season actions">
                                        <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                                    </Button>
                                </DropdownTrigger>
                                <DropdownMenu aria-label="Season actions" onAction={handleAction}>
                                    <DropdownSection title="Sonarr">
                                        <DropdownItem key="auto-search" startContent={<Icon icon="mdi:magnify" width="16"/>}>
                                            Auto Search
                                        </DropdownItem>
                                        <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="16"/>}>
                                            Manual Search
                                        </DropdownItem>
                                        <DropdownItem
                                            key="toggle-monitor"
                                            startContent={<Icon icon={sonarrSeason?.monitored ? "mdi:bookmark-off-outline" : "mdi:bookmark-outline"} width="16"/>}
                                        >
                                            {sonarrSeason?.monitored ? "Unmonitor Season" : "Monitor Season"}
                                        </DropdownItem>
                                    </DropdownSection>
                                </DropdownMenu>
                            </Dropdown>
                        </div>
                    )}
                </div>
                <div className="mt-2 px-1">
                    <p className="text-sm font-semibold truncate">{season.name}</p>
                    <p className="text-xs text-default-400">{season.episode_count} episode{season.episode_count !== 1 ? "s" : ""}</p>
                </div>
            </motion.div>
            {sonarrSeries && (
                <ManualSearchModal
                    isOpen={manualSearchOpen}
                    onClose={() => setManualSearchOpen(false)}
                    title={`Search: ${sonarrSeries.title} - ${season.name}`}
                    sonarrSeriesId={sonarrSeries.id}
                    sonarrSeasonNumber={season.season_number}
                />
            )}
        </>
    );
}

/**
 * Detail page for a movie or show Plex doesn't have, laid out like the Plex
 * detail page. Forwards to the Plex page as soon as Plex has the title.
 */
export default function TmdbDetail() {
    const {mediaType, tmdbId} = useParams<{ mediaType: string; tmdbId: string }>();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [showRequestModal, setShowRequestModal] = useState(false);
    const {can} = useAuth();
    const canManageArr = can("arr.manage");
    const [manualSearchOpen, setManualSearchOpen] = useState(false);
    const [trailerOpen, setTrailerOpen] = useState(false);

    const isMovie = mediaType === "movie";
    const kind: "movie" | "tv" = isMovie ? "movie" : "tv";

    const {data: movie, isLoading: movieLoading} = useTmdbMovieDetail(isMovie ? tmdbId : undefined);
    const {data: tv, isLoading: tvLoading} = useTmdbTvDetail(!isMovie ? tmdbId : undefined);
    const radarrMovie = useRadarrMovieByTmdb(isMovie ? Number(tmdbId) : undefined);
    const sonarrSeries = useSonarrSeriesByTmdb(!isMovie ? Number(tmdbId) : undefined);
    const {data: serviceUrls} = useServiceUrls();
    const {logoUrl} = useTmdbLogoById(tmdbId, kind);

    const title = isMovie ? movie?.title : tv?.name;
    // When Plex already has this title, its own page is the one to show
    const {data: plexMatch} = usePlexByTmdb(Number(tmdbId), kind, title);

    if (plexMatch?.ratingKey) {
        return <Navigate to={`/detail/${plexMatch.ratingKey}`} replace/>;
    }

    if (movieLoading || tvLoading) {
        return (
            <div className="flex justify-center items-center h-64">
                <Spinner size="lg"/>
            </div>
        );
    }

    const details = isMovie ? movie : tv;
    if (!details || !title) {
        return <p className="text-center text-default-400 py-12">Not found</p>;
    }

    const isInArr = isMovie ? !!radarrMovie : !!sonarrSeries;
    const isMonitored = isMovie ? radarrMovie?.monitored : sonarrSeries?.monitored;
    const serviceName = isMovie ? "Radarr" : "Sonarr";
    const serviceUrl = isMovie
        ? radarrMovieUrl(serviceUrls, radarrMovie?.titleSlug)
        : sonarrSeriesUrl(serviceUrls, sonarrSeries?.titleSlug);
    const trailer = pickTrailer(details.videos?.results);

    const year = (isMovie ? movie?.release_date : tv?.first_air_date)?.slice(0, 4);
    const metaParts: string[] = [];
    if (year) metaParts.push(year);
    if (isMovie && movie?.runtime) metaParts.push(formatDuration(movie.runtime * 60_000));
    if (!isMovie && tv?.number_of_seasons) metaParts.push(`${tv.number_of_seasons} season${tv.number_of_seasons !== 1 ? "s" : ""}`);
    if (details.status) metaParts.push(details.status);

    const seasons = (tv?.seasons ?? []).filter(s => s.season_number > 0);

    const handleSearch = async () => {
        try {
            if (isMovie && radarrMovie) {
                await api.post("/radarr/command", {name: "MoviesSearch", movieIds: [radarrMovie.id]});
            } else if (sonarrSeries) {
                await api.post("/sonarr/command", {name: "SeriesSearch", seriesId: sonarrSeries.id});
            }
            toast.success(`Searching for "${title}"`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    const handleToggleMonitor = async () => {
        try {
            if (isMovie && radarrMovie) {
                await api.put(`/radarr/movie/${radarrMovie.id}`, {...radarrMovie, monitored: !radarrMovie.monitored});
                await queryClient.invalidateQueries({queryKey: ["radarr", "movies"]});
            } else if (sonarrSeries) {
                await api.put(`/sonarr/series/${sonarrSeries.id}`, {...sonarrSeries, monitored: !sonarrSeries.monitored});
                await queryClient.invalidateQueries({queryKey: ["sonarr", "series"]});
            }
            toast.success(isMonitored ? "Unmonitored" : "Monitoring");
        } catch {
            toast.error("Failed to update monitoring");
        }
    };

    return (
        <div>
            <DetailHero imageUrl={details.backdrop_path ? tmdbImage(details.backdrop_path, "original") : undefined}/>

            <div className="relative z-10 -mt-96 px-6 md:px-12 lg:px-16">
                <div className="flex flex-col md:flex-row gap-6">
                    <DetailPoster src={details.poster_path ? tmdbImage(details.poster_path, "w780") : undefined} alt={title}/>

                    <div className="flex-1 pt-4 md:pt-12">
                        <DetailTitle title={title} logoUrl={logoUrl}/>
                        <MetaLine parts={metaParts} rating={details.vote_average || undefined}>
                            <Chip
                                size="sm"
                                variant="flat"
                                color={isInArr ? "success" : "default"}
                                className="ml-2"
                                startContent={<Icon icon={isInArr ? "mdi:check" : "mdi:cloud-outline"} width="12" className="ml-1"/>}
                            >
                                {isInArr ? `In ${serviceName}` : "Not in library"}
                            </Chip>
                        </MetaLine>
                        <Summary text={details.overview}/>
                        <TmdbCrew crew={details.credits?.crew}/>
                        {details.genres?.length > 0 && (
                            <div className="flex flex-wrap gap-2 mt-3">
                                {details.genres.map(g => (
                                    <Chip key={g.id} size="sm" variant="flat" className="text-xs">{g.name}</Chip>
                                ))}
                            </div>
                        )}

                        {/* Actions, styled like the Plex detail page */}
                        <div className="flex flex-wrap gap-3 mt-5">
                            {!isInArr ? (can("arr.request") &&
                                <Button
                                    color="primary"
                                    radius="sm"
                                    size="lg"
                                    startContent={<Icon icon="mdi:plus" width="24"/>}
                                    onPress={() => setShowRequestModal(true)}
                                    className="font-semibold"
                                >
                                    Request
                                </Button>
                            ) : (canManageArr &&
                                <Button
                                    color="primary"
                                    radius="sm"
                                    size="lg"
                                    startContent={<Icon icon="mdi:magnify" width="24"/>}
                                    onPress={handleSearch}
                                    className="font-semibold"
                                >
                                    Search
                                </Button>
                            )}
                            <WatchlistButton title={tmdbTitle(details, kind)}/>
                            {trailer && (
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
                            {((isInArr && (canManageArr || serviceUrl)) || can("indexers.search")) && (
                                <Dropdown>
                                    <DropdownTrigger>
                                        <Button variant="ghost" radius="sm" size="lg" isIconOnly className="border-2 border-white/90" aria-label="More actions">
                                            <Icon icon="mdi:dots-vertical" width="22"/>
                                        </Button>
                                    </DropdownTrigger>
                                    <DropdownMenu aria-label="Actions" onAction={(key) => {
                                        if (key === "manual-search") setManualSearchOpen(true);
                                        if (key === "indexer-search") navigate(indexerSearchPath({
                                            kind, title, year, imdbid: details.external_ids?.imdb_id,
                                            tvdbid: details.external_ids?.tvdb_id, tmdbid: Number(tmdbId),
                                        }));
                                        if (key === "toggle-monitor") handleToggleMonitor();
                                        if (key === "open-service" && serviceUrl) window.open(serviceUrl, "_blank");
                                    }}>
                                        <DropdownSection title="Indexers" showDivider={isInArr} hidden={!can("indexers.search")}>
                                            <DropdownItem key="indexer-search" startContent={<Icon icon="mdi:database-search-outline" width="18"/>}>
                                                Search indexers
                                            </DropdownItem>
                                        </DropdownSection>
                                        <DropdownSection title={serviceName} hidden={!isInArr}>
                                            {canManageArr ? (
                                                <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="18"/>}>
                                                    Manual Search
                                                </DropdownItem>
                                            ) : null}
                                            {canManageArr ? (
                                                <DropdownItem
                                                    key="toggle-monitor"
                                                    startContent={<Icon icon={isMonitored ? "mdi:bookmark-off-outline" : "mdi:bookmark-outline"} width="18"/>}
                                                >
                                                    {isMonitored ? "Unmonitor" : "Monitor"}
                                                </DropdownItem>
                                            ) : null}
                                            {serviceUrl ? (
                                                <DropdownItem key="open-service" startContent={<Icon icon="mdi:open-in-new" width="18"/>}>
                                                    Open in {serviceName}
                                                </DropdownItem>
                                            ) : null}
                                        </DropdownSection>
                                    </DropdownMenu>
                                </Dropdown>
                            )}
                        </div>
                    </div>
                </div>

                <CastRow people={tmdbCastPeople(details.credits?.cast)}/>

                {seasons.length > 0 && (
                    <div className="mt-8">
                        <h2 className="text-xl font-semibold mb-4">Seasons</h2>
                        <div className="grid-posters">
                            <AnimatePresence mode="popLayout">
                                {seasons.map((season, index) => (
                                    <TmdbSeasonCard
                                        key={season.id}
                                        season={season}
                                        tmdbId={tmdbId!}
                                        index={index}
                                        sonarrSeries={sonarrSeries}
                                    />
                                ))}
                            </AnimatePresence>
                        </div>
                    </div>
                )}

                <div className="h-8"/>
            </div>

            <RequestModal
                isOpen={showRequestModal}
                onClose={() => setShowRequestModal(false)}
                mediaType={kind}
                movie={movie}
                tv={tv}
            />

            {isInArr && (
                <ManualSearchModal
                    isOpen={manualSearchOpen}
                    onClose={() => setManualSearchOpen(false)}
                    title={`Search: ${title}`}
                    {...(isMovie && radarrMovie ? {radarrMovieId: radarrMovie.id} : {})}
                    {...(!isMovie && sonarrSeries ? {sonarrSeriesId: sonarrSeries.id} : {})}
                />
            )}

            <TrailerModal
                isOpen={trailerOpen}
                onClose={() => setTrailerOpen(false)}
                title={`${title} · Trailer`}
                source={trailer ? {kind: "youtube", videoKey: trailer.key} : null}
            />
        </div>
    );
}

/** Old `/discover/...` links keep working by forwarding to the unified detail route. */
export function DiscoverRedirect() {
    const {mediaType, tmdbId} = useParams<{ mediaType: string; tmdbId: string }>();
    return <Navigate to={`/detail/tmdb/${mediaType}/${tmdbId}`} replace/>;
}
