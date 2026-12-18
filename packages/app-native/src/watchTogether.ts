// The Watch together button on a title's page, as the web's
// WatchTogetherButton: a watch party with the title, open to everyone, and
// the player paused on it (the room holds its first start for the host to
// press play). Already in a party, the party switches to the title instead.
// The player tells the room what it plays as it opens, and nothing reaches a
// room before its connection is up, so the player opens once the party is
// connected (or after CONNECT_WAIT_MS). Each app says how to open the player.
import {useEffect, useRef, useState} from "react";
import {toast} from "@playarr/ui-native";
import {useParty} from "./party";

/** How long to wait for the party's connection before opening the player anyway (ms). */
const CONNECT_WAIT_MS = 5000;

/**
 * Start (or reuse) a party and open the player on a title. `open` gets the
 * rating key once the party is connected; it should do nothing when another
 * screen was opened meanwhile (a cast member's page).
 */
export function useWatchTogether(open: (ratingKey: string) => void) {
    const party = useParty();
    const [starting, setStarting] = useState(false);
    // The title to open once the party is connected
    const [opening, setOpening] = useState<string | null>(null);
    const openRef = useRef(open);
    openRef.current = open;

    useEffect(() => {
        if (!opening) return;
        const go = () => {
            setOpening(null);
            openRef.current(opening);
        };
        if (party.connected) return go();
        const timer = setTimeout(go, CONNECT_WAIT_MS);
        return () => clearTimeout(timer);
    }, [opening, party.connected]);

    // Set at once, unlike the state above: a second press before the next
    // render would otherwise create a second room, left behind empty
    const busyRef = useRef(false);
    useEffect(() => {
        if (!opening && !starting) busyRef.current = false;
    }, [opening, starting]);

    const start = async (ratingKey: string) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setStarting(true);
        let opened = false;
        try {
            if (!party.room) await party.create({accessMode: "everyone", startPaused: true});
            setOpening(ratingKey);
            opened = true;
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Couldn't start a watch party");
        } finally {
            setStarting(false);
            if (!opened) busyRef.current = false;
        }
    };

    return {
        start,
        /** Creating the room or waiting for its connection. */
        busy: starting || !!opening,
        /** Already in a party: the button switches it to the title. */
        inParty: !!party.room,
    };
}
