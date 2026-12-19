// The TV's trailer player, the web's TrailerModal (apps/web/src/components/
// media/TrailerModal.tsx) full screen: a Plex trailer or other extra, or a
// YouTube trailer through the server. Nothing is reported to Plex and there
// is no Up next. Kept spare, as TV trailer players are: no buttons to move
// between, so every key does one thing wherever focus is.
//
// The remote: OK and Play/Pause pause or play; Left and Right seek 10 s
// (again and again while held), as do Rewind and Fast-forward; any key shows
// the title and the progress, which hide 4 s later while it plays. Back hides
// them while it plays, otherwise it leaves; the end of the clip leaves too.
import {useCallback, useEffect, useRef, useState} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {useIsFocused} from "expo-router";
import {useVideoPlayer, VideoView} from "expo-video";
import {activateKeepAwakeAsync, deactivateKeepAwake} from "expo-keep-awake";
import {LinearGradient} from "expo-linear-gradient";
import {colors, tv} from "@playarr/theme";
import {Dialog, Icon, useModalOpen} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {useBackHandler, useRemote} from "../tv";
import {ClipBar} from "./ClipBar";
import {type Clip, playedToEnd, seekPlayer, togglePlayer, useClip} from "./clip";
import {useIsPlaying, usePlayPauseKey} from "./keys";

/** How long the title and progress stay up after the last key while playing. */
const HIDE_MS = 4_000;
/** One press of Left or Right, Rewind or Fast-forward (seconds). */
const STEP_S = 10;
/** While Left or Right is held: a step this often (ms). */
const HOLD_EVERY_MS = 250;
const AWAKE_TAG = "playarr-trailer";

