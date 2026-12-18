// Looking around before signing in: the connect screen can open Home with
// sample titles, so the rail, rows and focus memory can be tried on a TV (or
// the emulator) with no server. Forgotten when the app closes.
import {createContext, type ReactNode, useContext, useMemo, useState} from "react";

interface Preview {
    previewing: boolean;
    setPreviewing: (on: boolean) => void;
}

const PreviewContext = createContext<Preview>({previewing: false, setPreviewing: () => {}});

export function PreviewProvider({children}: { children: ReactNode }) {
    const [previewing, setPreviewing] = useState(false);
    const value = useMemo(() => ({previewing, setPreviewing}), [previewing]);
    return <PreviewContext.Provider value={value}>{children}</PreviewContext.Provider>;
}

export const usePreview = () => useContext(PreviewContext);
