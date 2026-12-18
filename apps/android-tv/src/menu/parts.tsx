// Pieces the item menu's panels share: the panel itself (a SidePanel, the
// TV's stand-in for the phone's sheets), a busy mark, a line of text, typing
// with the D-pad (the on-screen keyboard beside a field the TV's own keyboard
// and voice can fill, for capitals and long text), and a link shown as a QR
// code, since a TV has no browser to open Sonarr, Radarr or Plex in.
import {type ComponentRef, type ReactNode, useRef, useState} from "react";
import {ActivityIndicator, Modal, Pressable, Text, TextInput, View} from "react-native";
import {colors, radius, tvFocus} from "@playarr/theme";
import {Button, Dialog, FocusLayer, Keyboard, QrCode, SidePanel} from "@playarr/ui-native";
import {textStyle} from "../Page";

export {Check, Choice, Group, Row} from "../library/ui";

export const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** A side panel with the menu's dialogs' frame: a title, what scrolls, and buttons kept at the bottom. */
export function Panel({title, onClose, children, actions}: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
    return <SidePanel isOpen onClose={onClose} title={title} actions={actions}>{children}</SidePanel>;
}

export function Busy() {
    return <View className="py-8 items-center"><ActivityIndicator size="large" color={colors.primary.DEFAULT}/></View>;
}

/** A line of text in a panel: a hint, an empty list, or an error. */
export function Note({children, tone}: { children: ReactNode; tone?: "danger" | "warning" }) {
    const color = tone === "danger" ? colors.danger.DEFAULT : tone === "warning" ? colors.warning.DEFAULT : colors.default[500];
    return <Text className="px-3 py-2" style={[textStyle("body"), {color}]}>{children}</Text>;
}

/** The spinner a row shows at its right while its action runs. */
export const Spinner = () => <ActivityIndicator color={colors.primary.DEFAULT}/>;

/** Keys beyond a–z and 0–9 that names, dates and summaries need. */
const TEXT_SYMBOLS = [".", ",", "'", "-", ":", "!", "?", "&"];

/**
 * Typing a value: the on-screen keyboard on the left, the text on the right
 * in a field that opens the TV's own keyboard (capitals, voice) when OK is
 * pressed on it. The first key has focus when it opens; Back cancels.
 */
export function TextDialog({title, initial, onClose, onDone, doneLabel = "Done", multiline, maxLength = 500, symbols = TEXT_SYMBOLS, allowEmpty = true}: {
    title: string;
    initial: string;
    onClose: () => void;
    onDone: (value: string) => void;
    doneLabel?: string;
    multiline?: boolean;
    maxLength?: number;
    symbols?: string[];
    /** Done with nothing typed (clearing a field); off for names. */
    allowEmpty?: boolean;
}) {
    const [value, setValue] = useState(initial);
    const [fieldFocused, setFieldFocused] = useState(false);
    const input = useRef<ComponentRef<typeof TextInput>>(null);
    const canDone = allowEmpty || !!value.trim();
    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center">
                    <Pressable className="absolute inset-0 bg-black/70" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                    <View className="bg-content1 rounded-large border border-divider p-6 gap-5 flex-row" accessibilityViewIsModal>
                        <Keyboard value={value} onChange={setValue} autoFocus maxLength={maxLength} symbols={symbols}/>
                        <View className="gap-3" style={{width: 360}}>
                            <Text className="text-foreground font-semibold" style={textStyle("h2")}>{title}</Text>
                            <Pressable onPress={() => input.current?.focus()} focusable={false}>
                                <TextInput ref={input} value={value} onChangeText={t => setValue(t.slice(0, maxLength))} multiline={multiline}
                                           placeholderTextColor={colors.default[400]} selectionColor={colors.primary.DEFAULT}
                                           onFocus={() => setFieldFocused(true)} onBlur={() => setFieldFocused(false)}
                                           accessibilityLabel={`${title}, or the TV's keyboard`}
                                           className="bg-content2 text-foreground px-3"
                                           style={{
                                               ...textStyle("body"), minHeight: 48, maxHeight: multiline ? 200 : 48, paddingVertical: multiline ? 10 : 0,
                                               textAlignVertical: multiline ? "top" : "center", borderRadius: radius.medium, borderWidth: tvFocus.ringWidth,
                                               borderColor: fieldFocused ? tvFocus.ringColor : "transparent",
                                           }}/>
                            </Pressable>
                            <Text className="text-default-500" style={textStyle("meta")}>Press OK on the field for the TV's keyboard, with capitals and voice.</Text>
                            <View className="flex-1"/>
                            <View className="flex-row justify-end gap-3">
                                <Button variant="flat" onPress={onClose}>Cancel</Button>
                                <Button color="primary" isDisabled={!canDone} onPress={() => onDone(value)}>{doneLabel}</Button>
                            </View>
                        </View>
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}

/** A link the TV can't open: its QR code, to open on a phone, with the address under it. */
export function LinkDialog({title, url, onClose}: { title: string; url: string; onClose: () => void }) {
    return (
        <Dialog isOpen onClose={onClose} title={title} message="Scan the code with your phone to open it there.">
            <View className="items-center gap-3">
                <QrCode value={url} size={200} accessibilityLabel={`QR code of ${url}`}/>
                <Text className="text-default-500 text-center" style={textStyle("meta")} numberOfLines={2}>{url}</Text>
            </View>
        </Dialog>
    );
}

