// Playback of one title in the native player, without its controls: which
// stream to ask for and how to load it, falling back and retrying, resuming,
// progress reports, tracks, versions, speed, what plays next and the watch
// party. The phone's touch screen and the TV's remote both drive it.
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Platform} from "react-native";
import type {PlayerError, VideoPlayer, VideoPlayerStatus} from "expo-video";
import {
    errorText, findVersion, plexApi, type PlexMediaItem, type PlexStream, type StreamInfo, useIntroDb, useMetadata, versionId,
} from "@playarr/core";
import {creditsStart, skipSegments, type SkipSegment} from "./markers";
import {starved, usePartySync, type PartyLink, type PartySync} from "./partySync";
import {capQuality, deviceProfile, type DeviceProfile, FALLBACK_QUALITY, playDecision, type PlayDecision, qualitiesFor, type Quality, QUALITIES, startQuality} from "./profile";
import {type Progress, useProgress} from "./progress";
import type {Queue} from "./queue";
import {requestStream, streamSource} from "./stream";
import {TIME_UPDATE_S} from "./clock";
import {type Neighbours, useNeighbours} from "./upNext";

/** How often a paused transcode is pinged so Plex keeps it (ms), as on the web. */
const PING_MS = 30_000;
/** Failed streams tried again by themselves before the viewer is asked. */
const MAX_RETRIES = 3;
/**
 * A transcode that has played, then waits for data this long without moving,
 * counts as failed and is asked for again (ms): a transcode Plex dropped after
 * a seek, or a connection that came back, otherwise leave the player loading
 * for good.
 */
const STALL_MS = 15_000;
/**
 * The same for a transcode still starting (ms). Plex can take long to make the
 * first segment (tone mapping, burned-in subtitles, a slow server), and each
 * retry starts that over, so only a start that clearly never comes counts.
 */
const START_STALL_MS = 60_000;
/**
 * Asking the server for a stream fails after this long (ms). Fetch has no
 * limit of its own, so a server that takes the connection and never answers
 * would leave the player loading, with no new try, for good.
 */
const REQUEST_MS = 45_000;

/** The promise, or a failure once `ms` pass first. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("The server didn't answer. Check the connection to it.")), ms);
        promise.then(
            v => { clearTimeout(timer); resolve(v); },
            e => { clearTimeout(timer); reject(e); },
        );
    });
}

/** The last ending this close to the length counts as the end (seconds). */
const END_SLACK_S = 5;

/** The speeds offered, as on the web. */
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** The speed chosen last, kept from one title to the next as the web player keeps it. */
let lastSpeed = 1;

/** Where the player goes: another title, another version, or a start point (ms). */
export interface PlayTarget {
    id: string;
    startMs?: number;
    /**
     * The version, as a link names it (its media id). Left out, a watch party
     * plays whichever version the room plays, else the first.
     */
    version?: number | null;
}

export interface PlaybackOptions {
    /** The title's rating key. */
    id: string;
    /** The version asked for (its media id), as the link has it. */
    versionParam?: string | null;
    /** Where to start (ms); the resume point when left out, 0 to start over. */
    startMs?: number;
    /** The server's origin ("http://host:3698"); stream paths are appended to it. */
    server: string;
    user: { id: number; isGuest: boolean };
    /** The quality to start in, from the device's settings. */
    quality: () => Promise<Quality>;
    /** Go on to the next title when one ends. */
    autoNext: boolean;
    /** The watch party, where the app has one. */
    party: PartyLink | null;
    /** The play queue, where the app has one. */
    queue: Queue | null;
    /** What the device plays as it is; this device's when left out. */
    profile?: DeviceProfile;
    /** Open another title or version in place of this one. */
    open: (target: PlayTarget) => void;
    /** Nothing plays next: leave the player. */
    finish: () => void;
    /** Something went wrong that the viewer should hear about. */
    notify?: (message: string) => void;
}

