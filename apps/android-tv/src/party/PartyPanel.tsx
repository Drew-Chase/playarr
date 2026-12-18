// The player's Watch together panel while in a party, the TV's version of
// the phone's party pill and the web's participants popover: whether this
// player is in step with the room, the invite (code and QR code), who is
// watching, and Leave, or End for everyone (which asks first, focusing
// Cancel). Opened from the player's Watch together button.
import {Text, View} from "react-native";
import {partyHostName} from "@playarr/core";
import type {SyncState} from "@playarr/player-native";
import {Button, SidePanel} from "@playarr/ui-native";
import {useParty} from "@playarr/app-native";
import {textStyle} from "../Page";
import {Group, Row} from "../library/ui";
import {Invite, People, SYNC} from "./parts";
import {usePartyExit} from "./usePartyExit";

export function PartyPanel({isOpen, onClose, syncState}: { isOpen: boolean; onClose: () => void; syncState: SyncState }) {
    const party = useParty();
    const room = party.room;
    const exit = usePartyExit(onClose);
    if (!room) return null;
    const s = SYNC[party.connected ? syncState : "disconnected"];

    return (
        <>
            <SidePanel isOpen={isOpen && !exit.asking} animated={false} onClose={onClose} title={room.name || "Watch party"}
                       actions={
                           <>
                               <Button variant="flat" icon="mdi:exit-run" hasTVPreferredFocus={!room.episode_queue.length} onPress={exit.leave}>Leave</Button>
                               {party.isHost ? <Button variant="flat" color="danger" icon="mdi:close-circle" onPress={exit.end}>End</Button> : null}
                           </>
                       }>
                <View className="flex-row items-center gap-2 px-3">
                    <View className="rounded-full" style={{width: 10, height: 10, backgroundColor: s.color}}/>
                    <Text className="text-foreground font-semibold" style={textStyle("body")}>{s.text}</Text>
                    <Text className="text-default-500" style={textStyle("body")} numberOfLines={1}>
                        · {party.isHost ? "You're the host" : `Hosted by ${partyHostName(room)}`}
                    </Text>
                </View>
                {room.episode_queue.length ? (
                    <Row icon="mdi:skip-next" title="Next in the queue" detail={`${room.episode_queue.length} waiting`} hasTVPreferredFocus
                         onPress={() => {
                             party.nextInQueue();
                             onClose();
                         }}/>
                ) : null}
                <Group title="Invite"/>
                <View className="px-3"><Invite room={room} compact/></View>
                <Group title={`Watching (${room.participants.length})`}/>
                {/* Rows that take focus, so the D-pad scrolls to the last of a long list */}
                <People room={room} buffering={party.bufferingUserIds} rows/>
            </SidePanel>
            {exit.dialogs}
        </>
    );
}
