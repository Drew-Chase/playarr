import {useEffect, useMemo, useRef, useState} from "react";
import {useNavigate, useParams, useSearchParams} from "react-router-dom";
import {Spinner} from "@heroui/react";
import {useMetadata, useChildren, useAllEpisodes} from "../hooks/usePlex.ts";
import {usePlayer} from "../providers/PlayerProvider.tsx";
import {versionId} from "../lib/versions.ts";
import type {PlexMediaItem} from "../lib/types.ts";
import VideoPlayer from "../components/player/VideoPlayer.tsx";
import QueueConflictDialog from "../components/player/QueueConflictDialog.tsx";
import CinemaPreroll from "../components/player/CinemaPreroll.tsx";
import {type CinemaItem, useCinemaTrailers} from "../lib/cinema.ts";
import {plexApi} from "../lib/plex.ts";
import {useWatchPartyContext} from "../providers/WatchPartyProvider.tsx";

export default function Player() {
    const {id} = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const from = searchParams.get("from");
    const {data, isLoading} = useMetadata(id || "");

    const {
        isQueueActive, queue, queueIndex,
        advanceQueue, retreatQueue, syncQueueIndex,
    } = usePlayer();

    // Keep last valid item so VideoPlayer stays mounted during episode transitions
    const lastItemRef = useRef<PlexMediaItem | null>(null);
    if (data) lastItemRef.current = data;
    const item = data ?? lastItemRef.current;

    // While the next title loads the previous one stays on screen, and the link
    // already says what comes next, so keep playing the same version until then.
    const versionRef = useRef<number | null>(null);
    if (item && item.ratingKey === id) versionRef.current = versionId(item, searchParams.get("v"));

    // The queue only drives navigation while the playing item is part of it.
    // A stale queue must not take over playback of something started elsewhere.
    const inQueue = isQueueActive && !!item && queue.some(q => q.ratingKey === item.ratingKey);

    // Sync queue index when the player item changes
    useEffect(() => {
        if (inQueue && item) {
            syncQueueIndex(item.ratingKey);
        }
    }, [inQueue, item?.ratingKey, syncQueueIndex]);

    const isEpisode = item?.type === "episode";
    // Current season episodes for next/prev navigation
    const {data: seasonEpisodes} = useChildren(isEpisode && !inQueue ? (item?.parentRatingKey || "") : "");
    // All episodes across all seasons for the queue panel
    const {data: allEpisodes} = useAllEpisodes(isEpisode && !inQueue ? (item?.grandparentRatingKey || "") : "");

    const fromParam = from ? `?from=${encodeURIComponent(from)}` : "";

    // Queue-based navigation
    const queueNav = useMemo(() => {
        if (!inQueue) return null;
        return {
            hasNext: queueIndex < queue.length - 1,
            hasPrevious: queueIndex > 0,
            onNext: queueIndex < queue.length - 1
                ? () => {
                    const next = advanceQueue();
                    if (next) navigate(`/player/${next.ratingKey}${fromParam}`, {replace: true});
                }
                : undefined,
            onPrevious: queueIndex > 0
                ? () => {
                    const prev = retreatQueue();
                    if (prev) navigate(`/player/${prev.ratingKey}${fromParam}`, {replace: true});
                }
                : undefined,
        };
    }, [inQueue, queue.length, queueIndex, advanceQueue, retreatQueue, navigate, fromParam]);

    // Episode-based navigation (original behavior)
    const episodeNav = useMemo(() => {
        const episodes = allEpisodes || seasonEpisodes;
        if (!isEpisode || !episodes || !item) {
            return {hasNext: false, hasPrevious: false, onNext: undefined, onPrevious: undefined};
        }
        const idx = episodes.findIndex(ep => ep.ratingKey === item.ratingKey);
        if (idx < 0) {
            return {hasNext: false, hasPrevious: false, onNext: undefined, onPrevious: undefined};
        }
        return {
            hasPrevious: idx > 0,
            hasNext: idx < episodes.length - 1,
            onPrevious: idx > 0
                ? () => navigate(`/player/${episodes[idx - 1].ratingKey}${fromParam}`, {replace: true})
                : undefined,
            onNext: idx < episodes.length - 1
                ? () => navigate(`/player/${episodes[idx + 1].ratingKey}${fromParam}`, {replace: true})
                : undefined,
        };
    }, [allEpisodes, seasonEpisodes, item, navigate, isEpisode, fromParam]);

    const {hasNext, hasPrevious, onNext, onPrevious} = queueNav ?? episodeNav;

    // Cinema trailers: before a movie that starts from the beginning, outside
    // watch parties (the room can't wait on one person's trailers), once per title.
    const [trailerCount] = useCinemaTrailers();
    const isInParty = useWatchPartyContext()?.isInParty ?? false;
    const start = searchParams.get("t");
    const fromStart = start === null ? !item?.viewOffset : Number(start) === 0;
    const wantsCinema = !!item && item.ratingKey === id && item.type === "movie" && trailerCount > 0 && !isInParty && fromStart;
    const [cinema, setCinema] = useState<{ id: string; items: CinemaItem[] | null; done: boolean } | null>(null);
    const cinemaId = wantsCinema ? item!.ratingKey : null;
    useEffect(() => {
        if (!cinemaId) return;
        let cancelled = false;
        setCinema(c => c?.id === cinemaId ? c : {id: cinemaId, items: null, done: false});
        plexApi.getCinema(cinemaId, trailerCount)
            .then(items => !cancelled && setCinema(c => c?.id === cinemaId && !c.done ? {...c, items, done: items.length === 0} : c))
            .catch(() => !cancelled && setCinema(c => c?.id === cinemaId ? {...c, done: true} : c));
        return () => { cancelled = true; };
        // Asked once per title: changing the setting mid-trailer doesn't restart them
    }, [cinemaId]); // eslint-disable-line react-hooks/exhaustive-deps
    const cinemaState = cinemaId && cinema?.id === cinemaId ? cinema : null;
    const holdForCinema = !!cinemaId && !cinemaState?.done;

    if (isLoading && !item) {
        return (
            <div className="flex justify-center items-center h-screen bg-black">
                <Spinner size="lg" color="white"/>
            </div>
        );
    }

    if (!item) {
        return (
            <div className="flex justify-center items-center h-screen bg-black text-white">
                Media not found
            </div>
        );
    }

    if (holdForCinema) {
        const back = () => navigate(from || "/");
        return cinemaState?.items?.length
            ? <CinemaPreroll items={cinemaState.items} onExit={back}
                             onDone={() => setCinema(c => c ? {...c, done: true} : c)}/>
            : (
                <div className="flex justify-center items-center h-screen bg-black">
                    <Spinner size="lg" color="white"/>
                </div>
            );
    }

    return (
        <>
            <VideoPlayer
                item={item}
                version={versionRef.current}
                onNext={onNext}
                onPrevious={onPrevious}
                hasNext={hasNext}
                hasPrevious={hasPrevious}
                episodes={allEpisodes || seasonEpisodes}
            />
            <QueueConflictDialog/>
        </>
    );
}
