// Requests, opened from the account menu (Requests, or My requests for people
// who only ask): Discover, yours, and the ones to approve. Pushed over the
// screen it opened from; Back pops it.
import {useSession} from "@playarr/app-native";
import {SignInFirst} from "../src/lists/parts";
import {RequestsScreen} from "../src/requests/RequestsScreen";

export default function Screen() {
    const {state} = useSession();
    return state.status === "signed-in" ? <RequestsScreen/>
        : <SignInFirst title="Requests" icon="mdi:movie-open-plus" text="Requests for movies and shows are kept on your Playarr server."/>;
}
