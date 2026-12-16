import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import {colors} from "@playarr/theme";

type Glyph = keyof typeof MaterialCommunityIcons.glyphMap;

/**
 * An icon by the web's names: "mdi:play" is Material Design Icons' "play",
 * the same set the web draws with @iconify-icon/react.
 */
export function Icon({icon, size = 20, color = colors.foreground}: { icon: string; size?: number; color?: string }) {
    const name = icon.replace(/^mdi:/, "") as Glyph;
    return <MaterialCommunityIcons name={name} size={size} color={color}/>;
}
