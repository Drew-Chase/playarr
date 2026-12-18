// Starting a watch party on the TV, the phone's "Start a party" block in a
// side panel: an optional name (typed on the on-screen keyboard), who may
// join (anyone on the server, or people with the code), and Start, which
// takes focus first. The web's third choice, picking people, needs a user
// list the phone doesn't offer either.
import {useRef, useState} from "react";
import {Text} from "react-native";
import {type WatchPartyAccessMode, type WatchRoom} from "@playarr/core";
import {Button, SidePanel, toast} from "@playarr/ui-native";
import {useParty} from "@playarr/app-native";
import {textStyle} from "../Page";
import {Choice, Group, Row, TypeDialog} from "../library/ui";

const ACCESS: { key: WatchPartyAccessMode; title: string; detail: string }[] = [
    {key: "everyone", title: "Anyone here", detail: "Everyone on this server sees it on Home"},
    {key: "invite_only", title: "With a code", detail: "Only people you give the code to"},
];

export function StartPanel({isOpen, onClose, onStarted, note, animated = true}: {
    isOpen: boolean;
    onClose: () => void;
    /** The room is created and joined. */
    onStarted: (room: WatchRoom) => void;
    /** A line under the title, such as what the player will share. */
    note?: string;
    /** Off in the player, where keys come fast (SidePanel says why). */
    animated?: boolean;
}) {
    const party = useParty();
    const [name, setName] = useState("");
    const [typing, setTyping] = useState(false);
    const [draft, setDraft] = useState("");
    const [access, setAccess] = useState<WatchPartyAccessMode>("everyone");
    const [busy, setBusy] = useState(false);
    // Set at once: a second OK before the next render would start a second room
    const starting = useRef(false);

    const start = async () => {
        if (starting.current) return;
        starting.current = true;
        setBusy(true);
        try {
            const room = await party.create({name: name.trim() || undefined, accessMode: access});
            toast.success("Watch party started");
            setName("");
            onStarted(room);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Couldn't start a watch party");
        } finally {
            starting.current = false;
            setBusy(false);
        }
    };

    return (
        <>
            <SidePanel isOpen={isOpen && !typing} animated={animated} onClose={onClose} title="Start a watch party"
                       actions={<Button color="primary" icon="mdi:play-circle" isLoading={busy} hasTVPreferredFocus onPress={() => void start()}>Start</Button>}>
                {note ? <Text className="text-default-500 px-3" style={textStyle("body")}>{note}</Text> : null}
                <Group title="Name"/>
                <Row icon="mdi:pencil" title={name.trim() || "Add a name"} detail={name.trim() ? "Change the name" : "Optional: your name's party otherwise"}
                     onPress={() => {
                         setDraft(name);
                         setTyping(true);
                     }}/>
                <Group title="Who can join"/>
                {ACCESS.map(a => <Choice key={a.key} title={a.title} detail={a.detail} on={access === a.key} onPress={() => setAccess(a.key)}/>)}
            </SidePanel>
            <TypeDialog isOpen={isOpen && typing} title="Name the party" value={draft} onChange={setDraft} placeholder="Movie night" maxLength={40}
                        onClose={() => setTyping(false)}
                        onDone={() => {
                            setName(draft.trim());
                            setTyping(false);
                        }}/>
        </>
    );
}
