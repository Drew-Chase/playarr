// What the browse screens offer before it is built on the TV: the item menu,
// Watch Together and request approvals come in later phases of the TV app
// (the player has its own placeholder route, app/player/[id].tsx). A button
// for one of them stays where it belongs and says so when pressed, so the
// layout and its focus order are final already.
import {toast} from "@playarr/ui-native";

/** The features still to come, by the name a toast gives them. */
export const LATER = {
    menu: "The item menu",
    party: "Watch together",
    approvals: "Approving requests",
    trailer: "Trailers",
    edit: "Editing",
} as const;

/** Say that `what` ("The item menu", LATER.party…) comes in a later phase. Never takes focus. */
export function comingLater(what: string) {
    toast(`${what} comes in a later phase of the TV app`);
}
