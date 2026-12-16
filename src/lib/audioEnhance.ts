import {useCallback, useEffect, useState} from "react";

/**
 * Sound options for the player, kept per browser. They are applied in the
 * browser's Web Audio graph rather than by Plex's transcoder, so they work for
 * direct play too and change without reloading the stream. They are personal:
 * nothing here goes to a watch party.
 */
export interface AudioEnhance {
    /** Lift the speech frequencies and lower the rumble under them. */
    voices: boolean;
    /** Compress loud and quiet parts toward one level (night mode). */
    leveling: boolean;
    /** Play the sound this much later than the picture, 0 to MAX_DELAY_MS. */
    delayMs: number;
}

export const MAX_DELAY_MS = 1000;
const KEY = "playarr-audio-enhance";
const EVENT = "playarr-audio-enhance-change";
const DEFAULTS: AudioEnhance = {voices: false, leveling: false, delayMs: 0};

function read(): AudioEnhance {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
        return {
            voices: v?.voices === true,
            leveling: v?.leveling === true,
            delayMs: typeof v?.delayMs === "number" ? Math.min(MAX_DELAY_MS, Math.max(0, Math.round(v.delayMs))) : 0,
        };
    } catch {
        return DEFAULTS;
    }
}

export function useAudioEnhance(): [AudioEnhance, (next: Partial<AudioEnhance>) => void] {
    const [value, setValue] = useState(read);
    useEffect(() => {
        const sync = (e: Event) => {
            if (e instanceof StorageEvent && e.key !== null && e.key !== KEY) return;
            setValue(read());
        };
        window.addEventListener(EVENT, sync);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(EVENT, sync);
            window.removeEventListener("storage", sync);
        };
    }, []);
    const update = useCallback((next: Partial<AudioEnhance>) => {
        const merged = {...read(), ...next};
        try {
            localStorage.setItem(KEY, JSON.stringify(merged));
        } catch {
            // storage unavailable; keep it for this page only
        }
        setValue(merged);
        window.dispatchEvent(new Event(EVENT));
    }, []);
    return [value, update];
}

export interface EnhanceChain {
    input: AudioNode;
    output: AudioNode;
    apply: (settings: AudioEnhance) => void;
    disconnect: () => void;
}

/** delay → low shelf → speech peak → compressor → make-up gain. Off means flat and pass-through. */
export function createEnhanceChain(ctx: AudioContext): EnhanceChain {
    const delay = ctx.createDelay(MAX_DELAY_MS / 1000 + 0.1);
    const lows = ctx.createBiquadFilter();
    lows.type = "lowshelf";
    lows.frequency.value = 200;
    const speech = ctx.createBiquadFilter();
    speech.type = "peaking";
    speech.frequency.value = 2500;
    speech.Q.value = 0.8;
    const compressor = ctx.createDynamicsCompressor();
    const makeup = ctx.createGain();
    delay.connect(lows).connect(speech).connect(compressor).connect(makeup);

    const ramp = (param: AudioParam, value: number) => param.setTargetAtTime(value, ctx.currentTime, 0.05);
    const apply = ({voices, leveling, delayMs}: AudioEnhance) => {
        ramp(delay.delayTime, delayMs / 1000);
        ramp(lows.gain, voices ? -4 : 0);
        ramp(speech.gain, voices ? 6 : 0);
        if (leveling) {
            compressor.threshold.value = -30;
            compressor.knee.value = 20;
            compressor.ratio.value = 6;
            compressor.attack.value = 0.005;
            compressor.release.value = 0.3;
            ramp(makeup.gain, 1.8);
        } else {
            // A ratio of 1 compresses nothing.
            compressor.threshold.value = 0;
            compressor.ratio.value = 1;
            ramp(makeup.gain, 1);
        }
    };

    return {
        input: delay,
        output: makeup,
        apply,
        disconnect: () => [delay, lows, speech, compressor, makeup].forEach(n => n.disconnect()),
    };
}