export function TrailerPlayer({clip, title, label, server, missing, onExit}: {
    /** Null while it is looked up (a TMDB trailer). */
    clip: Clip | null;
    title: string;
    /** Over the title: "Trailer", "Behind the scenes"… */
    label: string;
    server: string;
    /** There is nothing to play (no trailer found): said in place of the video. */
    missing?: string;
    onExit: () => void;
}) {
    const isFocused = useIsFocused();
    const player = useVideoPlayer(null);
    const {status, offline, retry} = useClip(player, clip, server);
    const playing = useIsPlaying(player);
    const playPause = usePlayPauseKey(player);
    const modalOpen = useModalOpen();
    const failed = status === "failed" || !!missing;

    // The screen stays on while it plays
    useEffect(() => {
        if (!playing) return;
        void activateKeepAwakeAsync(AWAKE_TAG).catch(() => undefined);
        return () => void deactivateKeepAwake(AWAKE_TAG).catch(() => undefined);
    }, [playing]);

    // The end of the clip goes back to where it was opened from
    const exitRef = useRef(onExit);
    exitRef.current = onExit;
    useEffect(() => {
        const sub = player.addListener("playToEnd", () => {
            if (playedToEnd(player)) exitRef.current();
        });
        return () => sub.remove();
    }, [player]);

    const [shown, setShown] = useState(true);
    const [nudge, setNudge] = useState(0);
    const show = useCallback(() => {
        setShown(true);
        setNudge(n => n + 1);
    }, []);
    useEffect(() => {
        if (!shown || !playing) return;
        const timer = setTimeout(() => setShown(false), HIDE_MS);
        return () => clearTimeout(timer);
    }, [shown, playing, nudge]);

    const hold = useRef<ReturnType<typeof setInterval> | null>(null);
    const stopHold = useCallback(() => {
        if (hold.current) clearInterval(hold.current);
        hold.current = null;
    }, []);
    useEffect(() => stopHold, [stopHold]);
    // The keys stop reaching the screen under a dialog or another screen, so a
    // held Left or Right would never hear its key come up: stop seeking then
    const keysOff = failed || modalOpen || !isFocused;
    useEffect(() => {
        if (keysOff) stopHold();
    }, [keysOff, stopHold]);
    const seek = (dir: -1 | 1) => {
        seekPlayer(player, dir * STEP_S);
        show();
    };
    const startHold = (dir: -1 | 1) => {
        stopHold();
        seek(dir);
        hold.current = setInterval(() => seek(dir), HOLD_EVERY_MS);
    };

    useRemote({
        select: () => {
            togglePlayer(player);
            show();
        },
        playPause: () => {
            playPause();
            show();
        },
        play: () => {
            player.play();
            show();
        },
        pause: () => {
            player.pause();
            show();
        },
        left: () => seek(-1),
        right: () => seek(1),
        longLeft: () => startHold(-1),
        longRight: () => startHold(1),
        longLeftEnd: stopHold,
        longRightEnd: stopHold,
        rewind: () => seek(-1),
        fastForward: () => seek(1),
        up: show,
        down: show,
        menu: show,
        info: show,
    }, isFocused && !failed, {underModals: false});

    const loading = !failed && (status === "loading" || !clip);

    // Back: while it plays, the title and progress go first, then the
    // player; while it loads or is paused, Back leaves at once (hiding them
    // then would only look as if nothing happened)
    useBackHandler(() => {
        if (!shown || loading || !playing) return false;
        setShown(false);
        return true;
    }, isFocused && !failed);
    return (
        <View style={{flex: 1, backgroundColor: "black"}}>
            <VideoView player={player} style={{flex: 1}} nativeControls={false} contentFit="contain" fullscreenOptions={{enable: false}}/>

            {/* Nothing here takes focus by itself: this view holds it so the remote's keys reach the screen */}
            {!failed && !modalOpen ? <View focusable hasTVPreferredFocus className="absolute inset-0" accessibilityLabel={title}/> : null}

            {shown && !failed ? (
                <View className="absolute inset-0" pointerEvents="none">
                    <LinearGradient colors={["rgba(0,0,0,0.8)", "transparent"]}
                                    style={{position: "absolute", top: 0, left: 0, right: 0, height: 140}}/>
                    <LinearGradient colors={["transparent", "rgba(0,0,0,0.85)"]}
                                    style={{position: "absolute", bottom: 0, left: 0, right: 0, height: 160}}/>
                    <View className="absolute gap-1" style={{top: tv.safe.vertical, left: tv.safe.horizontal, right: tv.safe.horizontal}}>
                        <Text className="text-primary font-semibold" style={textStyle("meta")}>{label}</Text>
                        <Text className="text-white font-bold" style={textStyle("h1")} numberOfLines={1}>{title}</Text>
                    </View>
                    <View className="absolute gap-3" style={{left: tv.safe.horizontal, right: tv.safe.horizontal, bottom: tv.safe.vertical}}>
                        <ClipBar player={player}/>
                        <View className="flex-row items-center gap-6">
                            <Hint icon={playing ? "mdi:pause" : "mdi:play"} text={playing ? "OK to pause" : "OK to play"}/>
                            <Hint icon="mdi:arrow-left-right" text="Left and Right seek 10 s"/>
                            <Hint icon="mdi:keyboard-return" text="Back to leave"/>
                        </View>
                    </View>
                </View>
            ) : null}

            {loading ? (
                <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                </View>
            ) : !playing && !failed ? (
                <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
                    <View className="w-20 h-20 rounded-full bg-black/60 items-center justify-center">
                        <Icon icon="mdi:play" size={44} color="white"/>
                    </View>
                </View>
            ) : null}

            <Dialog isOpen={failed} onClose={onExit} title={missing ? "No trailer" : offline ? "Can't reach Playarr" : "Can't play this"}
                    message={missing ?? (offline
                        ? "The server didn't answer. Check that it is running and that this TV is on the same network."
                        : clip?.kind === "youtube"
                        ? "The server couldn't get this trailer from YouTube. Try again later."
                        : "This video won't play, as it is or converted.")}
                    actions={missing ? [{label: "Back", icon: "mdi:arrow-left", primary: true, onPress: onExit}] : [
                        {label: "Back", icon: "mdi:arrow-left", onPress: onExit},
                        {label: "Try again", icon: "mdi:refresh", primary: true, onPress: retry},
                    ]}/>
        </View>
    );
}

/** One of the keys' meanings under the progress. */
function Hint({icon, text}: { icon: string; text: string }) {
    return (
        <View className="flex-row items-center gap-2">
            <Icon icon={icon} size={18} color="rgba(255,255,255,0.75)"/>
            <Text className="text-white/75" style={textStyle("meta")}>{text}</Text>
        </View>
    );
}
