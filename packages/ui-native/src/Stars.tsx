// Five stars for a rating in halves, as the web's StarRating draws them: a
// full star, a half-filled outline, or an outline. With onChange it can be
// set by touch: the left half of a star gives that star's half, the right
// half the whole star, and screen readers step it by half a star.
import {Pressable, View} from "react-native";
import {colors} from "@playarr/theme";
import {Icon} from "./Icon.tsx";

const STARS = [1, 2, 3, 4, 5];

/** Star `n` of five at `value`: full, half (an outline half filled) or an outline. */
export function starIcon(value: number, n: number): string {
    if (value >= n) return "mdi:star";
    if (value >= n - 0.5) return "mdi:star-half-full";
    return "mdi:star-outline";
}

export function StarRow({value, size = 48, gap = 12, onChange, label}: {
    /** 0 to 5, in halves. */
    value: number;
    size?: number;
    gap?: number;
    /** Set by touch; leave out to only show `value`. */
    onChange?: (value: number) => void;
    /** What a screen reader says, such as "Your rating: 3½ stars". */
    label?: string;
}) {
    const step = (by: number) => onChange?.(Math.min(5, Math.max(0, value + by)));
    return (
        <View className="flex-row" style={{gap}} accessible={!!onChange} accessibilityRole={onChange ? "adjustable" : "image"}
              accessibilityLabel={label} accessibilityActions={onChange ? [{name: "increment"}, {name: "decrement"}] : undefined}
              onAccessibilityAction={e => step(e.nativeEvent.actionName === "increment" ? 0.5 : -0.5)}>
            {STARS.map(n => (
                <View key={n} style={{width: size, height: size}}>
                    <Icon icon={starIcon(value, n)} size={size} color={colors.warning.DEFAULT}/>
                    {onChange ? (
                        <View className="absolute inset-0 flex-row">
                            <Pressable className="flex-1" focusable={false} importantForAccessibility="no" onPress={() => onChange(n - 0.5)}/>
                            <Pressable className="flex-1" focusable={false} importantForAccessibility="no" onPress={() => onChange(n)}/>
                        </View>
                    ) : null}
                </View>
            ))}
        </View>
    );
}
