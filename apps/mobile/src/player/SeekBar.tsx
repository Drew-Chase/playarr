// The seek bar: drag the thumb or tap the track. While dragging, a bubble
// over the thumb shows where you'll land, and the video jumps only when you
// let go, so a transcode isn't asked for every point on the way.
import {useMemo, useRef, useState} from "react";
import {type HostInstance, PanResponder, Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {clock} from "./time";

export function SeekBar({position, buffered, duration, markers, onScrub, onSeek}: {
    /** Seconds. */
    position: number;
    buffered: number;
    duration: number;
    /** Intro and credits, in seconds, drawn on the track. */
    markers?: { start: number; end: number }[];
    /** Called while dragging (true) and after (false), so the controls stay up. */
    onScrub: (scrubbing: boolean) => void;
    onSeek: (seconds: number) => void;
}) {
    const track = useRef<HostInstance>(null);
    const frame = useRef({x: 0, width: 1});
    const [drag, setDrag] = useState<number | null>(null);
    /** A touch is down: a late measure after a quick tap mustn't leave the thumb stuck in its dragged state. */
    const touching = useRef(false);
    const latest = useRef({duration, onScrub, onSeek});
    latest.current = {duration, onScrub, onSeek};

    const at = (pageX: number) => {
        const {x, width} = frame.current;
        return Math.min(1, Math.max(0, (pageX - x) / width)) * latest.current.duration;
    };

    const responder = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponder: () => latest.current.duration > 0,
        onMoveShouldSetPanResponder: () => latest.current.duration > 0,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: e => {
            touching.current = true;
            const pageX = e.nativeEvent.pageX;
            latest.current.onScrub(true);
            // Measure now: the bar moves when the phone turns
            track.current?.measureInWindow((x, _y, width) => {
                frame.current = {x, width: width || 1};
                if (touching.current) setDrag(at(pageX));
            });
        },
        onPanResponderMove: (_e, g) => setDrag(at(g.moveX)),
        onPanResponderRelease: (_e, g) => {
            touching.current = false;
            const to = at(g.moveX || g.x0);
            setDrag(null);
            latest.current.onSeek(to);
            latest.current.onScrub(false);
        },
        onPanResponderTerminate: () => {
            touching.current = false;
            setDrag(null);
            latest.current.onScrub(false);
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), []);

    const shown = drag ?? position;
    const pct = (s: number) => `${duration > 0 ? Math.min(100, Math.max(0, (s / duration) * 100)) : 0}%` as const;

    return (
        // A tall hit area around a thin track
        <View {...responder.panHandlers} className="h-10 justify-center" accessibilityRole="adjustable"
              accessibilityLabel="Seek" accessibilityValue={{min: 0, max: Math.round(duration), now: Math.round(shown)}}>
            <View ref={track} collapsable={false} className="h-1 rounded-full bg-white/25"
                  onLayout={() => track.current?.measureInWindow((x, _y, width) => (frame.current = {x, width: width || 1}))}>
                <View className="absolute left-0 top-0 bottom-0 rounded-full bg-white/40" style={{width: pct(buffered)}}/>
                {markers?.map(m => (
                    <View key={m.start} className="absolute top-0 bottom-0 bg-white/60"
                          style={{left: pct(m.start), width: pct(m.end - m.start)}}/>
                ))}
                <View className="absolute left-0 top-0 bottom-0 rounded-full" style={{width: pct(shown), backgroundColor: colors.primary.DEFAULT}}/>
            </View>
            <View pointerEvents="none" className="absolute rounded-full"
                  style={{
                      left: pct(shown), width: drag != null ? 20 : 14, height: drag != null ? 20 : 14,
                      marginLeft: drag != null ? -10 : -7, backgroundColor: colors.primary.DEFAULT,
                  }}/>
            {drag != null ? (
                <View pointerEvents="none" className="absolute bottom-10 items-center" style={{left: pct(drag), width: 80, marginLeft: -40}}>
                    <View className="bg-black/80 rounded-medium px-2 py-1">
                        <Text className="text-white text-sm font-semibold" style={{fontVariant: ["tabular-nums"]}}>{clock(drag)}</Text>
                    </View>
                </View>
            ) : null}
        </View>
    );
}
