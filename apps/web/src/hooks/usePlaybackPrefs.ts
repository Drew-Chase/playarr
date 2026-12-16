import {useCallback, useEffect, useState} from "react";
import type {SkipKind} from "../lib/skipSegments.ts";

const AUTO_SKIP_KEYS: Record<SkipKind, string> = {
    intro: "playarr-auto-skip-intro",
    recap: "playarr-auto-skip-recap",
};

const PREFS_EVENT = "playarr-prefs-change";

function readFlag(key: string): boolean {
    try {
        return localStorage.getItem(key) === "true";
    } catch {
        return false;
    }
}

/**
 * Per-browser auto-skip preference for intros or recaps. Every component using
 * the same kind stays in sync (player timer button and settings switches),
 * including across tabs.
 */
export function useAutoSkip(kind: SkipKind): [boolean, (enabled: boolean) => void] {
    const key = AUTO_SKIP_KEYS[kind];
    const [enabled, setEnabledState] = useState(() => readFlag(key));

    useEffect(() => {
        const sync = (e: Event) => {
            if (e instanceof StorageEvent && e.key !== null && e.key !== key) return;
            setEnabledState(readFlag(key));
        };
        setEnabledState(readFlag(key));
        window.addEventListener(PREFS_EVENT, sync);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(PREFS_EVENT, sync);
            window.removeEventListener("storage", sync);
        };
    }, [key]);

    const setEnabled = useCallback((next: boolean) => {
        setEnabledState(next);
        try {
            localStorage.setItem(key, String(next));
        } catch {
            // storage unavailable; keep in-memory state only
        }
        window.dispatchEvent(new Event(PREFS_EVENT));
    }, [key]);

    return [enabled, setEnabled];
}
