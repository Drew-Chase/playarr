// The Watch together button of a details page's header: a party with what
// Play plays (the movie, the episode, a show's or season's next episode),
// open to everyone, and the player paused on it, as the phone's button does
// (useWatchTogether in @playarr/app-native). Already in a party, the party
// switches to it. Signed out (sample titles) it says so.
import {useNavigation} from "expo-router";
import {toast} from "@playarr/ui-native";
import {useSession, useWatchTogether} from "@playarr/app-native";
import {type HeaderAction, useTvNav} from "../ui";

export function usePartyAction(target: { ratingKey: string } | null | undefined): HeaderAction {
    const nav = useTvNav();
    const navigation = useNavigation();
    const {state} = useSession();
    // Not over another screen opened meanwhile (a cast member's page)
    const together = useWatchTogether(key => {
        if (navigation.isFocused()) nav.play(key);
    });
    return {
        key: "party", icon: "mdi:account-group",
        label: together.inParty ? "Watch in your party" : "Watch together",
        isLoading: together.busy, active: together.inParty,
        onPress: () => {
            if (state.status !== "signed-in") toast("Sign in to your Playarr server to watch together");
            else if (!target) toast("Nothing to play in this title yet");
            else void together.start(target.ratingKey);
        },
    };
}
