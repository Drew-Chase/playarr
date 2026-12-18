// react-native-tvos's TVFocusGuideView with its ref typed: the top bar sets
// a guide's destinations from code (where Back left focus, the bar's current
// entry), and the only way to focus a view known by its native tag is to
// make it a guide's destination and focus the guide.
import type {ComponentProps, ComponentType, Ref} from "react";
import {TVFocusGuideView} from "react-native";

/** What react-native-tvos adds to a guide's native view. */
export interface GuideHandle {
    /** Native tags or views; the first one still on screen takes focus. */
    setDestinations: (destinations: (number | object)[]) => void;
    requestTVFocus?: () => void;
}

type GuideProps = ComponentProps<typeof TVFocusGuideView> & { ref?: Ref<GuideHandle> };

/** TVFocusGuideView, with a ref (its types leave the ref out). */
export const FocusGuide = TVFocusGuideView as unknown as ComponentType<GuideProps>;

/**
 * Focus the first of `tags` that is still on screen. The guide passes focus
 * straight on, then forgets them, so it never catches the D-pad itself.
 */
export function focusTags(guide: GuideHandle | null, tags: number[]) {
    if (!guide || !tags.length) return;
    guide.setDestinations(tags);
    guide.requestTVFocus?.();
    guide.setDestinations([]);
}
