// Joining a watch party by its invite code with the D-pad: the code pad of
// letters and digits, which joins by itself once the last box fills. A code
// that didn't work stays, so a wrong character can be deleted, and why it
// failed shows in the dialog: a toast would sit behind it.
import {useRef, useState} from "react";
import {Text} from "react-native";
import {colors} from "@playarr/theme";
import {CodePad, Dialog, toast} from "@playarr/ui-native";
import {useParty} from "@playarr/app-native";
import {textStyle} from "../Page";

/** Invite codes are eight letters and digits (src-actix/watch_party/room.rs). */
export const INVITE_CODE_LENGTH = 8;

export function JoinDialog({isOpen, onClose, onJoined}: { isOpen: boolean; onClose: () => void; onJoined: () => void }) {
    const party = useParty();
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Set at once: the last key and Join pressed together join once
    const joining = useRef(false);

    const join = async (value: string) => {
        if (joining.current) return;
        joining.current = true;
        setBusy(true);
        setError(null);
        try {
            await party.joinByCode(value);
            toast.success("Joined the watch party");
            setCode("");
            onJoined();
        } catch (e) {
            setError(joinError(e));
        } finally {
            joining.current = false;
            setBusy(false);
        }
    };
    const close = () => {
        setError(null);
        onClose();
    };

    return (
        <Dialog isOpen={isOpen} onClose={close} title="Join with a code"
                actions={[
                    {label: "Cancel", onPress: close},
                    ...code.length === INVITE_CODE_LENGTH ? [{label: "Join", icon: "mdi:account-group", isLoading: busy, onPress: () => void join(code)}] : [],
                ]}>
            {/* Why a code failed takes the hint's place: the dialog has no room to grow on a TV */}
            <Text style={[textStyle("body"), {color: error ? colors.danger.DEFAULT : colors.default[500]}]} accessibilityLiveRegion="polite" numberOfLines={1}>
                {error ?? "The code is on the host's screen, under Watch together."}
            </Text>
            <CodePad length={INVITE_CODE_LENGTH} keys="alphanumeric" value={code} autoFocus onComplete={v => void join(v)}
                     onChange={v => {
                         setCode(v);
                         setError(null);
                     }}/>
        </Dialog>
    );
}

/** Why the code didn't work, in words: the server answers a wrong one with 404. */
function joinError(e: unknown): string {
    const message = e instanceof Error ? e.message : String(e);
    if (/\b404\b|not found/i.test(message)) return "No party has that code. Check it on the host's screen.";
    if (/\b403\b|forbidden/i.test(message)) return "That party isn't open to you. Ask the host to invite you.";
    return message || "That code didn't work.";
}
