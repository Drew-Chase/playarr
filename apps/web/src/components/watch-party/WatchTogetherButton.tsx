// Next to a movie's or episode's ⋮: start a watch party with it, open to
// everyone, and open the player paused on it (the room holds its first start
// for the host to press play). Already in a party, it switches the party to
// this title.
import {useEffect, useRef, useState} from "react";
import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useNavigate} from "react-router-dom";
import type {PlexMediaItem} from "@playarr/core";
import {useWatchPartyContext} from "../../providers/WatchPartyProvider.tsx";

/** How long to wait for the party's connection before opening the player anyway (ms). */
const CONNECT_WAIT = 5000;

export default function WatchTogetherButton({item}: { item: PlexMediaItem }) {
    const watchParty = useWatchPartyContext();
    const navigate = useNavigate();
    // Creating the room, then which title to open once the party is connected
    const [creating, setCreating] = useState(false);
    const [target, setTarget] = useState<string | null>(null);
    const busy = useRef(false);
    const connected = !!watchParty?.connected;

    // The details page is reused for the next title: a wait for another one ends
    useEffect(() => setTarget(t => (t === item.ratingKey ? t : null)), [item.ratingKey]);

    // The player tells the room what it plays as it opens, which only reaches a
    // connected room: open it once connected (the player also tells a room
    // that connects later and has no title yet)
    useEffect(() => {
        if (!target) return;
        const open = () => {
            setTarget(null);
            navigate(`/player/${target}`);
        };
        if (connected) return open();
        const timer = window.setTimeout(open, CONNECT_WAIT);
        return () => window.clearTimeout(timer);
    }, [target, connected, navigate]);

    if (!watchParty || (item.type !== "movie" && item.type !== "episode")) return null;

    const start = async () => {
        if (busy.current) return;
        busy.current = true;
        setCreating(true);
        try {
            if (!watchParty.activeRoom) await watchParty.createParty({accessMode: "everyone", startPaused: true});
            setTarget(item.ratingKey);
        } catch {
            // the API wrapper shows the error
        } finally {
            busy.current = false;
            setCreating(false);
        }
    };

    return (
        <Tooltip content={watchParty.activeRoom ? "Watch in your party" : "Watch together"}>
            <Button variant="ghost" radius="sm" size="lg" isIconOnly isLoading={creating || !!target} aria-label="Watch together"
                    className="border-2 border-white/90" onPress={() => void start()}>
                <Icon icon="mdi:account-group" width="22"/>
            </Button>
        </Tooltip>
    );
}
