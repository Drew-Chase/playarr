// Moving focus from code, such as Back on Home putting focus on the side
// rail. react-native-tvos adds requestTVFocus() to every native view; its
// types don't say so, hence the narrow cast.
import type {RefObject} from "react";
import type {FocusableHandle} from "@playarr/ui-native";

export function requestFocus(ref: RefObject<FocusableHandle | null>) {
    (ref.current as unknown as { requestTVFocus?: () => void } | null)?.requestTVFocus?.();
}
