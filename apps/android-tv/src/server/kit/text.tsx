// Text with a remote: a row showing the value (masked for secrets) that opens
// the typing dialog. The dialog has the on-screen keyboard (with capitals and
// a row of symbols that suits the kind of text), a real text field that opens
// the TV's own keyboard (voice, or a phone's remote app), and "Edit on your
// phone" for anything long.
import {useState} from "react";
import {Modal, Pressable, Text, View} from "react-native";
import {Button, Dialog, FocusLayer, Input, Keyboard} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {EditOnPhoneDialog} from "./phone";
import {Row} from "./rows";

/** What is typed, which picks the keyboard's row of symbols. */
export type TextKind = "text" | "url" | "key" | "path" | "email";

const SYMBOLS: Record<TextKind, string[]> = {
    text: [".", ",", "-", "_", "'", "!"],
    url: [".", ":", "/", "-", "_", "?"],
    key: ["-", "_", ".", "=", "+", "/"],
    path: ["/", "\\", ".", "-", "_", ":"],
    email: ["@", ".", "-", "_", "+", "'"],
};

/**
 * The typing dialog on its own. Mount it only while open (the keyboard's
 * first key has focus). Done gives the text back, trimmed unless `raw`.
 * Back with something typed asks before throwing it away (a long key typed
 * with the remote is lost to one stray Back otherwise); Cancel doesn't.
 */
export function TextDialog({title, detail, value, onDone, onClose, kind = "text", placeholder, maxLength, raw, canBeEmpty = true, webPath, what, doneLabel = "Done"}: {
    title: string;
    detail?: string;
    value: string;
    onDone: (value: string) => void;
    onClose: () => void;
    kind?: TextKind;
    placeholder?: string;
    maxLength?: number;
    /** Keep spaces at the ends. */
    raw?: boolean;
    canBeEmpty?: boolean;
    /** Offer "Edit on your phone" with this web route (the open section's page when "section"). */
    webPath?: string;
    /** What it is, for Edit on your phone's sentence ("the API key"). */
    what?: string;
    doneLabel?: string;
}) {
    const [text, setText] = useState(value);
    const [caps, setCaps] = useState(false);
    const [phone, setPhone] = useState(false);
    const [asking, setAsking] = useState(false);
    const result = raw ? text : text.trim();
    const back = () => {
        if (text !== value) setAsking(true);
        else onClose();
    };
    return (
        <Modal visible transparent animationType="fade" onRequestClose={back} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center">
                    <Pressable className="absolute inset-0 bg-black/70" onPress={back} accessibilityLabel="Close" focusable={false}/>
                    {/* The keyboard alone sets the height, which fits inside the safe edges at 960 x 540: the
                        caps and phone buttons sit in the right column, right under the field. With the hint between
                        them, Down from the field went to the keyboard's top-right key, which starts beside the field
                        and so counts as nearer (Android's focus search; nextFocusDown on the field is ignored) */}
                    <View className="bg-content1 rounded-large border border-divider p-5 gap-5 flex-row" accessibilityViewIsModal>
                        <Keyboard value={text} onChange={setText} autoFocus caps={caps} maxLength={maxLength} symbols={SYMBOLS[kind]}/>
                        <View className="gap-3" style={{width: 300}}>
                            <Text className="text-foreground font-semibold" style={textStyle("h2")}>{title}</Text>
                            {detail ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={4}>{detail}</Text> : null}
                            {/* A real field too: OK on it opens the TV's own keyboard, with voice typing where the TV has it */}
                            <Input value={text} onChangeText={setText} placeholder={placeholder} maxLength={maxLength} autoCapitalize="none"
                                   autoCorrect={false} keyboardType={kind === "url" ? "url" : kind === "email" ? "email-address" : "default"}
                                   accessibilityLabel={title}/>
                            <View className="flex-row flex-wrap gap-2">
                                <Button size="sm" variant={caps ? "solid" : "flat"} color={caps ? "primary" : "default"} icon="mdi:apple-keyboard-caps"
                                        onPress={() => setCaps(c => !c)}>{caps ? "ABC" : "abc"}</Button>
                                {webPath ? (
                                    <Button size="sm" variant="flat" icon="mdi:qrcode" onPress={() => setPhone(true)}>Edit on your phone</Button>
                                ) : null}
                            </View>
                            <Text className="text-default-500" style={textStyle("meta")}>
                                Type with the keys, or press OK on the field for the TV's own keyboard.
                            </Text>
                            <View className="flex-1"/>
                            <View className="flex-row justify-end gap-3">
                                <Button variant="flat" onPress={onClose}>Cancel</Button>
                                <Button color="primary" isDisabled={!canBeEmpty && !result} onPress={() => {
                                    onClose();
                                    if (result !== value) onDone(result);
                                }}>{doneLabel}</Button>
                            </View>
                        </View>
                    </View>
                </View>
                <Dialog isOpen={asking} onClose={() => setAsking(false)} title="Discard what you typed?"
                        message={`${title} keeps its value from before.`}
                        actions={[
                            {label: "Keep typing", onPress: () => setAsking(false), focusFirst: true},
                            {label: "Discard", primary: true, danger: true, onPress: () => {
                                setAsking(false);
                                onClose();
                            }},
                        ]}/>
                {webPath ? (
                    <EditOnPhoneDialog isOpen={phone} onClose={() => setPhone(false)} what={what}
                                       path={webPath === "section" ? undefined : webPath}/>
                ) : null}
            </FocusLayer>
        </Modal>
    );
}

