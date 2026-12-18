// Your playlists, opened from Home and a library's Playlists tab; each opens
// its items in order. Pushed over the screen it opened from; Back pops it.
import {useSession} from "@playarr/app-native";
import {SignInFirst} from "../src/lists/parts";
import {PlaylistsScreen} from "../src/lists/Playlists";

export default function Screen() {
    const {state} = useSession();
    return state.status === "signed-in" ? <PlaylistsScreen/>
        : <SignInFirst title="Playlists" icon="mdi:playlist-play" text="Your playlists come from the Plex server you connect to."/>;
}
