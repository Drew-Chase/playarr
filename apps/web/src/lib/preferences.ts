import {useCallback, useEffect, useRef, useState} from "react";
import {toast} from "sonner";
import {type Preferences, usePreferences as useCorePreferences, useSavePreference as useCoreSavePreference} from "@playarr/core";
import {useAuth} from "../providers/AuthProvider.tsx";

// The preferences themselves live in @playarr/core, shared with the apps.
export {arrange, HOME_ROWS, homeRows, navigationLibraries} from "@playarr/core";
export type {HomePrefs, LanguagePrefs, NavigationPrefs, SavedView} from "@playarr/core";

/** The signed-in user's preferences, stored on the server. */
export function usePreferences() {
    const {isAuthenticated} = useAuth();
    return useCorePreferences(isAuthenticated);
}

/** Save (or with `null`, reset) one preference; the UI updates at once. */
export function useSavePreference<K extends keyof Preferences>(key: K) {
    return useCoreSavePreference(key, err => toast.error(`Could not save: ${err.message}`));
}

/**
 * A local copy of a saved order to drag around; it follows the saved order
 * whenever that changes. `ref` always holds the latest order, for drop
 * handlers that run before React re-renders.
 */
export function useDraftOrder(saved: string[]) {
    const [order, setOrderState] = useState(saved);
    const ref = useRef(saved);
    const key = saved.join("\n");
    useEffect(() => {
        ref.current = saved;
        setOrderState(saved);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    const setOrder = useCallback((next: string[]) => {
        ref.current = next;
        setOrderState(next);
    }, []);
    return {order, setOrder, ref};
}
