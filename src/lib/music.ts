import Hls from "hls.js";
import {useSyncExternalStore} from "react";
import {plexApi} from "./plex.ts";
import type {PlexMediaItem} from "./types.ts";
import {plexImage, shuffleArray} from "./utils.ts";

/*
 * The music player. It lives outside React, so it keeps playing while pages
 * come and go, and the running time is a store of its own (`useMusicClock`):
 * only what shows the time draws again as it moves.
 *
 * Two audio elements take turns. The next track is loaded into the idle one
 * before the current track ends and started right as it does, which leaves no
 * audible gap.
 */

export type Repeat = "off" | "all" | "one";

/** A track in the queue. The same track can be there twice, hence the id. */
export interface QueueEntry {
    id: number;
    track: PlexMediaItem;
}

export interface MusicState {
    queue: QueueEntry[];
    /** The entry being played; -1 without a queue. */
    index: number;
    playing: boolean;
    /** Waiting for the audio. */
    loading: boolean;
    shuffled: boolean;
    repeat: Repeat;
    /** 0 to 1. */
    volume: number;
    muted: boolean;
}

/** Seconds. */
export interface MusicClock {
    time: number;
    duration: number;
}

/** Titles the music player plays, as opposed to the video player. */
export const isMusic = (item: Pick<PlexMediaItem, "type"> | undefined) =>
    item?.type === "artist" || item?.type === "album" || item?.type === "track";

/** Who performs a track: compilations name someone else than the album's artist. */
export const trackArtist = (t: PlexMediaItem) => t.originalTitle || t.grandparentTitle || "";

/** The page of an artist or album; a track's is its album's. */
export const musicPath = (item: PlexMediaItem) =>
    item.type === "track" && item.parentRatingKey ? `/detail/${item.parentRatingKey}?track=${item.ratingKey}` : `/detail/${item.ratingKey}`;

/** The cover of a track, album or artist at `size` pixels. */
export const coverUrl = (item: PlexMediaItem, size: number) =>
    plexImage(item.type === "track" ? item.parentThumb || item.thumb || item.grandparentThumb : item.thumb, size, size);

/* Delivery ──────────────────────────────────────────────────────────────── */

const PLAYS = new Map<string, boolean>();

/** The type of a file for `canPlayType`, or null for what no browser knows. */
function mimeType(container = "", codec = ""): string | null {
    switch (container.toLowerCase()) {
        case "mp3":
            return "audio/mpeg";
        case "flac":
            return "audio/flac";
        case "wav":
            return "audio/wav";
        case "aac":
        case "adts":
            return "audio/aac";
        case "mp4":
        case "m4a":
        case "mov":
            return `audio/mp4; codecs="${codec === "aac" ? "mp4a.40.2" : codec}"`;
        case "ogg":
        case "oga":
        case "opus":
            return `audio/ogg; codecs="${codec}"`;
        default:
            return null;
    }
}

/** Where the file itself plays from, when this browser can play it. */
function directUrl(track: PlexMediaItem): string | null {
    const media = track.Media?.[0];
    const key = media?.Part?.[0]?.key;
    const type = mimeType(media?.container, media?.audioCodec);
    if (!key || !type) return null;
    let plays = PLAYS.get(type);
    if (plays === undefined) PLAYS.set(type, plays = document.createElement("audio").canPlayType(type) !== "");
    return plays ? `/api/media/stream-proxy${key}` : null;
}

/** One of the two audio elements, with the track loaded into it. */
class Deck {
    readonly audio = new Audio();
    entry: QueueEntry | null = null;
    /** The file didn't play, so this is Plex's version of it. */
    transcoded = false;
    private hls: Hls | null = null;

    constructor(private readonly onFail: (deck: Deck) => void) {
        this.audio.preload = "auto";
    }

