import type {ReactNode} from "react";
import {Modal, Platform, Pressable, Text, View} from "react-native";
import {Button} from "./Button.tsx";
import {SidePanel} from "./SidePanel.tsx";

/**
 * A panel that slides up from the bottom, the apps' stand-in for the web's
 * modals. Back (Android, TV remote) and tapping outside close it. On a TV it
 * is a SidePanel instead: a bottom sheet suits a thumb, not a remote.
 */
export function Sheet({isOpen, onClose, title, children, actions}: {
    isOpen: boolean; onClose: () => void; title?: string; children?: ReactNode; actions?: ReactNode;
}) {
    if (Platform.isTV) return <SidePanel isOpen={isOpen} onClose={onClose} title={title} actions={actions}>{children}</SidePanel>;
    return (
        <Modal visible={isOpen} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
            <View className="flex-1 justify-end">
                <Pressable className="absolute inset-0 bg-black/60" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                <View className="bg-content1 rounded-t-large p-5 pb-8 gap-4 border-t border-divider">
                    <View className="self-center w-10 h-1 rounded-full bg-default-300"/>
                    {title ? (
                        <View className="flex-row items-center justify-between">
                            <Text className="text-foreground text-lg font-semibold">{title}</Text>
                            <Button variant="light" pill icon="mdi:close" accessibilityLabel="Close" onPress={onClose}/>
                        </View>
                    ) : null}
                    {children}
                    {actions ? <View className="flex-row justify-end gap-2">{actions}</View> : null}
                </View>
            </View>
        </Modal>
    );
}
