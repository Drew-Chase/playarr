// The player: full screen in landscape with Playarr's own touch controls over
// @playarr/player-native, which does the playing: the file as it is when the
// phone can play it (its video alone when only the audio or container is the
// problem), Plex's transcode (HLS) when it can't or when you pick a lower
// quality, and again by itself when the connection drops. It resumes where you
// left off, tells Plex how far you got and marks it watched, skips intros and
// recaps, and keeps in step with a watch party. Once the end credits start it
// shrinks the video into the credits screen with the next title's countdown,
// as the web does (src/player/Credits.tsx). Choosing audio or subtitles saves
// the choice in Plex, as the web player does, and reloads where you are.
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, BackHandler, Pressable, Text, useWindowDimensions, View} from "react-native";
import {useLocalSearchParams, useNavigation, useRouter} from "expo-router";
import {useVideoPlayer, VideoView} from "expo-video";
import * as ScreenOrientation from "expo-screen-orientation";
import {StatusBar} from "expo-status-bar";
import {NavigationBar} from "expo-navigation-bar";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useKeepAwake} from "expo-keep-awake";
import * as SecureStore from "expo-secure-store";
import {LinearGradient} from "expo-linear-gradient";
import Animated, {FadeIn, FadeOut, ZoomIn} from "react-native-reanimated";
import {findVersion} from "@playarr/core";
import {originalNote, type PlayTarget, type SyncState, usePlayback} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {Button, Icon, toast} from "@playarr/ui-native";
import {loadPlaybackPrefs, savePlaybackPrefs, useCan, useParty, usePlaybackPrefs, useQueue, useSession, useUser} from "@playarr/app-native";
import {SkipButton, Timeline} from "../../src/player/Clocked";
import {CreditsBackdrop, creditsFrame, CreditsScreen, SHRINK_MS, useCreditsFrame} from "../../src/player/Credits";
import {type Fit, FITS, Panel, type PanelKind, QUALITIES} from "../../src/player/Panel";
import {SubtitlesSheet} from "../../src/item/dialogs";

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
    const navigation = useNavigation();
    const {state} = useSession();
    const user = useUser();
    const server = state.status === "signed-in" ? state.server.url : "";
    const {width, height} = useWindowDimensions();
    // In landscape the camera cutout sits on a side, and the system's swipe
    // area along the bottom would take drags meant for the seek bar
    const insets = useSafeAreaInsets();
    const edge = {left: Math.max(insets.left, 24), right: Math.max(insets.right, 24)};
    const [shown, setShown] = useState(true);
    const [panel, setPanel] = useState<PanelKind | null>(null);
    const [scrubbing, setScrubbing] = useState(false);
    const [nudge, setNudge] = useState(0);
    const [fit, setFit] = useState<Fit>("contain");
    const [pip, setPip] = useState(false);
    const [addingSubtitles, setAddingSubtitles] = useState(false);
    // The credits screen is up: the video is small and the controls stay away
    const [creditsOn, setCreditsOn] = useState(false);
    const [screen, setScreen] = useState({width, height});
    const can = useCan();
    const queue = useQueue();
    const party = useParty();
    const prefs = usePlaybackPrefs();
    useKeepAwake();

    const player = useVideoPlayer(null);

    // Another title or version takes this one's place, so Back still leaves the player.
    // Aimed at this screen (it is the action's source): router.replace would
    // replace the party screen instead while that is open over the player
    const open = useCallback((t: PlayTarget) => navigation.dispatch({
        type: "REPLACE",
        target: navigation.getState()?.key,
        payload: {
            name: "player/[id]",
            params: {
                id: t.id,
                ...(t.startMs != null ? {start: String(t.startMs)} : {}),
                ...(t.version ? {v: String(t.version)} : {}),
            },
        },
    }), [navigation]);
    const finish = useCallback(() => router.back(), [router]);
    const startQuality = useCallback(() => loadPlaybackPrefs().then(p => p.quality), []);

    const playback = usePlayback(player, {
        id, versionParam: v, startMs: start != null ? Number(start) : undefined, server,
        user: {id: user.id, isGuest: !!user.isGuest}, quality: startQuality, autoNext: prefs.autoNext,
        party, queue, open, finish,
    });
    const {item, info, sync, neighbours: {next, previous}} = playback;

    // Landscape while playing, back to the phone's own way on leaving
    useEffect(() => {
        void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        return () => void ScreenOrientation.unlockAsync();
    }, []);

    useEffect(() => {
        SecureStore.getItemAsync(FIT_KEY).then(f => FITS.some(x => x.key === f) && setFit(f as Fit)).catch(() => undefined);
    }, []);
    const pickFit = (f: Fit) => {
        setFit(f);
        void SecureStore.setItemAsync(FIT_KEY, f).catch(() => undefined);
    };

    // The controls hide a few seconds after the last touch, unless paused,
    // dragging or choosing something
    const keepShown = () => setNudge(n => n + 1);
    useEffect(() => {
        if (!shown || !playback.isPlaying || panel || scrubbing) return;
        const timer = setTimeout(() => setShown(false), HIDE_MS);
        return () => clearTimeout(timer);
    }, [shown, playback.isPlaying, panel, scrubbing, nudge]);

    // Back closes the panel before it leaves the player
    useEffect(() => {
        if (!panel) return;
        const sub = BackHandler.addEventListener("hardwareBackPress", () => {
            setPanel(null);
            return true;
        });
        return () => sub.remove();
    }, [panel]);

    const {seekTo, seekBy} = playback;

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
            seekBy(side * JUMP_S);
            setShown(t.before);
            setJump(j => ({side, seconds: (j && j.side === side ? j.seconds : 0) + JUMP_S, key: at}));
            t.at = at;
            return;
        }
        taps.current = {at, side, before: shown};
        setShown(s => !s);
    };

    const pickAudio = (streamId: number) => {
        setPanel(null);
        playback.pickAudio(streamId).catch(() => toast.error("Couldn't change the audio"));
    };
    const pickSubtitle = (streamId: number | null) => {
        setPanel(null);
        playback.pickSubtitle(streamId).catch(() => toast.error("Couldn't change the subtitles"));
    };
    const pickSpeed = (s: number) => {
        if (!playback.setSpeed(s)) toast("The speed follows the watch party");
    };

    const converting = info?.type === "hls"
        ? `Converting to ${QUALITIES.find(q => q.key === (playback.infoQuality ?? playback.quality))?.title ?? "1080p"}`
        : info?.type === "directstream" ? "Converting the audio" : null;
    const {loading, failed} = playback;
    // Picture in picture shows the video alone
    const overlays = !pip;
    const credits = creditsOn && overlays;
    const frame = useMemo(() => creditsFrame(screen, edge.left), [screen, edge.left]);
    // The picture keeps "contain" until it has grown back, so the small video isn't cropped on the way
    const [containFit, setContainFit] = useState(false);
    useEffect(() => {
        if (credits) {
            setContainFit(true);
            return;
        }
        const timer = setTimeout(() => setContainFit(false), SHRINK_MS);
        return () => clearTimeout(timer);
    }, [credits]);
    // The credits screen takes over: a panel closes (as the web closes its queue), and a drag on
    // the seek bar it unmounts never reports its release, so it ends here
    useEffect(() => {
        if (!creditsOn) return;
        setPanel(null);
        setScrubbing(false);
    }, [creditsOn]);
    const videoBox = useCreditsFrame(credits, frame, screen);

    return (
        <View className="flex-1 bg-black" onLayout={e => setScreen({width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height})}>
            <StatusBar hidden/>
            <NavigationBar hidden/>
            {credits ? <CreditsBackdrop item={item}/> : null}
            <Animated.View style={videoBox}>
                <VideoView player={player} style={{flex: 1}} nativeControls={false} contentFit={containFit ? "contain" : fit}
                           allowsPictureInPicture startsPictureInPictureAutomatically
                           onPictureInPictureStart={() => setPip(true)} onPictureInPictureStop={() => setPip(false)}
                           fullscreenOptions={{enable: false}}/>
            </Animated.View>

            {/* Mounted in picture in picture too, so a credits screen that was cancelled stays away afterwards */}
            <CreditsScreen player={player} item={item} credits={playback.credits} next={next} autoplay={playback.autoplayNext}
                           waitingForHost={sync.inParty && !sync.isHost} paused={!!panel || scrubbing || addingSubtitles || pip} hidden={pip}
                           frame={frame} right={edge.right} onActive={setCreditsOn} onPlay={playback.playNext}/>

            {overlays ? (
                <>
                    {/* Taps on the video: show or hide, and double taps to jump */}
                    {credits ? null : <Pressable className="absolute inset-0" accessibilityLabel={shown ? "Hide controls" : "Show controls"}
                               onPress={e => onTap(e.nativeEvent.locationX)}/>}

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

                    {shown && !failed && !credits ? (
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
                                {converting ? <Text className="text-default-400 text-xs mr-1">{converting}</Text> : null}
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
                                               seekBy(-JUMP_S);
                                               keepShown();
                                           }}>
                                    <Icon icon="mdi:rewind-10" size={40} color="white"/>
                                </Pressable>
                                <View className="w-20 h-20 items-center justify-center">
                                    {loading ? <ActivityIndicator size="large" color={colors.primary.DEFAULT}/> : (
                                        <Pressable accessibilityLabel={playback.isPlaying ? "Pause" : "Play"}
                                                   className="w-20 h-20 rounded-full bg-white/15 items-center justify-center active:bg-white/25"
                                                   onPress={() => {
                                                       playback.toggle();
                                                       keepShown();
                                                   }}>
                                            <Icon icon={playback.isPlaying ? "mdi:pause" : "mdi:play"} size={44} color="white"/>
                                        </Pressable>
                                    )}
                                </View>
                                <Pressable accessibilityLabel={`Ahead ${JUMP_S} seconds`} hitSlop={16}
                                           onPress={() => {
                                               seekBy(JUMP_S);
                                               keepShown();
                                           }}>
                                    <Icon icon="mdi:fast-forward-10" size={40} color="white"/>
                                </Pressable>
                            </View>

                            {/* Bottom: previous, time, seek bar, time left, next */}
                            <View className="absolute flex-row items-center gap-4" style={{...edge, bottom: Math.max(insets.bottom, 0) + 20}} pointerEvents="box-none">
                                {previous ? <Button variant="light" pill icon="mdi:skip-previous"
                                                    accessibilityLabel={playback.neighbours.fromQueue ? "Previous in queue" : "Previous episode"}
                                                    onPress={playback.playPrevious}/> : null}
                                <Timeline player={player} duration={playback.duration} segments={playback.segments} credits={playback.credits}
                                          onScrub={setScrubbing} onSeek={seekTo}/>
                                {next ? <Button variant="light" pill icon="mdi:skip-next"
                                                accessibilityLabel={playback.neighbours.fromQueue ? "Next in queue" : "Next episode"}
                                                onPress={playback.playNext}/> : null}
                            </View>
                        </Animated.View>
                    ) : null}

                    {loading && !shown ? (
                        <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                            <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                        </View>
                    ) : null}

                    {credits ? null : <SkipButton player={player} segments={playback.segments} raised={shown} onSeek={seekTo}
                                autoSkip={{intro: prefs.autoSkipIntro}}
                                onAutoSkip={(kind, on) => kind === "intro" && savePlaybackPrefs({autoSkipIntro: on})}/>}

                    {panel ? (
                        <Panel kind={panel} streams={playback.streams} onAudio={pickAudio} onSubtitle={pickSubtitle}
                               quality={playback.quality} qualities={playback.qualities} originalNote={originalNote(item ? findVersion(item, playback.version) : undefined)}
                               onQuality={q => {
                                   setPanel(null);
                                   playback.pickQuality(q);
                               }}
                               speed={playback.speed} onSpeed={pickSpeed}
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
                                   onPick: it => open({id: it.ratingKey}),
                               }}
                               versions={item?.Media ?? []} versionId={Number(item ? findVersion(item, playback.version)?.id : 0)}
                               onVersion={mediaId => {
                                   setPanel(null);
                                   playback.pickVersion(mediaId);
                               }}
                               onClose={() => setPanel(null)}/>
                    ) : null}

                    {addingSubtitles && item ? <SubtitlesSheet item={item} onClose={() => setAddingSubtitles(false)}/> : null}

                    {failed ? (
                        <View className="absolute inset-0 items-center justify-center gap-3 bg-black/80 px-10">
                            <Text className="text-white text-lg font-semibold">Can't play this</Text>
                            <Text className="text-default-400 text-sm text-center">{failed}</Text>
                            <View className="flex-row gap-2">
                                <Button variant="flat" onPress={() => router.back()}>Go back</Button>
                                <Button color="primary" icon="mdi:refresh" onPress={playback.retry}>Try again</Button>
                            </View>
                        </View>
                    ) : null}
                </>
            ) : null}
        </View>
    );
}
