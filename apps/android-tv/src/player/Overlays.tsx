// What the TV player shows over the video by itself: Skip intro (or recap)
// at the bottom right while one plays, and the paused mark. (The credits
// screen, once the credits roll, is src/player/Credits.tsx.) Skip takes focus
// as it appears (or as the controls hide, if they were up: it never pulls
// focus out of the controls or a panel), so one OK skips. It follows the clock
// itself (through @playarr/player-native), so only it draws again as time
// goes by, and it tells the screen when it shows, so its own OK (pause) stays
// out of the way.
import {memo, useEffect} from "react";
import {View} from "react-native";
import type {VideoPlayer} from "expo-video";
import {AUTO_SKIP_S, type SkipKind, type SkipSegment, useSkip} from "@playarr/player-native";
import {tv} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";

const SKIP_LABEL: Record<SkipKind, string> = {intro: "Skip intro", recap: "Skip recap"};

/** Above the control row while the controls show, else near the bottom. */
const bottom = (raised: boolean) => (raised ? 196 : tv.safe.vertical + 8);

/**
 * Skip intro or recap while one plays, counting down first when that kind
 * skips by itself (This TV › Playback has both). Beside it, the timer button
 * turns that on or off for the kind showing, as on the web.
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
            <Button variant="flat" color={auto ? "primary" : "default"} pill size="lg" icon={auto ? "mdi:timer-off-outline" : "mdi:timer-outline"}
                    accessibilityLabel={`${auto ? "Stop skipping" : "Skip"} ${segment.kind === "intro" ? "intros" : "recaps"} by themselves`}
                    onPress={() => onAutoSkip(segment.kind, !auto)}/>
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
