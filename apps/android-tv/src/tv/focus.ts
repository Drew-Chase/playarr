// Moving focus from code, such as Back putting focus on the top bar.
// react-native-tvos adds requestTVFocus() to every native view; its types
// don't say so, hence the narrow casts.
import type {RefObject} from "react";
import type {FocusableHandle} from "@playarr/ui-native";

/** Focus a native view, such as a Focusable's. */
export function focusNode(node: unknown) {
    (node as { requestTVFocus?: () => void } | null)?.requestTVFocus?.();
}

export function requestFocus(ref: RefObject<FocusableHandle | null>) {
    focusNode(ref.current);
}
