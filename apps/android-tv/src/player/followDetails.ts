// Back from the player after it moved on to another title. The player
// replaces itself with the next title (Up next, the Episodes panel, the
// queue, a watch party's host), so Back still leaves it, as on the phone.
// But the page under it was the previous title's: Back landed on the
// episode already watched. When the page right under the player is the
// details page of what was playing, it moves along to the new title, so
// Back lands on what was just watched. Any other page under it (a show's
// page, a season's, Home) stays as it was.
import {useCallback} from "react";
import {useNavigation} from "expo-router";

interface StackRoute {
    key: string;
    name: string;
    params?: Record<string, unknown>;
}

/** Call with the title about to replace `playing`, before the player replaces itself. */
export function useFollowDetails(playing: string) {
    const navigation = useNavigation();
    return useCallback((next: string) => {
        if (next === playing) return;
        const state = navigation.getState() as { index: number; routes: StackRoute[] } | undefined;
        if (!state) return;
        const below = state.routes[state.index - 1];
        if (!state.routes[state.index]?.name.startsWith("player") || below?.name !== "item/[id]" || below.params?.id !== playing) return;
        // The title param was the old one's; the page reads the new title's own
        navigation.dispatch({type: "SET_PARAMS", payload: {params: {id: next, title: undefined}}, source: below.key});
    }, [navigation, playing]);
}