export interface Playback {
    item: PlexMediaItem | undefined;
    /** The version playing: null for the first. */
    version: number | null;
    /** The stream the server gave, once it did. */
    info: StreamInfo | undefined;
    /**
     * The quality that stream was asked in. `quality` changes as soon as
     * another is picked, while the old stream still plays until the new one
     * comes, so labels for what plays now read this.
     */
    infoQuality: Quality | undefined;
    decision: PlayDecision;
    quality: Quality;
    qualities: readonly (typeof QUALITIES)[number][];
    /** Waiting for the stream or for data. */
    loading: boolean;
    /** Why the title can't play, once retries ran out, or why it couldn't be found. */
    failed: string | undefined;
    /** Try again where it stopped (or look the title up again). */
    retry: () => void;
    isPlaying: boolean;
    /** The length (seconds), Plex's while the stream doesn't know it yet. */
    duration: number;
    length: () => number;
    /** Where the viewer is (seconds): the start point a stream is still on its way to counts. */
    position: () => number;
    play: () => void;
    pause: () => void;
    toggle: () => void;
    seekTo: (seconds: number) => void;
    seekBy: (seconds: number) => void;
    speed: number;
    /** False when a watch party decides the speed. */
    setSpeed: (speed: number) => boolean;
    /** The audio and subtitle tracks, with the ones playing selected. */
    streams: PlexStream[];
    pickAudio: (streamId: number) => Promise<void>;
    /** null turns subtitles off. */
    pickSubtitle: (streamId: number | null) => Promise<void>;
    pickQuality: (quality: Quality) => void;
    /** Open another version where this one is. */
    pickVersion: (mediaId: number) => void;
    segments: SkipSegment[];
    /** Where the end credits start (seconds). */
    credits: number | null;
    neighbours: Neighbours;
    playNext: () => void;
    playPrevious: () => void;
    /** Whether the next title starts by itself after the credits (a party leaves it to the host). */
    autoplayNext: boolean;
    progress: Progress;
    sync: PartySync;
}

