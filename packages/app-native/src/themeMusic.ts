// A title's theme song on its details page, as the web plays it
// (apps/web/src/hooks/useThemeMusic.ts): it fades in quietly, plays once,
// and fades out when the page is left or covered (the player, a trailer,
// another title's page). A show's seasons and episodes share one song, so it
// keeps playing while moving between them. The setting is kept on the device
// (secure storage), as the web keeps it per browser; the TV shows it under
// This TV › Playback.
//
// One song plays at a time, so the player is shared by every page: a page
// claims the song while it is the one on screen and lets go when it isn't.
// A short grace period after letting go means a page replacing itself with
// one of the same show (an episode's page moving to the next episode) never
// restarts the song.
import {useEffect, useSyncExternalStore} from "react";
import * as SecureStore from "expo-secure-store";
import {createVideoPlayer, type VideoPlayer} from "expo-video";
import {apiUrl, authHeaders, type PlexMediaItem} from "@playarr/core";

export interface ThemeMusicPrefs {
    /** Play a title's theme song on its details page. */
    enabled: boolean;
    /** 0 to 1. */
    volume: number;
}

export const DEFAULT_THEME_MUSIC: ThemeMusicPrefs = {enabled: true, volume: 0.3};

/** The volumes the settings offer, 10 % to 100 %. */
export const THEME_MUSIC_VOLUMES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

const KEY = "playarr.themeMusic";

// ---- The setting --------------------------------------------------------

let prefs = DEFAULT_THEME_MUSIC;
let prefsLoaded = false;
let prefsLoading: Promise<ThemeMusicPrefs> | null = null;
const prefListeners = new Set<() => void>();
const emitPrefs = () => prefListeners.forEach(l => l());

function parse(text: string | null): ThemeMusicPrefs {
    try {
        const raw = text ? JSON.parse(text) as Partial<ThemeMusicPrefs> : {};
        return {
            enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_THEME_MUSIC.enabled,
            volume: typeof raw.volume === "number" && Number.isFinite(raw.volume) ? Math.min(1, Math.max(0, raw.volume)) : DEFAULT_THEME_MUSIC.volume,
        };
    } catch {
        return DEFAULT_THEME_MUSIC;
    }
}

/** The saved setting, read once from storage. */
export function loadThemeMusicPrefs(): Promise<ThemeMusicPrefs> {
    prefsLoading ??= SecureStore.getItemAsync(KEY).then(text => parse(text)).catch(() => prefs).then(p => {
        prefs = p;
        prefsLoaded = true;
        emitPrefs();
        return p;
    });
    return prefsLoading;
}

/** Change the setting: it applies at once (to a song playing too) and is written to storage. */
export function saveThemeMusicPrefs(patch: Partial<ThemeMusicPrefs>) {
    void loadThemeMusicPrefs().then(() => {
        prefs = {...prefs, ...patch};
        emitPrefs();
        applyPrefs();
        return SecureStore.setItemAsync(KEY, JSON.stringify(prefs)).catch(() => undefined);
    });
}

function subscribePrefs(cb: () => void) {
    prefListeners.add(cb);
    return () => void prefListeners.delete(cb);
}

/** The theme music setting, kept in step with every screen. */
export function useThemeMusicPrefs(): ThemeMusicPrefs {
    useEffect(() => {
        void loadThemeMusicPrefs();
    }, []);
    return useSyncExternalStore(subscribePrefs, () => prefs);
}

// ---- The song -----------------------------------------------------------

/** The item whose theme plays for this one: its own, its show's (a season's) or its show's (an episode's). */
export function themeOwner(item: PlexMediaItem): string | null {
    if (item.theme) return item.ratingKey;
    if (item.parentTheme && item.parentRatingKey) return item.parentRatingKey;
    if (item.grandparentTheme && item.grandparentRatingKey) return item.grandparentRatingKey;
    return null;
}

const FADE_MS = 800;
const FADE_STEP_MS = 50;
/** How long a song outlives the page that let go of it, for a page of the same show to take it over (ms). */
const GRACE_MS = 400;

interface SongState {
    /** Whose theme is loaded (a rating key), or null. */
    owner: string | null;
    playing: boolean;
}

let song: SongState = {owner: null, playing: false};
const songListeners = new Set<() => void>();

function setSong(next: Partial<SongState>) {
    song = {...song, ...next};
    songListeners.forEach(l => l());
}

let player: VideoPlayer | null = null;
let playerSubs: { remove: () => void }[] = [];
/** How many pages on screen hold the current song. */
let holders = 0;
let fadeTimer: ReturnType<typeof setInterval> | null = null;
let graceTimer: ReturnType<typeof setTimeout> | null = null;
/** The song is fading out to be let go (no page holds it any more). */
let leaving = false;

