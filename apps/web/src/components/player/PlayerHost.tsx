import {useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {Button, Spinner} from "@heroui/react";
import {useMetadata, useChildren, useAllEpisodes} from "@playarr/core";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import type {PlayTarget} from "../../hooks/usePlayerOverlay.ts";
import {versionId} from "../../lib/versions.ts";
import type {PlexMediaItem} from "@playarr/core";
import VideoPlayer from "./VideoPlayer.tsx";
import PlayerFrame from "./PlayerFrame.tsx";
import CinemaPreroll from "./CinemaPreroll.tsx";
import {type CinemaItem, useCinemaTrailers} from "../../lib/cinema.ts";
import {plexApi} from "@playarr/core";
import {useWatchPartyContext} from "../../providers/WatchPartyProvider.tsx";

/** Whether the key belongs to what has the focus: a text field, or an open menu or dialog. */
function keyIsTaken(e: KeyboardEvent): boolean {
    const target = e.target instanceof Element ? e.target : null;
    return !!target?.closest("input, textarea, select, [contenteditable='true'], [role='textbox'], [role='menu'], [role='listbox'], [role='dialog']");
}

/**
 * The player, laid over the app: it sits beside the routes, not in one, so
 * moving around the app never unmounts it. See hooks/usePlayerOverlay.ts for
 * when it is full size and when it is the mini player.
 */
export default function PlayerHost() {
    const {playing, isMini, minimizePlayer, expandPlayer} = usePlayer();
    const queryClient = useQueryClient();
    const mode = !playing ? null : isMini ? "mini" : "full";

    // The stylesheet makes room for it (see index.css)
    useLayoutEffect(() => {
        if (!mode) return;
        document.documentElement.dataset.player = mode;
        return () => { delete document.documentElement.dataset.player; };
    }, [mode]);

    // The page under the player stays open, so what it says about progress is
    // from before: ask again once it shows, when Plex knows how far this got.
    const lastModeRef = useRef(mode);
    useEffect(() => {
        const last = lastModeRef.current;
        lastModeRef.current = mode;
        if (!last || last === mode || mode === "full") return;
        const timer = setTimeout(() => void queryClient.invalidateQueries({queryKey: ["plex"]}), 1000);
        return () => clearTimeout(timer);
    }, [mode, queryClient]);

    // I switches between the full player and the mini player
    useEffect(() => {
        if (!mode) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key.toLowerCase() !== "i" || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || keyIsTaken(e)) return;
            e.preventDefault();
            if (mode === "mini") expandPlayer();
            else minimizePlayer();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [mode, expandPlayer, minimizePlayer]);

    return playing ? <Player target={playing}/> : null;
}

/** What plays next and before, the trailers in front of a movie, and the player itself. */
function Player({target}: { target: PlayTarget }) {
    const {id} = target;
    const {data, isLoading} = useMetadata(id);

    const {
        isQueueActive, queue, queueIndex,
        advanceQueue, retreatQueue, syncQueueIndex,
        isMini, openTitle, closePlayer,
    } = usePlayer();

    // Keep last valid item so VideoPlayer stays mounted during episode transitions
    const lastItemRef = useRef<PlexMediaItem | null>(null);
    if (data) lastItemRef.current = data;
    const item = data ?? lastItemRef.current;

    // While the next title loads the previous one stays on screen, and the target
    // already says what comes next, so keep playing the same version until then.
    const versionRef = useRef<number | null>(null);
    if (item && item.ratingKey === id) versionRef.current = versionId(item, target.version);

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

    // Queue-based navigation
    const queueNav = useMemo(() => {
        if (!inQueue) return null;
        return {
            hasNext: queueIndex < queue.length - 1,
            hasPrevious: queueIndex > 0,
            onNext: queueIndex < queue.length - 1
                ? () => {
                    const next = advanceQueue();
                    if (next) openTitle(next.ratingKey);
                }
                : undefined,
            onPrevious: queueIndex > 0
                ? () => {
                    const prev = retreatQueue();
                    if (prev) openTitle(prev.ratingKey);
                }
                : undefined,
        };
    }, [inQueue, queue.length, queueIndex, advanceQueue, retreatQueue, openTitle]);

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
                ? () => openTitle(episodes[idx - 1].ratingKey)
                : undefined,
            onNext: idx < episodes.length - 1
                ? () => openTitle(episodes[idx + 1].ratingKey)
                : undefined,
        };
    }, [allEpisodes, seasonEpisodes, item, openTitle, isEpisode]);

    // What plays isn't in the queue: titles queued while watching come next, and
    // a queue left for something else goes on once that has nothing after it.
    const resumeQueue = useMemo(() => {
        if (inQueue || queueIndex >= queue.length - 1) return undefined;
        return () => {
            const next = advanceQueue();
            if (next) openTitle(next.ratingKey);
        };
    }, [inQueue, queue.length, queueIndex, advanceQueue, openTitle]);

    const {hasPrevious, onPrevious, onNext: followingNext} = queueNav ?? episodeNav;
    const onNext = resumeQueue && (queueIndex < 0 || !followingNext) ? resumeQueue : followingNext;
    const hasNext = !!onNext;

    // Cinema trailers: before a movie that starts from the beginning, outside
    // watch parties (the room can't wait on one person's trailers), once per title.
    const [trailerCount] = useCinemaTrailers();
    const isInParty = useWatchPartyContext()?.isInParty ?? false;
    const {start} = target;
    const fromStart = start === null ? !item?.viewOffset : Number(start) === 0;
    const wantsCinema = !!item && item.ratingKey === id && item.type === "movie" && trailerCount > 0 && !isInParty && fromStart;
    const [cinema, setCinema] = useState<{ id: string; items: CinemaItem[] | null; done: boolean } | null>(null);
    // Decided when the title opens. Watching it changes what the answer is made of
    // (its resume point is cleared at the end), and trailers must not cut into it.
    const cinemaRef = useRef({id: "", wanted: false});
    if (item && item.ratingKey === id) {
        cinemaRef.current = {id, wanted: wantsCinema && (cinemaRef.current.id !== id || cinemaRef.current.wanted)};
    }
    const cinemaId = wantsCinema && cinemaRef.current.wanted ? item!.ratingKey : null;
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

    // Nothing to keep in the corner when the title doesn't exist
    const missing = !isLoading && !item;
    useEffect(() => {
        if (missing && isMini) closePlayer();
    }, [missing, isMini, closePlayer]);

    if (missing) {
        return (
            <PlayerFrame isMini={isMini}>
                <div className="flex h-full flex-col items-center justify-center gap-4 text-white">
                    Media not found
                    <Button variant="flat" className="text-white" onPress={closePlayer}>Go back</Button>
                </div>
            </PlayerFrame>
        );
    }

    if (!item || (holdForCinema && !cinemaState?.items?.length)) {
        return (
            <PlayerFrame isMini={isMini}>
                <div className="flex h-full items-center justify-center">
                    <Spinner size="lg" color="white"/>
                </div>
            </PlayerFrame>
        );
    }

    if (holdForCinema) {
        return <CinemaPreroll items={cinemaState!.items!} onDone={() => setCinema(c => c ? {...c, done: true} : c)}/>;
    }

    return (
        <VideoPlayer
            item={item}
            version={versionRef.current}
            target={target}
            onNext={onNext}
            onPrevious={onPrevious}
            hasNext={hasNext}
            hasPrevious={hasPrevious}
            episodes={allEpisodes || seasonEpisodes}
        />
    );
}
