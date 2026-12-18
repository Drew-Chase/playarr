// The whole watchlist, opened from Home's Watchlist row and a library's
// Watchlist tab. Pushed over the screen it opened from; Back pops it.
import {useSession} from "@playarr/app-native";
import {SignInFirst} from "../src/lists/parts";
import {WatchlistScreen} from "../src/lists/Watchlist";

export default function Screen() {
    const {state} = useSession();
    return state.status === "signed-in" ? <WatchlistScreen/>
        : <SignInFirst title="Watchlist" icon="mdi:bookmark" text="Your watchlist is kept on your Playarr server, with the movies and shows you saved."/>;
}