export function usePlayback(player: VideoPlayer, options: PlaybackOptions): Playback {
    const {id, versionParam, startMs, server, user, party, queue, open, finish} = options;
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const metadata = useMetadata(id);
    const item = metadata.data;
    // The resume point must come from a fresh lookup: the cached copy can be from
    // before this title was last left (the player that left it marks it stale
    // only once it is gone, with nothing watching it). Ask again on opening and
    // start from that answer, or from the cached one if the lookup fails
    const opened = useRef({id, at: Date.now()});
    if (opened.current.id !== id) opened.current = {id, at: Date.now()};
    const refetchMetadata = metadata.refetch;
    useEffect(() => {
        void refetchMetadata({cancelRefetch: false});
    }, [id, refetchMetadata]);
    const startItem = item && (metadata.dataUpdatedAt >= opened.current.at || (!metadata.isFetching && metadata.isError)) ? item : undefined;
    // A title that can't be looked up (gone from Plex, a bad link) never
    // starts: say so rather than waiting for it
    const lookupFailed = !item && metadata.isError ? lookupError(metadata.error) : undefined;
    // The version playing, as the server and watch parties count it: null for the first
    const version = item ? versionId(item, versionParam) : versionParam ? Number(versionParam) : null;
    const media = item ? findVersion(item, version) : undefined;
    const itemRef = useRef(item);
    itemRef.current = item;
    const profile = useMemo(() => options.profile ?? deviceProfile(), [options.profile]);
    const decision = playDecision(media, profile);
    const decisionRef = useRef(decision);
    decisionRef.current = decision;
    /** The device's height limit (the TV's setting); none on the phone. */
    const maxHeight = profile.maxHeight ?? null;
    const maxHeightRef = useRef(maxHeight);
    maxHeightRef.current = maxHeight;

    const [info, setInfo] = useState<StreamInfo>();
    const infoRef = useRef(info);
    infoRef.current = info;
    const [infoQuality, setInfoQuality] = useState<Quality>();
    const [failed, setFailed] = useState<string>();
    const [quality, setQuality] = useState<Quality>("original");
    const qualityRef = useRef(quality);
    qualityRef.current = quality;
    const [speed, setSpeedState] = useState(lastSpeed);
    const speedRef = useRef(speed);
    speedRef.current = speed;

    /** Where the stream being loaded should start (ms); null once it got there. */
    const pendingStart = useRef<number | null>(null);
    /** Start playing once the stream is at its start point. */
    const playWhenReady = useRef(false);
    /** The viewer paused it: a new stream (another quality or track, a retry) stays paused too. */
    const paused = useRef(false);
    /** Each load's number: an older load that finishes late changes nothing. */
    const loads = useRef(0);
    /** The load whose stream the player holds: until it changes, events are the old stream's. */
    const sourceLoad = useRef(0);
    /**
     * The start point reached. `loading` reads the ref while drawing, so this
     * draws again: in a paused watch party nothing else would, and the
     * spinner would stay in place of the play button.
     */
    const [, setSettled] = useState(0);
    const settle = useCallback(() => {
        if (pendingStart.current == null) return;
        pendingStart.current = null;
        setSettled(s => s + 1);
    }, []);
    const failures = useRef<number[]>([]);
    const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** The last position the player gave (seconds), for reloading after an error. */
    const lastTime = useRef(0);
    /** The stream being loaded has played: a later error is the connection, not the file. */
    const ready = useRef(false);
    /**
     * The original has played on this device: when it fails again later (the
     * network, a retry while it is still down) it is not switched for a
     * transcode, so the viewer's choice survives Try again.
     */
    const originalPlayed = useRef(false);
    /** Where the stream being loaded started playing (seconds). */
    const readyAt = useRef<number | null>(null);
    /** This player has moved on to another title: a second ending or countdown does nothing. */
    const moved = useRef(false);
    useEffect(() => {
        moved.current = false;
    }, [id]);

    useEffect(() => {
        player.timeUpdateEventInterval = TIME_UPDATE_S;
        // Sound goes on with the screen locked, and the lock screen and
        // notification shade get the title and its controls. Not on a TV: it
        // has no background playback (app.json), so expo-video's playback
        // service isn't there to bind to, and leaving the app stops the video
        if (!Platform.isTV) {
            player.staysActiveInBackground = true;
            player.showNowPlayingNotification = true;
        }
    }, [player]);

    const {status, error, change, isPlaying} = usePlayerState(player);
    // A stream Plex is still converting has no length yet (ExoPlayer says
    // -9.2e15 s), so Plex's own length stands in for it
    const itemLength = (item?.duration ?? 0) / 1000;
    const length = useCallback(() => (player.duration > 0 ? player.duration : itemLength), [player, itemLength]);

    const follow = useCallback((mediaId: string, mediaVersion: number | null) =>
        optionsRef.current.open({id: mediaId, ...(mediaVersion ? {version: mediaVersion} : {})}), []);
    const sync = usePartySync({
        party, player, id, version, versionNamed: !!versionParam, startMs, item, selfId: user.id, length, follow,
    });
    const syncRef = useRef(sync);
    syncRef.current = sync;

    const progress = useProgress({player, item, isGuest: user.isGuest, length, hold: () => pendingStart.current != null});

    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => {
            if (pendingStart.current != null) return;
            lastTime.current = e.currentTime;
            // A few seconds played: the file works on this device
            readyAt.current ??= e.currentTime;
            if (e.currentTime - readyAt.current > 3) {
                ready.current = true;
                // It plays again: failures before this don't add up with later ones
                failures.current = [];
                if (qualityRef.current === "original" && infoRef.current?.type !== "hls") originalPlayed.current = true;
            }
        });
        return () => sub.remove();
    }, [player]);

    // Paused or started elsewhere too (the lock screen, the remote's media
    // key). Waiting for data isn't a pause, nor is one stream giving way to
    // the next
    useEffect(() => {
        const sub = player.addListener("playingChange", e => {
            if (e.isPlaying) paused.current = false;
            else if (player.status === "readyToPlay" && (pendingStart.current == null || sourceLoad.current !== loads.current)) paused.current = true;
        });
        return () => sub.remove();
    }, [player]);

    /**
     * Start the stream at a quality, from a point in milliseconds. It never
     * rejects: a failure of the latest load goes to onFailure, and one of a
     * load since replaced (or after the player closed) is dropped, so it can't
     * fall back, retry or start a new transcode session on its own.
     */
    const load = useCallback(async (q: Quality, fromMs: number) => {
        const n = ++loads.current;
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = null;
        ready.current = false;
        readyAt.current = null;
        pendingStart.current = fromMs;
        try {
            const stream = await within(requestStream(id, q, decisionRef.current, version), REQUEST_MS);
            if (n !== loads.current) return;
            setInfo(stream);
            setInfoQuality(q);
            const source = await within(streamSource(server, stream, item), REQUEST_MS);
            if (n !== loads.current) return;
            playWhenReady.current = syncRef.current.mayAutoPlay() && !paused.current;
            // From here the player's events are the new stream's: until now
            // the old one went on playing, and its ready or error is not ours
            sourceLoad.current = n;
            syncRef.current.onLoad();
            await player.replaceAsync(source);
            // From the start it can play at once; a resume point (or a seek made while loading) waits for the jump there
            if ((pendingStart.current ?? 0) <= 0 && playWhenReady.current && n === loads.current) {
                settle();
                playWhenReady.current = false;
                player.play();
            }
        } catch (e) {
            if (n === loads.current) onFailureRef.current(errorMessage(e));
        }
    }, [id, version, server, player, item, settle]);

    /** Where the viewer is (ms): the start point not reached yet still counts. */
    const here = useCallback(() => pendingStart.current ?? Math.floor((player.currentTime > 0 ? player.currentTime : lastTime.current) * 1000), [player]);

    /**
     * Something failed. The original that won't play falls back to a
     * transcode; a transcode (a dropped connection, a session Plex ended) is
     * asked for again, a few times, before the viewer is told.
     */
    const onFailure = useCallback((message: string, stalled = false) => {
        if (!alive.current) return;
        const from = here();
        // Until the stream is back, this is where the viewer is: a report or a
        // reload while waiting mustn't take a failed player's position (often 0)
        pendingStart.current = from;
        // A stall is the connection or the transcoder, not this device's
        // decoder, so it never gives up on the original
        if (!stalled && qualityRef.current === "original" && !ready.current && !originalPlayed.current) {
            const fallback = capQuality(FALLBACK_QUALITY, maxHeightRef.current);
            setQuality(fallback);
            qualityRef.current = fallback;
            void load(fallback, from);
            return;
        }
        // Counted since it last played (the timeUpdate listener clears them)
        failures.current = [...failures.current, Date.now()];
        if (failures.current.length > MAX_RETRIES) {
            failures.current = [];
            setFailed(message);
            return;
        }
        const wait = 1000 * 2 ** (failures.current.length - 1);
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            void load(qualityRef.current, from);
        }, wait);
    }, [here, load]);
    const onFailureRef = useRef(onFailure);
    onFailureRef.current = onFailure;

    // Closing the player: no retry fires later, and a load still on its way is dropped
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            if (retryTimer.current) clearTimeout(retryTimer.current);
            retryTimer.current = null;
            loads.current++;
        };
    }, []);

    // Stuck loading: ExoPlayer can wait on a segment that never comes (the
    // network came back, Plex ended the transcode after a seek) without an
    // error, and in a watch party everyone else waits with it. It counts as a
    // failure, so it is tried again and the viewer is told if that fails too.
    // Only transcodes (HLS): on Android a rebuffer reports nothing buffered,
    // so a direct-play file over a slow link would look stuck while data still
    // arrives; ExoPlayer reports a file that really fails as an error.
    useEffect(() => {
        let since: number | null = null;
        let at = -1;
        const timer = setInterval(() => {
            const t = player.currentTime;
            const waiting = starved(player) && infoRef.current?.type === "hls"
                && sourceLoad.current === loads.current && !retryTimer.current;
            if (!waiting || t !== at) {
                since = waiting ? Date.now() : null;
                at = t;
                return;
            }
            // Not played since this load: still starting, which may be slow
            const limit = readyAt.current == null ? START_STALL_MS : STALL_MS;
            if (since != null && Date.now() - since > limit) {
                since = null;
                onFailureRef.current("The video stopped loading. Check the connection to the server.", true);
            }
        }, 1000);
        return () => clearInterval(timer);
    }, [player]);

    /** Load again where we are, for a new quality or new tracks. */
    const reload = useCallback((q: Quality) => {
        void load(q, here());
    }, [load, here]);

    // Start once the title is known (for its resume point and its file), in
    // the quality from the settings, unless the device can't take the original
    useEffect(() => {
        if (!startItem || !server) return;
        let cancelled = false;
        const from = syncRef.current.startMs(startMs ?? startItem.viewOffset ?? 0);
        setFailed(undefined);
        failures.current = [];
        originalPlayed.current = false;
        paused.current = false;
        optionsRef.current.quality().catch(() => "original" as Quality).then(saved => {
            if (cancelled) return;
            const q = startQuality(saved, decisionRef.current, maxHeightRef.current);
            setQuality(q);
            qualityRef.current = q;
            return load(q, from);
        });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startItem?.ratingKey, version, server]);

    // The tracks Plex chose: text subtitles come as a track of the stream, and
    // a file played as it is plays its first audio track (the server only
    // plays a file as it is when that is the chosen one)
    const pickTracks = useCallback(() => {
        const current = infoRef.current;
        const subtitles = player.availableSubtitleTracks;
        if (current?.subtitles === "text" && subtitles.length) {
            if (player.subtitleTrack?.id !== subtitles[0].id) player.subtitleTrack = subtitles[0];
        } else if (player.subtitleTrack) {
            player.subtitleTrack = null;
        }
        const audio = player.availableAudioTracks;
        if (current?.type === "direct" && audio.length > 1 && player.audioTrack?.id !== audio[0].id) player.audioTrack = audio[0];
    }, [player]);
    useEffect(() => {
        const subs = player.addListener("availableSubtitleTracksChange", pickTracks);
        const audio = player.addListener("availableAudioTracksChange", pickTracks);
        return () => {
            subs.remove();
            audio.remove();
        };
    }, [player, pickTracks]);

    // Once the stream can play: the start point, the speed and the tracks.
    // An error falls back or tries again.
    useEffect(() => {
        // The old stream goes on while a new one is asked for: its events
        // mustn't take the new one's start point or count as its failure
        if (sourceLoad.current !== loads.current) return;
        if (status === "readyToPlay" && player.status === "readyToPlay") {
            if (pendingStart.current != null) {
                // In a party, where the room is by now, not when the stream was asked for
                const to = syncRef.current.inParty ? syncRef.current.startMs(pendingStart.current) : pendingStart.current;
                if (to > 0) player.currentTime = to / 1000;
                lastTime.current = to / 1000;
                settle();
                if (playWhenReady.current) player.play();
                playWhenReady.current = false;
            }
            // A watch party sets its own rate to keep up
            if (!syncRef.current.inParty) player.playbackRate = speedRef.current;
            pickTracks();
        }
        if (status === "error") onFailureRef.current(error?.message ?? "This video can't be played.");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [change]);

    // Keep a paused transcode alive, as the web player does
    useEffect(() => {
        const session = info?.session;
        if (!session || info?.type === "direct") return;
        const timer = setInterval(() => {
            if (!player.playing) void plexApi.pingTranscode(session).catch(() => undefined);
        }, PING_MS);
        return () => clearInterval(timer);
    }, [info?.session, info?.type, player]);

    // What plays after this: the queue's next title, else the next episode
    const neighbours = useNeighbours(id, item, queue);
    const {next, previous} = neighbours;
    const queueSync = queue?.sync;
    // Said by place, not only by title: the same title can be in the queue twice
    const queueStep = neighbours.fromQueue ? queue?.step : undefined;
    useEffect(() => queueSync?.(id), [id, queueSync]);
    const playNext = useCallback(() => {
        if (!next || moved.current) return;
        moved.current = true;
        queueStep?.(1);
        open({id: next.ratingKey, startMs: 0});
    }, [next, open, queueStep]);
    const playPrevious = useCallback(() => {
        if (!previous || moved.current) return;
        moved.current = true;
        queueStep?.(-1);
        open({id: previous.ratingKey, startMs: 0});
    }, [previous, open, queueStep]);
    const autoplayNext = options.autoNext && (!sync.inParty || sync.isHost);

    // The end: watched, then on to what's next (in a party only the host moves the room on)
    const endRef = useRef({next, autoplayNext, playNext, finish, queue});
    endRef.current = {next, autoplayNext, playNext, finish, queue};
    useEffect(() => {
        const sub = player.addListener("playToEnd", () => {
            // Only a real ending: a stream that fails at once can also report its end
            const len = length();
            if (!len || player.currentTime < len - END_SLACK_S) return;
            progress.ended();
            const e = endRef.current;
            if (syncRef.current.inParty && !syncRef.current.isHost) return;
            if (e.next) {
                if (e.autoplayNext) e.playNext();
                return;
            }
            // The last of a queue: drop it so it doesn't take over later plays
            if (e.queue && neighbours.fromQueue) e.queue.clear();
            if (!syncRef.current.inParty) e.finish();
        });
        return () => sub.remove();
    }, [player, length, progress, neighbours.fromQueue]);

    const seekTo = useCallback((seconds: number) => {
        const len = length();
        const to = Math.max(0, len > 0 ? Math.min(seconds, len - 1) : seconds);
        if (pendingStart.current != null) {
            // Still on the way to the start point: go here instead
            pendingStart.current = Math.floor(to * 1000);
            return;
        }
        player.currentTime = to;
        lastTime.current = to;
        syncRef.current.seeked(to);
        progress.report();
    }, [player, length, progress]);

    const play = useCallback(() => {
        paused.current = false;
        if (syncRef.current.inParty) syncRef.current.play();
        else player.play();
    }, [player]);
    const pause = useCallback(() => {
        paused.current = true;
        playWhenReady.current = false;
        if (syncRef.current.inParty) syncRef.current.pause();
        else player.pause();
    }, [player]);

    const setSpeed = useCallback((s: number) => {
        if (syncRef.current.inParty) return false;
        lastSpeed = s;
        setSpeedState(s);
        player.playbackRate = s;
        return true;
    }, [player]);

    // The tracks to choose from: the title's (which has subtitles added
    // since), marked as the stream plays them
    const streams = useMemo(() => {
        const playing = info?.part?.Stream ?? [];
        const part = media?.Part?.find(p => p.id === info?.part?.id);
        if (!part?.Stream) return playing;
        const chosen = new Map(playing.map(s => [s.id, !!s.selected]));
        return part.Stream.map(s => ({...s, selected: chosen.get(s.id) ?? false}));
    }, [info, media]);

    const partId = info?.part?.id;
    const pickAudio = useCallback(async (streamId: number) => {
        if (!partId) return;
        await plexApi.setPartStreams(partId, {audioStreamId: streamId});
        reload(qualityRef.current);
    }, [partId, reload]);
    const pickSubtitle = useCallback(async (streamId: number | null) => {
        if (!partId) return;
        // 0 turns subtitles off in Plex
        await plexApi.setPartStreams(partId, {subtitleStreamId: streamId ?? 0});
        reload(qualityRef.current);
    }, [partId, reload]);
    const pickQuality = useCallback((q: Quality) => {
        setQuality(q);
        qualityRef.current = q;
        failures.current = [];
        setFailed(undefined);
        reload(q);
    }, [reload]);
    const pickVersion = useCallback((mediaId: number) => {
        if (!item) return;
        const next = versionId(item, String(mediaId));
        if (next === version) return;
        // Named even for the first version (whose media id means "the first"):
        // a link without one plays whatever the watch party plays, so going
        // back to the first in a party would otherwise follow the room back
        open({id, startMs: here(), version: mediaId});
    }, [item, version, id, open, here]);

    const refetchItem = metadata.refetch;
    const retry = useCallback(() => {
        if (!itemRef.current) {
            void refetchItem();
            return;
        }
        failures.current = [];
        setFailed(undefined);
        reload(qualityRef.current);
    }, [reload, refetchItem]);

    const {data: introDb} = useIntroDb(id, item?.type === "episode");
    const segments = useMemo(() => skipSegments(item, introDb), [item, introDb]);
    const credits = useMemo(() => creditsStart(item, introDb), [item, introDb]);

    // The status can stay "loading" after playback has started again, while
    // isPlaying is false whenever the player waits for data
    const position = useCallback(() => here() / 1000, [here]);
    const failedNow = failed ?? lookupFailed;
    const loading = !failedNow && (!info || pendingStart.current != null || (status !== "readyToPlay" && !isPlaying));

    return {
        item, version, info, infoQuality, decision, quality, qualities: qualitiesFor(decision, maxHeight), loading, failed: failedNow, retry,
        isPlaying, duration: length(), length, position,
        play, pause, toggle: () => (isPlaying ? pause() : play()),
        seekTo, seekBy: (s: number) => seekTo((pendingStart.current != null ? pendingStart.current / 1000 : player.currentTime) + s),
        speed, setSpeed, streams, pickAudio, pickSubtitle, pickQuality, pickVersion,
        segments, credits, neighbours, playNext, playPrevious, autoplayNext, progress, sync,
    };
}

