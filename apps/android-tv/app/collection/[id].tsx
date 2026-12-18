// A collection's titles, with Play and Shuffle. Params: id (rating key),
// title. Pushed over the screen it opened from; Back pops it.
import {useLocalSearchParams} from "expo-router";
import {useSession} from "@playarr/app-native";
import {SignInFirst} from "../../src/lists/parts";
import {CollectionScreen} from "../../src/lists/Collection";

export default function Screen() {
    const {id, title} = useLocalSearchParams<{ id: string; title?: string }>();
    const {state} = useSession();
    return state.status === "signed-in" ? <CollectionScreen key={id} id={id} title={title}/>
        : <SignInFirst title={title ?? "Collection"} icon="mdi:folder-multiple-image" text="Collections come from the Plex server you connect to."/>;
}
