// Servers this app has used before, newest first, so a TV (or a phone) can
// pick one again without finding or typing it. Kept in secure storage with the
// session; only addresses and names, never tokens.
import {useEffect, useState} from "react";
import * as SecureStore from "expo-secure-store";
import type {Server} from "./session";

const KEY_RECENT = "playarr.recentServers";
/** Enough to switch between home and a friend's; secure storage values should stay small. */
const MAX_RECENT = 5;

export async function loadRecentServers(): Promise<Server[]> {
    try {
        const saved = await SecureStore.getItemAsync(KEY_RECENT);
        const list: unknown = saved ? JSON.parse(saved) : [];
        return Array.isArray(list) ? list.filter((s): s is Server => typeof s?.url === "string") : [];
    } catch {
        return [];
    }
}

/** Put a server first in the recent list. */
export async function rememberServer(server: Server): Promise<void> {
    const list = (await loadRecentServers()).filter(s => s.url !== server.url);
    const entry: Server = {url: server.url, name: server.name, version: server.version};
    await SecureStore.setItemAsync(KEY_RECENT, JSON.stringify([entry, ...list].slice(0, MAX_RECENT))).catch(() => {});
}

/** Take a server off the recent list. */
export async function forgetRecentServer(url: string): Promise<void> {
    const list = (await loadRecentServers()).filter(s => s.url !== url);
    await SecureStore.setItemAsync(KEY_RECENT, JSON.stringify(list)).catch(() => {});
}

/** The recent servers, loaded once per mount; `forget` drops one from the list and storage. */
export function useRecentServers() {
    const [servers, setServers] = useState<Server[]>([]);
    const [loaded, setLoaded] = useState(false);
    useEffect(() => {
        let live = true;
        void loadRecentServers().then(list => {
            if (!live) return;
            setServers(list);
            setLoaded(true);
        });
        return () => {
            live = false;
        };
    }, []);
    const forget = (url: string) => {
        setServers(list => list.filter(s => s.url !== url));
        void forgetRecentServer(url);
    };
    return {servers, loaded, forget};
}
