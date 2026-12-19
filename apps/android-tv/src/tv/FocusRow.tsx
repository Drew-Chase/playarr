// Focus memory for a group of focusables, such as one row of cards. Coming
// back to the group with the D-pad lands on the card last focused there,
// not on whatever happens to be nearest, which is what Android picks
// without it. Built on react-native-tvos's TVFocusGuideView (autoFocus),
// which react-native's own types don't have, so it lives in the TV app.
import type {ReactNode} from "react";
import {type StyleProp, TVFocusGuideView, type ViewStyle} from "react-native";

export function FocusRow({children, style, onFocusEnter, onFocusLeave, trapRight, trapLeft}: {
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
    /** Focus came into the group from outside (not moves inside it). */
    onFocusEnter?: () => void;
    /** Focus left the group. */
    onFocusLeave?: () => void;
    /**
     * Right from the row's last item stays on it. For a row of buttons with
     * nothing beside it: without it Android sends focus to whatever lies
     * furthest that way, such as a card in the row below.
     */
    trapRight?: boolean;
    /** Left from the row's first item stays on it (not for a row with a side menu to its left). */
    trapLeft?: boolean;
}) {
    return (
        <TVFocusGuideView autoFocus style={style} onFocusEnter={onFocusEnter} onFocusLeave={onFocusLeave}
                          trapFocusRight={trapRight} trapFocusLeft={trapLeft}>
            {children}
        </TVFocusGuideView>
    );
}
