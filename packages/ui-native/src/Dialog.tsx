// A centred dialog for confirms and short choices, the apps' stand-in for
// Alert, which a TV remote can't style or focus well. It is a Modal, so on
// Android TV focus stays inside it, and Back closes it.
import type {ReactNode} from "react";
import {Modal, Pressable, Text, View} from "react-native";
import {tv} from "@playarr/theme";
import {Button} from "./Button.tsx";
import {FocusLayer} from "./focus.tsx";

export interface DialogAction {
    label: string;
    onPress: () => void;
    /** The action OK should do: drawn solid and focused first. Only one per dialog. */
    primary?: boolean;
    /** For a primary action that destroys something. */
    danger?: boolean;
    /** Focused first in place of the primary, so a dangerous primary needs a deliberate move to reach. */
    focusFirst?: boolean;
    icon?: string;
    isLoading?: boolean;
}

export function Dialog({isOpen, onClose, title, message, children, actions}: {
    isOpen: boolean;
    /** Back, a tap outside, or Cancel. */
    onClose: () => void;
    title: string;
    message?: string;
    children?: ReactNode;
    /** Left to right, aligned right; put the primary last. Without any, a single Close. */
    actions?: DialogAction[];
}) {
    const list: DialogAction[] = actions?.length ? actions : [{label: "Close", onPress: onClose, primary: true}];
    const first = list.find(a => a.focusFirst) ?? list.find(a => a.primary);
    return (
        <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center p-6">
                    <Pressable className="absolute inset-0 bg-black/70" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                    <View className="w-full bg-content1 rounded-large border border-divider p-6 gap-4" style={{maxWidth: tv.dialog.maxWidth}}
                          accessibilityViewIsModal>
                        <Text className="text-foreground text-xl font-semibold">{title}</Text>
                        {message ? <Text className="text-default-500 text-base">{message}</Text> : null}
                        {children}
                        <View className="flex-row flex-wrap justify-end gap-3 pt-2">
                            {list.map(a => (
                                <Button key={a.label} onPress={a.onPress} icon={a.icon} isLoading={a.isLoading}
                                        color={a.primary ? (a.danger ? "danger" : "primary") : "default"}
                                        variant={a.primary ? "solid" : "flat"} hasTVPreferredFocus={a === first}>
                                    {a.label}
                                </Button>
                            ))}
                        </View>
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}
