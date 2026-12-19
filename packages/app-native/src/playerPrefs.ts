// More of the player's options kept on the device, beside playbackPrefs: the
// ones the web keeps per browser in Settings › Playback that the apps gained
// later. Cinema trailers before a movie (the web's lib/cinema.ts) and
// skipping recaps by themselves (the web's useAutoSkip("recap")). Never sent
// to a watch party. The TV lists them under This TV › Playback; the phone
// can add them to its Playback section with no change here.
import {useEffect, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";

/** The most cinema trailers to play before a movie, as on the web. */
export const MAX_CINEMA_TRAILERS = 5;

export interface PlayerPrefs {
    /** Cinema trailers (and the server's pre-roll) before a movie started from the beginning; 0 for none. */
    cinemaTrailers: number;
    /** Skip a "Previously on…" recap after a short countdown. */
    autoSkipRecap: boolean;
}

export const DEFAULT_PLAYER_PREFS: PlayerPrefs = {cinemaTrailers: 0, autoSkipRecap: false};

const KEY = "playarr.player.prefs";

let current = DEFAULT_PLAYER_PREFS;
let loading: Promise<PlayerPrefs> | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

function parse(text: string | null): PlayerPrefs {
    try {
        const raw = text ? JSON.parse(text) as Partial<PlayerPrefs> : {};
        const n = Number(raw.cinemaTrailers);
        return {
            cinemaTrailers: Number.isInteger(n) && n >= 0 && n <= MAX_CINEMA_TRAILERS ? n : 0,
            autoSkipRecap: raw.autoSkipRecap === true,
        };
    } catch {
        return DEFAULT_PLAYER_PREFS;
    }
}

/** The saved options, read once from storage. */
export function loadPlayerPrefs(): Promise<PlayerPrefs> {
    loading ??= SecureStore.getItemAsync(KEY).then(text => {
        current = parse(text);
        emit();
        return current;
    }).catch(() => current).finally(() => {
        loaded = true;
    });
    return loading;
}

/** Whether the saved options have been read, so the player needs no wait for them. */
export function playerPrefsLoaded(): boolean {
    return loaded;
}

/** Change some options: they apply at once and are written to storage. */
export function savePlayerPrefs(patch: Partial<PlayerPrefs>) {
    // After the stored options are read, so a quick change doesn't overwrite them with defaults
    void loadPlayerPrefs().then(() => {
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

export function usePlayerPrefs(): PlayerPrefs {
    useEffect(() => void loadPlayerPrefs(), []);
    return useSyncExternalStore(subscribe, snapshot);
}
