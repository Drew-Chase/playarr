import {useLocation, useNavigate} from "react-router-dom";
import {toast} from "sonner";
import type {PlayActions} from "../components/media/ItemMenu.tsx";
import {isMusic, music} from "../lib/music.ts";
import {plexApi} from "../lib/plex.ts";
import type {PlexMediaItem} from "../lib/types.ts";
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

/** The tracks behind an artist, album or track. */
async function resolveTracks(item: PlexMediaItem): Promise<PlexMediaItem[]> {
    if (item.type === "track") return [item];
    try {
        const tracks = await (item.type === "artist" ? plexApi.getAllEpisodes(item.ratingKey) : plexApi.getChildren(item.ratingKey)) ?? [];
        if (!tracks.length) toast.error(`"${item.title}" has no tracks`);
        return tracks;
    } catch {
        toast.error("Failed to fetch the tracks");
        return [];
    }
}

function musicActions(item: PlexMediaItem, play?: () => void): PlayActions {
    const queue = async (add: (tracks: PlexMediaItem[]) => void, message: (what: string) => string) => {
        const tracks = await resolveTracks(item);
        if (!tracks.length) return;
        add(tracks);
        toast.success(message(tracks.length > 1 ? `${tracks.length} tracks` : item.title));
    };
    return {
        play: play ?? (async () => music.play(await resolveTracks(item))),
        playNext: () => void queue(music.playNext, what => `Playing ${what} next`),
        addToQueue: () => void queue(music.enqueue, what => `Added ${what} to queue`),
        shuffle: item.type === "track" ? undefined : async () => music.play(await resolveTracks(item), 0, true),
    };
}

/** Playing and queueing an item from its card. `play` is for cards that ask where to resume. */
export function usePlayActions(item: PlexMediaItem, play?: () => void): PlayActions {
    const navigate = useNavigate();
    const location = useLocation();
    const {addToQueue, playNext, clearQueue, requestPlay} = usePlayer();

    const openPlayer = (ratingKey: string) => navigate(`/player/${ratingKey}?from=${encodeURIComponent(location.pathname)}`);
    if (isMusic(item)) return musicActions(item, play);

    /** Run `add` with what the item stands for, then open the player unless it's open. */
    const queue = async (add: (items: PlexMediaItem[]) => void, message: (what: string) => string) => {
        const items = await resolveQueueItems(item);
        if (items.length === 0) return;
        add(items);
        toast.success(message(items.length > 1 ? `${items.length} episodes` : item.title));
        if (!location.pathname.startsWith("/player/")) openPlayer(items[0].ratingKey);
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
