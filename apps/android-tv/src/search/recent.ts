// This TV's last searches, newest first, as the web keeps the browser's: a
// search is remembered once a result of it takes focus, and shown again
// while the field is empty. Kept on the device only.
import {useCallback, useEffect, useState} from "react";
import * as SecureStore from "expo-secure-store";

const KEY = "playarr.recentSearches";
const MAX = 8;

async function load(): Promise<string[]> {
    try {
        const saved = await SecureStore.getItemAsync(KEY);
        const list: unknown = saved ? JSON.parse(saved) : [];
        return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string").slice(0, MAX) : [];
    } catch {
        return [];
    }
}

function save(list: string[]) {
    void SecureStore.setItemAsync(KEY, JSON.stringify(list)).catch(() => {});
}

/** The recent searches, with `remember` (put one first) and `forget` (one, or all). */
export function useRecentSearches() {
    const [recent, setRecent] = useState<string[]>([]);
    useEffect(() => {
        let live = true;
        void load().then(list => {
            if (live) setRecent(list);
        });
        return () => {
            live = false;
        };
    }, []);
    const remember = useCallback((query: string) => {
        const q = query.trim();
        if (q.length < 2) return;
        setRecent(list => {
            // Already first: nothing to write (this runs on every focus move in the results)
            if (list[0]?.toLowerCase() === q.toLowerCase()) return list;
            const next = [q, ...list.filter(r => r.toLowerCase() !== q.toLowerCase())].slice(0, MAX);
            save(next);
            return next;
        });
    }, []);
    const forget = useCallback((query?: string) => {
        setRecent(list => {
            const next = query === undefined ? [] : list.filter(r => r !== query);
            save(next);
            return next;
        });
    }, []);
    return {recent, remember, forget};
}
