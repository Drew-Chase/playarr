// The web's logo (apps/web/src/components/Logo.tsx) for the TV: the mark, a
// fan of posters with the front one a play button, and the wordmark.
import {Text, View} from "react-native";
import Svg, {G, Path, Rect} from "react-native-svg";
import {colors} from "@playarr/theme";

// The mark's own colors, as on the web: the brand green on its dark tile.
const GREEN = colors.primary.DEFAULT;
const TILE = "#0e0e12";

export function LogoMark({size = 32}: { size?: number }) {
    return (
        <Svg viewBox="0 0 64 64" width={size} height={size}>
            <Rect width="64" height="64" rx="16" fill={TILE}/>
            <Rect x="20" y="14" width="24" height="34" rx="5" fill="none" stroke={GREEN} strokeOpacity={0.4} strokeWidth={2.2} transform="rotate(-18 32 54)"/>
            <Rect x="20" y="14" width="24" height="34" rx="5" fill="none" stroke={GREEN} strokeOpacity={0.7} strokeWidth={2.2} transform="rotate(-6 32 54)"/>
            <G transform="rotate(6 32 54)">
                <Rect x="20" y="14" width="24" height="34" rx="5" fill={GREEN}/>
                <Path d="M29 26 37 31 29 36Z" fill={TILE} stroke={TILE} strokeWidth={2.5} strokeLinejoin="round"/>
            </G>
        </Svg>
    );
}

/** Mark and wordmark; the wordmark is 0.62 of the mark's size, as on the web. */
export function Logo({size = 32}: { size?: number }) {
    return (
        <View className="flex-row items-center" style={{gap: 10}} accessible accessibilityLabel="Playarr">
            <View style={{borderRadius: size / 4, overflow: "hidden", borderWidth: 1, borderColor: colors.divider}}>
                <LogoMark size={size}/>
            </View>
            <Text style={{fontSize: Math.round(size * 0.62), lineHeight: Math.round(size * 0.8), fontWeight: "800", color: colors.foreground, letterSpacing: -0.4}}>
                Play<Text style={{color: GREEN}}>arr</Text>
            </Text>
        </View>
    );
}
