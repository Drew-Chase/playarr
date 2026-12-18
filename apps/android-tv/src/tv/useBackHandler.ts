// The remote's Back button. Handlers run newest first, so a screen's handler
// runs before expo-router's own (which goes back). Return true when Back was
// handled here, false to let the next handler (in the end, going back) run.
// Modals (Dialog, SidePanel) close on Back by themselves, before any of these.
import {useEffect, useRef} from "react";
import {BackHandler} from "react-native";

export function useBackHandler(handler: () => boolean, enabled = true) {
    // The latest handler without re-subscribing, which would change the order.
    const latest = useRef(handler);
    latest.current = handler;
    useEffect(() => {
        if (!enabled) return;
        const sub = BackHandler.addEventListener("hardwareBackPress", () => latest.current());
        return () => sub.remove();
    }, [enabled]);
}
