import {useMemo, useState} from "react";
import {useAuth} from "../providers/AuthProvider.tsx";
import {Navigate, useParams, useSearchParams} from "react-router-dom";
import {motion} from "framer-motion";
import {Skeleton, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "../lib/api.ts";
import {galleryImages, isAppearance, mergeCredits, type MergedCredit, sortCredits} from "../lib/person.ts";
import {usePlexTmdbIndex, useRadarrMovies, useResolvePerson, useSonarrSeries, useTmdbPerson} from "../hooks/useDiscover.ts";
import PersonHero from "../components/person/PersonHero.tsx";
import PhotoGallery from "../components/person/PhotoGallery.tsx";
import Filmography, {creditKey} from "../components/person/Filmography.tsx";
import CreditCard, {type CreditStatus} from "../components/person/CreditCard.tsx";
import ContentRow from "../components/layout/ContentRow.tsx";
import RequestModal from "../components/discover/RequestModal.tsx";
import type {TmdbMovieDetail, TmdbTvDetail} from "../lib/types.ts";

type RequestTarget =
    | { mediaType: "movie"; movie: TmdbMovieDetail }
    | { mediaType: "tv"; tv: TmdbTvDetail };

function PersonSkeleton() {
    return (
        <div>
            <div className="relative w-full h-[50vh] -mt-16 min-h-[700px]">
                <div className="absolute inset-0 hero-gradient-bottom"/>
            </div>
            <div className="relative z-10 -mt-96 px-6 md:px-12 lg:px-16">
                <div className="flex flex-col md:flex-row gap-10">
                    <Skeleton className="w-[220px] md:w-[300px] aspect-[2/3] rounded-2xl self-center md:self-start"/>
                    <div className="flex-1 pt-2 md:pt-16 space-y-4">
                        <Skeleton className="h-3 w-20 rounded-full"/>
                        <Skeleton className="h-12 w-2/3 max-w-md rounded-lg"/>
                        <Skeleton className="h-4 w-80 rounded-full"/>
                        <div className="space-y-2 max-w-2xl pt-2">
                            <Skeleton className="h-3 w-full rounded-full"/>
                            <Skeleton className="h-3 w-full rounded-full"/>
                            <Skeleton className="h-3 w-3/4 rounded-full"/>
                        </div>
                    </div>
                </div>
                <div className="grid-posters mt-16">
                    {Array.from({length: 12}, (_, i) => (
                        <Skeleton key={i} className="aspect-[2/3] rounded-xl"/>
                    ))}
                </div>
            </div>
        </div>
    );
}

/** Actor or crew profile: portrait, bio, photos and a filmography to add titles from. */
export default function Person() {
    const {personId} = useParams<{ personId: string }>();
    const queryClient = useQueryClient();
    const {data: person, isLoading, error} = useTmdbPerson(personId);
    const {data: plexIndex} = usePlexTmdbIndex();
    const {data: radarrMovies} = useRadarrMovies();
    const {data: sonarrSeries} = useSonarrSeries();

    const [requestingKey, setRequestingKey] = useState<string | null>(null);
    const [requestTarget, setRequestTarget] = useState<RequestTarget | null>(null);
    const {can} = useAuth();

    const acting = useMemo(() => mergeCredits(person?.combined_credits?.cast ?? [], "character"), [person]);
    const crew = useMemo(() => mergeCredits(person?.combined_credits?.crew ?? [], "job"), [person]);
    const images = useMemo(() => person ? galleryImages(person) : [], [person]);

    const radarrIds = useMemo(() => new Set(radarrMovies?.map(m => m.tmdbId)), [radarrMovies]);
    const sonarrIds = useMemo(() => new Set(sonarrSeries?.map(s => s.tmdbId)), [sonarrSeries]);

    const plexKeyFor = (c: MergedCredit) => plexIndex?.[c.media_type]?.[String(c.id)];
    const statusFor = (c: MergedCredit): CreditStatus => {
        if (plexKeyFor(c)) return "library";
        if (c.media_type === "movie" ? radarrIds.has(c.id) : sonarrIds.has(c.id)) return "requested";
        return "none";
    };

    // Every distinct title, acting or crew, without talk-show appearances
    const allTitles = useMemo(() => {
        const byKey = new Map<string, MergedCredit>();
        [...acting, ...crew].filter(c => !isAppearance(c)).forEach(c => {
            if (!byKey.has(creditKey(c))) byKey.set(creditKey(c), c);
        });
        return [...byKey.values()];
    }, [acting, crew]);

    const inLibrary = useMemo(
        () => sortCredits(allTitles.filter(c => plexIndex?.[c.media_type]?.[String(c.id)]), "popular"),
        [allTitles, plexIndex],
    );

    const handleRequest = async (credit: MergedCredit) => {
        const key = creditKey(credit);
        setRequestingKey(key);
        try {
            const id = String(credit.id);
            if (credit.media_type === "movie") {
                const movie = await queryClient.fetchQuery({
                    queryKey: ["tmdb", "movie", id],
                    queryFn: () => api.get<TmdbMovieDetail>(`/discover/movie/${id}`),
                });
                setRequestTarget({mediaType: "movie", movie});
            } else {
                const tv = await queryClient.fetchQuery({
                    queryKey: ["tmdb", "tv", id],
                    queryFn: () => api.get<TmdbTvDetail>(`/discover/tv/${id}`),
                });
                setRequestTarget({mediaType: "tv", tv});
            }
        } catch {
            toast.error("Couldn't load that title from TMDB");
        } finally {
            setRequestingKey(null);
        }
    };

    if (isLoading) return <PersonSkeleton/>;

    if (error || !person) {
        return (
            <div className="flex flex-col items-center justify-center gap-3 py-32 text-default-400">
                <Icon icon="mdi:account-question-outline" width="56"/>
                <p>Person not found</p>
            </div>
        );
    }

    return (
        <motion.div initial={{opacity: 0}} animate={{opacity: 1}} transition={{duration: 0.3}}>
            <PersonHero person={person} titleCount={allTitles.length} libraryCount={inLibrary.length}/>

            <div className="relative z-10 px-6 md:px-12 lg:px-16">
                <PhotoGallery images={images} name={person.name}/>
            </div>

            {inLibrary.length > 0 && (
                <section className="mt-12">
                    <ContentRow title="In Your Library" itemWidth={185}>
                        {inLibrary.map((credit, index) => (
                            <CreditCard
                                key={creditKey(credit)}
                                credit={credit}
                                index={index}
                                status="library"
                                plexKey={plexKeyFor(credit)}
                                width={185}
                            />
                        ))}
                    </ContentRow>
                </section>
            )}

            <div className="px-6 md:px-12 lg:px-16">
                <Filmography
                    acting={acting}
                    crew={crew}
                    statusFor={statusFor}
                    plexKeyFor={plexKeyFor}
                    requestingKey={requestingKey}
                    onRequest={can("arr.request") ? handleRequest : undefined}
                    defaultRole={person.known_for_department && person.known_for_department !== "Acting" ? "crew" : "acting"}
                />
                <div className="h-12"/>
            </div>

            <RequestModal
                isOpen={!!requestTarget}
                onClose={() => setRequestTarget(null)}
                mediaType={requestTarget?.mediaType ?? "movie"}
                movie={requestTarget?.mediaType === "movie" ? requestTarget.movie : undefined}
                tv={requestTarget?.mediaType === "tv" ? requestTarget.tv : undefined}
            />
        </motion.div>
    );
}

/**
 * Plex cast members have no TMDB id: resolve the name (using the title's TMDB
 * credits when known), then forward to the profile.
 */
export function PersonLookup() {
    const [params] = useSearchParams();
    const name = params.get("name");
    const {data, isLoading, error} = useResolvePerson(name, params.get("tmdb"), params.get("type"));

    if (data?.id) return <Navigate to={`/person/${data.id}`} replace/>;

    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center gap-4 py-32">
                <Spinner size="lg"/>
                {name && <p className="text-default-400">Finding {name}…</p>}
            </div>
        );
    }

    return (
        <div className="flex flex-col items-center justify-center gap-3 py-32 text-default-400">
            <Icon icon="mdi:account-question-outline" width="56"/>
            <p>{error ? "Couldn't reach TMDB" : `Couldn't find ${name ?? "that person"} on TMDB`}</p>
        </div>
    );
}
