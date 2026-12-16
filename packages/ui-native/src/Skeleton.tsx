import {useEffect, useRef} from "react";
import {Animated, type DimensionValue} from "react-native";
import {colors, radius} from "@playarr/theme";

/**
 * A placeholder that pulses while something loads. Styled from the theme
 * directly: NativeWind does not map className onto Animated components.
 */
export function Skeleton({width, height, rounded = radius.medium}: { width?: DimensionValue; height?: DimensionValue; rounded?: number }) {
    const pulse = useRef(new Animated.Value(0.5)).current;
    useEffect(() => {
        const loop = Animated.loop(Animated.sequence([
            Animated.timing(pulse, {toValue: 1, duration: 700, useNativeDriver: true}),
            Animated.timing(pulse, {toValue: 0.5, duration: 700, useNativeDriver: true}),
        ]));
        loop.start();
        return () => loop.stop();
    }, [pulse]);
    return <Animated.View style={{opacity: pulse, width, height, borderRadius: rounded, backgroundColor: colors.default[100]}}/>;
}
