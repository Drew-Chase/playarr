// Cinema trailers before a movie, as the web's player page does them
// (apps/web/src/pages/Player.tsx): when the viewer's setting asks for some
// (playerPrefs' cinemaTrailers), a movie that starts from the beginning,
// outside a watch party (the room can't wait on one person's trailers), asks
// the server which trailers and pre-roll videos Plex would play first
// (`GET /media/{id}/cinema`). They play once per opening of the title. The
// app draws them (the TV's src/player/CinemaPreroll.tsx); this decides
// whether to and fetches the list.
import {useEffect, useState} from "react";
import {type CinemaItem, plexApi, useMetadata} from "@playarr/core";
import {usePlayerPrefs} from "./playerPrefs";

export interface Cinema {
    /** Hold the movie back: the list is on its way, or its videos play. */
    hold: boolean;
    /** What to play before the movie; null while it loads or with none. */
    items: CinemaItem[] | null;
    /** All played or skipped: start the movie. */
    finish: () => void;
}

/**
 * Whether trailers play before `id`, and which. `start` is the player's start
 * param (ms; "0" starts over, none resumes where Plex has it). Nothing is
 * asked for while the setting is off, the title resumes, or in a party, so
 * the movie starts at once then.
 */
export function useCinema(id: string, start: string | undefined, inParty: boolean): Cinema {
    const {cinemaTrailers: count} = usePlayerPrefs();
    // A start point other than the beginning never has trailers: no need to look the title up
    const maybe = count > 0 && !inParty && (start == null || Number(start) === 0);
    const {data: item, isError} = useMetadata(maybe ? id : "");
    const fromStart = start != null ? Number(start) === 0 : !item?.viewOffset;
    const wants = maybe && !!item && item.ratingKey === id && item.type === "movie" && fromStart;
    const deciding = maybe && !item && !isError;

    const [state, setState] = useState<{ id: string; items: CinemaItem[] | null; done: boolean } | null>(null);
    const cinemaId = wants ? id : null;
    useEffect(() => {
        if (!cinemaId) return;
        let cancelled = false;
        setState(s => (s?.id === cinemaId ? s : {id: cinemaId, items: null, done: false}));
        plexApi.getCinema(cinemaId, count)
            .then(items => !cancelled && setState(s => (s?.id === cinemaId && !s.done ? {...s, items, done: items.length === 0} : s)))
            .catch(() => !cancelled && setState(s => (s?.id === cinemaId ? {...s, done: true} : s)));
        return () => {
            cancelled = true;
        };
        // Asked once per title: changing the setting while they play doesn't start them again
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cinemaId]);

    const mine = cinemaId && state?.id === cinemaId ? state : null;
    return {
        hold: deciding || (!!cinemaId && !mine?.done),
        items: mine?.items?.length ? mine.items : null,
        finish: () => setState(s => (s ? {...s, done: true} : s)),
    };
}
