// The player options of an app, kept on the device in secure storage (the web
// keeps its own in the browser). Read by Settings › Playback and by the player.
// The phone lists them under "This phone", the TV under "This TV".
import {useEffect, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";
import {MAX_HEIGHTS, type MaxHeight, QUALITIES, type Quality} from "@playarr/player-native";

export interface PlaybackPrefs {
    /** The quality a video starts in; the player still falls back when the device can't play it. */
    quality: Quality;
    /** Skip an intro after a short countdown. */
    autoSkipIntro: boolean;
    /** Go on to the next episode or queued title when one ends. */
    autoNext: boolean;
    /**
     * The tallest picture this device plays as it is (pixels); a taller file
     * is transcoded down. The TV offers it ("This TV"); the phone leaves it
     * unset, so it plays what it decodes.
     */
    maxHeight: MaxHeight;
}

export const DEFAULT_PLAYBACK: PlaybackPrefs = {quality: "original", autoSkipIntro: false, autoNext: true, maxHeight: null};

const KEY = "playarr.playback";

let current = DEFAULT_PLAYBACK;
let loading: Promise<PlaybackPrefs> | null = null;
let loaded = false;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(l => l());

function parse(text: string | null): PlaybackPrefs {
    try {
        const raw = text ? JSON.parse(text) as Partial<PlaybackPrefs> : {};
        return {
            quality: QUALITIES.some(q => q.key === raw.quality) ? raw.quality as Quality : DEFAULT_PLAYBACK.quality,
            autoSkipIntro: raw.autoSkipIntro === true,
            autoNext: raw.autoNext !== false,
            maxHeight: MAX_HEIGHTS.find(h => h.key === raw.maxHeight)?.key ?? null,
        };
    } catch {
        return DEFAULT_PLAYBACK;
    }
}

/** The saved options, read once from storage. */
export function loadPlaybackPrefs(): Promise<PlaybackPrefs> {
    loading ??= SecureStore.getItemAsync(KEY).then(text => {
        current = parse(text);
        emit();
        return current;
    }).catch(() => current).finally(() => {
        loaded = true;
    });
    return loading;
}

/** Whether the saved options have been read, so a screen needs no wait for them. */
export function playbackPrefsLoaded(): boolean {
    return loaded;
}

/** Change some options: they apply at once and are written to storage. */
export function savePlaybackPrefs(patch: Partial<PlaybackPrefs>) {
    // After the stored options are read, so a quick change doesn't overwrite them with defaults
    void loadPlaybackPrefs().then(() => {
        current = {...current, ...patch};
        emit();
        return SecureStore.setItemAsync(KEY, JSON.stringify(current)).catch(() => undefined);
    });
}

function subscribe(cb: () => void) {
    listeners.add(cb);
    return () => void listeners.delete(cb);
}

const snapshot = () => current;

export function usePlaybackPrefs(): PlaybackPrefs {
    useEffect(() => void loadPlaybackPrefs(), []);
    return useSyncExternalStore(subscribe, snapshot);
}
