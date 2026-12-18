// What the TV player shows over the video by itself, at the bottom right:
// Skip intro (or recap) while one plays, and the next title's card once the
// credits roll. Each takes focus as it appears (or as the controls hide, if
// they were up: it never pulls focus out of the controls or a panel), so one
// OK skips or plays next; Back dismisses the card. They follow the clock themselves (through
// @playarr/player-native), so only they draw again as time goes by, and they
// tell the screen when they show, so its own OK (pause) stays out of the way.
import {memo, useEffect} from "react";
import {Image, Text, View} from "react-native";
import type {VideoPlayer} from "expo-video";
import type {PlexMediaItem} from "@playarr/core";
import {AUTO_SKIP_S, type SkipKind, type SkipSegment, UP_NEXT_S, useSkip, useUpNext} from "@playarr/player-native";
import {colors, tv} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {art} from "@playarr/app-native";
import {textStyle} from "../Page";
import {useBackHandler} from "../tv";

const SKIP_LABEL: Record<SkipKind, string> = {intro: "Skip intro", recap: "Skip recap"};

/** Above the control row while the controls show, else near the bottom. */
const bottom = (raised: boolean) => (raised ? 196 : tv.safe.vertical + 8);

/**
 * Skip intro or recap while one plays, counting down first when intros skip
 * by themselves. Beside it, the timer button turns that on or off, as on the
 * phone and the web.
 */
export const SkipButton = memo(function SkipButton({player, segments, autoSkip, onAutoSkip, raised, takeFocus, onSeek, onShown}: {
    player: VideoPlayer;
    segments: SkipSegment[];
    autoSkip: Partial<Record<SkipKind, boolean>>;
    onAutoSkip: (kind: SkipKind, on: boolean) => void;
    raised: boolean;
    /** Take focus (as it appears, or as the controls go): not while the viewer is in the controls or a panel. */
    takeFocus: boolean;
    onSeek: (seconds: number) => void;
    onShown: (shown: boolean) => void;
}) {
    const {segment, countdown, skip} = useSkip(player, segments, autoSkip, onSeek);
    const shown = !!segment;
    useEffect(() => {
        onShown(shown);
        return () => onShown(false);
    }, [shown, onShown]);
    if (!segment) return null;
    const auto = !!autoSkip[segment.kind];
    return (
        <View className="absolute flex-row items-center gap-3" style={{right: tv.safe.horizontal, bottom: bottom(raised)}}>
            {segment.kind === "intro" ? (
                <Button variant="flat" color={auto ? "primary" : "default"} pill size="lg" icon={auto ? "mdi:timer-off-outline" : "mdi:timer-outline"}
                        accessibilityLabel={auto ? "Stop skipping intros by themselves" : "Skip intros by themselves"}
                        onPress={() => onAutoSkip(segment.kind, !auto)}/>
            ) : null}
            <View className="overflow-hidden rounded-medium">
                {/* Focused as the segment starts, or as the controls hide while it shows, so one OK skips */}
                <Button color="primary" size="lg" icon="mdi:skip-forward" hasTVPreferredFocus={takeFocus} onPress={skip}>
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
 * The next title once the end credits roll: its picture and name, Play now
 * (focused, so OK plays it) with the countdown when it plays by itself, and
 * Back or the close button stays with the credits.
 */
export const UpNextCard = memo(function UpNextCard({player, credits, next, autoplay, paused, raised, takeFocus, onPlay, onShown}: {
    player: VideoPlayer;
    credits: number | null;
    next: PlexMediaItem | undefined;
    autoplay: boolean;
    /** Hold the count, as while a panel is open or the viewer seeks. */
    paused: boolean;
    raised: boolean;
    /** Take focus, as Skip intro does. */
    takeFocus: boolean;
    onPlay: () => void;
    onShown: (shown: boolean) => void;
}) {
    const {active, countdown, dismiss} = useUpNext(player, {credits, next, autoplay, paused, onPlay});
    const shown = active && !!next;
    useEffect(() => {
        onShown(shown);
        return () => onShown(false);
    }, [shown, onShown]);
    // Subscribed as the card shows, so it runs before the screen's own Back
    useBackHandler(() => {
        dismiss();
        return true;
    }, shown);
    if (!shown || !next) return null;
    const episode = next.type === "episode";
    const picture = art(episode ? next.thumb : next.art || next.thumb, 320, 180);
    return (
        <View className="absolute rounded-large bg-content1/95 border border-divider overflow-hidden"
              style={{right: tv.safe.horizontal, bottom: bottom(raised), width: 400}}>
            <View className="flex-row gap-4 p-4">
                <View className="rounded-medium overflow-hidden bg-default-100" style={{width: 150, aspectRatio: 16 / 9}}>
                    {picture ? <Image source={picture} style={{width: "100%", height: "100%"}} resizeMode="cover"/> : null}
                </View>
                <View className="flex-1 justify-center gap-0.5">
                    <Text className="text-default-500 font-semibold" style={textStyle("meta")}>Up next</Text>
                    <Text className="text-white font-semibold" style={textStyle("body")} numberOfLines={2}>{next.title}</Text>
                    {episode ? <Text className="text-default-400" style={textStyle("meta")} numberOfLines={1}>
                        {next.grandparentTitle} · S{next.parentIndex} · E{next.index}</Text> : null}
                </View>
            </View>
            <View className="flex-row items-center gap-3 px-4 pb-4">
                <Button color="primary" icon="mdi:play" hasTVPreferredFocus={takeFocus} onPress={onPlay}>
                    {countdown != null ? `Play now · ${countdown}` : "Play now"}
                </Button>
                <Button variant="flat" icon="mdi:close" onPress={dismiss}>Stay</Button>
            </View>
            {countdown != null ? (
                <View className="absolute left-0 bottom-0 h-1" pointerEvents="none"
                      style={{width: `${((UP_NEXT_S - countdown + 1) / UP_NEXT_S) * 100}%`, backgroundColor: colors.primary.DEFAULT}}/>
            ) : null}
        </View>
    );
});

/** The centre spinner's stand-in icon, for a paused video with the controls hidden. */
export function PausedMark() {
    return (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
            <View className="w-20 h-20 rounded-full bg-black/50 items-center justify-center">
                <Icon icon="mdi:pause" size={44} color="white"/>
            </View>
        </View>
    );
}
