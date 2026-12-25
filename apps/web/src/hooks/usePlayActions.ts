import {useRef} from "react";
import {useLocation, useNavigate} from "react-router-dom";
import {toast} from "sonner";
import type {PlayActions} from "../components/media/ItemMenu.tsx";
import {plexApi} from "@playarr/core";
import type {PlexMediaItem} from "@playarr/core";
import {shuffleArray} from "../lib/utils.ts";
import {usePlayer} from "../providers/PlayerProvider.tsx";

/** Resolve an item to playable queue items. Shows/seasons fetch all child episodes. */
async function resolveQueueItems(item: PlexMediaItem): Promise<PlexMediaItem[]> {
    if (item.type === "movie" || item.type === "episode") {
        return [item];
    }
    if (item.type === "show") {
        try {
            return await plexApi.getAllEpisodes(item.ratingKey);
        } catch {
            toast.error("Failed to fetch episodes");
            return [];
        }
    }
    if (item.type === "season") {
        try {
            return await plexApi.getChildren(item.ratingKey);
        } catch {
            toast.error("Failed to fetch episodes");
            return [];
        }
    }
    return [item];
}

/** Playing and queueing an item from its card. `play` is for cards that ask where to resume. */
export function usePlayActions(item: PlexMediaItem, play?: () => void): PlayActions {
    const navigate = useNavigate();
    const location = useLocation();
    const {addToQueue, playNext, clearQueue, requestPlay, playing} = usePlayer();
    // Through a ref: fetching the episodes takes a while
    const playingRef = useRef(playing);
    playingRef.current = playing;

    const openPlayer = (ratingKey: string) => navigate(`/player/${ratingKey}?from=${encodeURIComponent(location.pathname)}`);
    /** Run `add` with what the item stands for, then open the player unless something plays. */
    const queue = async (add: (items: PlexMediaItem[]) => void, message: (what: string) => string) => {
        const items = await resolveQueueItems(item);
        if (items.length === 0) return;
        add(items);
        toast.success(message(items.length > 1 ? `${items.length} episodes` : item.title));
        if (!playingRef.current) openPlayer(items[0].ratingKey);
    };

    return {
        play: play ?? (async () => {
            const [first] = await resolveQueueItems(item);
            if (first) requestPlay(first, () => openPlayer(first.ratingKey));
        }),
        playNext: () => void queue(playNext, what => `Playing ${what} next`),
        addToQueue: () => void queue(addToQueue, what => `Added ${what} to queue`),
        shuffle: item.type === "show" || item.type === "season" ? async () => {
            const items = shuffleArray(await resolveQueueItems(item));
            if (items.length === 0) return;
            clearQueue();
            addToQueue(items);
            toast.success(`Shuffled ${items.length} episodes into queue`);
            openPlayer(items[0].ratingKey);
        } : undefined,
    };
}
