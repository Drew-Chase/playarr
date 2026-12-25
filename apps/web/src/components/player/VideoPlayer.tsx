import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import Hls from "hls.js";
import {Icon} from "@iconify-icon/react";
import {plexApi} from "@playarr/core";
import {checkDirectPlayability, type PlayRecommendation} from "../../lib/codec-support.ts";
import {QUALITY_GROUPS, ALL_QUALITY_KEYS, SPEEDS} from "./PlayerSettingsMenu.tsx";
import {parseBif} from "../../lib/bif-parser.ts";
import {toast} from "sonner";
import AddSubtitlesModal from "../media/AddSubtitlesModal.tsx";
import SubtitleOverlay from "./SubtitleOverlay.tsx";
import {readOffset, saveOffset, useSubtitleStyle} from "../../lib/subtitles.ts";
import type {SubtitleCue} from "../../lib/subtitles.ts";
import {findVersion} from "../../lib/versions.ts";
import type {PlexMediaItem, StreamInfo, PlexStream, BifData, WsMessage} from "@playarr/core";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {usePlayer} from "../../providers/PlayerProvider.tsx";
import {expectedPartyPosition, useWatchPartyContext} from "../../providers/WatchPartyProvider.tsx";
import BufferingCard from "../watch-party/BufferingCard.tsx";
import PlayerControls from "./PlayerControls.tsx";
import type {TimelineMarker} from "./SeekBar.tsx";
import PlayerOverlay from "./PlayerOverlay.tsx";
import WatchQueuePanel from "./WatchQueuePanel.tsx";
import EpisodeQueuePanel from "./EpisodeQueuePanel.tsx";
import SkipButton from "./SkipButton.tsx";
import {getCreditsStart, getSkipSegments} from "../../lib/skipSegments.ts";
import {useIntroDb} from "@playarr/core";
import CreditsOverlay from "./CreditsOverlay.tsx";

import {plexImage} from "../../lib/utils.ts";
import {createEnhanceChain, type EnhanceChain, useAudioEnhance} from "../../lib/audioEnhance.ts";
import {cropScale, FRAME_MODES, type FrameMode, surveyThumbnails, useDetection, useFrameMode, useLetterboxDetection, watchSegments} from "../../lib/letterbox.ts";
import type {Placement} from "../../lib/playerStage.ts";
import type {PlayTarget} from "../../hooks/usePlayerOverlay.ts";
import MiniPlayerControls, {nowPlaying} from "./MiniPlayerControls.tsx";
import {playerLayer, PlayerStage} from "./PlayerFrame.tsx";

// Firefox has an audio playback bug where frequent playbackRate changes cause
// audible glitches, so rate changes are throttled to once every 2000ms.
const IS_FIREFOX = navigator.userAgent.toLowerCase().includes("firefox");
const RATE_CHANGE_INTERVAL_MS = 2000;

// A stream that keeps failing is recovered this often, each within a minute of
// the last, before the player falls back to a transcode or gives up.
const MAX_RECOVERIES = 3;
const RECOVERY_WINDOW_MS = 60_000;

interface VideoPlayerProps {
    item: PlexMediaItem;
    /** Id of the version to play, or null for the first one. */
    version: number | null;
    /** What was asked for: the version by its link, and where to start. */
    target: PlayTarget;
    onNext?: () => void;
    onPrevious?: () => void;
    hasNext?: boolean;
    hasPrevious?: boolean;
    episodes?: PlexMediaItem[];
}

