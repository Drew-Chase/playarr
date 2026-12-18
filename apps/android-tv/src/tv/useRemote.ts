// Remote keys beyond moving focus: OK, play/pause, the arrows (for seeking),
// holding OK, Menu, fast-forward and rewind. Wraps react-native-tvos's
// useTVEventHandler, which hears every key wherever focus is, so a screen
// only passes handlers while it is the one in front.
import {useCallback, useRef} from "react";
import {type TVRemoteEvent, useTVEventHandler} from "react-native";
import {isModalOpen} from "@playarr/ui-native";

export type RemoteKey =
    | "select" | "longSelect" | "playPause" | "play" | "pause"
    | "left" | "right" | "up" | "down" | "longLeft" | "longRight"
    | "menu" | "info" | "fastForward" | "rewind" | "next" | "previous"
    // A held Left or Right let go (the player's scrubber seeks while it is held)
    | "longLeftEnd" | "longRightEnd";

export type RemoteHandlers = Partial<Record<RemoteKey, () => void>>;

// Android sends KeyEvent actions: 0 is the key going down, 1 coming up.
const DOWN = 0;
const UP = 1;

/**
 * Call a handler per key. Ordinary keys fire once, as the key comes up (only
 * that is sent unless key-down events are on). Held keys (longSelect…) fire
 * once as the hold starts; letting go of them fires `<key>End` where there
 * is a handler for it (longLeftEnd, longRightEnd).
 *
 * With `underModals: false` the keys are left alone while any modal (a
 * dialog, a side panel, the item menu) is open over the screen, which hears
 * every key otherwise.
 */
export function useRemote(handlers: RemoteHandlers, enabled = true, {underModals = true}: { underModals?: boolean } = {}) {
    // Kept in refs: a new listener per render would re-subscribe on every render.
    const latest = useRef({handlers, enabled, underModals});
    latest.current = {handlers, enabled, underModals};
    useTVEventHandler(useCallback((evt: TVRemoteEvent) => {
        if (!latest.current.enabled) return;
        if (!latest.current.underModals && isModalOpen()) return;
        const key = evt.eventType as RemoteKey;
        // A number at runtime, though the types say string
        const action = Number(evt.eventKeyAction);
        const held = key.startsWith("long");
        if (held && action === UP) {
            latest.current.handlers[`${key}End` as RemoteKey]?.();
            return;
        }
        if (!held && action === DOWN) return;
        latest.current.handlers[key]?.();
    }, []));
}
