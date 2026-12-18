// A playlist's items in order, with Play all and Shuffle. Params: id (rating
// key), title. Pushed over the screen it opened from; Back pops it.
import {useLocalSearchParams} from "expo-router";
import {useSession} from "@playarr/app-native";
import {SignInFirst} from "../../src/lists/parts";
import {PlaylistScreen} from "../../src/lists/Playlist";

export default function Screen() {
    const {id, title} = useLocalSearchParams<{ id: string; title?: string }>();
    const {state} = useSession();
    return state.status === "signed-in" ? <PlaylistScreen key={id} id={id} title={title}/>
        : <SignInFirst title={title ?? "Playlist"} icon="mdi:playlist-play" text="Playlists come from the Plex server you connect to."/>;
}