function cancelFade() {
    if (fadeTimer) clearInterval(fadeTimer);
    fadeTimer = null;
}

/** Move the volume to `to` over FADE_MS, then call `done`. */
function fade(p: VideoPlayer, to: number, done?: () => void) {
    cancelFade();
    const from = p.volume;
    const steps = Math.max(1, Math.round(FADE_MS / FADE_STEP_MS));
    let step = 0;
    fadeTimer = setInterval(() => {
        step += 1;
        try {
            p.volume = from + (to - from) * Math.min(1, step / steps);
        } catch {
            // released under us
        }
        if (step >= steps) {
            cancelFade();
            done?.();
        }
    }, FADE_STEP_MS);
}

/** Let the current player go at once. */
function unload() {
    cancelFade();
    leaving = false;
    playerSubs.forEach(s => s.remove());
    playerSubs = [];
    const p = player;
    player = null;
    if (p) {
        try {
            p.pause();
            p.release();
        } catch {
            // already gone
        }
    }
    setSong({owner: null, playing: false});
}

/** Fade the current song out, then let it go. */
function fadeOutAndUnload() {
    const p = player;
    if (!p) return unload();
    leaving = true;
    fade(p, 0, unload);
}

function start(owner: string) {
    unload();
    const p = createVideoPlayer({uri: apiUrl(`/media/${encodeURIComponent(owner)}/theme`), headers: authHeaders()});
    player = p;
    p.loop = false;
    p.volume = 0;
    p.showNowPlayingNotification = false;
    p.staysActiveInBackground = false;
    playerSubs = [
        p.addListener("playingChange", e => setSong({playing: e.isPlaying})),
        p.addListener("playToEnd", () => setSong({playing: false})),
        // No theme after all, or the server can't reach Plex: say nothing
        p.addListener("statusChange", e => e.status === "error" && setSong({playing: false})),
    ];
    setSong({owner, playing: false});
    p.play();
    fade(p, prefs.volume);
}

/** A page on screen wants `owner`'s song. */
function claim(owner: string) {
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = null;
    // A song already fading out to go (the page came back within the fade) starts over rather than dying while held
    if (song.owner === owner && player && !leaving) {
        holders += 1;
        return;
    }
    holders = 1;
    start(owner);
}

/** A page holding `owner`'s song is gone or covered. */
function release(owner: string) {
    if (song.owner !== owner) return;
    holders = Math.max(0, holders - 1);
    if (holders > 0) return;
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = setTimeout(() => {
        graceTimer = null;
        if (holders === 0) fadeOutAndUnload();
    }, GRACE_MS);
}

/** The setting changed: a song playing follows it. */
function applyPrefs() {
    if (!player) return;
    if (!prefs.enabled) return fadeOutAndUnload();
    if (song.playing && !fadeTimer) player.volume = prefs.volume;
}

/** Stop the song for now (it starts again on another show's page). */
export function stopThemeMusic() {
    const p = player;
    if (!p) return;
    // The player stays (paused), so the same show's other pages don't start it again
    fade(p, 0, () => {
        try {
            p.pause();
        } catch {
            // already gone
        }
    });
}

/** Play the current page's song again from the start. */
function replayThemeMusic() {
    const p = player;
    if (!p) return;
    cancelFade();
    p.volume = 0;
    p.replay();
    p.play();
    fade(p, prefs.volume);
}

function subscribeSong(cb: () => void) {
    songListeners.add(cb);
    return () => void songListeners.delete(cb);
}

/**
 * Plays `item`'s theme song while `active` (the page is the one on screen):
 * pass the screen's focus, so the player or another page pushed over it
 * fades it out. Respects the setting. Returns whether a song exists for the
 * item, whether it plays, and a toggle: stop it, play it again, or (with
 * the setting off) turn the setting on.
 */
export function useThemeMusic(item: PlexMediaItem | undefined, active: boolean) {
    const {enabled} = useThemeMusicPrefs();
    const ready = useSyncExternalStore(subscribePrefs, () => prefsLoaded);
    const owner = item ? themeOwner(item) : null;
    const state = useSyncExternalStore(subscribeSong, () => song);

    useEffect(() => {
        if (!owner || !enabled || !active || !ready) return;
        claim(owner);
        return () => release(owner);
    }, [owner, enabled, active, ready]);

    const mine = !!owner && state.owner === owner;
    const playing = mine && state.playing;
    return {
        /** The item (or its show) has a theme song. */
        available: !!owner,
        enabled,
        playing,
        /** Stop it while playing; play it again when stopped or over; turn the setting on when off. */
        toggle: () => {
            if (!enabled) return saveThemeMusicPrefs({enabled: true});
            if (playing) return stopThemeMusic();
            if (mine) replayThemeMusic();
        },
    };
}
