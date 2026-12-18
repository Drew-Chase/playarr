// Search, a top-level screen with the bar: the on-screen keyboard on the
// left, results in rows on the right (src/search). Signed in it searches the
// server and TMDB; before signing in, the sample titles.
import {useSession} from "@playarr/app-native";
import {LiveSearch} from "../src/search/LiveSearch";
import {SampleSearch} from "../src/search/SampleSearch";

export default function Search() {
    const {state} = useSession();
    return state.status === "signed-in" ? <LiveSearch/> : <SampleSearch/>;
}
