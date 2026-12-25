// Looking around before signing in: the connect screen can open Home with
// sample titles, so the top bar, rows and focus memory can be tried on a TV (or
// the emulator) with no server. Forgotten when the app closes.
import {createContext, type ReactNode, useContext, useEffect, useMemo, useState} from "react";
import {useSession} from "@playarr/app-native";

interface Preview {
    previewing: boolean;
    setPreviewing: (on: boolean) => void;
    /** A pretend watch party, so the user menu's Leave and End can be tried. Kept here: the bar is gone while /party is open. */
    inParty: boolean;
    setInParty: (on: boolean) => void;
}

const PreviewContext = createContext<Preview>({previewing: false, setPreviewing: () => {}, inParty: false, setInParty: () => {}});

export function PreviewProvider({children}: { children: ReactNode }) {
    const [previewing, setPreviewing] = useState(false);
    const [inParty, setInParty] = useState(false);
    // Signing in ends it: titles open their real pages, and signing out goes back to /connect
    const {state} = useSession();
    const signedIn = state.status === "signed-in";
    useEffect(() => {
        if (signedIn) setPreviewing(false);
    }, [signedIn]);
    const value = useMemo(() => ({previewing, setPreviewing, inParty, setInParty}), [previewing, inParty]);
    return <PreviewContext.Provider value={value}>{children}</PreviewContext.Provider>;
}

export const usePreview = () => useContext(PreviewContext);
