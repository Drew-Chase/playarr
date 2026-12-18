// What a section drawn in the hub knows about its place there: which section
// it is (for its title and its web page) and a way to say it has unsaved
// edits, so the hub doesn't swap it for another section's preview and asks
// before throwing the edits away.
import {createContext, useContext, useEffect} from "react";
import type {TvSection} from "./types";
import type {GuideHandle} from "../tv";

export interface HubSection {
    section: TvSection;
    /** Called by SaveBar with whether its edit buffer differs from what is saved. */
    setDirty: (dirty: boolean) => void;
    /** kit's Loading counts itself here (+1 drawn, -1 gone), so the hub moves focus in once there is something to focus. */
    countLoading: (delta: number) => void;
    /**
     * SectionPage hands the hub its body (a focus guide around the rows) as it
     * is drawn (on) and as it goes (off): the hub moves focus into the newest
     * one, so the first focus is a row and never a button above the rows
     * (Android picks the top-most first).
     */
    setBody: (body: GuideHandle, on: boolean) => void;
}

export const HubSectionContext = createContext<HubSection | null>(null);

/** The section being drawn, or null outside the hub. */
export function useHubSection(): HubSection | null {
    return useContext(HubSectionContext);
}

/** Tell the hub this section has unsaved edits (SaveBar does it; a custom save bar can too). */
export function useReportDirty(dirty: boolean) {
    const hub = useHubSection();
    const setDirty = hub?.setDirty;
    useEffect(() => {
        if (!setDirty) return;
        setDirty(dirty);
        return () => setDirty(false);
    }, [dirty, setDirty]);
}
