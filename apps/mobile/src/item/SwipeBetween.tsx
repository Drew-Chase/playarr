// A sideways swipe over a list that moves to the previous or next of
// something (a show's seasons, the calendar's months), while vertical
// scrolling keeps working. The list slides in from the side it came from.
import {type ReactNode, useRef} from "react";
import {View} from "react-native";
import {Gesture, GestureDetector} from "react-native-gesture-handler";
import Animated, {SlideInLeft, SlideInRight} from "react-native-reanimated";

/** Far enough, or fast enough, to count as a swipe rather than a nudge. */
const DISTANCE = 60, SPEED = 500;

export function SwipeBetween({page, onPrev, onNext, fill, children}: {
    /** Take the rest of the screen, for a list that scrolls itself (a SectionList). */
    fill?: boolean;
    /** What's shown now; a new value slides in. */
    page: string;
    onPrev?: () => void;
    onNext?: () => void;
    children: ReactNode;
}) {
    // Which way the last swipe went, so the next page enters from that side
    const direction = useRef<1 | -1>(1);
    const go = (d: 1 | -1) => {
        const to = d > 0 ? onNext : onPrev;
        if (!to) return;
        direction.current = d;
        to();
    };
    const pan = Gesture.Pan()
        .activeOffsetX([-24, 24])
        .failOffsetY([-14, 14])
        .runOnJS(true)
        .onEnd(e => {
            if (e.translationX < -DISTANCE || e.velocityX < -SPEED) go(1);
            else if (e.translationX > DISTANCE || e.velocityX > SPEED) go(-1);
        });
    return (
        <GestureDetector gesture={pan}>
            <View collapsable={false} style={fill ? {flex: 1} : undefined}>
                <Animated.View key={page} style={fill ? {flex: 1} : undefined} entering={(direction.current > 0 ? SlideInRight : SlideInLeft).duration(220)}>
                    {children}
                </Animated.View>
            </View>
        </GestureDetector>
    );
}

/** The one before and after `current` in `list`, by ratingKey. */
export function neighbours<T extends { ratingKey: string }>(list: T[] | undefined, current: string | undefined): { prev?: T; next?: T } {
    const i = list?.findIndex(x => x.ratingKey === current) ?? -1;
    if (!list || i < 0) return {};
    return {prev: list[i - 1], next: list[i + 1]};
}
