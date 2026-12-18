// The player's clock: where playback is, for the parts of a screen that
// follow it, so only they draw again on each time update.
import {useEffect, useState} from "react";
import type {VideoPlayer} from "expo-video";

/** How often the player says where it is (seconds). Set by usePlayback. */
export const TIME_UPDATE_S = 0.5;

/** Seconds as 1:02:03 or 2:03. */
export function clock(seconds: number): string {
    const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Where playback is and how far it has loaded, in seconds. */
export function useClock(player: VideoPlayer) {
    const [time, setTime] = useState({position: player.currentTime, buffered: 0});
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => setTime({position: e.currentTime, buffered: Math.max(0, e.bufferedPosition)}));
        return () => sub.remove();
    }, [player]);
    return time;
}