export default function VideoPlayer({item, version, target, onNext, onPrevious, hasNext, hasPrevious, episodes}: VideoPlayerProps) {
    const {start: startTimeParam, version: versionParam} = target;
    const {isGuest, user, can} = useAuth();
    const {
        isQueueActive, queueIndex, isShuffled, toggleShuffle, clearQueue,
        isMini, restarts, openTitle, minimizePlayer, expandPlayer, closePlayer,
    } = usePlayer();
    const watchParty = useWatchPartyContext();
    const videoRef = useRef<HTMLVideoElement>(null);
    const hlsRef = useRef<Hls | null>(null);
    const savedPositionRef = useRef<number>(0);
    const lastReportTimeRef = useRef<number>(0);
    const scrobbledRef = useRef(false);
    const isTransitioningRef = useRef(false);
    // Where the current stream began (s). One that began further on can't show its very
    // first seconds: hls.js drops them, so going back to 0 loads it again from there.
    const streamStartRef = useRef(0);
    const fromZeroRef = useRef(false);
    // Whether the video was paused before its stream was reloaded, so it stays that way
    const keepPausedRef = useRef(false);
    // True while a seek issued by applySync (to follow the room) is in flight,
    // so the resulting "waiting" isn't reported as this user buffering.
    const syncSeekRef = useRef(false);
    const remoteRef = useRef({ t: 0, playing: false, m: performance.now() });
    const lastRateChangeRef = useRef(0);
    const audioContextRef = useRef<AudioContext | null>(null);
    const gainNodeRef = useRef<GainNode | null>(null);
    const enhanceRef = useRef<EnhanceChain | null>(null);
    const [audioEnhance] = useAudioEnhance();
    const audioEnhanceRef = useRef(audioEnhance);
    audioEnhanceRef.current = audioEnhance;
    useEffect(() => enhanceRef.current?.apply(audioEnhance), [audioEnhance]);
    const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);

    const currentRatingKeyRef = useRef<string>(item.ratingKey);
    const currentVersionRef = useRef(version);
    currentVersionRef.current = version;
    const bufferingTimerRef = useRef<number | null>(null);
    // True while this client has told the room it is buffering.
    const localBufferingRef = useRef(false);
    // Watch party: true once the current stream has loaded (first canplay) and
    // "ready" was sent. Until then the player never starts playback itself and
    // never reports buffering.
    const partyLoadedRef = useRef(false);
    const [autoplayBlocked, setAutoplayBlocked] = useState(false);
    const autoplayBlockedRef = useRef(false);

    const durationRef = useRef<number>(0);

    const [streamInfo, setStreamInfo] = useState<StreamInfo | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [bufferedTime, setBufferedTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolume] = useState(() => {
        const saved = localStorage.getItem("playarr-volume");
        return saved !== null ? Math.min(6, Math.max(0, Number(saved))) : 1;
    });
    const [isMuted, setIsMuted] = useState(() => localStorage.getItem("playarr-muted") === "true");
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showControls, setShowControls] = useState(true);
    const [quality, setQuality] = useState(() => {
        const saved = localStorage.getItem("playarr-quality");
        return saved && ALL_QUALITY_KEYS.includes(saved) ? saved : "original";
    });
    const [bifData, setBifData] = useState<BifData | null>(null);
    const [showQueue, setShowQueue] = useState(false);
    const [isSeeking, setIsSeeking] = useState(false);
    const [syncStatus, setSyncStatus] = useState<"in_sync" | "syncing" | "disconnected">("in_sync");
    const [displayRate, setDisplayRate] = useState(1);
    const [creditsActive, setCreditsActive] = useState(false);
    const creditsDismissedRef = useRef(false);
    // How the picture fills the screen (Fit / Crop black bars / Fill), per browser
    const [frameMode, setFrameMode] = useFrameMode();
    const detection = useDetection();
    const letterboxSkipRef = useRef<(time: number) => boolean>(() => false);
    /** One answer per title and version: another version may be framed differently. */
    const letterboxKey = `${item.ratingKey}-${version ?? ""}`;
    const [frameAspects, setFrameAspects] = useState({video: 16 / 9, box: 16 / 9});
    // Playback speed, kept across episodes; a watch party sets its own rate to stay in sync
    const [speed, setSpeed] = useState(1);
    const speedRef = useRef(speed);
    speedRef.current = speed;
    const [isPip, setIsPip] = useState(false);
    const canPip = typeof document !== "undefined" && document.pictureInPictureEnabled === true;

    // Transcode session recovery: when Plex kills a stale transcode session,
    // incrementing this key triggers the loadStream effect to re-fetch a new session.
    const [streamReloadKey, setStreamReloadKey] = useState(0);
    const networkRetryCountRef = useRef(0);
    const lastNetworkErrorRef = useRef(0);
    const recoveriesRef = useRef(0);
    const lastRecoveryRef = useRef(0);

    // Subtitles: cues of the current stream, and how much later to show them
    const cuesRef = useRef(new Map<string, SubtitleCue>());
    const [subtitleStyle] = useSubtitleStyle();
    const subtitleSizeRef = useRef(subtitleStyle.size);
    subtitleSizeRef.current = subtitleStyle.size;
    const subtitleId = streamInfo?.part?.Stream?.find(s => s.streamType === 3 && s.selected)?.id;
    const [subtitleOffset, setSubtitleOffset] = useState(0);
    const [addingSubtitles, setAddingSubtitles] = useState(false);
    useEffect(() => setSubtitleOffset(readOffset(subtitleId)), [subtitleId]);

    const isDraggingRef = useRef(false);
    const isOverControlsRef = useRef(false);
    const clickTimerRef = useRef<number | null>(null);
    const hideTimerRef = useRef<number | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const isInParty = watchParty?.isInParty ?? false;
    const isHost = watchParty?.isHost ?? false;

    // Refs for unmount-only cleanup and stable media session handlers (avoid stale closures)
    const watchPartyRef = useRef(watchParty);
    watchPartyRef.current = watchParty;
    const isInPartyRef = useRef(isInParty);
    isInPartyRef.current = isInParty;
    const handleSeekRef = useRef<(time: number) => void>(() => {});
    const offerTitleRef = useRef(() => {});
    const onNextRef = useRef(onNext);
    onNextRef.current = onNext;
    const onPreviousRef = useRef(onPrevious);
    onPreviousRef.current = onPrevious;

    // Users the room is waiting on (server-authoritative). Updated on render
    // and directly from party messages so applySync never sees a stale set.
    const bufferingUserIds = useMemo(() => watchParty?.bufferingUserIds ?? [], [watchParty?.bufferingUserIds]);
    const bufferingIdsRef = useRef<number[]>(bufferingUserIds);
    bufferingIdsRef.current = bufferingUserIds;
    const selfUserId = user?.id;
    const selfUserIdRef = useRef(selfUserId);
    selfUserIdRef.current = selfUserId;
    const participants = watchParty?.activeRoom?.participants;
    const bufferingUserSet = useMemo(() => new Set(bufferingUserIds), [bufferingUserIds]);
    // Others the room is waiting on, for the buffering card (we know when we're buffering).
    const bufferingParticipants = useMemo(
        () => bufferingUserIds
            .filter(id => id !== selfUserId)
            .map(id => participants?.find(p => p.user_id === id)
                ?? {user_id: id, username: "Someone", thumb: "", joined_at: ""}),
        [bufferingUserIds, participants, selfUserId],
    );

    // Where playback starts outside a party, or when this user starts new media for the room.
    const localStartPosition = () =>
        startTimeParam !== null
            ? Number(startTimeParam)
            : (item.viewOffset ? item.viewOffset / 1000 : 0);

    // Derive next episode for credits overlay
    const nextEpisode = useMemo(() => {
        // Titles queued while this plays come before the show's next episode
        if (!episodes || !hasNext || (isQueueActive && queueIndex < 0)) return null;
        const idx = episodes.findIndex(e => e.ratingKey === item.ratingKey);
        if (idx < 0 || idx >= episodes.length - 1) return null;
        return episodes[idx + 1];
    }, [episodes, item.ratingKey, hasNext, isQueueActive, queueIndex]);

    // Check if direct play / directstream is possible for this item
    const playRecommendation: PlayRecommendation = useMemo(() => {
        const media = findVersion(item, version);
        if (!media) return "transcode";
        return checkDirectPlayability(media.videoCodec, media.audioCodec, media.container).recommendation;
    }, [item, version]);

    // Only show "Original" when the browser can handle direct play or directstream
    const availableQualityGroups = useMemo(() => {
        if (playRecommendation === "transcode") {
            return QUALITY_GROUPS.filter(g => g.resolution !== "original");
        }
        const media = findVersion(item, version);
        if (media) {
            const bitrate = media.bitrate >= 1000
                ? `${(media.bitrate / 1000).toFixed(1)} Mbps`
                : `${media.bitrate} Kbps`;
            const desc = `${media.width}×${media.height} ${media.videoCodec.toUpperCase()} · ${bitrate}`;
            return QUALITY_GROUPS.map(g =>
                g.resolution === "original" ? {...g, description: desc} : g
            );
        }
        return QUALITY_GROUPS;
    }, [playRecommendation, item, version]);

    // If saved quality is "original" but it's not available, fall back to highest transcode
    useEffect(() => {
        if (quality === "original" && playRecommendation === "transcode") {
            setQuality("1080p");
            localStorage.setItem("playarr-quality", "1080p");
        }
    }, [quality, playRecommendation]);

    // Stable callback for credits overlay countdown (uses ref to avoid resetting timer)
    const handleCreditsAdvance = useCallback(() => {
        onNextRef.current?.();
    }, []);

    // Get available streams
    const subtitleStreams: PlexStream[] = [];
    const audioStreams: PlexStream[] = [];

    if (streamInfo?.part?.Stream) {
        for (const s of streamInfo.part.Stream) {
            if (s.streamType === 3) subtitleStreams.push(s);
            if (s.streamType === 2) audioStreams.push(s);
        }
    }

    const partId = streamInfo?.part?.id;

    // Keep the position for a reload. While a stream loads the element says 0,
    // so the last known position stands.
    const rememberPosition = useCallback(() => {
        const video = videoRef.current;
        if (video && !isTransitioningRef.current && video.readyState >= 2) savedPositionRef.current = video.currentTime;
    }, []);

    const handleSubtitleSelect = useCallback((streamId: number | null) => {
        if (!partId) return;
        const ratingKey = currentRatingKeyRef.current;
        // 0 disables subtitles in Plex
        plexApi.setPartStreams(partId, { subtitleStreamId: streamId ?? 0 }).then(() => {
            // Another title started meanwhile
            if (currentRatingKeyRef.current !== ratingKey) return;
            // Update local stream state to reflect the selection
            setStreamInfo(prev => {
                if (!prev?.part?.Stream) return prev;
                return {
                    ...prev,
                    part: {
                        ...prev.part,
                        Stream: prev.part.Stream.map(s =>
                            s.streamType === 3
                                ? { ...s, selected: s.id === streamId }
                                : s
                        ),
                    },
                };
            });

            // Reload the stream so Plex includes/excludes subtitles in the HLS manifest.
            // This mirrors how Plex Web handles subtitle changes.
            rememberPosition();
            setStreamReloadKey(k => k + 1);
        });
    }, [partId, rememberPosition]);

    // Subtitles in the picture only change size with a new stream
    const burned = streamInfo?.subtitles === "burned";
    const burnedSizeRef = useRef(subtitleStyle.size);
    useEffect(() => {
        if (burnedSizeRef.current === subtitleStyle.size) return;
        burnedSizeRef.current = subtitleStyle.size;
        if (!burned) return;
        rememberPosition();
        setStreamReloadKey(k => k + 1);
    }, [subtitleStyle.size, burned, rememberPosition]);

    const handleAudioSelect = useCallback((streamId: number) => {
        if (!partId) return;
        const ratingKey = currentRatingKeyRef.current;
        plexApi.setPartStreams(partId, { audioStreamId: streamId }).then(() => {
            if (currentRatingKeyRef.current !== ratingKey) return;
            // Save position and reload stream so Plex applies the audio change
            rememberPosition();
            setStreamReloadKey(k => k + 1);
        });
    }, [partId, rememberPosition]);


    // Report timeline to Plex (skip for guest users)
    const reportTimeline = useCallback((state: "playing" | "paused" | "stopped") => {
        if (isGuest) return;
        const video = videoRef.current;
        // Between streams the element still shows the last one's position
        if (!video || isTransitioningRef.current) return;
        lastReportTimeRef.current = Date.now();

        plexApi.updateTimeline({
            ratingKey: item.ratingKey,
            key: item.key,
            state,
            time: Math.floor(video.currentTime * 1000),
            duration: Math.floor((video.duration || 0) * 1000),
        }).catch(() => {});
    }, [item.ratingKey, item.key, isGuest]);

    // Set up Web Audio API for volume amplification (supports >100%).
    // createMediaElementSource permanently binds to the element — it can
    // never be called again on the same <video>, even after disconnect.
    // Guard with sourceNodeRef so StrictMode double-mount and re-renders
    // don't crash.
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        // Reuse existing source node if already bound to this element
        let ctx: AudioContext;
        let source: MediaElementAudioSourceNode;

        if (sourceNodeRef.current && audioContextRef.current) {
            ctx = audioContextRef.current;
            source = sourceNodeRef.current;
        } else {
            ctx = new AudioContext();
            source = ctx.createMediaElementSource(video);
            sourceNodeRef.current = source;
            audioContextRef.current = ctx;
        }

        const gain = ctx.createGain();
        // Boost voices, leveling and the audio delay sit before the volume.
        const enhance = createEnhanceChain(ctx);
        enhance.apply(audioEnhanceRef.current);
        enhanceRef.current = enhance;
        source.connect(enhance.input);
        enhance.output.connect(gain);
        gain.connect(ctx.destination);

        gain.gain.value = volume;
        video.volume = 1; // Always 1; GainNode controls actual volume
        video.muted = isMuted;

        gainNodeRef.current = gain;

        // Resume AudioContext on first user interaction (browser autoplay policy)
        const resume = () => {
            if (ctx.state === "suspended") ctx.resume();
        };
        video.addEventListener("play", resume);

        return () => {
            video.removeEventListener("play", resume);
            // Disconnect gain but keep source + context alive for re-mount
            source.disconnect();
            enhance.disconnect();
            gain.disconnect();
            gainNodeRef.current = null;
            enhanceRef.current = null;
            // The element is gone from the page only on a real unmount; a remount
            // (StrictMode) keeps it, and with it the context it is bound to
            if (!video.isConnected) void ctx.close().catch(() => {});
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Load BIF data for timeline previews
    useEffect(() => {
        let cancelled = false;
        // The last title's thumbnails must not preview this one
        setBifData(null);
        plexApi.getBifData(item.ratingKey, version).then((buffer) => {
            if (cancelled || !buffer) return;
            const parsed = parseBif(buffer);
            setBifData(parsed);
            // The thumbnails also show where the picture has black bars, before anything plays
            if (parsed) void surveyThumbnails(letterboxKey, parsed, t => letterboxSkipRef.current(t), (item.viewOffset ?? 0) / 1000);
        });
        return () => { cancelled = true; };
    }, [item.ratingKey, version]);

    // Keep current ratingKey ref in sync
    currentRatingKeyRef.current = item.ratingKey;

    // Reset state when item changes
    useEffect(() => {
        savedPositionRef.current = 0;
        scrobbledRef.current = false;
        fromZeroRef.current = false;
        keepPausedRef.current = false;
        networkRetryCountRef.current = 0;
        lastNetworkErrorRef.current = 0;
        recoveriesRef.current = 0;
        setCurrentTime(0);
        setDuration(0);
        remoteRef.current = { t: 0, playing: false, m: performance.now() };
        // The server clears the buffering set on media change.
        localBufferingRef.current = false;
        autoplayBlockedRef.current = false;
        setAutoplayBlocked(false);
        if (bufferingTimerRef.current) {
            clearTimeout(bufferingTimerRef.current);
            bufferingTimerRef.current = null;
        }
        setCreditsActive(false);
        creditsDismissedRef.current = false;
    }, [item.ratingKey]);

    // Load stream
    useEffect(() => {
        const abortController = new AbortController();
        isTransitioningRef.current = true;
        loadStream(abortController.signal);
        return () => {
            const video = videoRef.current;
            // While a stream is still loading the element is always paused, which says nothing
            if (video && !isTransitioningRef.current) keepPausedRef.current = video.paused;
            isTransitioningRef.current = true;
            // A file played directly would run on until the next stream is ready
            video?.pause();
            abortController.abort();
            cleanup();
        };
    }, [item.ratingKey, version, quality, streamReloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const loadStream = async (signal?: AbortSignal) => {
        const video = videoRef.current;

        // Read party state through refs: this function runs long after the
        // render that created it, and the room may have changed meanwhile.
        const inParty = isInPartyRef.current;
        const partyPlayback = watchPartyRef.current?.playbackRef.current;

        // Saved position (quality/track change) wins. In a party, start at the
        // room's position when it is on this media (joining mid-stream, or the
        // start offset another user chose). Otherwise use the local resume point;
        // if this user is starting the media, that is the offset sent to the room.
        const resumePosition = fromZeroRef.current ? 0 : savedPositionRef.current > 0
            ? savedPositionRef.current
            : (inParty && partyPlayback?.media_id === item.ratingKey
                ? expectedPartyPosition(partyPlayback)
                : localStartPosition());
        partyLoadedRef.current = false;
        fromZeroRef.current = false;
        streamStartRef.current = resumePosition;

        let info: StreamInfo;
        const options = {version, subtitleSize: subtitleSizeRef.current, textSubtitles: Hls.isSupported()};

        try {
            if (quality === "original") {
                // "Original" is only available when codec check passed (direct or directstream)
                if (playRecommendation === "directstream") {
                    info = await plexApi.getStreamUrl(item.ratingKey, quality, false, true, options);
                } else {
                    info = await plexApi.getStreamUrl(item.ratingKey, quality, true, false, options);
                }
            } else {
                info = await plexApi.getStreamUrl(item.ratingKey, quality, false, false, options);
            }
        } catch (err) {
            if (signal?.aborted) return;
            console.warn("Failed to get stream URL:", err);
            giveUp();
            return;
        }

        // Bail out if this effect was superseded by a newer quality change
        if (signal?.aborted) return;

        setStreamInfo(info);
        if (!video) return;

        // Guard against stale error events during transition
        isTransitioningRef.current = true;
        video.removeAttribute("src");
        video.load();
        cleanup();
        cuesRef.current.clear();

        // Outside a party, play as soon as the stream is ready. In a party the
        // server decides: the player loads paused, reports "ready" on its first
        // canplay, and starts when the server says everyone is ready (or
        // immediately via applySync if the room is already playing).
        // A video paused before a reload stays paused.
        const mayAutoPlay = () => !inParty && !keepPausedRef.current;

        if ((info.type === "hls" || info.type === "directstream") && Hls.isSupported()) {
            const hls = new Hls({
                startPosition: resumePosition,
                // Subtitles are drawn by SubtitleOverlay
                renderTextTracksNatively: false,
                enableCEA708Captions: false,
            });
            hlsRef.current = hls;
            // Without thumbnails, the frames it buffers show the picture's shape ahead of playback
            watchSegments(hls, letterboxKey, letterboxSkipRef);
            if (info.playlist) {
                // A playlist from a blob has no address for its paths to start from
                const text = info.playlist.replace(/\/api\/media\/transcode\//g, `${window.location.origin}/api/media/transcode/`);
                const source = URL.createObjectURL(new Blob([text], {type: "application/vnd.apple.mpegurl"}));
                hls.on(Hls.Events.DESTROYING, () => URL.revokeObjectURL(source));
                hls.on(Hls.Events.MANIFEST_PARSED, () => { hls.subtitleTrack = 0; });
                hls.on(Hls.Events.CUES_PARSED, (_event, data) => {
                    // A line that spans two segments comes with both
                    for (const cue of data.cues as VTTCue[]) {
                        cuesRef.current.set(`${cue.startTime.toFixed(2)}|${cue.text}`, {start: cue.startTime, end: cue.endTime, text: cue.text});
                    }
                });
                hls.loadSource(source);
            } else {
                hls.loadSource(info.url);
            }
            hls.attachMedia(video);
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                isTransitioningRef.current = false;
                if (mayAutoPlay()) {
                    video.play().catch(() => {});
                }
            });
            hls.on(Hls.Events.ERROR, (_event, data) => {
                if (data.fatal) {
                    // Without a manifest there is nothing for hls.js to resume
                    if (isTransitioningRef.current) {
                        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && mayRecover()) setStreamReloadKey(k => k + 1);
                        else giveUp();
                        return;
                    }
                    switch (data.type) {
                        case Hls.ErrorTypes.NETWORK_ERROR: {
                            const now = Date.now();
                            // Track consecutive fatal network errors within a short window
                            if (now - lastNetworkErrorRef.current < 15_000) {
                                networkRetryCountRef.current++;
                            } else {
                                networkRetryCountRef.current = 1;
                            }
                            lastNetworkErrorRef.current = now;

                            if (networkRetryCountRef.current >= 2 && info.type !== "direct") {
                                // Transcode session likely expired (Plex cleans up after long pause).
                                // Save position and reload with a fresh transcode session.
                                console.warn("Transcode session expired, restarting stream...");
                                networkRetryCountRef.current = 0;
                                if (mayRecover()) {
                                    rememberPosition();
                                    setStreamReloadKey(k => k + 1);
                                } else {
                                    giveUp();
                                }
                            } else {
                                console.warn("HLS network error, attempting recovery...");
                                hls.startLoad();
                            }
                            break;
                        }
                        case Hls.ErrorTypes.MEDIA_ERROR:
                            if (mayRecover()) {
                                console.warn("HLS media error, attempting recovery...");
                                hls.recoverMediaError();
                            } else {
                                giveUp();
                            }
                            break;
                        default:
                            giveUp();
                            break;
                    }
                }
            });
        } else {
            video.src = info.url;
            video.currentTime = resumePosition;
            isTransitioningRef.current = false;
            if (mayAutoPlay()) {
                video.play().catch(() => {});
            }
        }
    };

    /** Counts a recovery; false once they come too often to be helping. */
    const mayRecover = () => {
        const now = Date.now();
        if (now - lastRecoveryRef.current > RECOVERY_WINDOW_MS) recoveriesRef.current = 0;
        lastRecoveryRef.current = now;
        return ++recoveriesRef.current <= MAX_RECOVERIES;
    };

    /** This stream won't play: a transcode instead of the original, or else say so. */
    const giveUp = () => {
        recoveriesRef.current = 0;
        rememberPosition();
        if (quality === "original") {
            console.warn("The original won't play, falling back to transcode");
            setQuality("1080p");
            return;
        }
        console.error("The stream could not be played");
        setIsSeeking(false);
        toast.error("This video couldn't be loaded", {
            id: "stream-failed",
            action: {label: "Try again", onClick: () => setStreamReloadKey(k => k + 1)},
        });
    };

    const cleanup = () => {
        if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
        }
    };

    // Error fallback: if direct play fails, switch to transcode
    const handleVideoError = useCallback(() => {
        if (isTransitioningRef.current) return;
        console.warn("Video playback error, falling back to transcode");
        setQuality(prev => prev === "original" ? "1080p" : prev);
    }, []);

    // Timeline reporting every 10 seconds.
    // Also reports "paused" state every ~30s to keep Plex transcode session alive.
    useEffect(() => {
        const id = window.setInterval(() => {
            const video = videoRef.current;
            if (!video) return;
            const sinceLastReport = Date.now() - lastReportTimeRef.current;

            if (!video.paused) {
                // Report playing state every ~10s (skip if reported within 5s from event)
                if (sinceLastReport < 5000) return;
                reportTimeline("playing");
            } else if (sinceLastReport >= 30_000) {
                // Report paused state every ~30s to tell Plex we're still here
                reportTimeline("paused");
            }
        }, 10_000);

        return () => clearInterval(id);
    }, [item.ratingKey, reportTimeline]);

    // Plex transcode session keepalive: ping the transcode session every 30s while
    // the video is paused or buffering. Without this, Plex kills the transcode worker
    // after a few minutes of inactivity and segment requests start returning 404.
    useEffect(() => {
        if (!streamInfo?.session || streamInfo.type === "direct") return;
        const sessionId = streamInfo.session;

        const id = window.setInterval(() => {
            const video = videoRef.current;
            if (!video || !video.paused) return;
            plexApi.pingTranscode(sessionId).catch(() => {});
        }, 30_000);

        return () => clearInterval(id);
    }, [streamInfo]);

    // Send stop signal on unmount (SPA navigation) using sendBeacon for reliability (skip for guests)
    useEffect(() => {
        return () => {
            if (!isGuest && savedPositionRef.current > 0) {
                plexApi.sendStopBeacon(
                    item.ratingKey,
                    item.key,
                    Math.floor(savedPositionRef.current * 1000),
                    Math.floor(durationRef.current * 1000),
                );
            }
        };
    }, [item.ratingKey, item.key, isGuest]);

    // Pause the watch party when this user leaves the player (VideoPlayer stays
    // mounted across episode changes, so this is a real exit). Only when the
    // room is still on this media, so a stale position can't land on new media.
    useEffect(() => {
        return () => {
            const wp = watchPartyRef.current;
            if (bufferingTimerRef.current) {
                clearTimeout(bufferingTimerRef.current);
                bufferingTimerRef.current = null;
            }
            if (
                isInPartyRef.current && wp && savedPositionRef.current > 0
                && wp.playbackRef.current?.media_id === currentRatingKeyRef.current
                && wp.playbackRef.current?.status === "watching"
            ) {
                wp.sendPause(Math.floor(savedPositionRef.current * 1000));
            }
            // Nobody is left here to recover: don't keep the room waiting
            if (localBufferingRef.current) {
                localBufferingRef.current = false;
                if (isInPartyRef.current) wp?.sendBufferingEnd();
            }
            if (wp) wp.playerStatusRef.current = null;
        };
    }, []);

    // Send stop signal on browser close/refresh (skip for guests)
    useEffect(() => {
        if (isGuest) return;
        const handleBeforeUnload = () => {
            if (savedPositionRef.current > 0) {
                plexApi.sendStopBeacon(
                    item.ratingKey,
                    item.key,
                    Math.floor(savedPositionRef.current * 1000),
                    Math.floor(durationRef.current * 1000),
                );
            }
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [item.ratingKey, item.key, isGuest]);

    // Auto-hide controls:
    // - Show on any mouse movement, start 3s hide timer
    // Controls auto-hide logic:
    // - 3s idle timer after mouse movement over the video area
    // - Hide instantly when mouse leaves the player container (works in fullscreen)
    // - Hide instantly when window loses focus (alt-tab)
    // - Suppress hiding while hovering over top/bottom overlays or dragging
    // - When paused, always show controls
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const hideNow = () => {
            if (hideTimerRef.current) {
                clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
            }
            isOverControlsRef.current = false;
            if (isPlaying && !isDraggingRef.current) {
                setShowControls(false);
            }
        };

        const startHideTimer = () => {
            if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
            hideTimerRef.current = window.setTimeout(() => {
                hideTimerRef.current = null;
                if (isPlaying && !isDraggingRef.current && !isOverControlsRef.current) {
                    setShowControls(false);
                }
            }, 3000);
        };

        const handleMouseMove = () => {
            setShowControls(true);
            if (!isOverControlsRef.current) {
                startHideTimer();
            } else {
                // Over controls — keep visible, cancel any pending hide
                if (hideTimerRef.current) {
                    clearTimeout(hideTimerRef.current);
                    hideTimerRef.current = null;
                }
            }
        };

        // Mouse left the player container — hide instantly.
        // This works in both windowed and fullscreen mode, unlike
        // document.mouseleave which doesn't fire in fullscreen.
        const handleMouseLeave = () => hideNow();

        // Window lost focus (alt-tab, etc.)
        const handleBlur = () => hideNow();

        // When playback starts, begin auto-hide countdown immediately
        // When paused, always show controls
        if (isPlaying) {
            startHideTimer();
        } else {
            if (hideTimerRef.current) {
                clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
            }
            setShowControls(true);
        }

        container.addEventListener("mousemove", handleMouseMove);
        container.addEventListener("mouseleave", handleMouseLeave);
        window.addEventListener("blur", handleBlur);
        return () => {
            container.removeEventListener("mousemove", handleMouseMove);
            container.removeEventListener("mouseleave", handleMouseLeave);
            window.removeEventListener("blur", handleBlur);
            if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        };
    }, [isPlaying]);

    const handleDragChange = useCallback((dragging: boolean) => {
        isDraggingRef.current = dragging;
        if (dragging) {
            // Keep controls visible and cancel any pending hide
            setShowControls(true);
            if (hideTimerRef.current) {
                clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
            }
        } else {
            // Drag ended — restart hide timer
            hideTimerRef.current = window.setTimeout(() => {
                hideTimerRef.current = null;
                if (isPlaying) setShowControls(false);
            }, 3000);
        }
    }, [isPlaying]);

    // Compute expected remote position accounting for elapsed time
    const rTarget = useCallback(() => {
        const r = remoteRef.current;
        return r.playing ? r.t + (performance.now() - r.m) / 1000 : r.t;
    }, []);

    // Try to play; if the browser blocks autoplay, tell the room we're not ready
    // (it waits for everyone) and show a "click to join" prompt.
    const partyPlay = useCallback((video: HTMLVideoElement) => {
        video.play().catch((err: unknown) => {
            if (!(err instanceof DOMException) || err.name !== "NotAllowedError") return;
            if (!autoplayBlockedRef.current) {
                autoplayBlockedRef.current = true;
                setAutoplayBlocked(true);
            }
            if (!localBufferingRef.current) {
                localBufferingRef.current = true;
                watchPartyRef.current?.sendBuffering();
            }
        });
    }, []);

    // Apply sync: proportional rate correction or hard seek
    const applySync = useCallback(() => {
        const video = videoRef.current;
        if (!video) return;

        // If anyone else is buffering, keep video paused and don't sync.
        // (Our own buffering already stalls the video by itself.)
        const othersBuffering = bufferingIdsRef.current.some(id => id !== selfUserIdRef.current);
        if (othersBuffering) {
            if (!video.paused) video.pause();
            setSyncStatus("syncing");
            return;
        }

        const target = rTarget();
        const diff = target - video.currentTime;

        // At the end of the media, wait for the room to move on. Calling play()
        // on an ended video would restart it from 0:00, so an ended one follows
        // only when the room is far enough back for the seek below.
        if ((video.duration && target >= video.duration - 0.25) || (video.ended && diff >= -0.5)) {
            return;
        }

        video.preservesPitch = true;

        // Firefox audio bug workaround: only apply a new playbackRate every
        // 2000ms. No-op assignments (rate unchanged) are always allowed and
        // don't consume the throttle window.
        const setPlaybackRate = (rate: number) => {
            if (IS_FIREFOX && video.playbackRate !== rate) {
                const now = performance.now();
                if (now - lastRateChangeRef.current < RATE_CHANGE_INTERVAL_MS) return;
                lastRateChangeRef.current = now;
            }
            video.playbackRate = rate;
        };

        if (Math.abs(diff) > 0.5) {
            // Hard seek for large drift
            if (video.readyState >= 1) {
                syncSeekRef.current = true;
                video.currentTime = target;
                setCurrentTime(target);
            }
            setPlaybackRate(1);
        } else if (remoteRef.current.playing) {
            // Gentle proportional rate correction for small drift.
            // Clamped to ±5% to avoid A/V desync on HLS streams.
            // Dead zone: don't adjust for drifts under 50ms.
            if (Math.abs(diff) < 0.05) {
                setPlaybackRate(1);
            } else {
                setPlaybackRate(Math.max(0.95, Math.min(1.05, 1 + diff * 0.1)));
            }
        }

        // Match play/pause state. Never start before the stream has loaded:
        // the server only plays once everyone reported ready.
        if (remoteRef.current.playing !== !video.paused) {
            if (remoteRef.current.playing) {
                if (partyLoadedRef.current && !autoplayBlockedRef.current) partyPlay(video);
            } else {
                video.pause();
            }
        }

        setSyncStatus(Math.abs(diff) <= 0.2 ? "in_sync" : "syncing");
        setDisplayRate(video.playbackRate);
    }, [rTarget, partyPlay]);

    // Watch party: subscribe to player events from the provider. Reads the
    // context through watchPartyRef so this subscribes once per party session
    // instead of tearing down and re-seeding on every provider render.
    useEffect(() => {
        const wp = watchPartyRef.current;
        if (!wp || !isInParty) return;

        const setRemote = (positionMs: number, playing: boolean, at = performance.now()) => {
            remoteRef.current = {t: positionMs / 1000, playing, m: at};
        };

        // Seed from the latest authoritative state so applySync has a valid
        // target before the next heartbeat arrives.
        const seed = wp.playbackRef.current;
        if (seed && seed.media_id === currentRatingKeyRef.current) {
            setRemote(seed.position_ms, seed.status === "watching", seed.receivedAt);
        }

        // Loaded before there was a party: no first canplay will come to say so.
        const loaded = videoRef.current;
        if (loaded && loaded.readyState >= 3 && !isTransitioningRef.current && !partyLoadedRef.current) {
            partyLoadedRef.current = true;
            wp.sendReady(currentRatingKeyRef.current);
        }

        const goToMedia = (mediaId: string, mediaVersion?: number | null) => {
            openTitle(mediaId, {version: mediaVersion ? String(mediaVersion) : null});
        };

        // True while this user asked the room to switch to the current item
        // and the server hasn't confirmed yet; older room state must not
        // drag us back to the previous media.
        const awaitingOwnMediaChange = () => {
            const pending = watchPartyRef.current?.pendingMediaRef.current;
            return !!pending && pending.mediaId === currentRatingKeyRef.current
                && pending.version === currentVersionRef.current && Date.now() - pending.at < 5000;
        };

        // Playback messages (play/pause/seek) describe the room's media; ignore
        // them if the room is on something else (we're about to navigate).
        const isThisMedia = (m: { media_id?: string; media_version?: number | null } | null | undefined) =>
            m?.media_id === currentRatingKeyRef.current && (m.media_version ?? null) === currentVersionRef.current;
        const roomOnThisMedia = () => isThisMedia(watchPartyRef.current?.playbackRef.current);

        const handlePartyEvent = (msg: WsMessage) => {
            const video = videoRef.current;
            if (!video) return;

            switch (msg.type) {
                case "heartbeat":
                case "room_state":
                    bufferingIdsRef.current = msg.buffering_user_ids;
                    if (!msg.media_id) {
                        // A room with no title yet has no position to follow. Its first
                        // message says this user may offer one: the title playing here.
                        remoteRef.current.m = performance.now();
                        if (msg.type === "room_state") offerTitleRef.current();
                        break;
                    }
                    if (!isThisMedia(msg)) {
                        if (!awaitingOwnMediaChange()) goToMedia(msg.media_id, msg.media_version);
                        break;
                    }
                    setRemote(msg.position_ms, !msg.is_paused);
                    applySync();
                    break;
                case "play":
                case "pause":
                case "seek":
                    if (awaitingOwnMediaChange() || !roomOnThisMedia()) break;
                    setRemote(
                        msg.position_ms,
                        msg.type === "play" ? true : msg.type === "pause" ? false : remoteRef.current.playing,
                    );
                    applySync();
                    break;
                case "media_change":
                    bufferingIdsRef.current = [];
                    if (isThisMedia(msg)) {
                        // Our own media change echoed back: hold at the start offset until the room starts.
                        setRemote(msg.position_ms ?? 0, false);
                        applySync();
                        // If we finished loading before the server switched media, our
                        // first "ready" was ignored; send it again now.
                        if (partyLoadedRef.current) watchPartyRef.current?.sendReady(msg.media_id);
                    }
                    break;
                case "buffering_state":
                    bufferingIdsRef.current = msg.user_ids;
                    applySync();
                    break;
            }
        };

        wp.onPlayerEvent.current = handlePartyEvent;
        // Report this player's state in keepalive pings so the server can
        // recover a lost ready/buffering/buffering_end message.
        wp.playerStatusRef.current = () => ({
            media_id: currentRatingKeyRef.current,
            buffering: localBufferingRef.current,
            loaded: partyLoadedRef.current,
        });
        return () => {
            if (wp.onPlayerEvent.current === handlePartyEvent) wp.onPlayerEvent.current = null;
        };
    }, [isInParty, applySync, openTitle]);

    // Watch party: when this user starts different media, switch the room to
    // it, starting at this user's resume point. Members who arrived here
    // because the room switched (room already on this media) send nothing.
    useEffect(() => {
        const wp = watchPartyRef.current;
        if (!isInPartyRef.current || !wp) return;
        const roomMedia = wp.playbackRef.current?.media_id ?? wp.activeRoom?.media_id;
        const roomVersion = (wp.playbackRef.current ?? wp.activeRoom)?.media_version ?? null;
        // A link that names no version means whichever the room plays; the next
        // heartbeat brings this player to it.
        if (roomMedia === item.ratingKey && (roomVersion === version || !versionParam)) return;
        const start = savedPositionRef.current > 0 ? savedPositionRef.current : localStartPosition();
        wp.sendMediaChange(item.ratingKey, version, item.title, item.duration, Math.floor(start * 1000));
    }, [item.ratingKey, version]); // eslint-disable-line react-hooks/exhaustive-deps

    // Nothing reaches a room before its connection is up and synced, so the
    // switch above is lost when the player opens first (a party started from a
    // title's page). A room whose first state has no title yet gets this one
    // (see room_state above); the server ignores a switch to what it already plays.
    offerTitleRef.current = () => {
        const start = savedPositionRef.current > 0 ? savedPositionRef.current : localStartPosition();
        watchPartyRef.current?.sendMediaChange(item.ratingKey, version, item.title, item.duration, Math.floor(start * 1000));
    };

    // Watch party: detect connection loss (heartbeats arrive at least every 2s)
    useEffect(() => {
        if (!isInParty) return;
        const interval = window.setInterval(() => {
            if (performance.now() - remoteRef.current.m > 4500) {
                setSyncStatus("disconnected");
            }
        }, 1000);
        return () => {
            clearInterval(interval);
            const video = videoRef.current;
            if (video) video.playbackRate = 1.0;
        };
    }, [isInParty]);

    // The user interacted, so playback is allowed now: stop holding the room.
    const clearAutoplayBlock = useCallback(() => {
        if (!autoplayBlockedRef.current) return;
        autoplayBlockedRef.current = false;
        setAutoplayBlocked(false);
        if (localBufferingRef.current) {
            localBufferingRef.current = false;
            watchPartyRef.current?.sendBufferingEnd();
        }
    }, []);

    const handleJoinPlayback = useCallback(() => {
        const video = videoRef.current;
        if (!video) return;
        audioContextRef.current?.resume().catch(() => {});
        video.play().then(clearAutoplayBlock).catch(() => {});
    }, [clearAutoplayBlock]);

    const togglePlay = useCallback(() => {
        const video = videoRef.current;
        if (!video) return;

        // Between streams the element can't play or pause yet: remember it for the new one
        if (isTransitioningRef.current && !isInParty) {
            keepPausedRef.current = isPlaying;
            setIsPlaying(!isPlaying);
            return;
        }

        if (video.paused) {
            if (isInParty && watchParty) {
                video.play().then(clearAutoplayBlock).catch(() => {});
                watchParty.sendPlay(Math.floor(video.currentTime * 1000));
            } else {
                video.play().catch(() => {});
            }
        } else {
            video.pause();
            if (isInParty && watchParty) {
                watchParty.sendPause(Math.floor(video.currentTime * 1000));
            }
        }
    }, [isInParty, watchParty, clearAutoplayBlock, isPlaying]);

    const handleSeek = useCallback((time: number) => {
        const video = videoRef.current;
        if (!video) return;

        setCurrentTime(time);
        if (time < 1 && streamStartRef.current >= 1 && hlsRef.current && !isInParty) {
            streamStartRef.current = 0;
            fromZeroRef.current = true;
            setStreamReloadKey(k => k + 1);
        } else {
            video.currentTime = time;
        }
        savedPositionRef.current = time;
        reportTimeline(video.paused ? "paused" : "playing");

        if (isInParty && watchParty) {
            watchParty.sendSeek(Math.floor(time * 1000));
        }
    }, [reportTimeline, isInParty, watchParty]);
    handleSeekRef.current = handleSeek;

    const handleVolumeChange = useCallback((vol: number) => {
        const gain = gainNodeRef.current;
        const video = videoRef.current;
        if (gain) {
            gain.gain.value = vol;
        } else if (video) {
            // Fallback if AudioContext not yet ready
            video.volume = Math.min(1, vol);
        }
        if (video) video.muted = vol === 0;
        setVolume(vol);
        setIsMuted(vol === 0);
        localStorage.setItem("playarr-volume", String(vol));
        localStorage.setItem("playarr-muted", String(vol === 0));
    }, []);

    const handleMuteToggle = useCallback(() => {
        const video = videoRef.current;
        if (video) {
            video.muted = !video.muted;
            setIsMuted(video.muted);
            localStorage.setItem("playarr-muted", String(video.muted));
        }
    }, []);

    const toggleFullscreen = useCallback(() => {
        if (document.fullscreenElement) {
            document.exitFullscreen();
        } else {
            document.documentElement.requestFullscreen();
        }
    }, []);

    useEffect(() => {
        const handleFsChange = () => setIsFullscreen(!!document.fullscreenElement);
        document.addEventListener("fullscreenchange", handleFsChange);
        return () => document.removeEventListener("fullscreenchange", handleFsChange);
    }, []);

    // Exit fullscreen when navigating away from the player
    useEffect(() => {
        return () => {
            if (document.fullscreenElement) {
                document.exitFullscreen();
            }
        };
    }, []);

    // Speed: on the element, and as its default so loading a new stream keeps it.
    // In a party, applySync owns the rate.
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        const rate = isInParty ? 1 : speed;
        video.defaultPlaybackRate = rate;
        if (!isInParty) video.playbackRate = rate;
    }, [speed, isInParty]);

    const changeSpeed = useCallback((next: number) => {
        speedRef.current = next;
        setSpeed(next);
        toast(next === 1 ? "Normal speed" : `${next}× speed`, {id: "speed", duration: 1500});
    }, []);

    const togglePip = useCallback(() => {
        const video = videoRef.current;
        if (!video) return;
        if (document.pictureInPictureElement) {
            document.exitPictureInPicture().catch(() => {});
        } else {
            video.requestPictureInPicture().catch(() => toast.error("This video can't open in picture in picture yet"));
        }
    }, []);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        const enter = () => setIsPip(true);
        const leave = () => setIsPip(false);
        video.addEventListener("enterpictureinpicture", enter);
        video.addEventListener("leavepictureinpicture", leave);
        return () => {
            video.removeEventListener("enterpictureinpicture", enter);
            video.removeEventListener("leavepictureinpicture", leave);
            // Leaving the player closes its little window too
            if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
        };
    }, []);

    // Media Session API — enables hardware media keys and OS transport controls.
    // Uses refs for all callbacks so this effect only re-runs when the media item
    // changes, preventing constant handler teardown/re-registration that stops
    // Windows SMTC from ever showing the overlay.
    useEffect(() => {
        if (!("mediaSession" in navigator)) return;

        const artworkUrl = item.thumb ? `${window.location.origin}/api/media/${item.ratingKey}/thumb` : undefined;

        navigator.mediaSession.metadata = new MediaMetadata({
            title: item.type === "episode"
                ? `S${item.parentIndex?.toString().padStart(2, "0")}E${item.index?.toString().padStart(2, "0")} — ${item.title}`
                : item.title,
            artist: item.type === "episode" ? (item.grandparentTitle ?? "") : (item.year?.toString() ?? ""),
            album: item.type === "episode" ? (item.parentTitle ?? "") : undefined,
            artwork: artworkUrl ? [{src: artworkUrl, sizes: "300x450", type: "image/jpeg"}] : [],
        });

        navigator.mediaSession.setActionHandler("play", () => {
            videoRef.current?.play();
            if (isInPartyRef.current && watchPartyRef.current) {
                watchPartyRef.current.sendPlay(Math.floor((videoRef.current?.currentTime ?? 0) * 1000));
            }
        });
        navigator.mediaSession.setActionHandler("pause", () => {
            videoRef.current?.pause();
            if (isInPartyRef.current && watchPartyRef.current) {
                watchPartyRef.current.sendPause(Math.floor((videoRef.current?.currentTime ?? 0) * 1000));
            }
        });
        navigator.mediaSession.setActionHandler("seekbackward", (details) => {
            const offset = details.seekOffset ?? 10;
            const video = videoRef.current;
            if (video) handleSeekRef.current(Math.max(0, video.currentTime - offset));
        });
        navigator.mediaSession.setActionHandler("seekforward", (details) => {
            const offset = details.seekOffset ?? 10;
            const video = videoRef.current;
            if (video) handleSeekRef.current(Math.min(video.duration, video.currentTime + offset));
        });
        navigator.mediaSession.setActionHandler("seekto", (details) => {
            if (details.seekTime != null) handleSeekRef.current(details.seekTime);
        });
        // Only offer next and previous when there is one, so the OS shows no dead buttons
        navigator.mediaSession.setActionHandler("previoustrack", hasPrevious ? () => onPreviousRef.current?.() : null);
        navigator.mediaSession.setActionHandler("nexttrack", hasNext ? () => onNextRef.current?.() : null);
        // Chrome's media hub offers a picture-in-picture button with this
        try {
            navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction,
                canPip ? () => void videoRef.current?.requestPictureInPicture().catch(() => {}) : null);
        } catch {
            // not supported by this browser
        }

        // Keep the OS progress bar in step: every 5s, and right after a seek or speed change
        const updatePosition = () => {
            const video = videoRef.current;
            if (!video || !video.duration || !Number.isFinite(video.duration)) return;
            try {
                navigator.mediaSession.setPositionState({
                    duration: video.duration,
                    playbackRate: video.playbackRate || 1,
                    position: Math.min(video.currentTime, video.duration),
                });
            } catch {
                // a position the browser won't take; the next update fixes it
            }
        };
        const positionInterval = window.setInterval(updatePosition, 5000);
        const video = videoRef.current;
        video?.addEventListener("seeked", updatePosition);
        video?.addEventListener("ratechange", updatePosition);
        video?.addEventListener("durationchange", updatePosition);

        return () => {
            clearInterval(positionInterval);
            video?.removeEventListener("seeked", updatePosition);
            video?.removeEventListener("ratechange", updatePosition);
            video?.removeEventListener("durationchange", updatePosition);
            const actions: MediaSessionAction[] = ["play", "pause", "seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"];
            for (const action of actions) {
                navigator.mediaSession.setActionHandler(action, null);
            }
            try {
                navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction, null);
            } catch {
                // not supported by this browser
            }
        };
    }, [item.ratingKey, hasNext, hasPrevious]); // eslint-disable-line react-hooks/exhaustive-deps

    // Update Media Session playback state on play/pause
    useEffect(() => {
        if ("mediaSession" in navigator) {
            navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
        }
    }, [isPlaying]);

    // Out of the full player: it goes on in the mini player, unless it is over
    const leave = useCallback(() => {
        if (videoRef.current?.ended && !isInPartyRef.current) closePlayer();
        else minimizePlayer();
    }, [closePlayer, minimizePlayer]);

    // Keyboard shortcuts
    const queuePanelOpen = showQueue && (isInParty || isQueueActive || !!episodes?.length);
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Keys someone else handled, and the browser's own shortcuts
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
            if (isMini) return;
            const video = videoRef.current;
            if (!video) return;

            switch (e.key) {
                case " ":
                case "k":
                    e.preventDefault();
                    togglePlay();
                    break;
                case "f":
                    e.preventDefault();
                    toggleFullscreen();
                    break;
                case "m":
                    e.preventDefault();
                    handleMuteToggle();
                    break;
                case "p":
                    if (canPip) {
                        e.preventDefault();
                        togglePip();
                    }
                    break;
                case ">":
                case "<": {
                    if (isInParty) break;
                    e.preventDefault();
                    // Through the ref: keys pressed quickly come before the next render
                    const i = SPEEDS.indexOf(speedRef.current);
                    const next = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? SPEEDS.indexOf(1) : i) + (e.key === ">" ? 1 : -1)))];
                    if (next !== speedRef.current) changeSpeed(next);
                    break;
                }
                case "z": {
                    // Fit → Crop black bars → Fill screen
                    e.preventDefault();
                    const order: FrameMode[] = ["fit", "crop", "fill"];
                    const next = order[(order.indexOf(frameMode) + 1) % order.length];
                    setFrameMode(next);
                    toast(FRAME_MODES.find(m => m.key === next)?.label ?? next, {id: "frame-mode", duration: 1500});
                    break;
                }
                case "ArrowLeft":
                    e.preventDefault();
                    handleSeek(Math.max(0, video.currentTime - 10));
                    break;
                case "ArrowRight":
                    e.preventDefault();
                    handleSeek(Math.min(video.duration, video.currentTime + 10));
                    break;
                case "ArrowUp":
                    e.preventDefault();
                    handleVolumeChange(Math.min(6, volume + (volume >= 1 ? 0.5 : 0.1)));
                    break;
                case "ArrowDown":
                    e.preventDefault();
                    handleVolumeChange(Math.max(0, volume - (volume > 1 ? 0.5 : 0.1)));
                    break;
                case "N":
                    if (e.shiftKey && onNext) {
                        e.preventDefault();
                        onNext();
                    }
                    break;
                case "P":
                    if (e.shiftKey && onPrevious) {
                        e.preventDefault();
                        onPrevious();
                    }
                    break;
                case "Escape":
                    if (queuePanelOpen) {
                        setShowQueue(false);
                    } else if (creditsActive) {
                        setCreditsActive(false);
                        creditsDismissedRef.current = true;
                    } else if (isFullscreen) {
                        document.exitFullscreen();
                    } else {
                        leave();
                    }
                    break;
            }
        };

        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [volume, isPlaying, isFullscreen, isMini, handleSeek, togglePlay, toggleFullscreen, handleMuteToggle, handleVolumeChange, frameMode, setFrameMode, canPip, togglePip, isInParty, changeSpeed, queuePanelOpen, creditsActive, onNext, onPrevious, leave]);

    // TheIntroDB fills in intro/recap/credits that Plex markers and chapters don't cover
    const {data: introDb} = useIntroDb(item.ratingKey, item.type === "episode");
    const skipSegments = useMemo(() => getSkipSegments(item, introDb), [item, introDb]);
    const creditsStart = useMemo(() => getCreditsStart(item, introDb), [item, introDb]);
    // Intro, recap and credits positions, shown as dots on the seek bar
    const timelineMarkers = useMemo<TimelineMarker[]>(() => {
        const markers: TimelineMarker[] = skipSegments.map(s => ({kind: s.kind, start: s.start, end: s.end}));
        if (creditsStart !== null) markers.push({kind: "credits", start: creditsStart});
        return markers;
    }, [skipSegments, creditsStart]);

    // Where the video sits: the whole player, the credits screen's small box, or the
    // corner of the page. A mini player has no credits screen: it plays to the end.
    const creditsShown = creditsActive && !isMini;
    const placement: Placement = isMini ? "mini" : creditsShown ? "credits" : "full";
    /** The player's own controls and overlays belong to the full-size video only. */
    const chrome = placement === "full";

    useEffect(() => {
        if (!isMini) return;
        setShowQueue(false);
        // The controls go without a mouse leaving them, or letting go of the seek bar
        isOverControlsRef.current = false;
        isDraggingRef.current = false;
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        // Nothing left to keep playing in the corner
        if (videoRef.current?.ended && !isInPartyRef.current) closePlayer();
    }, [isMini, closePlayer]);

    // Asked to play this title from the beginning while it already plays
    const restartsRef = useRef(restarts);
    useEffect(() => {
        if (restartsRef.current === restarts) return;
        restartsRef.current = restarts;
        handleSeekRef.current(0);
        if (!isInPartyRef.current) videoRef.current?.play().catch(() => {});
    }, [restarts]);

    // Something else on the page wants to be heard, like a trailer
    useEffect(() => {
        const onPlayElsewhere = (e: Event) => {
            const video = videoRef.current;
            if (e.target instanceof HTMLVideoElement && e.target !== video && !isInPartyRef.current) video?.pause();
        };
        document.addEventListener("play", onPlayElsewhere, true);
        return () => document.removeEventListener("play", onPlayElsewhere, true);
    }, []);

    // Intros, recaps and credits often have their own framing: don't measure bars there.
    letterboxSkipRef.current = t => skipSegments.some(s => t >= s.start && t < s.end) || (creditsStart !== null && t >= creditsStart);
    useLetterboxDetection(videoRef, frameMode === "crop" && placement === "full", letterboxKey, letterboxSkipRef);

    // The shapes of the frame and the screen, for the zoom
    useEffect(() => {
        const video = videoRef.current;
        const box = containerRef.current;
        if (!video || !box) return;
        const measure = () => setFrameAspects(old => {
            const next = {
                video: video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : old.video,
                box: box.clientWidth && box.clientHeight ? box.clientWidth / box.clientHeight : old.box,
            };
            return Math.abs(next.video - old.video) < 0.001 && Math.abs(next.box - old.box) < 0.001 ? old : next;
        });
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(box);
        video.addEventListener("loadedmetadata", measure);
        video.addEventListener("resize", measure);
        return () => {
            observer.disconnect();
            video.removeEventListener("loadedmetadata", measure);
            video.removeEventListener("resize", measure);
        };
    }, []);

    const frameStyle = useMemo<React.CSSProperties | undefined>(() => {
        if (placement !== "full") return undefined;
        if (frameMode === "fill") return {objectFit: "cover"};
        const picture = frameMode === "scope" ? 2.39 : frameMode === "crop" && detection.state === "bars" ? detection.ratio : null;
        if (!picture) return undefined;
        const scale = cropScale(frameAspects.video, picture, frameAspects.box);
        return scale > 1.001 ? {transform: `scale(${scale.toFixed(4)})`} : undefined;
    }, [placement, frameMode, detection, frameAspects]);

    const handleTimeUpdate = () => {
        const video = videoRef.current;
        // The last stream may still report while the next one loads, and an element
        // that is being reset reports 0
        if (!video || isTransitioningRef.current || video.readyState === 0) return;
        setCurrentTime(video.currentTime);
        savedPositionRef.current = video.currentTime;

        // Mark as watched at 90% through (once, skip for guests)
        if (!isGuest && !scrobbledRef.current && video.duration && video.currentTime / video.duration > 0.9) {
            scrobbledRef.current = true;
            plexApi.scrobble(item.ratingKey).catch(() => {});
        }

        // Credits overlay: activate once the end credits start. Party members
        // see it too, but only the host's card counts down (see CreditsOverlay).
        if (!creditsActive && !creditsDismissedRef.current && nextEpisode && creditsStart !== null
            && video.currentTime >= creditsStart) {
            setCreditsActive(true);
            setShowQueue(false);
        }

        // Credits overlay: deactivate if user seeks back before credits start
        if (creditsActive && creditsStart !== null && video.currentTime < creditsStart) {
            setCreditsActive(false);
        }
    };

    return (
        <div
            ref={containerRef}
            className={playerLayer(isMini)}
            style={{cursor: (showControls || !chrome) ? undefined : "none"}}
        >
            <PlayerStage placement={placement}>
            <video
                ref={videoRef}
                className={`h-full w-full transition-transform duration-300 ease-out motion-reduce:transition-none ${placement === "credits" ? "cursor-pointer" : ""}`}
                style={frameStyle}
                onTimeUpdate={handleTimeUpdate}
                onDurationChange={() => {
                    const d = videoRef.current?.duration || 0;
                    setDuration(d);
                    durationRef.current = d;
                }}
                onProgress={() => {
                    const video = videoRef.current;
                    if (!video || !video.buffered.length) return;
                    // Find the buffer range containing the current playback position
                    for (let i = 0; i < video.buffered.length; i++) {
                        if (video.buffered.start(i) <= video.currentTime && video.currentTime <= video.buffered.end(i)) {
                            setBufferedTime(video.buffered.end(i));
                            return;
                        }
                    }
                    // Fallback: use the end of the last buffered range
                    setBufferedTime(video.buffered.end(video.buffered.length - 1));
                }}
                onPlay={() => {
                    setIsPlaying(true);
                    reportTimeline("playing");
                }}
                onPause={() => {
                    // Stopped for a reload, not by anyone: it goes on when the new stream is ready
                    if (isTransitioningRef.current && !isInParty) return;
                    setIsPlaying(false);
                    reportTimeline("paused");
                }}
                onError={handleVideoError}
                onSeeking={() => setIsSeeking(true)}
                onSeeked={() => {
                    setIsSeeking(false);
                    syncSeekRef.current = false;
                }}
                onCanPlay={() => {
                    setIsSeeking(false);
                    syncSeekRef.current = false;
                    // Cancel pending buffering send
                    if (bufferingTimerRef.current) {
                        clearTimeout(bufferingTimerRef.current);
                        bufferingTimerRef.current = null;
                    }
                    const wp = watchPartyRef.current;
                    if (!isInPartyRef.current || !wp) return;

                    // First canplay of this stream: tell the room we're ready, then
                    // follow its current state (playing rooms start us right away).
                    if (!partyLoadedRef.current) {
                        partyLoadedRef.current = true;
                        wp.sendReady(currentRatingKeyRef.current);
                        applySync();
                    }
                    // Recovered from buffering: clear our entry. The server resumes the
                    // room only if it was playing; never send Play from here.
                    if (localBufferingRef.current && !autoplayBlockedRef.current) {
                        localBufferingRef.current = false;
                        wp.sendBufferingEnd();
                    }
                }}
                onWaiting={() => {
                    setIsSeeking(true);
                    // Report buffering after 1s of continuous waiting (avoids spam from
                    // short seeks). Skip while loading a stream and for seeks issued to
                    // follow the room.
                    if (
                        isInPartyRef.current && partyLoadedRef.current && !isTransitioningRef.current
                        && !localBufferingRef.current && !syncSeekRef.current && !bufferingTimerRef.current
                    ) {
                        bufferingTimerRef.current = window.setTimeout(() => {
                            bufferingTimerRef.current = null;
                            if (localBufferingRef.current) return;
                            localBufferingRef.current = true;
                            watchPartyRef.current?.sendBuffering();
                        }, 1000);
                    }
                }}
                onEnded={() => {
                    if (isTransitioningRef.current) return;
                    if (!isGuest) {
                        if (!scrobbledRef.current) {
                            scrobbledRef.current = true;
                            plexApi.scrobble(item.ratingKey).catch(() => {});
                        }
                        plexApi.updateTimeline({
                            ratingKey: item.ratingKey,
                            key: item.key,
                            state: "stopped",
                            time: Math.floor(duration * 1000),
                            duration: Math.floor(duration * 1000),
                        }).catch(() => {});
                    }
                    // In a watch party, only the host auto-advances;
                    // members navigate via the host's "navigate" broadcast
                    if (!isInParty || isHost) {
                        if (onNext) onNext();
                        else {
                            // The last item of a queue ended: drop the queue so it stops interrupting plays
                            if (isQueueActive) clearQueue();
                            if (isMini) closePlayer();
                        }
                    }
                }}
                onClick={() => {
                    if (placement === "credits") {
                        setCreditsActive(false);
                        creditsDismissedRef.current = true;
                        return;
                    }
                    // Delay single-click so double-click can cancel it
                    if (clickTimerRef.current) return;
                    clickTimerRef.current = window.setTimeout(() => {
                        clickTimerRef.current = null;
                        togglePlay();
                    }, 200);
                }}
                onDoubleClick={() => {
                    if (placement === "credits") return;
                    // Cancel pending single-click and toggle fullscreen instead
                    if (clickTimerRef.current) {
                        clearTimeout(clickTimerRef.current);
                        clickTimerRef.current = null;
                    }
                    toggleFullscreen();
                }}
            />

            {streamInfo?.subtitles === "text" && placement !== "credits" && placement !== "mini" && (
                <SubtitleOverlay videoRef={videoRef} cuesRef={cuesRef} offset={subtitleOffset} controlsVisible={showControls && chrome}/>
            )}

            {placement === "mini" && (
                <MiniPlayerControls {...nowPlaying(item)} isPlaying={isPlaying} busy={isSeeking} currentTime={currentTime} duration={duration}
                                    onTogglePlay={togglePlay} onPrevious={hasPrevious ? onPrevious : undefined} onNext={hasNext ? onNext : undefined}
                                    onExpand={expandPlayer} onClose={closePlayer}/>
            )}

            {placement === "credits" && (
                <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover/stage:opacity-100">
                    <Icon icon="mdi:arrow-expand-all" width="32" className="text-white"/>
                </div>
            )}
            </PlayerStage>

            {addingSubtitles && (
                <AddSubtitlesModal item={item} onClose={() => setAddingSubtitles(false)} onAdded={({partId: added, streamId}) => {
                    // Show them right away; the reload brings the new list of tracks
                    if (streamId && added === partId) handleSubtitleSelect(streamId);
                    else toast.info("The subtitles were added to another version of this title");
                }}/>
            )}

            {!isMini && <PlayerOverlay
                item={item}
                visible={showControls && chrome}
                onBack={leave}
                isInParty={isInParty}
                participantCount={watchParty?.activeRoom?.participants.length ?? 0}
                isSeeking={isSeeking}
                onMouseEnter={() => { isOverControlsRef.current = true; }}
                onMouseLeave={() => { isOverControlsRef.current = false; }}
            />}

            {isInParty && !isMini && (
                <BufferingCard
                    buffering={bufferingParticipants}
                    loading={watchParty?.activeRoom?.status === "loading"}
                />
            )}

            {isInParty && !isMini && autoplayBlocked && (
                <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
                    <button
                        type="button"
                        onClick={handleJoinPlayback}
                        className="pointer-events-auto flex items-center gap-2 rounded-xl bg-primary px-5 py-3 font-medium text-white shadow-xl transition-transform hover:scale-105"
                    >
                        <Icon icon="mdi:play-circle" width="24"/>
                        Click to join playback
                    </button>
                </div>
            )}

            <SkipButton
                visible={!isMini}
                segments={skipSegments}
                currentTime={currentTime}
                isPlaying={isPlaying}
                onSkip={handleSeek}
            />

            {!isMini && <PlayerControls
                isPlaying={isPlaying}
                currentTime={currentTime}
                bufferedTime={bufferedTime}
                duration={duration}
                volume={volume}
                isMuted={isMuted}
                isFullscreen={isFullscreen}
                visible={showControls && chrome}
                subtitleStreams={subtitleStreams}
                audioStreams={audioStreams}
                quality={quality}
                qualityGroups={availableQualityGroups}
                versions={item.Media}
                versionId={Number(findVersion(item, version)?.id)}
                onVersionChange={id => {
                    rememberPosition();
                    openTitle(item.ratingKey, {version: String(id)});
                }}
                bifData={bifData}
                onTogglePlay={togglePlay}
                onSeek={handleSeek}
                onVolumeChange={handleVolumeChange}
                onMuteToggle={handleMuteToggle}
                onToggleFullscreen={toggleFullscreen}
                onSubtitleSelect={handleSubtitleSelect}
                onAudioSelect={handleAudioSelect}
                subtitleDelivery={streamInfo?.subtitles ?? undefined}
                subtitleOffset={subtitleOffset}
                onAddSubtitles={can("subtitles.add") ? () => setAddingSubtitles(true) : undefined}
                onSubtitleOffset={seconds => {
                    if (!subtitleId) return;
                    saveOffset(subtitleId, seconds);
                    setSubtitleOffset(seconds);
                }}
                chapters={item.Chapter}
                markers={timelineMarkers}
                onQualityChange={(q) => {
                    rememberPosition();
                    setQuality(q);
                    localStorage.setItem("playarr-quality", q);
                }}
                isInParty={isInParty}
                participants={watchParty?.activeRoom?.participants}
                hostUserId={watchParty?.activeRoom?.host_user_id}
                bufferingUsers={isInParty ? bufferingUserSet : undefined}
                onToggleQueue={(episodes?.length || isInParty || isQueueActive) ? () => setShowQueue(q => !q) : undefined}
                isShuffled={isShuffled}
                onToggleShuffle={isQueueActive ? toggleShuffle : undefined}
                onNext={onNext}
                onPrevious={onPrevious}
                hasNext={hasNext}
                hasPrevious={hasPrevious}
                syncStatus={isInParty ? syncStatus : undefined}
                displayRate={isInParty ? displayRate : undefined}
                onDragChange={handleDragChange}
                speed={isInParty ? undefined : speed}
                onSpeedChange={isInParty ? undefined : changeSpeed}
                onTogglePip={canPip ? togglePip : undefined}
                isPip={isPip}
                onMinimize={minimizePlayer}

                onMouseEnter={() => { isOverControlsRef.current = true; }}
                onMouseLeave={() => { isOverControlsRef.current = false; }}
            />}

            {creditsShown && nextEpisode && (
                <CreditsOverlay
                    nextEpisode={nextEpisode}
                    artUrl={plexImage(item.art, 1920, 1080)}
                    onPlayNext={handleCreditsAdvance}
                    canAutoplay={!isInParty || isHost}
                    relatedId={item.grandparentRatingKey || item.ratingKey}
                />
            )}

            {isInParty && watchParty?.activeRoom && (
                <WatchQueuePanel
                    isOpen={showQueue && !(episodes && episodes.length > 0)}
                    onClose={() => setShowQueue(false)}
                    queue={watchParty.activeRoom.episode_queue}
                    isHost={isHost}
                    onRemoveItem={watchParty.removeFromQueue}
                    onPlayNext={watchParty.nextInQueue}
                />
            )}

            {(isQueueActive || (episodes && episodes.length > 0)) && (
                <EpisodeQueuePanel
                    isOpen={showQueue}
                    onClose={() => setShowQueue(false)}
                    episodes={episodes || []}
                    currentRatingKey={item.ratingKey}
                    onSelectEpisode={ratingKey => openTitle(ratingKey)}
                />
            )}


        </div>
    );
}
