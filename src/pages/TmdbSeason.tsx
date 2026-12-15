import {useState} from "react";
import {useAuth} from "../providers/AuthProvider.tsx";
import {useParams} from "react-router-dom";
import {motion} from "framer-motion";
import {Button, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "../lib/api.ts";
import {tmdbImage} from "../lib/utils.ts";
import {sonarrSeriesUrl} from "../lib/serviceLinks.ts";
import {useServiceUrls, useSonarrSeriesByTmdb, useTmdbSeason, useTmdbTvDetail} from "../hooks/useDiscover.ts";
import EpisodeList from "../components/media/EpisodeList.tsx";
import RequestModal from "../components/discover/RequestModal.tsx";
import ManualSearchModal from "../components/discover/ManualSearchModal.tsx";
import {BreadcrumbTrail, CastRow, DetailHero, DetailPoster, DetailTitle, MetaLine, Summary} from "../components/media/DetailLayout.tsx";
import {tmdbCastPeople} from "../lib/tmdb.ts";
import type {TmdbEpisode} from "../lib/types.ts";

/** "YYYY-MM-DD" as a local date, so it doesn't shift a day in some time zones. */
function parseLocalDate(date: string | null): Date | null {
    if (!date) return null;
    const [y, m, d] = date.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
}

function formatAirDate(date: string | null): string | null {
    return parseLocalDate(date)?.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"}) ?? null;
}

/** An episode of a show that isn't in Sonarr yet; mirrors the missing-episode card. */
function TmdbEpisodeCard({episode, index}: { episode: TmdbEpisode; index: number }) {
    const still = episode.still_path ? tmdbImage(episode.still_path, "w780") : "";
    const airDate = parseLocalDate(episode.air_date);
    const unreleased = !airDate || airDate > new Date();

    return (
        <motion.div
            initial={{opacity: 0, y: 10}}
            animate={{opacity: 1, y: 0}}
            transition={{delay: index * 0.05, duration: 0.3}}
        >
            <div className="relative rounded-xl overflow-hidden bg-content2 ring-1 ring-white/5">
                <div className="relative aspect-video">
                    {still ? (
                        <img src={still} alt={episode.name} className="object-cover w-full h-full blur-sm brightness-50 scale-105" loading="lazy"/>
                    ) : (
                        <div className="w-full h-full bg-content3 flex flex-col items-center justify-center gap-1">
                            <Icon icon="mdi:television" width="32" className="text-default-400"/>
                            {unreleased && <span className="text-xs font-medium text-default-400">Coming Soon</span>}
                        </div>
                    )}
                    {still && unreleased && (
                        <div className="absolute inset-0 flex items-center justify-center">
                            <span className="text-sm font-semibold text-white drop-shadow-md">Coming Soon</span>
                        </div>
                    )}
                    <div className="absolute top-2 left-2 bg-black/60 backdrop-blur-md text-white text-xs font-bold px-2 py-1 rounded-md">
                        E{episode.episode_number.toString().padStart(2, "0")}
                    </div>
                </div>
                <div className="p-3">
                    <p className="text-sm font-medium truncate text-default-400">{episode.name}</p>
                    {formatAirDate(episode.air_date) && (
                        <p className="text-xs text-default-500 mt-1">{formatAirDate(episode.air_date)}</p>
                    )}
                </div>
            </div>
        </motion.div>
    );
}

/** Season page for a TMDB show, laid out like a Plex season page. */
export default function TmdbSeason() {
    const {tmdbId, season} = useParams<{ tmdbId: string; season: string }>();
    const seasonNumber = Number(season);
    const queryClient = useQueryClient();
    const [showRequest, setShowRequest] = useState(false);
    const {can} = useAuth();
    const canManageArr = can("arr.manage");
    const [manualSearchOpen, setManualSearchOpen] = useState(false);

    const {data: tv, isLoading: tvLoading} = useTmdbTvDetail(tmdbId);
    const {data: tmdbSeason, isLoading: seasonLoading} = useTmdbSeason(tmdbId, seasonNumber);
    const sonarrSeries = useSonarrSeriesByTmdb(Number(tmdbId));
    const {data: serviceUrls} = useServiceUrls();

    if (tvLoading || seasonLoading) {
        return (
            <div className="flex justify-center items-center h-64">
                <Spinner size="lg"/>
            </div>
        );
    }

    if (!tv || !tmdbSeason) {
        return <p className="text-center text-default-400 py-12">Season not found</p>;
    }

    const seasonName = tmdbSeason.name || `Season ${seasonNumber}`;
    const episodes = tmdbSeason.episodes ?? [];
    const sonarrSeason = sonarrSeries?.seasons.find(s => s.seasonNumber === seasonNumber);
    const serviceUrl = sonarrSeriesUrl(serviceUrls, sonarrSeries?.titleSlug);
    const year = tmdbSeason.air_date?.slice(0, 4);
    const metaParts: string[] = [tv.name];
    if (year) metaParts.push(year);
    metaParts.push(`${episodes.length} episode${episodes.length !== 1 ? "s" : ""}`);

    const handleSearch = async () => {
        if (!sonarrSeries) return;
        try {
            await api.post("/sonarr/command", {name: "SeasonSearch", seriesId: sonarrSeries.id, seasonNumber});
            toast.success(`Searching for ${seasonName}`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    const handleToggleMonitor = async () => {
        if (!sonarrSeries) return;
        const monitored = !sonarrSeason?.monitored;
        try {
            await api.put(`/sonarr/series/${sonarrSeries.id}`, {
                ...sonarrSeries,
                seasons: sonarrSeries.seasons.map(s => s.seasonNumber === seasonNumber ? {...s, monitored} : s),
            });
            await queryClient.invalidateQueries({queryKey: ["sonarr", "series"]});
            toast.success(`${monitored ? "Monitoring" : "Unmonitored"} ${seasonName}`);
        } catch {
            toast.error("Failed to update monitoring");
        }
    };

    const posterPath = tmdbSeason.poster_path ?? tv.poster_path;

    return (
        <div>
            <DetailHero imageUrl={tv.backdrop_path ? tmdbImage(tv.backdrop_path, "original") : undefined}/>

            <div className="relative z-10 -mt-96 px-6 md:px-12 lg:px-16">
                <BreadcrumbTrail crumbs={[
                    {label: tv.name, href: `/detail/tmdb/tv/${tmdbId}`},
                    {label: seasonName},
                ]}/>

                <div className="flex flex-col md:flex-row gap-6">
                    <DetailPoster src={posterPath ? tmdbImage(posterPath, "w780") : undefined} alt={seasonName}/>

                    <div className="flex-1 pt-4 md:pt-12">
                        <DetailTitle title={seasonName}/>
                        <MetaLine parts={metaParts}/>
                        <Summary text={tmdbSeason.overview || tv.overview}/>

                        <div className="flex flex-wrap gap-3 mt-5">
                            {sonarrSeries ? (
                                <>
                                    {canManageArr && <Button
                                        color="primary"
                                        radius="sm"
                                        size="lg"
                                        startContent={<Icon icon="mdi:magnify" width="24"/>}
                                        onPress={handleSearch}
                                        className="font-semibold"
                                    >
                                        Search Season
                                    </Button>}
                                    {(canManageArr || serviceUrl) && <Dropdown>
                                        <DropdownTrigger>
                                            <Button variant="ghost" radius="sm" size="lg" isIconOnly className="border-2 border-white/90" aria-label="More actions">
                                                <Icon icon="mdi:dots-vertical" width="22"/>
                                            </Button>
                                        </DropdownTrigger>
                                        <DropdownMenu aria-label="Actions" onAction={(key) => {
                                            if (key === "manual-search") setManualSearchOpen(true);
                                            if (key === "toggle-monitor") handleToggleMonitor();
                                            if (key === "open-service" && serviceUrl) window.open(serviceUrl, "_blank");
                                        }}>
                                            <DropdownSection title="Sonarr">
                                                {canManageArr ? (
                                                    <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="18"/>}>
                                                        Manual Search
                                                    </DropdownItem>
                                                ) : null}
                                                {canManageArr ? (
                                                    <DropdownItem
                                                        key="toggle-monitor"
                                                        startContent={<Icon icon={sonarrSeason?.monitored ? "mdi:bookmark-off-outline" : "mdi:bookmark-outline"} width="18"/>}
                                                    >
                                                        {sonarrSeason?.monitored ? "Unmonitor Season" : "Monitor Season"}
                                                    </DropdownItem>
                                                ) : null}
                                                {serviceUrl ? (
                                                    <DropdownItem key="open-service" startContent={<Icon icon="mdi:open-in-new" width="18"/>}>
                                                        Open in Sonarr
                                                    </DropdownItem>
                                                ) : null}
                                            </DropdownSection>
                                        </DropdownMenu>
                                    </Dropdown>}
                                </>
                            ) : (can("arr.request") &&
                                <Button
                                    color="primary"
                                    radius="sm"
                                    size="lg"
                                    startContent={<Icon icon="mdi:plus" width="24"/>}
                                    onPress={() => setShowRequest(true)}
                                    className="font-semibold"
                                >
                                    Request Show
                                </Button>
                            )}
                        </div>
                    </div>
                </div>

                <CastRow people={tmdbCastPeople(tv.credits?.cast)}/>

                <div className="mt-8">
                    <h2 className="text-xl font-semibold mb-4">Episodes</h2>
                    {sonarrSeries ? (
                        // Sonarr's missing episodes for this season, with search actions
                        <EpisodeList seasonId="" sonarrSeriesId={sonarrSeries.id} showTmdbId={tmdbId} seasonNumber={seasonNumber}/>
                    ) : (
                        <div className="grid-episodes">
                            {episodes.map((episode, index) => (
                                <TmdbEpisodeCard key={episode.id} episode={episode} index={index}/>
                            ))}
                        </div>
                    )}
                </div>

                <div className="h-8"/>
            </div>

            <RequestModal isOpen={showRequest} onClose={() => setShowRequest(false)} mediaType="tv" tv={tv}/>

            {sonarrSeries && (
                <ManualSearchModal
                    isOpen={manualSearchOpen}
                    onClose={() => setManualSearchOpen(false)}
                    title={`Search: ${tv.name} - ${seasonName}`}
                    sonarrSeriesId={sonarrSeries.id}
                    sonarrSeasonNumber={seasonNumber}
                />
            )}
        </div>
    );
}
