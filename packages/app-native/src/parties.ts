// Home's "Watch together" row without its cards: the watch parties this user
// may join (open to everyone or limited to people who include them), which
// one is being joined, and joining one. Each app draws the row and says where
// joining goes (the player at the room's position, or the party screen).
import {useState} from "react";
import {useJoinableParties, type WatchRoom} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useParty} from "./party";
import {useUser} from "./session";

/** The parties to join; `onJoined` runs once the room is joined. */
export function useJoinableRooms(onJoined: (room: WatchRoom) => void) {
    const party = useParty();
    const user = useUser();
    const {data: rooms, dataUpdatedAt} = useJoinableParties(party.room?.id);
    const [joining, setJoining] = useState<string | null>(null);

    const join = async (room: WatchRoom) => {
        setJoining(room.id);
        try {
            await party.join(room.id);
            onJoined(room);
        } catch {
            toast.error("Couldn't join the watch party");
        } finally {
            setJoining(null);
        }
    };

    return {
        rooms,
        /** When the list was fetched, for the frame of where each party is. */
        fetchedAt: dataUpdatedAt,
        /** The room being joined right now. */
        joining,
        join,
        /** Whether this user hosts a room. */
        isMine: (room: WatchRoom) => room.host_user_id === user.id,
    };
}
