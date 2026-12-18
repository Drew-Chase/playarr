// The parts of the player that follow the clock. They listen to the player's
// time updates themselves, so only they draw again twice a second and not the
// whole screen with its panel.
import {memo, useEffect, useRef, useState} from "react";
import {Text, View} from "react-native";
import type {VideoPlayer} from "expo-video";
import type {PlexMarker} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {SeekBar} from "./SeekBar";
import {clock} from "./time";

/** Where playback is and how far it has loaded, in seconds. */
export function useClock(player: VideoPlayer) {
    const [time, setTime] = useState({position: player.currentTime, buffered: 0});
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => setTime({position: e.currentTime, buffered: e.bufferedPosition}));
        return () => sub.remove();
    }, [player]);
    return time;
}

/** Seconds an intro's countdown takes when it is skipped automatically. */
const AUTO_SKIP_S = 5;

const numbers = {fontVariant: ["tabular-nums" as const]};

/** Time, seek bar and time left. */
export const Timeline = memo(function Timeline({player, duration, markers, onScrub, onSeek}: {
    player: VideoPlayer;
    duration: number;
    markers?: PlexMarker[];
    onScrub: (scrubbing: boolean) => void;
    onSeek: (seconds: number) => void;
}) {
    const {position, buffered} = useClock(player);
    const spans = markers?.filter(m => m.type === "intro" || m.type === "credits")
        .map(m => ({start: m.startTimeOffset / 1000, end: m.endTimeOffset / 1000}));
    return (
        <>
            <Text className="text-white text-xs" style={numbers}>{clock(position)}</Text>
            <View className="flex-1">
                <SeekBar position={position} buffered={buffered} duration={duration} markers={spans} onScrub={onScrub} onSeek={onSeek}/>
            </View>
            <Text className="text-white text-xs" style={numbers}>−{clock(duration - position)}</Text>
        </>
    );
});

/** Skip intro while it plays, and Next episode once the credits start. */
export const MarkerButtons = memo(function MarkerButtons({player, markers, hasNext, raised, autoSkipIntro, onSeek, onNext}: {
    player: VideoPlayer;
    markers?: PlexMarker[];
    hasNext: boolean;
    /** Above the seek bar while the controls are up. */
    raised: boolean;
    /** Skip an intro after a short countdown (Settings › Playback). */
    autoSkipIntro?: boolean;
    onSeek: (seconds: number) => void;
    onNext: () => void;
}) {
    const ms = useClock(player).position * 1000;
    const intro = markers?.find(m => m.type === "intro" && ms >= m.startTimeOffset && ms < m.endTimeOffset - 1000);
    const credits = markers?.find(m => m.type === "credits" && ms >= m.startTimeOffset);
    // Auto-skip: count down while an intro plays, then jump to its end
    // (keyed by the intro's times and with the latest onSeek, so a new marker
    // object or a new callback from the screen doesn't restart the count)
    const [left, setLeft] = useState<number | null>(null);
    const onSeekRef = useRef(onSeek);
    onSeekRef.current = onSeek;
    const introEnd = intro?.endTimeOffset;
    const introKey = intro ? `${intro.startTimeOffset}-${intro.endTimeOffset}` : null;
    useEffect(() => {
        if (!autoSkipIntro || !introKey || introEnd == null) {
            setLeft(null);
            return;
        }
        let n = AUTO_SKIP_S;
        setLeft(n);
        const timer = setInterval(() => {
            n -= 1;
            if (n > 0) {
                setLeft(n);
                return;
            }
            clearInterval(timer);
            setLeft(null);
            onSeekRef.current(introEnd / 1000);
        }, 1000);
        return () => clearInterval(timer);
    }, [autoSkipIntro, introKey, introEnd]);
    return (
        <View className={`absolute right-6 gap-2 items-end ${raised ? "bottom-28" : "bottom-10"}`} pointerEvents="box-none">
            {intro ? <Button color="primary" icon="mdi:skip-forward" onPress={() => onSeek(intro.endTimeOffset / 1000)}>{left ? `Skip intro (${left})` : "Skip intro"}</Button> : null}
            {credits && hasNext ? <Button color="primary" icon="mdi:skip-next" onPress={onNext}>Next episode</Button> : null}
        </View>
    );
});
