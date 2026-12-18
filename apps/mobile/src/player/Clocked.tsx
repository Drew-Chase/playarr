// The parts of the player that follow the clock. They listen to the player's
// time updates themselves (through @playarr/player-native), so only they draw
// again twice a second and not the whole screen with its panel.
import {memo} from "react";
import {Image, Pressable, Text, View} from "react-native";
import type {VideoPlayer} from "expo-video";
import type {PlexMediaItem} from "@playarr/core";
import {AUTO_SKIP_S, clock, type SkipKind, type SkipSegment, UP_NEXT_S, useClock, useSkip, useUpNext} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {art} from "@playarr/app-native";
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

/**
 * The next title once the end credits roll, as streaming apps show it: its
 * picture and name, Play now, and a countdown when it plays by itself. Closing
 * it stays with the credits.
 */
export const UpNextCard = memo(function UpNextCard({player, credits, next, autoplay, paused, raised, onPlay}: {
    player: VideoPlayer;
    credits: number | null;
    next: PlexMediaItem | undefined;
    autoplay: boolean;
    /** Hold the count, as while a menu is open. */
    paused: boolean;
    raised: boolean;
    onPlay: () => void;
}) {
    const {active, countdown, dismiss} = useUpNext(player, {credits, next, autoplay, paused, onPlay});
    if (!active || !next) return null;
    const episode = next.type === "episode";
    const picture = art(episode ? next.thumb : next.art || next.thumb, 320, 180);
    return (
        <View className={`absolute right-6 w-80 rounded-large bg-content1/95 border border-divider overflow-hidden ${raised ? "bottom-28" : "bottom-10"}`}>
            <View className="flex-row gap-3 p-3">
                <Pressable onPress={onPlay} accessibilityRole="button" accessibilityLabel={`Play ${next.title}`}
                           className="w-28 rounded-medium overflow-hidden bg-default-100" style={{aspectRatio: 16 / 9}}>
                    {picture ? <Image source={picture} className="w-full h-full" resizeMode="cover"/> : null}
                    <View className="absolute inset-0 items-center justify-center bg-black/30">
                        <Icon icon="mdi:play" size={28} color="white"/>
                    </View>
                </Pressable>
                <View className="flex-1 justify-center">
                    <Text className="text-default-500 text-xs font-semibold">Up next</Text>
                    <Text className="text-white text-sm font-semibold" numberOfLines={2}>{next.title}</Text>
                    {episode ? <Text className="text-default-400 text-xs" numberOfLines={1}>S{next.parentIndex} E{next.index}</Text> : null}
                </View>
                <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel="Stay with the credits" onPress={dismiss}/>
            </View>
            <View className="px-3 pb-3">
                <Button color="primary" icon="mdi:play" onPress={onPlay}>{countdown != null ? `Play now · ${countdown}` : "Play now"}</Button>
            </View>
            {countdown != null ? (
                <View className="absolute left-0 bottom-0 h-1" pointerEvents="none"
                      style={{width: `${((UP_NEXT_S - countdown + 1) / UP_NEXT_S) * 100}%`, backgroundColor: colors.primary.DEFAULT}}/>
            ) : null}
        </View>
    );
});
