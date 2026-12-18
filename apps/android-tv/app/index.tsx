// Home. Back here doesn't leave at once: the first press puts focus on the
// side rail, the next asks "Exit Playarr?" (a Dialog, which closes on Back
// itself). Signed in it shows the server's titles; before signing in, sample
// ones to look around with.
import {useState} from "react";
import {BackHandler} from "react-native";
import {useIsFocused} from "expo-router";
import {Dialog} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {LiveHome} from "../src/home/LiveHome";
import {SampleHome} from "../src/home/SampleHome";
import {useRail} from "../src/Rail";
import {useBackHandler} from "../src/tv";

export default function Home() {
    const {state} = useSession();
    const {focusRail, railFocused} = useRail();
    const isFocused = useIsFocused();
    const [exit, setExit] = useState(false);
    useBackHandler(() => {
        if (railFocused) setExit(true);
        else focusRail();
        return true;
    }, isFocused && !exit);
    return (
        <>
            {state.status === "signed-in" ? <LiveHome/> : <SampleHome/>}
            <Dialog isOpen={exit} onClose={() => setExit(false)} title="Exit Playarr?"
                    actions={[
                        {label: "Cancel", onPress: () => setExit(false)},
                        {label: "Exit", primary: true, onPress: () => BackHandler.exitApp()},
                    ]}/>
        </>
    );
}
