// The TV player's seek bar: elapsed time, a full-width track with the intro
// and credits marked, and time left. It is one focus stop; Left and Right on
// it seek (the player screen hears them, useScrub moves the target), and
// while seeking a preview frame from /media/{id}/preview/{offset} rides above
// the thumb with the time it would play from. It follows the clock and the
// seek target itself, so only it draws again as they move.
import {memo, useEffect, useRef, useState} from "react";
import {Text, View} from "react-native";
import {Image} from "expo-image";
import type {VideoPlayer} from "expo-video";
import {apiUrl, authHeaders} from "@playarr/core";
import {clock, type SkipSegment, useClock} from "@playarr/player-native";
import {colors, radius} from "@playarr/theme";
import {Focusable} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {FocusTrap} from "../tv";
import {type ScrubTarget, useScrubTarget} from "./useScrub";

const numbers = {fontVariant: ["tabular-nums" as const]};
/** The preview frame (16:9), in dp. */
const FRAME_W = 224;
const FRAME_H = 126;
/** Frames come 5 s apart; the same 5 s gives the same address, which caches. */
const FRAME_STEP_MS = 5000;

/** The frame Plex made for the seek bar nearest a point (seconds). */
function frameUrl(id: string, version: number | null, seconds: number): string {
    const at = Math.floor((seconds * 1000) / FRAME_STEP_MS) * FRAME_STEP_MS;
    return apiUrl(`/media/${encodeURIComponent(id)}/preview/${at}${version ? `?version=${version}` : ""}`);
}

/**
 * The frame at the target. expo-image keeps the frame it shows until the next
 * one is in, so a seek never flashes black between frames (React Native's
 * Image empties itself while each new address loads). One frame is on its way
 * at a time: a held key moves the target five times a second, and once a frame
 * is in, the target as it is then is asked for, not every stop on the way. A
 * title without preview thumbnails (its first frame fails) shows the time alone.
 */
function PreviewFrame({uri}: { uri: string }) {
    /** The frame the view is asked for: the one in, or the next on its way. */
    const [asked, setAsked] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [hasFrame, setHasFrame] = useState(false);
    const [missing, setMissing] = useState(false);
    const failed = useRef<string | null>(null);
    useEffect(() => {
        if (!busy && !missing && uri !== asked && uri !== failed.current) {
            setAsked(uri);
            setBusy(true);
        }
    }, [uri, busy, asked, missing]);
    if (missing) return null;
    return (
        <View className="rounded-medium overflow-hidden bg-black border border-white/20" style={{width: FRAME_W, height: FRAME_H}}>
            {asked ? (
                <Image source={{uri: asked, headers: authHeaders()}} style={{width: "100%", height: "100%"}} contentFit="cover"
                       cachePolicy="memory-disk" transition={0} recyclingKey="preview"
                       onLoad={() => {
                           setHasFrame(true);
                           setBusy(false);
                       }}
                       onError={() => {
                           failed.current = asked;
                           if (!hasFrame) setMissing(true);
                           setBusy(false);
                       }}/>
            ) : null}
        </View>
    );
}

