// The parts of the player that follow the clock. They listen to the player's
// time updates themselves (through @playarr/player-native), so only they draw
// again twice a second and not the whole screen with its panel.
import {memo} from "react";
import {Text, View} from "react-native";
import type {VideoPlayer} from "expo-video";
import {AUTO_SKIP_S, clock, type SkipKind, type SkipSegment, useClock, useSkip} from "@playarr/player-native";
import {Button} from "@playarr/ui-native";
import {SeekBar} from "./SeekBar";

const numbers = {fontVariant: ["tabular-nums" as const]};

/** Time, seek bar and time left. */
export const Timeline = memo(function Timeline({player, duration, segments, credits, onScrub, onSeek}: {
    player: VideoPlayer;
    duration: number;
    segments: SkipSegment[];
    /** Where the end credits start (seconds). */
    credits: number | null;
    onScrub: (scrubbing: boolean) => void;
    onSeek: (seconds: number) => void;
}) {
    const {position, buffered} = useClock(player);
    const spans = [
        ...segments.map(s => ({start: s.start, end: s.end})),
        ...(credits != null && duration > credits ? [{start: credits, end: duration}] : []),
    ];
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

const SKIP_LABEL: Record<SkipKind, string> = {intro: "Skip intro", recap: "Skip recap"};

/**
 * Skip intro or recap while one plays, counting down first when it skips by
 * itself. The timer button turns auto-skip on or off, as on the web.
 */
export const SkipButton = memo(function SkipButton({player, segments, autoSkip, onAutoSkip, raised, onSeek}: {
    player: VideoPlayer;
    segments: SkipSegment[];
    autoSkip: Partial<Record<SkipKind, boolean>>;
    /** Turn auto-skip on or off for a kind; left out where there's no setting for it. */
    onAutoSkip?: (kind: SkipKind, on: boolean) => void;
    /** Above the seek bar while the controls are up. */
    raised: boolean;
    onSeek: (seconds: number) => void;
}) {
    const {segment, countdown, skip} = useSkip(player, segments, autoSkip, onSeek);
    if (!segment) return null;
    const auto = !!autoSkip[segment.kind];
    const canToggle = !!onAutoSkip && segment.kind === "intro";
    return (
        <View className={`absolute right-6 flex-row items-center gap-2 ${raised ? "bottom-28" : "bottom-10"}`} pointerEvents="box-none">
            {canToggle ? (
                <Button variant={auto ? "flat" : "light"} color={auto ? "primary" : "default"} pill icon={auto ? "mdi:timer-off-outline" : "mdi:timer-outline"}
                        accessibilityLabel={auto ? "Stop skipping intros by themselves" : "Skip intros by themselves"}
                        onPress={() => onAutoSkip?.(segment.kind, !auto)}/>
            ) : null}
            <View className="overflow-hidden rounded-medium">
                <Button color="primary" icon="mdi:skip-forward" onPress={skip}>
                    {countdown != null ? `${SKIP_LABEL[segment.kind]} (${countdown})` : SKIP_LABEL[segment.kind]}
                </Button>
                {countdown != null ? (
                    <View className="absolute left-0 bottom-0 h-1 bg-black/30" pointerEvents="none"
                          style={{width: `${((AUTO_SKIP_S - countdown + 1) / AUTO_SKIP_S) * 100}%`}}/>
                ) : null}
            </View>
        </View>
    );
});
