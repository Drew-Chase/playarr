// The play queue, as on the web (PlayerProvider): Play next and Add to queue,
// Shuffle for shows and seasons, and the player going on through it. It lives
// as long as the app does. Opening the player and the toasts stay in the app.
import {createContext, type ReactNode, useCallback, useContext, useMemo, useState} from "react";
import {plexApi, type PlexMediaItem} from "@playarr/core";

export interface Queue {
    queue: PlexMediaItem[];
    /** Where in the queue the player is; -1 before it starts. */
    index: number;
    addToQueue: (items: PlexMediaItem[]) => void;
    playNext: (items: PlexMediaItem[]) => void;
    remove: (index: number) => void;
    clear: () => void;
    /** The player opened this title: point the queue at it, if it's there. */
    sync: (ratingKey: string) => void;
    /** The player goes on to the next (1) or back to the previous (-1) title of the queue. */
    step: (by: 1 | -1) => void;
    /** What comes after the title playing, from the queue. */
    upNext: PlexMediaItem | undefined;
}

const QueueContext = createContext<Queue | null>(null);

/** `owner` is whose queue it is (a server and user): another one starts with an empty queue. */
export function QueueProvider({owner = "", children}: { owner?: string; children?: ReactNode }) {
    const [queue, setQueue] = useState<PlexMediaItem[]>([]);
    const [index, setIndex] = useState(-1);
    const [ownedBy, setOwnedBy] = useState(owner);
    if (ownedBy !== owner) {
        setOwnedBy(owner);
        setQueue([]);
        setIndex(-1);
    }

    const addToQueue = useCallback((items: PlexMediaItem[]) => setQueue(q => [...q, ...items]), []);
    const playNext = useCallback((items: PlexMediaItem[]) => setQueue(q => {
        const at = index >= 0 ? index + 1 : 0;
        return [...q.slice(0, at), ...items, ...q.slice(at)];
    }), [index]);
    const remove = useCallback((i: number) => {
        setQueue(q => q.filter((_, n) => n !== i));
        setIndex(cur => i < cur ? cur - 1 : cur);
    }, []);
    const clear = useCallback(() => {
        setQueue([]);
        setIndex(-1);
    }, []);
    const sync = useCallback((ratingKey: string) => {
        setQueue(q => {
            setIndex(cur => {
                // A title can be in the queue more than once: stay on it, else take the next one ahead
                if (q[cur]?.ratingKey === ratingKey) return cur;
                const ahead = q.findIndex((i, n) => n > cur && i.ratingKey === ratingKey);
                const at = ahead >= 0 ? ahead : q.findIndex(i => i.ratingKey === ratingKey);
                return at >= 0 ? at : cur;
            });
            return q;
        });
    }, []);
    const step = useCallback((by: 1 | -1) => setIndex(cur => cur + by), []);

    const value = useMemo<Queue>(() => ({
        queue, index, addToQueue, playNext, remove, clear, sync, step,
        upNext: index >= 0 ? queue[index + 1] : undefined,
    }), [queue, index, addToQueue, playNext, remove, clear, sync, step]);
    return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useQueue(): Queue {
    const q = useContext(QueueContext);
    if (!q) throw new Error("useQueue needs QueueProvider");
    return q;
}

/** What an item stands for in a queue: a show or season is its episodes. */
export async function playableItems(item: PlexMediaItem): Promise<PlexMediaItem[]> {
    if (item.type === "show") return plexApi.getAllEpisodes(item.ratingKey);
    if (item.type === "season") return plexApi.getChildren(item.ratingKey);
    return [item];
}

export function shuffled<T>(items: T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}
