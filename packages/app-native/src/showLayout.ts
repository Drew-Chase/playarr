// How a show's seasons and a season's episodes are laid out, kept on the
// device like the Continue Watching picture (homeArt.ts). Seasons show as a
// grid of season cards (the default, as the web's show page) or as a row of
// chips above the chosen season's episodes; episodes as a grid of cards (the
// default) or as one row. The TV lists both under This TV › Appearance.
import {useEffect, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";

export type SeasonsLayout = "cards" | "chips";
export type EpisodesLayout = "grid" | "row";

/** A choice kept in SecureStore, read once and shared by every component that uses it. */
function devicePref<T extends string>(key: string, fallback: T, values: readonly T[]) {
    let current = fallback;
    let loading: Promise<T> | null = null;
    const listeners = new Set<() => void>();
    const emit = () => listeners.forEach(l => l());
    const load = () => {
        loading ??= SecureStore.getItemAsync(key).then(text => {
            current = values.find(v => v === text) ?? fallback;
            emit();
            return current;
        }).catch(() => current);
        return loading;
    };
    // After the stored value is read, so a quick change isn't overwritten by it
    const save = (value: T) => void load().then(() => {
        current = value;
        emit();
        return SecureStore.setItemAsync(key, value).catch(() => undefined);
    });
    const subscribe = (cb: () => void) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
    };
    const snapshot = () => current;
    return function useDevicePref(): [T, (v: T) => void] {
        useEffect(() => void load(), []);
        return [useSyncExternalStore(subscribe, snapshot), save];
    };
}

/** Seasons as cards (the default) or chips on this device, and a way to change it. */
export const useSeasonsLayout = devicePref<SeasonsLayout>("playarr.show.seasonsLayout", "cards", ["cards", "chips"]);

/** Episodes as a grid (the default) or a row on this device, and a way to change it. */
export const useEpisodesLayout = devicePref<EpisodesLayout>("playarr.show.episodesLayout", "grid", ["grid", "row"]);
