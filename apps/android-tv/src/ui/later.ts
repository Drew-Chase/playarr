// The sample screens (signed out) show the real layout with no server behind
// it, so the item menu has nothing to act on there.
import {toast} from "@playarr/ui-native";

/** The item menu on the sample screens (signed out): there is no server to act on. */
export function sampleMenu() {
    toast("Sign in to use the item menu");
}
