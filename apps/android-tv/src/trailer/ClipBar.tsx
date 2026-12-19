// A clip's progress: elapsed time, a slim track and the time left, as the
// main player's scrubber looks but without focus or preview frames (a
// trailer seeks with Left and Right from anywhere). `slim` is the cinema
// trailers' line along the bottom edge. It follows the clock itself, so only
// it draws again as the clip plays.
import {memo} from "react";
import {Text, View} from "react-native";
import type {VideoPlayer} from "expo-video";
import {clock, useClock} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {textStyle} from "../Page";

const numbers = {fontVariant: ["tabular-nums" as const]};

export const ClipBar = memo(function ClipBar({player, slim}: { player: VideoPlayer; slim?: boolean }) {
    const {position, buffered} = useClock(player);
    const length = player.duration || 0;
    const share = (s: number) => (length > 0 ? `${Math.min(1, Math.max(0, s / length)) * 100}%` as const : "0%" as const);
    if (slim) {
        return (
            <View pointerEvents="none" className="absolute left-0 right-0 bottom-0 bg-white/10" style={{height: 4}}>
                <View className="h-full" style={{width: share(position), backgroundColor: colors.primary.DEFAULT}}/>
            </View>
        );
    }
    return (
        <View className="flex-row items-center gap-4" pointerEvents="none">
            <Text className="text-white" style={[textStyle("body"), numbers, {minWidth: 64}]}>{clock(position)}</Text>
            <View className="flex-1 rounded-full bg-white/25" style={{height: 6}}>
                <View className="absolute left-0 top-0 bottom-0 rounded-full bg-white/40" style={{width: share(buffered)}}/>
                <View className="absolute left-0 top-0 bottom-0 rounded-full" style={{width: share(position), backgroundColor: colors.primary.DEFAULT}}/>
            </View>
            <Text className="text-white/80 text-right" style={[textStyle("body"), numbers, {minWidth: 72}]}>−{clock(Math.max(0, length - position))}</Text>
        </View>
    );
});
