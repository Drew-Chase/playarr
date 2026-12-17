import {useCallback, useEffect, useRef, useState} from "react";
import {PartySocket, type ClientStatus, type WsMessage} from "@playarr/core";

export type {ClientStatus};

interface UseWatchPartyOptions {
    roomId: string | null;
    onMessage: (msg: WsMessage) => void;
    /** Called on every keepalive ping to attach the client's current state. */
    getStatus?: () => ClientStatus;
}

interface UseWatchPartyReturn {
    connected: boolean;
    send: (msg: WsMessage) => void;
    disconnect: () => void;
}

/** The room socket on this page's origin; the session cookie signs it. */
function openSocket(path: string): WebSocket {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return new WebSocket(`${protocol}//${window.location.host}/api${path}`);
}

/** The watch party connection, kept in @playarr/core and shared with the apps. */
export function useWatchParty({roomId, onMessage, getStatus}: UseWatchPartyOptions): UseWatchPartyReturn {
    const [connected, setConnected] = useState(false);
    const onMessageRef = useRef(onMessage);
    onMessageRef.current = onMessage;
    const getStatusRef = useRef(getStatus);
    getStatusRef.current = getStatus;

    const socketRef = useRef<PartySocket | null>(null);
    socketRef.current ??= new PartySocket({
        openSocket,
        onMessage: msg => onMessageRef.current(msg),
        onConnectedChange: setConnected,
        getStatus: () => getStatusRef.current?.() ?? {},
        log: message => console.warn("[WatchParty]", message),
    });

    useEffect(() => {
        const socket = socketRef.current!;
        socket.setRoom(roomId);
        return () => socket.setRoom(null);
    }, [roomId]);

    // Reconnect right away when the network comes back or the tab becomes
    // visible, instead of waiting out the backoff.
    useEffect(() => {
        if (!roomId) return;
        const wake = () => {
            if (document.visibilityState !== "hidden") socketRef.current?.wake();
        };
        window.addEventListener("online", wake);
        document.addEventListener("visibilitychange", wake);
        return () => {
            window.removeEventListener("online", wake);
            document.removeEventListener("visibilitychange", wake);
        };
    }, [roomId]);

    const send = useCallback((msg: WsMessage) => socketRef.current?.send(msg), []);
    const disconnect = useCallback(() => socketRef.current?.setRoom(null), []);

    return {connected, send, disconnect};
}
