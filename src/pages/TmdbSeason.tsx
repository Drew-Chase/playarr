import {useState} from "react";
import {useNavigate, useParams} from "react-router-dom";
import {Button, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {motion} from "framer-motion";
import {useSonarrSeriesByTmdb, useTmdbSeason, useTmdbTvDetail} from "../hooks/useDiscover.ts";
import EpisodeList from "../components/media/EpisodeList.tsx";
import RequestModal from "../components/discover/RequestModal.tsx";
import type {TmdbEpisode} from "../lib/types.ts";
import {tmdbImage} from "../lib/utils.ts";

/** "YYYY-MM-DD" as a local date, so it doesn't shift a day in some time zones. */
function formatAirDate(airDate: string | null): string | null {
    if (!airDate) return null;
    const [y, m, d] = airDate.split("-").map(Number);
    if (!y || !m || !d) return airDate;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

function isUnreleased(airDate: string | null): boolean {
    if (!airDate) return true;
    const [y, m, d] = airDate.split("-").map(Number);
    return new Date(y, m - 1, d) > new Date();
}

/** An episode the show's Sonarr entry doesn't cover yet (the show isn't in the library). */
function TmdbEpisodeCard({episode, index}: { episode: TmdbEpisode; index: number }) {
    const still = episode.still_path ? tmdbImage(episode.still_path, "w780") : "";
    const unreleased = isUnreleased(episode.air_date);
    const airDate = formatAirDate(episode.air_date);

    return (
        <motion.div
            initial={{opacity: 0, y: 10}}
            animate={{opacity: 1, y: 0}}
            transition={{delay: index * 0.03, duration: 0.3}}
        >
            <div className="relative aspect-video overflow-hidden rounded-lg bg-content2">
                {still ? (
                    <img src={still} alt="" className="h-full w-full object-cover blur-sm brightness-50 scale-105" loading="lazy"/>
                ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-content3">
                        <Icon icon="mdi:television" width="32" className="text-default-400"/>
                        {unreleased && <span className="text-xs font-medium text-default-400">Coming Soon</span>}
                    </div>
                )}
                <div className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-xs font-bold text-white">
                    E{episode.episode_number.toString().padStart(2, "0")}
                </div>
                {still && unreleased && (
                    <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-sm font-semibold text-white drop-shadow-md">Coming Soon</span>
                    </div>
                )}
            </div>
            <div className="p-3">
                <p className="truncate text-sm font-medium text-default-400">{episode.name}</p>
                {airDate && <p className="mt-1 text-xs text-default-500">{airDate}</p>}
            </div>
        </motion.div>
    );
}

/** Season page for a TMDB show: download its episodes, or request the show first. */
export default function TmdbSeason() {
    const {tmdbId, season} = useParams<{ tmdbId: string; season: string }>();
    const navigate = useNavigate();
    const [showRequest, setShowRequest] = useState(false);
    const seasonNumber = Number(season);

    const {data: tv, isLoading: tvLoading} = useTmdbTvDetail(tmdbId);
    const {data: tmdbSeason, isLoading: seasonLoading} = useTmdbSeason(tmdbId, seasonNumber);
    const sonarrSeries = useSonarrSeriesByTmdb(Number(tmdbId));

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

    return (
        <div className="px-4 md:px-8 lg:px-12 py-6 space-y-6">
            <Button
                variant="light"
                size="sm"
                startContent={<Icon icon="mdi:arrow-left" width="18"/>}
                onPress={() => navigate(`/detail/tmdb/tv/${tmdbId}`)}
            >
                {tv.name}
            </Button>

            <div>
                <h1 className="text-2xl md:text-3xl font-bold">{tmdbSeason.name || `Season ${seasonNumber}`}</h1>
                <p className="text-sm text-default-400">{tv.name}</p>
            </div>

            {sonarrSeries ? (
                // In the library: Sonarr's missing episodes for this season, with search actions
                <EpisodeList seasonId="" sonarrSeriesId={sonarrSeries.id} showTmdbId={tmdbId} seasonNumber={seasonNumber}/>
            ) : (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-content2 p-4">
                        <p className="text-sm text-default-400">Request this show to download its episodes.</p>
                        <Button color="primary" onPress={() => setShowRequest(true)}>Request show</Button>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {(tmdbSeason.episodes ?? []).map((episode, index) => (
                            <TmdbEpisodeCard key={episode.id} episode={episode} index={index}/>
                        ))}
                    </div>
                </div>
            )}

            <RequestModal isOpen={showRequest} onClose={() => setShowRequest(false)} mediaType="tv" tv={tv}/>
        </div>
    );
}
