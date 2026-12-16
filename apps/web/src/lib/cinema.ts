import {useCallback, useEffect, useState} from "react";

/** A trailer or pre-roll video Plex plays before a movie (`GET /api/media/{id}/cinema`). */
export interface CinemaItem {
    ratingKey: string;
    title: string;
    /** Cinema trailers, or the server's own pre-roll videos. */
    kind: "trailer" | "preroll";
    duration: number;
    thumb?: string | null;
    year?: number | null;
}

/** How many cinema trailers to play before a movie in this browser; 0 for none. */
export const MAX_CINEMA_TRAILERS = 5;
const KEY = "playarr-cinema-trailers";
const EVENT = "playarr-cinema-trailers-change";

function read(): number {
    try {
        const n = Number(localStorage.getItem(KEY));
        return Number.isInteger(n) && n >= 0 && n <= MAX_CINEMA_TRAILERS ? n : 0;
    } catch {
        return 0;
    }
}

export function useCinemaTrailers(): [number, (count: number) => void] {
    const [count, setCount] = useState(read);
    useEffect(() => {
        const sync = (e: Event) => {
            if (e instanceof StorageEvent && e.key !== null && e.key !== KEY) return;
            setCount(read());
        };
        window.addEventListener(EVENT, sync);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(EVENT, sync);
            window.removeEventListener("storage", sync);
        };
    }, []);
    const set = useCallback((next: number) => {
        try {
            localStorage.setItem(KEY, String(next));
        } catch {
            // storage unavailable; keep it for this page only
        }
        setCount(next);
        window.dispatchEvent(new Event(EVENT));
    }, []);
    return [count, set];
}
