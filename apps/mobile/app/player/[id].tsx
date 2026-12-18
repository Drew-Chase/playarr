// The player: full screen in landscape with Playarr's own controls. It plays
// the file as it is when the phone can, and Plex's transcode (HLS) when it
// can't or when you pick a lower quality. Choosing audio or subtitles saves
// the choice in Plex, as the web player does, and reloads where you are: the
// server then sends the stream that carries them. It resumes where you left
// off, tells Plex how far you got, offers Skip intro, and goes on through the
// play queue, or to the next episode.
import {useCallback, useEffect, useRef, useState} from "react";
import {ActivityIndicator, BackHandler, Pressable, Text, useWindowDimensions, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {useEvent} from "expo";
import {useVideoPlayer, VideoView, type SubtitleTrack, type VideoSource} from "expo-video";
import * as ScreenOrientation from "expo-screen-orientation";
import {StatusBar} from "expo-status-bar";
import {NavigationBar} from "expo-navigation-bar";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useKeepAwake} from "expo-keep-awake";
import * as SecureStore from "expo-secure-store";
import {LinearGradient} from "expo-linear-gradient";
import Animated, {FadeIn, FadeOut, ZoomIn} from "react-native-reanimated";
import {authHeaders, findVersion, plexApi, type PlexMediaItem, type StreamInfo, useAllEpisodes, useMetadata, versionId} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, toast} from "@playarr/ui-native";
import {useCan, useSession, useUser} from "../../src/session";
import {MarkerButtons, Timeline} from "../../src/player/Clocked";
import {type Fit, FITS, Panel, type PanelKind, QUALITIES, type Quality} from "../../src/player/Panel";
import {useQueue} from "../../src/player/queue";
import {loadPlaybackPrefs, usePlaybackPrefs} from "../../src/settings/personal/playbackPrefs";
import {SubtitlesSheet} from "../../src/item/dialogs";
import {type SyncState, usePartySync} from "../../src/player/usePartySync";

/** How often Plex hears where playback is, as the web player does. */
const REPORT_MS = 10_000;
/** How long the controls stay up while playing. */
const HIDE_MS = 4_000;
/** How far a double tap or the skip buttons jump. */
const JUMP_S = 10;
/** Where the picture fit is kept on this phone, as the web keeps it per browser. */
const FIT_KEY = "playarr.player.fit";

const SYNC: Record<SyncState, { text: string; color: string }> = {
    in_sync: {text: "In sync", color: colors.primary.DEFAULT},
    syncing: {text: "Syncing", color: colors.warning.DEFAULT},
    waiting: {text: "Waiting for others", color: colors.warning.DEFAULT},
    disconnected: {text: "Reconnecting", color: colors.danger.DEFAULT},
};