/** Why a title couldn't be looked up, in words: Plex answers a missing one with a page of HTML. */
function lookupError(e: unknown): string {
    const message = e instanceof Error ? e.message : String(e);
    return /\b404\b|not found/i.test(message)
        ? "This title isn't on the Plex server. It may have been removed or replaced."
        : "Couldn't look this title up on the Plex server. Check that the server is running, then try again.";
}

function errorMessage(e: unknown): string {
    return e instanceof Error ? errorText(e.message) : String(e);
}

/** The player's status and whether it plays, as state. */
function usePlayerState(player: VideoPlayer) {
    // change counts the events, so the same status twice (ready, then ready again for a new stream) is seen twice
    const [state, setState] = useState<{ status: VideoPlayerStatus; error?: PlayerError; change: number }>({status: player.status, change: 0});
    const [isPlaying, setPlaying] = useState(player.playing);
    useEffect(() => {
        setState(s => ({status: player.status, change: s.change + 1}));
        setPlaying(player.playing);
        const status = player.addListener("statusChange", e => setState(s => ({status: e.status, error: e.error, change: s.change + 1})));
        const playing = player.addListener("playingChange", e => setPlaying(e.isPlaying));
        return () => {
            status.remove();
            playing.remove();
        };
    }, [player]);
    return {...state, isPlaying};
}