export const Scrubber = memo(function Scrubber({player, id, version, duration, segments, credits, target: scrubTarget, loading, now, onPress, onFocusChange, hasTVPreferredFocus}: {
    player: VideoPlayer;
    /**
     * A stream is on its way (a new quality, tracks, a retry): the player is
     * at 0 until it comes, so the bar shows `now()`, where it will start.
     */
    loading: boolean;
    now: () => number;
    /** The title's rating key and version, for the preview frames. */
    id: string;
    version: number | null;
    duration: number;
    segments: SkipSegment[];
    /** Where the end credits start (seconds). */
    credits: number | null;
    /** Where the viewer is seeking to (useScrub's target). */
    target: ScrubTarget;
    /** OK on the bar: play from the target now, or pause and play when not seeking. */
    onPress: () => void;
    onFocusChange: (focused: boolean) => void;
    hasTVPreferredFocus?: boolean;
}) {
    const {position, buffered} = useClock(player);
    const target = useScrubTarget(scrubTarget);
    const [width, setWidth] = useState(0);
    // Hidden with the controls while focused: no blur comes, so say it here,
    // or Left and Right would still seek from whatever is focused next time
    useEffect(() => () => onFocusChange(false), [onFocusChange]);
    const at = loading ? now() : position;
    const shown = target ?? at;
    const share = (s: number) => (duration > 0 ? Math.min(1, Math.max(0, s / duration)) : 0);
    const pct = (s: number) => `${share(s) * 100}%` as const;
    const spans = [
        ...segments.map(s => ({start: s.start, end: s.end})),
        ...(credits != null && duration > credits ? [{start: credits, end: duration}] : []),
    ];
    // The frame stays over the thumb, but inside the track's ends
    const frameLeft = Math.min(Math.max(0, share(shown) * width - FRAME_W / 2), Math.max(0, width - FRAME_W));

    return (
        <View className="flex-row items-center gap-4">
            <Text className="text-white" style={[textStyle("body"), numbers, {minWidth: 72}]}>{clock(shown)}</Text>
            <View className="flex-1">
                {target != null ? (
                    <View pointerEvents="none" className="absolute items-center gap-1" style={{left: frameLeft, bottom: 44, width: FRAME_W}}>
                        <PreviewFrame uri={frameUrl(id, version, target)}/>
                        <View className="bg-black/80 rounded-medium px-2 py-0.5">
                            <Text className="text-white font-semibold" style={[textStyle("body"), numbers]}>{clock(target)}</Text>
                        </View>
                    </View>
                ) : null}
                {/* Left and Right stay on the bar: they seek, the screen hears them */}
                <FocusTrap sides={["left", "right"]} remember={false}>
                    <Focusable onPress={onPress} scale={1} rounded={radius.full} hasTVPreferredFocus={hasTVPreferredFocus}
                               onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)}
                               accessibilityRole="adjustable" accessibilityLabel="Seek"
                               accessibilityValue={{min: 0, max: Math.round(duration), now: Math.round(shown)}}>
                        {({focused}) => (
                            <View className="h-9 justify-center px-2" onLayout={e => setWidth(e.nativeEvent.layout.width - 16)}>
                                <View className="rounded-full bg-white/25" style={{height: focused ? 8 : 5}}>
                                    <View className="absolute left-0 top-0 bottom-0 rounded-full bg-white/40" style={{width: pct(buffered)}}/>
                                    {spans.map(m => (
                                        <View key={m.start} className="absolute top-0 bottom-0 bg-white/60"
                                              style={{left: pct(m.start), width: pct(m.end - m.start)}}/>
                                    ))}
                                    <View className="absolute left-0 top-0 bottom-0 rounded-full"
                                          style={{width: pct(shown), backgroundColor: colors.primary.DEFAULT}}/>
                                    {target != null ? (
                                        // Where the video still is, while the target moves
                                        <View className="absolute top-0 bottom-0 bg-white" style={{left: pct(at), width: 2}}/>
                                    ) : null}
                                </View>
                                <View pointerEvents="none" className="absolute rounded-full"
                                      style={{
                                          left: 8, marginLeft: share(shown) * width - (focused ? 10 : 7),
                                          width: focused ? 20 : 14, height: focused ? 20 : 14,
                                          backgroundColor: focused ? colors.foreground : colors.primary.DEFAULT,
                                          borderWidth: focused ? 3 : 0, borderColor: colors.primary.DEFAULT,
                                      }}/>
                            </View>
                        )}
                    </Focusable>
                </FocusTrap>
            </View>
            <Text className="text-white/80 text-right" style={[textStyle("body"), numbers, {minWidth: 80}]}>−{clock(Math.max(0, duration - shown))}</Text>
        </View>
    );
});
