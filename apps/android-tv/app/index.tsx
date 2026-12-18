// Home. Back here doesn't leave at once: the first press puts focus on the
// top bar's Home, the next asks "Exit Playarr?" (src/nav/NavProvider.tsx,
// as on every top-level screen). Signed in it shows the server's titles;
// before signing in, sample ones to look around with.
import {useSession} from "@playarr/app-native";
import {LiveHome} from "../src/home/LiveHome";
import {SampleHome} from "../src/home/SampleHome";

export default function Home() {
    const {state} = useSession();
    return state.status === "signed-in" ? <LiveHome/> : <SampleHome/>;
}
