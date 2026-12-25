import {useCallback, useEffect, useRef, useState} from "react";
import type {PlexMediaItem} from "@playarr/core";

const KEY = "playarr-theme-music";
const EVENT = "playarr-theme-music-change";

export interface ThemeMusicPrefs {
    /** Play a title's theme song on its detail page. */
    enabled: boolean;
    /** 0 to 1. */
    volume: number;
}

const DEFAULTS: ThemeMusicPrefs = {enabled: true, volume: 0.3};

function read(): ThemeMusicPrefs {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
        return {
            enabled: typeof v?.enabled === "boolean" ? v.enabled : DEFAULTS.enabled,
            volume: typeof v?.volume === "number" ? Math.min(1, Math.max(0, v.volume)) : DEFAULTS.volume,
        };
    } catch {
        return DEFAULTS;
    }
}

/** This browser's theme music settings, kept in sync across components and tabs. */
export function useThemeMusicPrefs(): [ThemeMusicPrefs, (next: Partial<ThemeMusicPrefs>) => void] {
    const [prefs, setPrefs] = useState(read);
    useEffect(() => {
        const sync = (e: Event) => {
            if (e instanceof StorageEvent && e.key !== null && e.key !== KEY) return;
            setPrefs(read());
        };
        window.addEventListener(EVENT, sync);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(EVENT, sync);
            window.removeEventListener("storage", sync);
        };
    }, []);
    const update = useCallback((next: Partial<ThemeMusicPrefs>) => {
        const merged = {...read(), ...next};
        try {
            localStorage.setItem(KEY, JSON.stringify(merged));
        } catch {
            // storage unavailable; keep it for this page only
        }
        setPrefs(merged);
        window.dispatchEvent(new Event(EVENT));
    }, []);
    return [prefs, update];
}

/** The item whose theme plays for this one: its own, its show's or its season's show's. */
export function themeOwner(item: PlexMediaItem): string | null {
    if (item.theme) return item.ratingKey;
    if (item.parentTheme && item.parentRatingKey) return item.parentRatingKey;
    if (item.grandparentTheme && item.grandparentRatingKey) return item.grandparentRatingKey;
    return null;
}

const FADE_MS = 800;

function fade(audio: HTMLAudioElement, to: number, done?: () => void): () => void {
    const from = audio.volume;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
        const t = Math.min(1, (now - start) / FADE_MS);
        audio.volume = from + (to - from) * t;
        if (t < 1) frame = requestAnimationFrame(step);
        else done?.();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
}

/**
 * Plays the theme song for a detail page, as Plex does: it fades in, plays
 * once, and fades out when the page goes away or a video starts (a trailer,
 * an extra or the player). Returns whether it is playing and a way to stop it.
 */
export function useThemeMusic(item: PlexMediaItem | undefined): { playing: boolean; available: boolean; stop: () => void } {
    const [{enabled, volume}] = useThemeMusicPrefs();
    const owner = item ? themeOwner(item) : null;
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const [playing, setPlaying] = useState(false);

    // A show's seasons and episodes share one song: keep playing while moving between them.
    useEffect(() => {
        if (!owner || !enabled) return;
        // Not over something being watched while this page is browsed
        if ([...document.querySelectorAll("video")].some(v => !v.paused && !v.ended)) return;
        const audio = new Audio(`/api/media/${owner}/theme`);
        audio.volume = 0;
        audioRef.current = audio;
        let cancelFade = () => {};
        const onPlay = () => setPlaying(true);
        const onEnd = () => setPlaying(false);
        audio.addEventListener("playing", onPlay);
        audio.addEventListener("ended", onEnd);
        audio.addEventListener("pause", onEnd);
        audio.addEventListener("error", onEnd);
        audio.play().then(() => {
            cancelFade = fade(audio, volume);
        }).catch(() => {
            // Autoplay refused before any click on the page, or no theme after all.
        });
        // Any video starting on the page takes over.
        const onVideo = (e: Event) => {
            if (e.target instanceof HTMLVideoElement) {
                cancelFade();
                cancelFade = fade(audio, 0, () => audio.pause());
            }
        };
        document.addEventListener("play", onVideo, true);
        return () => {
            document.removeEventListener("play", onVideo, true);
            cancelFade();
            audioRef.current = null;
            setPlaying(false);
            fade(audio, 0, () => {
                audio.pause();
                audio.removeAttribute("src");
                audio.load();
            });
        };
        // Volume changes are applied below without restarting the song.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [owner, enabled]);

    useEffect(() => {
        const audio = audioRef.current;
        if (audio && !audio.paused) audio.volume = volume;
    }, [volume]);

    const stop = useCallback(() => {
        const audio = audioRef.current;
        if (audio) fade(audio, 0, () => audio.pause());
    }, []);

    return {playing, available: !!owner, stop};
}
