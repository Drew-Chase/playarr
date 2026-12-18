// Leaving a watch party and ending it, for the party screen and the player's
// party panel. Ending asks first, with Cancel focused. The server has no host
// hand-over, so a host leaving people behind is asked too: once gone, nobody
// can end the party for everyone, and it goes on until the last one leaves.
import {useState} from "react";
import {Dialog, toast} from "@playarr/ui-native";
import {useParty} from "@playarr/app-native";

export function usePartyExit(onDone?: () => void) {
    const party = useParty();
    const [ask, setAsk] = useState<"end" | "leave" | null>(null);
    const [ending, setEnding] = useState(false);
    const others = (party.room?.participants ?? []).filter(p => p.user_id !== party.room?.host_user_id).length;

    const leaveNow = () => {
        setAsk(null);
        onDone?.();
        party.leave();
        toast("Left the watch party");
    };
    const end = async () => {
        setEnding(true);
        try {
            await party.close();
            setAsk(null);
            onDone?.();
            toast.success("Watch party ended");
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Couldn't end the watch party");
        } finally {
            setEnding(false);
        }
    };

    const dialogs = (
        <>
            <Dialog isOpen={ask === "end"} onClose={() => setAsk(null)} title="End the watch party?"
                    message="Everyone in it stops watching together. They keep playing on their own."
                    actions={[
                        {label: "Cancel", onPress: () => setAsk(null), focusFirst: true},
                        {label: "End for everyone", primary: true, danger: true, isLoading: ending, onPress: () => void end()},
                    ]}/>
            <Dialog isOpen={ask === "leave"} onClose={() => setAsk(null)} title="Leave your watch party?"
                    message={`You're the host. Once you leave, nobody can end it for everyone: it goes on for the ${others === 1 ? "other person" : `${others} others`} until they leave too.`}
                    actions={[
                        {label: "Cancel", onPress: () => setAsk(null), focusFirst: true},
                        {label: "End for everyone", icon: "mdi:close-circle", isLoading: ending, onPress: () => void end()},
                        {label: "Leave", primary: true, icon: "mdi:exit-run", onPress: leaveNow},
                    ]}/>
        </>
    );

    return {
        /** Leave, asking first when this user hosts others. */
        leave: () => (party.isHost && others > 0 ? setAsk("leave") : leaveNow()),
        /** Ask, then end the party for everyone (host only). */
        end: () => setAsk("end"),
        /** A dialog is open: the panel underneath steps aside. */
        asking: ask !== null,
        dialogs,
    };
}
