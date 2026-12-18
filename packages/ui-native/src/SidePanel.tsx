// A panel along the right edge of the screen, the TV's stand-in for bottom
// sheets: menus, choices and the player's settings open here, beside what
// they change. It is a Modal, so on Android TV focus stays inside it, and
// Back closes it.
import type {ReactNode} from "react";
import {Modal, Pressable, ScrollView, Text, View} from "react-native";
import {tv} from "@playarr/theme";
import {Button} from "./Button.tsx";
import {FocusLayer} from "./focus.tsx";

export function SidePanel({isOpen, onClose, title, children, actions, animated = true}: {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    children?: ReactNode;
    /** Buttons kept at the bottom, below what scrolls. */
    actions?: ReactNode;
    /**
     * Fade in and out (the default). Off where keys come fast, as in the
     * player: while a panel fades out, its window still holds the keys and
     * drops them, so OK right after Back did nothing.
     */
    animated?: boolean;
}) {
    return (
        <Modal visible={isOpen} transparent animationType={animated ? "fade" : "none"} onRequestClose={onClose} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 flex-row justify-end">
                    <Pressable className="absolute inset-0 bg-black/60" onPress={onClose} accessibilityLabel="Close" focusable={false}/>
                    <View className="h-full bg-content1 border-l border-divider gap-4" accessibilityViewIsModal
                          style={{width: tv.panel.width, paddingVertical: tv.safe.vertical, paddingHorizontal: 24}}>
                        {title ? (
                            <View className="flex-row items-center justify-between gap-3">
                                <Text className="flex-1 text-foreground text-xl font-semibold" numberOfLines={2}>{title}</Text>
                                <Button variant="light" pill icon="mdi:close" accessibilityLabel="Close" onPress={onClose}/>
                            </View>
                        ) : null}
                        {/* The ring and lift of focused rows need room inside the scroller */}
                        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 8, padding: 6}}>
                            {children}
                        </ScrollView>
                        {actions ? <View className="flex-row justify-end gap-3">{actions}</View> : null}
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}
