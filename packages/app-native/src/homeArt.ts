// Which picture Continue Watching shows, kept on the device like the web's
// toggle on its Continue Watching row (localStorage
// "playarr-view-continue-watching-v2": "portrait" or "landscape"). "poster"
// (the default) shows an episode with its show's poster in a portrait card;
// "thumbnail" shows the episode's own still in a 16:9 card. The phone lists
// it under This phone › Appearance, the TV under This TV › Appearance.
import {useEffect, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";
import type {PlexMediaItem} from "@playarr/core";

export type ContinueWatchingArt = "poster" | "thumbnail";

export const DEFAULT_CONTINUE_WATCHING_ART: ContinueWatchingArt = "poster";

const KEY = "playarr.home.continueWatchingArt";

let current: ContinueWatchingArt = DEFAULT_CONTINUE_WATCHING_ART;
let loading: Promise<ContinueWatchingArt> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

const parse = (text: string | null): ContinueWatchingArt => text === "thumbnail" ? "thumbnail" : "poster";

function load(): Promise<ContinueWatchingArt> {
    loading ??= SecureStore.getItemAsync(KEY).then(text => {
        current = parse(text);
        emit();
        return current;
    }).catch(() => current);
    return loading;
}

function save(value: ContinueWatchingArt) {
    // After the stored value is read, so a quick change isn't overwritten by it
    void load().then(() => {
        current = value;
        emit();
        return SecureStore.setItemAsync(KEY, value).catch(() => undefined);
    });
}

function subscribe(cb: () => void) {
    listeners.add(cb);
    return () => void listeners.delete(cb);
}

const snapshot = () => current;

/** The picture Continue Watching shows on this device, and a way to change it (applies at once everywhere it's used). */
export function useContinueWatchingArt(): [ContinueWatchingArt, (v: ContinueWatchingArt) => void] {
    useEffect(() => void load(), []);
    return [useSyncExternalStore(subscribe, snapshot), save];
}

/**
 * The image a Continue Watching card shows for an item, as the web's MediaCard
 * picks it. `key` is the rating key the image belongs to (the show's for an
 * episode's poster), `path` its Plex image path for `art()`, and `wide`
 * whether it is a 16:9 picture (a LandscapeCard) rather than a 2:3 poster.
 */
export function continueWatchingImage(item: PlexMediaItem, art: ContinueWatchingArt): { key: string; path?: string; wide: boolean } {
    const episode = item.type === "episode";
    if (art === "thumbnail") {
        // An episode's still, else the show's backdrop; a movie's backdrop, else its poster
        const path = episode ? item.thumb || item.art : item.art || item.thumb;
        return {key: item.ratingKey, path: path || undefined, wide: true};
    }
    if (episode && item.grandparentThumb)
        return {key: item.grandparentRatingKey || item.ratingKey, path: item.grandparentThumb, wide: false};
    return {key: item.ratingKey, path: item.thumb || undefined, wide: false};
}