    /** Load a track, from `at` seconds. */
    async load(entry: QueueEntry, at = 0, transcode = false) {
        this.clear();
        this.entry = entry;
        let track = entry.track;
        // Lists leave out the file now and then
        if (!transcode && !track.Media?.[0]?.Part?.[0]?.key) track = await plexApi.getMetadata(track.ratingKey).catch(() => track);
        if (this.entry !== entry) return;
        const file = transcode ? null : directUrl(track);
        this.transcoded = !file;
        if (file) {
            this.audio.src = file;
        } else {
            let url: string;
            try {
                url = (await plexApi.getTrackStream(track.ratingKey)).url;
            } catch {
                if (this.entry === entry) this.onFail(this);
                return;
            }
            if (this.entry !== entry) return;
            if (Hls.isSupported()) {
                const hls = this.hls = new Hls({startPosition: at || -1});
                hls.on(Hls.Events.ERROR, (_, e) => {
                    if (e.fatal && this.hls === hls) this.onFail(this);
                });
                hls.loadSource(url);
                hls.attachMedia(this.audio);
            } else {
                this.audio.src = url;
            }
        }
        if (at) this.audio.currentTime = at;
    }

    clear() {
        this.entry = null;
        this.hls?.destroy();
        this.hls = null;
        this.audio.pause();
        if (this.audio.src) {
            this.audio.removeAttribute("src");
            this.audio.load();
        }
    }
}

/* Player ────────────────────────────────────────────────────────────────── */

const SAVED = "playarr-music";
const VOLUME = "playarr-music-volume";
/** Seconds before the end at which the next track is loaded, and lined up. */
const PRELOAD = 20;
const LINE_UP = 1.5;
/** How long an audio element takes to start, in seconds. */
const START_DELAY = 0.02;
/** Plays counted from this part of a track on, as for videos. */
const PLAYED = 0.9;
/** After this many tracks in a row that don't play, something else is wrong. */
const MAX_FAILURES = 3;

let nextId = 1;
const entries = (tracks: PlexMediaItem[]): QueueEntry[] => tracks.map(track => ({id: nextId++, track}));

function savedVolume(): { volume: number; muted: boolean } {
    try {
        const v = JSON.parse(localStorage.getItem(VOLUME) ?? "") as { volume?: number; muted?: boolean };
        return {volume: Math.min(1, Math.max(0, Number(v.volume ?? 1) || 0)), muted: !!v.muted};
    } catch {
        return {volume: 1, muted: false};
    }
}

class MusicPlayer {
    private state: MusicState = {queue: [], index: -1, playing: false, loading: false, shuffled: false, repeat: "off", ...savedVolume()};
    private clock: MusicClock = {time: 0, duration: 0};
    private readonly listeners = new Set<() => void>();
    private readonly clockListeners = new Set<() => void>();

    private decks: [Deck, Deck] | null = null;
    private active = 0;
    private lineUp = 0;
    /** The queue before it was shuffled. */
    private unshuffled: QueueEntry[] = [];
    private scrobbled = false;
    private reported = 0;
    private failures = 0;
    /** Where a restored queue goes on. */
    private resumeAt = 0;
    private guest = true;
    private user = "";
    /** The entry that couldn't be loaded ahead of time; its turn tries again. */
    private unloadable: QueueEntry | null = null;
    /** What went wrong, for a toast. */
    onError: (message: string) => void = () => {};

