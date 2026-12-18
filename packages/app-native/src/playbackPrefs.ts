// The player options of an app, kept on the device in secure storage (the web
// keeps its own in the browser). Read by Settings › Playback and by the player.
// The phone lists them under "This phone", the TV under "This TV".
import {useEffect, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";
import {QUALITIES, type Quality} from "@playarr/player-native";

export interface PlaybackPrefs {
    /** The quality a video starts in; the player still falls back when the device can't play it. */
    quality: Quality;
    /** Skip an intro after a short countdown. */
    autoSkipIntro: boolean;
    /** Go on to the next episode or queued title when one ends. */
    autoNext: boolean;
}

export const DEFAULT_PLAYBACK: PlaybackPrefs = {quality: "original", autoSkipIntro: false, autoNext: true};

const KEY = "playarr.playback";

let current = DEFAULT_PLAYBACK;
let loading: Promise<PlaybackPrefs> | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(l => l());

function parse(text: string | null): PlaybackPrefs {
    try {
        const raw = text ? JSON.parse(text) as Partial<PlaybackPrefs> : {};
        return {
            quality: QUALITIES.some(q => q.key === raw.quality) ? raw.quality as Quality : DEFAULT_PLAYBACK.quality,
            autoSkipIntro: raw.autoSkipIntro === true,
            autoNext: raw.autoNext !== false,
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
    }).catch(() => current);
    return loading;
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