/**
 * A text setting: the value at the right (dots for a secret, "Saved" for a
 * secret the server keeps but never sends); OK opens the TextDialog. Long
 * kinds (url, key, path) offer Edit on your phone with the section's web page
 * unless `webPath` is false.
 */
export function TextRow({label, detail, value, onChange, kind = "text", secret, saved, placeholder, maxLength, raw, canBeEmpty, webPath, what, disabled, icon, empty = "Not set"}: {
    label: string;
    detail?: string;
    value: string | null | undefined;
    onChange: (value: string) => void;
    kind?: TextKind;
    /** Draw the value as dots. */
    secret?: boolean;
    /** A secret the server has but doesn't send (redacted): shown as "Saved" while value is empty. */
    saved?: boolean;
    placeholder?: string;
    maxLength?: number;
    raw?: boolean;
    canBeEmpty?: boolean;
    /** The web page for Edit on your phone; false for none. By default the section's page for url, key and path. */
    webPath?: string | false;
    what?: string;
    disabled?: boolean;
    icon?: string;
    /** Shown for an empty value. */
    empty?: string;
}) {
    const [open, setOpen] = useState(false);
    const text = value ?? "";
    const shown = text ? (secret ? "••••••••" : text) : saved ? "Saved" : empty;
    const phone = webPath === false ? undefined : webPath ?? (kind === "url" || kind === "key" || kind === "path" ? "section" : undefined);
    return (
        <>
            <Row label={label} detail={detail} icon={icon} value={shown} disabled={disabled} onPress={() => setOpen(true)}/>
            {open ? (
                <TextDialog title={label} detail={detail} value={text} onDone={onChange} onClose={() => setOpen(false)} kind={kind}
                            placeholder={placeholder ?? (saved ? "Leave empty to keep the saved one" : undefined)} maxLength={maxLength} raw={raw}
                            canBeEmpty={canBeEmpty} webPath={phone} what={what ?? `the ${label.toLowerCase()}`}/>
            ) : null}
        </>
    );
}

/** Text that can only be read (an address, a version): label and value, focusable so long lists still scroll to it. */
export function InfoRow({label, value, detail, icon}: { label: string; value: string; detail?: string; icon?: string }) {
    return <Row label={label} value={value} detail={detail} icon={icon} chevron={false}/>;
}
