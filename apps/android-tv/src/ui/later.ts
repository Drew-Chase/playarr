// What the browse screens and the player offer before it is built on the TV:
// trailers and editing come in later phases of the TV app. A button
// for one of them stays where it belongs and says so when pressed, so the
// layout and its focus order are final already.
import {toast} from "@playarr/ui-native";

/** The features still to come, by the name a toast gives them. */
export const LATER = {
    trailer: "Trailers",
    edit: "Editing",
} as const;

/** Say that `what` (LATER.trailer, LATER.edit…) comes in a later phase. Never takes focus. */
export function comingLater(what: string) {
    toast(`${what} comes in a later phase of the TV app`);
}

/** The item menu on the sample screens (signed out): there is no server to act on. */
export function sampleMenu() {
    toast("Sign in to use the item menu");
}
