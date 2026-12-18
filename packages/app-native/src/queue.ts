// The play queue, as on the web (PlayerProvider and usePlayActions): Play
// next and Add to queue from the item menu, Shuffle for shows and seasons, and
// the player going on through it. The queue itself lives in
// @playarr/player-native; opening the player is the app's, so each app
// passes its own way to it.
import type {PlexMediaItem} from "@playarr/core";
import {playableItems, shuffled, useQueue} from "@playarr/player-native";
import {toast} from "@playarr/ui-native";

export {QueueProvider, useQueue} from "@playarr/player-native";

/**
 * Play next, add to the queue, and (for shows and seasons) shuffle, as the
 * web's item menu does. `openPlayer` starts the player on an item, when the
 * queue was empty.
 */
export function usePlayActions(item: PlexMediaItem, openPlayer: (first: PlexMediaItem) => void) {
    const q = useQueue();
    const resolve = async () => {
        try {
            return await playableItems(item);
        } catch {
            toast.error("Couldn't fetch the episodes");
            return [];
        }
    };
    const what = (items: PlexMediaItem[]) => items.length > 1 ? `${items.length} episodes` : item.title;
    return {
        playNext: async () => {
            const items = await resolve();
            if (!items.length) return;
            const fresh = !q.queue.length;
            q.playNext(items);
            toast.success(`Playing ${what(items)} next`);
            if (fresh) openPlayer(items[0]);
        },
        addToQueue: async () => {
            const items = await resolve();
            if (!items.length) return;
            const fresh = !q.queue.length;
            q.addToQueue(items);
            toast.success(`Added ${what(items)} to the queue`);
            if (fresh) openPlayer(items[0]);
        },
        shuffle: item.type === "show" || item.type === "season" ? async () => {
            const items = shuffled(await resolve());
            if (!items.length) return;
            q.clear();
            q.addToQueue(items);
            toast.success(`Shuffled ${items.length} episodes`);
            openPlayer(items[0]);
        } : undefined,
    };
}