    readonly subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => void this.listeners.delete(fn);
    };
    readonly subscribeClock = (fn: () => void) => {
        this.clockListeners.add(fn);
        return () => void this.clockListeners.delete(fn);
    };
    readonly get = () => this.state;
    readonly getClock = () => this.clock;

    get current(): PlexMediaItem | undefined {
        return this.state.queue[this.state.index]?.track;
    }

    /** Take up the queue this tab had, for whoever is signed in. Guests' plays aren't reported. */
    start(userId: string, guest: boolean) {
        this.guest = guest;
        this.user = userId;
        if (this.state.queue.length) return;
        try {
            const s = JSON.parse(sessionStorage.getItem(SAVED) ?? "null") as { user: string; tracks: PlexMediaItem[]; index: number; time: number; repeat: Repeat } | null;
            if (!s || s.user !== userId || !s.tracks[s.index]) return;
            this.resumeAt = s.time;
            this.set({queue: entries(s.tracks), index: s.index, repeat: s.repeat});
            this.setClock({time: s.time, duration: (this.current?.duration ?? 0) / 1000});
        } catch { /* nothing usable was saved */ }
    }

    /** Signed out: stop and forget the queue. */
    readonly close = () => {
        this.clear();
        sessionStorage.removeItem(SAVED);
    };

    /* Queue */

    /** Replace the queue and play it from `start`. */
    readonly play = (tracks: PlexMediaItem[], start = 0, shuffle = false) => {
        if (!tracks.length) return;
        this.report("stopped");
        const queue = entries(tracks);
        this.unshuffled = queue;
        this.failures = 0;
        this.set({queue: shuffle ? shuffleArray(queue) : queue, shuffled: shuffle});
        this.begin(shuffle ? 0 : start);
    };

    readonly playNext = (tracks: PlexMediaItem[]) => this.insert(tracks, this.state.index + 1);
    readonly enqueue = (tracks: PlexMediaItem[]) => this.insert(tracks, this.state.queue.length);

    private insert(tracks: PlexMediaItem[], at: number) {
        if (!this.state.queue.length) return this.play(tracks);
        const added = entries(tracks);
        this.unshuffled = this.state.shuffled ? [...this.unshuffled, ...added] : this.unshuffled;
        this.set({queue: [...this.state.queue.slice(0, at), ...added, ...this.state.queue.slice(at)]});
        this.dropPreloaded();
    }

    readonly remove = (id: number) => {
        const {queue, index, playing} = this.state;
        const at = queue.findIndex(e => e.id === id);
        if (at < 0) return;
        this.unshuffled = this.unshuffled.filter(e => e.id !== id);
        const rest = queue.filter(e => e.id !== id);
        if (!rest.length) return this.clear();
        if (at !== index) {
            this.set({queue: rest, index: at < index ? index - 1 : index});
            this.dropPreloaded();
            return;
        }
        this.report("stopped");
        this.set({queue: rest});
        this.begin(Math.min(index, rest.length - 1), playing);
    };

    /** The same entries in another order. */
    readonly reorder = (queue: QueueEntry[]) => {
        const id = this.state.queue[this.state.index]?.id;
        this.set({queue, index: queue.findIndex(e => e.id === id)});
        this.dropPreloaded();
    };

    readonly clear = () => {
        this.report("stopped");
        this.cancelLineUp();
        this.decks?.forEach(d => d.clear());
        this.unshuffled = [];
        this.resumeAt = 0;
        this.set({queue: [], index: -1, playing: false, loading: false, shuffled: false});
        this.setClock({time: 0, duration: 0});
        if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
    };

    readonly toggleShuffle = () => {
        const {queue, index, shuffled} = this.state;
        const current = queue[index];
        if (shuffled) {
            this.set({queue: this.unshuffled, index: Math.max(0, this.unshuffled.indexOf(current)), shuffled: false});
        } else {
            this.unshuffled = queue;
            this.set({queue: [current, ...shuffleArray(queue.filter(e => e !== current))], index: 0, shuffled: true});
        }
        this.dropPreloaded();
    };

    readonly cycleRepeat = () => {
        this.set({repeat: ({off: "all", all: "one", one: "off"} as const)[this.state.repeat]});
        this.dropPreloaded();
    };

    /* Transport */

    readonly jump = (index: number) => {
        if (!this.state.queue[index]) return;
        this.failures = 0;
        this.report("stopped");
        this.begin(index);
    };

    readonly next = () => {
        const {queue, index, repeat} = this.state;
        if (index + 1 < queue.length) this.jump(index + 1);
        else if (repeat === "all") this.jump(0);
    };

    /** Back to the start of the track, or to the one before it right at its start. */
    readonly previous = () => {
        if (this.clock.time > 3 || this.state.index === 0) this.seek(0);
        else this.jump(this.state.index - 1);
    };

    readonly pause = () => {
        if (!this.state.playing) return;
        this.cancelLineUp();
        this.deck.audio.pause();
        this.set({playing: false, loading: false});
        this.report("paused");
    };

    readonly resume = () => {
        if (this.state.playing || this.state.index < 0) return;
        const entry = this.state.queue[this.state.index];
        if (this.deck.entry !== entry) return this.begin(this.state.index, true, this.resumeAt);
        this.set({playing: true});
        void this.run(this.deck);
        this.report("playing");
    };

    readonly toggle = () => this.state.playing ? this.pause() : this.resume();

    readonly seek = (time: number) => {
        const to = Math.max(0, Math.min(time, this.clock.duration || time));
        this.cancelLineUp();
        this.setClock({...this.clock, time: to});
        if (this.deck.entry) {
            this.deck.audio.currentTime = to;
            this.report(this.state.playing ? "playing" : "paused");
            this.position();
        } else {
            this.resumeAt = to;
            this.save();
        }
    };

    readonly setVolume = (volume: number, muted = false) => {
        this.set({volume, muted});
        localStorage.setItem(VOLUME, JSON.stringify({volume, muted}));
        this.decks?.forEach(d => this.applyVolume(d));
    };

    readonly toggleMute = () => this.setVolume(this.state.volume || 0.5, !this.state.muted && this.state.volume > 0);

    private applyVolume({audio}: Deck) {
        audio.volume = this.state.volume;
        audio.muted = this.state.muted;
    }

    /* Playing */

    private get deck(): Deck {
        return this.allDecks()[this.active];
    }

    private get idle(): Deck {
        return this.allDecks()[1 - this.active];
    }

    private allDecks(): [Deck, Deck] {
        if (this.decks) return this.decks;
        this.decks = [this.makeDeck(), this.makeDeck()];
        window.addEventListener("pagehide", () => {
            this.save();
            const {current} = this;
            if (current && !this.guest && this.deck.entry) {
                plexApi.sendStopBeacon(current.ratingKey, current.key, Math.floor(this.clock.time * 1000), Math.floor(this.clock.duration * 1000));
            }
        });
        return this.decks;
    }

    private makeDeck(): Deck {
        const deck = new Deck(d => this.failed(d));
        const {audio} = deck;
        const here = (fn: () => void) => () => {
            if (this.decks && deck === this.deck && deck.entry) fn();
        };
        audio.addEventListener("timeupdate", here(() => this.tick(deck)));
        audio.addEventListener("durationchange", here(() => this.tick(deck)));
        audio.addEventListener("playing", here(() => {
            this.failures = 0;
            this.set({loading: false});
            this.position();
        }));
        audio.addEventListener("waiting", here(() => this.set({loading: this.state.playing})));
        audio.addEventListener("ended", here(() => this.ended()));
        // The browser itself pauses, for example when headphones are unplugged
        audio.addEventListener("pause", here(() => {
            if (!audio.ended && this.state.playing && !this.state.loading) this.pause();
        }));
        audio.addEventListener("error", () => {
            if (audio.error && deck.entry) this.failed(deck);
        });
        this.applyVolume(deck);
        return deck;
    }

    /** Play (or only line up) the entry at `index` in the current element. */
    private begin(index: number, play = true, at = 0) {
        const entry = this.state.queue[index];
        if (!entry) return;
        this.cancelLineUp();
        this.resumeAt = 0;
        const {idle, deck} = this;
        this.entered(index, at);
        this.set({playing: play, loading: play});
        if (!play) {
            deck.clear();
            this.resumeAt = at;
            return;
        }
        if (idle.entry === entry && !at) {
            this.active = 1 - this.active;
            deck.clear();
        } else {
            idle.clear();
            void deck.load(entry, at);
        }
        void this.run(this.deck);
        this.report("playing");
    }

    /** `index` is now what's on. */
    private entered(index: number, at = 0) {
        this.scrobbled = false;
        this.unloadable = null;
        this.set({index});
        this.setClock({time: at, duration: (this.current?.duration ?? 0) / 1000});
        this.announce();
    }

    private async run(deck: Deck) {
        const {entry} = deck;
        // Without a source yet, play() waits for the one that's being looked up
        try {
            await deck.audio.play();
        } catch (e) {
            if (deck !== this.deck || deck.entry !== entry || !this.state.playing) return;
            // Setting the source aborts a play() that waited for it
            if ((e as DOMException).name === "AbortError") void this.run(deck);
            // Not without a click first; anything else arrives as an `error` event
            else if ((e as DOMException).name === "NotAllowedError") this.set({playing: false, loading: false});
        }
    }

    private nextIndex(): number {
        const {queue, index, repeat} = this.state;
        if (repeat === "one") return index;
        if (index + 1 < queue.length) return index + 1;
        return repeat === "all" ? 0 : -1;
    }

    private tick(deck: Deck) {
        const {audio} = deck;
        const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : this.clock.duration;
        this.setClock({time: audio.currentTime, duration});
        if (!this.state.playing || !duration) return;
        if (!this.guest && !this.scrobbled && audio.currentTime / duration > PLAYED) {
            this.scrobbled = true;
            const key = deck.entry!.track.ratingKey;
            void plexApi.scrobble(key).catch(() => {});
        }
        if (Date.now() - this.reported > 10_000) this.report("playing");
        const left = duration - audio.currentTime;
        const next = this.state.queue[this.nextIndex()];
        if (!next || left > PRELOAD) return;
        // Repeating one track needs no second copy of it: it starts over when it ends
        if (next === deck.entry || next === this.unloadable) return;
        if (this.idle.entry !== next) void this.idle.load(next);
        else if (left < LINE_UP && !this.lineUp && this.idle.audio.readyState >= 3) {
            this.lineUp = window.setTimeout(() => {
                this.lineUp = 0;
                this.handOver(deck);
            }, Math.max(0, left - START_DELAY) * 1000);
        }
    }

    /** The current track is at its last moment: start the one that's ready, and let this one run out. */
    private handOver(from: Deck) {
        const index = this.nextIndex();
        const next = this.idle;
        if (from !== this.deck || !this.state.playing || next.entry !== this.state.queue[index]) return;
        next.audio.play().then(() => {
            if (from !== this.deck) return;
            this.report("stopped", true);
            this.active = 1 - this.active;
            this.entered(index);
            this.set({loading: false});
            this.report("playing");
            this.position();
        }, () => { /* `ended` takes it from here */ });
    }

    private ended() {
        this.cancelLineUp();
        const index = this.nextIndex();
        this.report("stopped", true);
        if (index >= 0) {
            // In the element that was already allowed to make sound
            const entry = this.state.queue[index];
            const {deck} = this;
            if (entry === deck.entry) {
                deck.audio.currentTime = 0;
                this.entered(index);
                void this.run(deck);
                this.report("playing");
            } else {
                this.begin(index);
            }
            return;
        }
        // The end of the queue: ready to start over
        this.deck.clear();
        this.entered(0);
        this.set({playing: false, loading: false});
    }

    /** A file that doesn't play is tried as Plex converts it, then skipped. */
    private failed(deck: Deck) {
        const {entry} = deck;
        if (!entry) return;
        const current = deck === this.deck;
        if (!deck.transcoded) {
            void deck.load(entry, current ? this.clock.time : 0, true);
            if (current && this.state.playing) void this.run(deck);
            return;
        }
        deck.clear();
        if (!current) {
            this.unloadable = entry;
            return;
        }
        this.failures++;
        this.onError(`Couldn't play "${entry.track.title}"`);
        const next = this.state.index + 1;
        if (this.state.playing && this.failures < MAX_FAILURES && next < this.state.queue.length) this.begin(next);
        else this.set({playing: false, loading: false});
    }

    private cancelLineUp() {
        window.clearTimeout(this.lineUp);
        this.lineUp = 0;
    }

    /** What comes next changed, so what was loaded for it may be wrong. */
    private dropPreloaded() {
        this.cancelLineUp();
        if (this.decks && this.idle.entry && this.idle.entry !== this.state.queue[this.nextIndex()]) this.idle.clear();
    }

    /* Plex and the operating system */

    private report(state: "playing" | "paused" | "stopped", finished = false) {
        this.reported = Date.now();
        const track = this.deck.entry?.track;
        if (this.guest || !track) return;
        const duration = Math.floor((this.clock.duration || (track.duration ?? 0) / 1000) * 1000);
        const time = finished ? duration : Math.floor(this.clock.time * 1000);
        void plexApi.updateTimeline({ratingKey: track.ratingKey, key: track.key, state, time, duration}).catch(() => {});
    }

    /** Title and cover for the lock screen, and the media keys. */
    private announce() {
        const {current} = this;
        if (!current || !("mediaSession" in navigator)) return;
        const session = navigator.mediaSession;
        session.metadata = new MediaMetadata({
            title: current.title,
            artist: trackArtist(current),
            album: current.parentTitle ?? "",
            artwork: coverUrl(current, 512) ? [96, 256, 512].map(s => ({src: coverUrl(current, s), sizes: `${s}x${s}`})) : [],
        });
        const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
            ["play", this.resume],
            ["pause", this.pause],
            ["stop", this.pause],
            ["previoustrack", this.previous],
            ["nexttrack", this.next],
            ["seekto", d => d.seekTime != null && this.seek(d.seekTime)],
            ["seekbackward", d => this.seek(this.clock.time - (d.seekOffset ?? 10))],
            ["seekforward", d => this.seek(this.clock.time + (d.seekOffset ?? 10))],
        ];
        for (const [name, run] of actions) {
            try {
                session.setActionHandler(name, run);
            } catch { /* this browser doesn't have the action */ }
        }
    }

    private position() {
        const {time, duration} = this.clock;
        if (!duration || !navigator.mediaSession?.setPositionState) return;
        navigator.mediaSession.setPositionState({duration, position: Math.min(time, duration), playbackRate: 1});
    }

    /* State */

    private set(next: Partial<MusicState>) {
        if ((Object.keys(next) as (keyof MusicState)[]).every(k => this.state[k] === next[k])) return;
        this.state = {...this.state, ...next};
        if ("playing" in next && "mediaSession" in navigator) {
            navigator.mediaSession.playbackState = this.state.index < 0 ? "none" : this.state.playing ? "playing" : "paused";
        }
        this.listeners.forEach(fn => fn());
        if ("queue" in next || "index" in next || "repeat" in next) this.save();
    }

    private setClock(clock: MusicClock) {
        this.clock = clock;
        this.clockListeners.forEach(fn => fn());
    }

    /** Keep the queue for a reload of this tab. */
    private save() {
        const {queue, index, repeat} = this.state;
        if (!queue.length) return sessionStorage.removeItem(SAVED);
        const tracks = queue.map(({track: t}) => ({
            type: t.type, ratingKey: t.ratingKey, key: t.key, title: t.title, originalTitle: t.originalTitle, duration: t.duration,
            thumb: t.thumb, parentThumb: t.parentThumb, grandparentThumb: t.grandparentThumb, parentTitle: t.parentTitle, grandparentTitle: t.grandparentTitle,
            parentRatingKey: t.parentRatingKey, grandparentRatingKey: t.grandparentRatingKey, index: t.index, parentIndex: t.parentIndex,
            Media: t.Media?.slice(0, 1).map(m => ({container: m.container, audioCodec: m.audioCodec, Part: [{key: m.Part?.[0]?.key}]})),
        }));
        try {
            sessionStorage.setItem(SAVED, JSON.stringify({user: this.user, tracks, index, repeat, time: this.clock.time}));
        } catch { /* too long a queue for the browser to keep */ }
    }
}

export const music = new MusicPlayer();

/** Part of the player's state. `select` must return the same value for the same state. */
export function useMusic<T>(select: (state: MusicState) => T): T {
    return useSyncExternalStore(music.subscribe, () => select(music.get()));
}

/** The running time. Draws several times a second, so only for what shows it. */
export function useMusicClock(): MusicClock {
    return useSyncExternalStore(music.subscribeClock, music.getClock);
}
