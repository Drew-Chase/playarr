// A panel along the right edge of the screen, the TV's stand-in for bottom
// sheets: menus, choices and the player's settings open here, beside what
// they change. It is a Modal, so on Android TV focus stays inside it, and
// Back closes it.
import {createContext, type ReactNode, useContext, useMemo, useRef} from "react";
import {Modal, Pressable, ScrollView, type ScrollViewInstance, Text, View} from "react-native";
import {tv} from "@playarr/theme";
import {Button} from "./Button.tsx";
import {FocusLayer} from "./focus.tsx";

/**
 * Scrolls the open SidePanel so a row `y` dp from the top of its content is
 * in view. A row given first focus (hasTVPreferredFocus) far down the list
 * takes focus before the panel has laid out, and Android doesn't scroll to
 * it then, so the row calls this from its onLayout.
 */
const PanelScroll = createContext<((y: number) => void) | null>(null);

/** The open SidePanel's scroll-into-view, or nothing outside a panel. */
export function useSidePanelScroll() {
    return useContext(PanelScroll);
}

/** How long after opening the panel keeps scrolling to its first-focused row as its content is measured (ms). */
const SETTLE_MS = 1_000;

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
    const scroller = useRef<ScrollViewInstance>(null);
    // Where the first-focused row asked to be scrolled to. Asked again as the
    // content's size becomes known: a scroller that hasn't measured its content
    // ignores scrollTo, and waiting for the next frame alone often wasn't
    // enough, so the row showed only a second or two later
    const wanted = useRef<number | null>(null);
    const apply = () => {
        if (wanted.current !== null) scroller.current?.scrollTo({y: wanted.current, animated: false});
    };
    // Leave a row and a half above the row, so what comes before it shows too
    const scrollTo = useMemo(() => (y: number) => {
        const to = Math.max(0, y - 90);
        wanted.current = to;
        apply();
        requestAnimationFrame(apply);
        // Only while the panel opens: later changes of size (a ticked box) mustn't pull it back
        setTimeout(() => {
            if (wanted.current === to) wanted.current = null;
        }, SETTLE_MS);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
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
                        <ScrollView ref={scroller} className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{gap: 8, padding: 6}}
                                    onContentSizeChange={apply} onLayout={apply}>
                            <PanelScroll.Provider value={scrollTo}>{children}</PanelScroll.Provider>
                        </ScrollView>
                        {actions ? <View className="flex-row justify-end gap-3">{actions}</View> : null}
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}