/** Who's watching along and whether this player is with them. */
function PartyPill({people, state, onPress}: { people: number; state: SyncState; onPress: () => void }) {
    const s = SYNC[state];
    return (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Watch party, ${people} watching, ${s.text}`}
                   className="flex-row items-center gap-1.5 rounded-full bg-black/50 px-3 py-1.5 mr-1">
            <Icon icon="mdi:account-group" size={16} color="white"/>
            <Text className="text-white text-xs font-semibold">{people}</Text>
            <View className="w-2 h-2 rounded-full" style={{backgroundColor: s.color}}/>
            <Text className="text-white/80 text-xs">{s.text}</Text>
        </Pressable>
    );
}

export default function Player() {
    const {id, start, v} = useLocalSearchParams<{ id: string; start?: string; v?: string }>();
    const router = useRouter();
    const {state} = useSession();
    const user = useUser();
    const server = state.status === "signed-in" ? state.server.url : "";
    const {data: item} = useMetadata(id);
    // The version playing, as the server and watch parties count it: null for the first
    const version = item ? versionId(item, v) : v ? Number(v) : null;
    const versions = item?.Media ?? [];
    const {data: episodes} = useAllEpisodes(item?.type === "episode" ? item.grandparentRatingKey ?? "" : "");
    const {width} = useWindowDimensions();
    // In landscape the camera cutout sits on a side, and the system's swipe
    // area along the bottom would take drags meant for the seek bar
    const insets = useSafeAreaInsets();
    const edge = {left: Math.max(insets.left, 24), right: Math.max(insets.right, 24)};
    const [info, setInfo] = useState<StreamInfo>();
    const [failed, setFailed] = useState<string>();
    const [quality, setQuality] = useState<Quality>("original");
    const [speed, setSpeed] = useState(1);
    const [shown, setShown] = useState(true);
    const [panel, setPanel] = useState<PanelKind | null>(null);
    const [scrubbing, setScrubbing] = useState(false);
    const [nudge, setNudge] = useState(0);
    const [fit, setFit] = useState<Fit>("contain");
    const [addingSubtitles, setAddingSubtitles] = useState(false);
    const can = useCan();
    const queue = useQueue();
    const playback = usePlaybackPrefs();
    const startedAt = useRef<number | null>(null);
    const infoRef = useRef<StreamInfo | undefined>(undefined);
    infoRef.current = info;
    useKeepAwake();

    const player = useVideoPlayer(null, p => {
        p.timeUpdateEventInterval = 0.5;
        p.staysActiveInBackground = false;
    });
    const {status, error} = useEvent(player, "statusChange", {status: player.status});
    const {isPlaying} = useEvent(player, "playingChange", {isPlaying: player.playing});
    // A stream Plex is still converting has no length yet (ExoPlayer says
    // -9.2e15 s), so Plex's own length stands in for it
    const itemLength = (item?.duration ?? 0) / 1000;
    const lengthNow = useCallback(() => (player.duration > 0 ? player.duration : itemLength), [player, itemLength]);
    const duration = lengthNow();
    // In a watch party the room decides when to play and where
    const sync = usePartySync({player, id, version, startMs: start != null ? Number(start) : undefined, item, selfId: user.id, length: lengthNow});
    const syncRef = useRef(sync);
    syncRef.current = sync;

    // Landscape while playing, back to the phone's own way on leaving
    useEffect(() => {
        void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        return () => void ScreenOrientation.unlockAsync();
    }, []);

    /** Start the stream at a quality, from a point in milliseconds. */
    const load = useCallback(async (q: Quality, fromMs: number) => {
        startedAt.current = fromMs;
        syncRef.current.onLoad();
        const original = q === "original";
        const stream = await plexApi.getStreamUrl(id, original ? undefined : q, original, false, {textSubtitles: true, version});
        setInfo(stream);
        const source: VideoSource = {
            // The master playlist, when there is one, names the text subtitles
            uri: `${server}${stream.master ?? stream.url}`,
            headers: authHeaders(),
            contentType: stream.type === "direct" ? "progressive" : "hls",
            metadata: {title: item?.title, artist: item?.grandparentTitle},
        };
        await player.replaceAsync(source);
        if (syncRef.current.mayAutoPlay()) player.play();
    }, [id, version, server, player, item?.title, item?.grandparentTitle]);

    const fail = (e: unknown) => setFailed(e instanceof Error ? e.message : String(e));

    /** Load again where we are, for a new quality or new tracks. */
    const reload = useCallback((q: Quality) => {
        // A resume point not reached yet still counts
        load(q, startedAt.current ?? Math.floor(player.currentTime * 1000)).catch(fail);
    }, [load, player]);

    // Start once the item is known (for its resume point)
    useEffect(() => {
        if (!item || !server) return;
        const from = syncRef.current.startMs(start != null ? Number(start) : (item.viewOffset ?? 0));
        // Start in the quality chosen in Settings › Playback; Original that can't play falls back to 1080p
        loadPlaybackPrefs().then(p => {
            setQuality(p.quality);
            return load(p.quality, from).catch(err => {
                if (p.quality !== "original") throw err;
                setQuality("1080p");
                return load("1080p", from);
            });
        }).catch(fail);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [item?.ratingKey, server]);

    // Text subtitles come as a track of the stream: show the one Plex chose
    const showSubtitles = useCallback((tracks: SubtitleTrack[]) => {
        const kind = infoRef.current?.subtitles;
        if (kind === "text" && tracks.length) player.subtitleTrack = tracks[0];
        else if (!kind && infoRef.current?.type !== "direct") player.subtitleTrack = null;
    }, [player]);
    useEffect(() => {
        const sub = player.addListener("availableSubtitleTracksChange", e => showSubtitles(e.availableSubtitleTracks));
        return () => sub.remove();
    }, [player, showSubtitles]);

    // Once the stream can play: the resume point, the speed and the subtitles
    useEffect(() => {
        if (status === "readyToPlay") {
            if (startedAt.current != null) {
                if (startedAt.current > 0) player.currentTime = startedAt.current / 1000;
                startedAt.current = null;
            }
            player.playbackRate = speed;
            showSubtitles(player.availableSubtitleTracks);
        }
        if (status === "error") {
            if (quality === "original") {
                // The phone can't play this file as it is: ask Plex to convert it
                setQuality("1080p");
                reload("1080p");
            } else {
                setFailed(error?.message ?? "This video can't be played.");
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status, error]);

    // Tell Plex how far along we are, and that we stopped when leaving
    const report = useCallback((stateName: "playing" | "paused" | "stopped") => {
        const length = lengthNow();
        if (!item || user.isGuest || !length) return;
        plexApi.updateTimeline({
            ratingKey: item.ratingKey, key: item.key, state: stateName,
            time: Math.floor(player.currentTime * 1000), duration: Math.floor(length * 1000),
        }).catch(() => undefined);
    }, [item, user.isGuest, player, lengthNow]);

    useEffect(() => {
        const timer = setInterval(() => report(player.playing ? "playing" : "paused"), REPORT_MS);
        const playing = player.addListener("playingChange", e => report(e.isPlaying ? "playing" : "paused"));
        return () => {
            clearInterval(timer);
            playing.remove();
        };
    }, [player, report]);

    // Keep a paused transcode alive, as the web player does
    useEffect(() => {
        if (!info?.session) return;
        const session = info.session;
        const timer = setInterval(() => !player.playing && void plexApi.pingTranscode(session).catch(() => undefined), 30_000);
        return () => clearInterval(timer);
    }, [info?.session, player]);

    // The player is released before this screen's cleanup runs, so the stop
    // report uses the last position and length it gave.
    const last = useRef({time: 0, duration: 0});
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => {
            last.current = {time: e.currentTime, duration: lengthNow() || last.current.duration};
        });
        return () => sub.remove();
    }, [player, lengthNow]);
    useEffect(() => {
        if (!item || user.isGuest) return;
        return () => {
            const {time, duration: length} = last.current;
            if (length) plexApi.sendStopBeacon(item.ratingKey, item.key, Math.floor(time * 1000), Math.floor(length * 1000));
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [item?.ratingKey, user.isGuest]);

    // What plays after this: the queue's next title, else the next episode
    const nextEpisode: PlexMediaItem | undefined = (() => {
        if (!item || item.type !== "episode" || !episodes) return undefined;
        const i = episodes.findIndex(e => e.ratingKey === item.ratingKey);
        return i >= 0 ? episodes[i + 1] : undefined;
    })();
    const next = queue.upNext ?? nextEpisode;
    const {sync: syncQueue} = queue;
    useEffect(() => syncQueue(id), [id, syncQueue]);
    useEffect(() => {
        SecureStore.getItemAsync(FIT_KEY).then(f => FITS.some(x => x.key === f) && setFit(f as Fit)).catch(() => undefined);
    }, []);
    const pickFit = (f: Fit) => {
        setFit(f);
        void SecureStore.setItemAsync(FIT_KEY, f).catch(() => undefined);
    };
    const playNext = useCallback(() => {
        if (next) router.replace({pathname: "/player/[id]", params: {id: next.ratingKey, start: "0"}});
    }, [next, router]);

    useEffect(() => {
        // Only a real ending: a stream that fails at once can also report its end
        const sub = player.addListener("playToEnd", () => {
            const length = lengthNow();
            if (!length || player.currentTime < length - 5) return;
            // In a watch party everyone moves on together, with Next episode
            if (syncRef.current.inParty) return;
            if (next) {
                if (playback.autoNext) playNext();
            } else router.back();
        });
        return () => sub.remove();
    }, [player, next, playNext, router, lengthNow, playback.autoNext]);

    // The controls hide a few seconds after the last touch, unless paused,
    // dragging or choosing something
    const keepShown = () => setNudge(n => n + 1);
    useEffect(() => {
        if (!shown || !isPlaying || panel || scrubbing) return;
        const timer = setTimeout(() => setShown(false), HIDE_MS);
        return () => clearTimeout(timer);
    }, [shown, isPlaying, panel, scrubbing, nudge]);

    // Back closes the panel before it leaves the player
    useEffect(() => {
        if (!panel) return;
        const sub = BackHandler.addEventListener("hardwareBackPress", () => {
            setPanel(null);
            return true;
        });
        return () => sub.remove();
    }, [panel]);

    const seekTo = useCallback((seconds: number) => {
        const to = Math.min(Math.max(0, seconds), Math.max(0, lengthNow() - 1));
        player.currentTime = to;
        syncRef.current.seeked(to);
    }, [player, lengthNow]);

    // A double tap on the left or right third jumps back or ahead; more taps
    // jump further. A single tap shows or hides the controls.
    const taps = useRef({at: 0, side: 0, before: true});
    const [jump, setJump] = useState<{ side: number; seconds: number; key: number } | null>(null);
    useEffect(() => {
        if (!jump) return;
        const timer = setTimeout(() => setJump(null), 700);
        return () => clearTimeout(timer);
    }, [jump]);
    const onTap = (x: number) => {
        const side = x < width / 3 ? -1 : x > (width * 2) / 3 ? 1 : 0;
        const at = Date.now();
        const t = taps.current;
        if (side !== 0 && t.side === side && at - t.at < 350) {
            seekTo(player.currentTime + side * JUMP_S);
            setShown(t.before);
            setJump(j => ({side, seconds: (j && j.side === side ? j.seconds : 0) + JUMP_S, key: at}));
            t.at = at;
            return;
        }
        taps.current = {at, side, before: shown};
        setShown(s => !s);
    };

    const partId = info?.part?.id;
    const pickAudio = (streamId: number) => {
        if (!partId) return;
        setPanel(null);
        plexApi.setPartStreams(partId, {audioStreamId: streamId}).then(() => reload(quality))
            .catch(() => toast.error("Couldn't change the audio"));
    };
    const pickSubtitle = (streamId: number | null) => {
        if (!partId) return;
        setPanel(null);
        // 0 turns subtitles off in Plex
        plexApi.setPartStreams(partId, {subtitleStreamId: streamId ?? 0}).then(() => reload(quality))
            .catch(() => toast.error("Couldn't change the subtitles"));
    };
    const pickQuality = (q: Quality) => {
        setPanel(null);
        setQuality(q);
        reload(q);
    };
    // Another version opens the player again where this one is
    const pickVersion = (mediaId: number) => {
        setPanel(null);
        if (!item) return;
        const next = versionId(item, String(mediaId));
        if (next === version) return;
        router.replace({
            pathname: "/player/[id]",
            params: {id, start: String(Math.floor(player.currentTime * 1000)), ...(next ? {v: String(next)} : {})},
        });
    };
    const pickSpeed = (s: number) => {
        if (sync.inParty) {
            toast("The speed follows the watch party");
            return;
        }
        setSpeed(s);
        player.playbackRate = s;
    };

    // The status can stay "loading" after playback has started again, while
    // isPlaying is false whenever ExoPlayer waits for data
    const loading = !failed && (!info || (status === "loading" && !isPlaying));
    const converting = info && info.type === "hls" ? QUALITIES.find(q => q.key === quality)?.title ?? "1080p" : null;

    return (
        <View className="flex-1 bg-black">
            <StatusBar hidden/>
            <NavigationBar hidden/>
            <VideoView player={player} style={{flex: 1}} nativeControls={false} contentFit={fit}
                       allowsPictureInPicture startsPictureInPictureAutomatically
                       fullscreenOptions={{enable: false}}/>

            {/* Taps on the video: show or hide, and double taps to jump */}
            <Pressable className="absolute inset-0" accessibilityLabel={shown ? "Hide controls" : "Show controls"}
                       onPress={e => onTap(e.nativeEvent.locationX)}/>

                            {jump ? (
                    <Animated.View key={jump.key} entering={ZoomIn.duration(150)} exiting={FadeOut.duration(200)} pointerEvents="none"
                              style={[{position: "absolute", top: 0, bottom: 0, alignItems: "center", justifyContent: "center", width: width / 3},
                                  jump.side < 0 ? {left: 0} : {right: 0}]}>
                        <View className="items-center gap-1 bg-black/50 rounded-full px-5 py-4">
                            <Icon icon={jump.side < 0 ? "mdi:rewind" : "mdi:fast-forward"} size={28} color="white"/>
                            <Text className="text-white text-sm font-semibold">{jump.side < 0 ? "−" : "+"}{jump.seconds} s</Text>
                        </View>
                    </Animated.View>
                ) : null}

                            {shown && !failed ? (
                    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(180)} pointerEvents="box-none"
                                   style={{position: "absolute", top: 0, left: 0, right: 0, bottom: 0}}>
                        <LinearGradient colors={["rgba(0,0,0,0.75)", "transparent"]} pointerEvents="none"
                                        style={{position: "absolute", top: 0, left: 0, right: 0, height: 120}}/>
                        <LinearGradient colors={["transparent", "rgba(0,0,0,0.8)"]} pointerEvents="none"
                                        style={{position: "absolute", bottom: 0, left: 0, right: 0, height: 140}}/>

                        {/* Top: back, what's playing, tracks and settings */}
                        <View className="absolute top-3 flex-row items-center gap-2" style={edge} pointerEvents="box-none">
                            <Button variant="light" pill icon="mdi:arrow-left" accessibilityLabel="Back" onPress={() => router.back()}/>
                            <View className="flex-1" pointerEvents="none">
                                {item?.type === "episode" ? <Text className="text-default-300 text-xs" numberOfLines={1}>{item.grandparentTitle} · S{item.parentIndex} E{item.index}</Text> : null}
                                <Text className="text-white text-base font-semibold" numberOfLines={1}>{item?.title}</Text>
                            </View>
                            {sync.inParty ? <PartyPill people={sync.people} state={sync.syncState} onPress={() => router.push("/party")}/> : null}
                            {converting ? <Text className="text-default-400 text-xs mr-1">Converting to {converting}</Text> : null}
                            {queue.queue.length ? <Button variant="light" pill icon="mdi:playlist-play" accessibilityLabel="Queue"
                                                          onPress={() => setPanel("queue")}/> : null}
                            <Button variant="light" pill icon="mdi:subtitles-outline" accessibilityLabel="Audio and subtitles"
                                    isDisabled={!info} onPress={() => setPanel("tracks")}/>
                            <Button variant="light" pill icon="mdi:cog-outline" accessibilityLabel="Quality and speed"
                                    isDisabled={!info} onPress={() => setPanel("settings")}/>
                        </View>

                        {/* Middle: jump back, play or pause, jump ahead */}
                        <View className="absolute inset-0 flex-row items-center justify-center gap-16" pointerEvents="box-none">
                            <Pressable accessibilityLabel={`Back ${JUMP_S} seconds`} hitSlop={16}
                                       onPress={() => {
                                           seekTo(player.currentTime - JUMP_S);
                                           keepShown();
                                       }}>
                                <Icon icon="mdi:rewind-10" size={40} color="white"/>
                            </Pressable>
                            <View className="w-20 h-20 items-center justify-center">
                                {loading ? <ActivityIndicator size="large" color={colors.primary.DEFAULT}/> : (
                                    <Pressable accessibilityLabel={isPlaying ? "Pause" : "Play"}
                                               className="w-20 h-20 rounded-full bg-white/15 items-center justify-center active:bg-white/25"
                                               onPress={() => {
                                                   if (sync.inParty) {
                                                       if (isPlaying) sync.pause();
                                                       else sync.play();
                                                   } else if (isPlaying) player.pause();
                                                   else player.play();
                                                   keepShown();
                                               }}>
                                        <Icon icon={isPlaying ? "mdi:pause" : "mdi:play"} size={44} color="white"/>
                                    </Pressable>
                                )}
                            </View>
                            <Pressable accessibilityLabel={`Ahead ${JUMP_S} seconds`} hitSlop={16}
                                       onPress={() => {
                                           seekTo(player.currentTime + JUMP_S);
                                           keepShown();
                                       }}>
                                <Icon icon="mdi:fast-forward-10" size={40} color="white"/>
                            </Pressable>
                        </View>

                        {/* Bottom: time, seek bar, time left, next episode */}
                        <View className="absolute flex-row items-center gap-4" style={{...edge, bottom: Math.max(insets.bottom, 0) + 20}} pointerEvents="box-none">
                            <Timeline player={player} duration={duration} markers={item?.Marker} onScrub={setScrubbing} onSeek={seekTo}/>
                            {next ? <Button variant="light" pill icon="mdi:skip-next" accessibilityLabel={queue.upNext ? "Next in queue" : "Next episode"} onPress={playNext}/> : null}
                        </View>
                    </Animated.View>
                ) : null}

            {loading && !shown ? (
                <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                </View>
            ) : null}

            <MarkerButtons player={player} markers={item?.Marker} hasNext={!!next} raised={shown} autoSkipIntro={playback.autoSkipIntro} onSeek={seekTo} onNext={playNext}/>

            {panel ? (
                <Panel kind={panel} streams={info?.part?.Stream ?? []} onAudio={pickAudio} onSubtitle={pickSubtitle}
                       quality={quality} onQuality={pickQuality} speed={speed} onSpeed={pickSpeed}
                       fit={fit} onFit={pickFit}
                       onAddSubtitles={can("subtitles.add") && item ? () => {
                           setPanel(null);
                           setAddingSubtitles(true);
                       } : undefined}
                       queue={{
                           items: queue.queue, index: queue.index, onClear: () => {
                               queue.clear();
                               setPanel(null);
                           },
                           onRemove: queue.remove,
                           onPick: it => router.replace({pathname: "/player/[id]", params: {id: it.ratingKey}}),
                       }}
                       versions={versions} versionId={Number(item ? findVersion(item, version)?.id : 0)} onVersion={pickVersion}
                       onClose={() => setPanel(null)}/>
            ) : null}

            {addingSubtitles && item ? <SubtitlesSheet item={item} onClose={() => setAddingSubtitles(false)}/> : null}

            {failed ? (
                <View className="absolute inset-0 items-center justify-center gap-3 bg-black/80 px-10">
                    <Text className="text-white text-lg font-semibold">Can't play this</Text>
                    <Text className="text-default-400 text-sm text-center">{failed}</Text>
                    <View className="flex-row gap-2">
                        <Button variant="flat" onPress={() => router.back()}>Go back</Button>
                        <Button color="primary" icon="mdi:refresh" onPress={() => {
                            setFailed(undefined);
                            reload(quality);
                        }}>Try again</Button>
                    </View>
                </View>
            ) : null}
        </View>
    );
}
