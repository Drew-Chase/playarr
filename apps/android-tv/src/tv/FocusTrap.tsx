// Keeps D-pad focus inside a part of the screen, such as the player's
// controls or a panel drawn without a Modal, so pressing past its edge does
// nothing instead of jumping behind it. Modals (Dialog, SidePanel, Sheet)
// already keep focus by themselves.
import type {ReactNode} from "react";
import {type StyleProp, TVFocusGuideView, type ViewStyle} from "react-native";

type Side = "up" | "down" | "left" | "right";

export function FocusTrap({children, style, sides = ["up", "down", "left", "right"], remember = true}: {
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
    /** The edges focus can't leave by; all four by default. */
    sides?: Side[];
    /** Come back to the last focused element inside, as FocusRow does. */
    remember?: boolean;
}) {
    return (
        <TVFocusGuideView style={style} autoFocus={remember}
                          trapFocusUp={sides.includes("up")} trapFocusDown={sides.includes("down")}
                          trapFocusLeft={sides.includes("left")} trapFocusRight={sides.includes("right")}>
            {children}
        </TVFocusGuideView>
    );
}
