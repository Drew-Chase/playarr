// What plays before and after a title: the queue while the title is in it,
// else the show's episodes, as the web's Player page decides.
import {type PlexMediaItem, useAllEpisodes} from "@playarr/core";
import type {Queue} from "./queue";

export interface Neighbours {
    previous?: PlexMediaItem;
    next?: PlexMediaItem;
    /** Whether they come from the play queue. */
    fromQueue: boolean;
}

/**
 * The titles around one. A queue only leads while the title playing is the
 * one it points at, so an old queue doesn't take over something started
 * elsewhere.
 */
export function neighbours(id: string, item: PlexMediaItem | undefined, queue: Pick<Queue, "queue" | "index"> | null, episodes: PlexMediaItem[] | undefined): Neighbours {
    if (queue && queue.index >= 0 && queue.queue[queue.index]?.ratingKey === id) {
        return {previous: queue.queue[queue.index - 1], next: queue.queue[queue.index + 1], fromQueue: true};
    }
    if (!item || item.type !== "episode" || !episodes) return {fromQueue: false};
    const i = episodes.findIndex(e => e.ratingKey === item.ratingKey);
    if (i < 0) return {fromQueue: false};
    return {previous: episodes[i - 1], next: episodes[i + 1], fromQueue: false};
}

/** The titles around the one playing, with the show's episodes fetched when it is an episode. */
export function useNeighbours(id: string, item: PlexMediaItem | undefined, queue: Pick<Queue, "queue" | "index"> | null): Neighbours {
    const {data: episodes} = useAllEpisodes(item?.type === "episode" ? item.grandparentRatingKey ?? "" : "");
    return neighbours(id, item, queue, episodes);
}
