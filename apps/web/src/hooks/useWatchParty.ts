import {useCallback, useEffect, useRef, useState} from "react";
import type {WsMessage} from "../lib/types.ts";

/** What the client reports in each keepalive ping, so the server can reconcile lost messages. */
export interface ClientStatus {
    media_id?: string;
    buffering?: boolean;
    loaded?: boolean;
}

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

/** How often to send a keepalive/status ping (ms). The server drops connections silent for 20s. */
const PING_INTERVAL = 5_000;
/** The server sends a heartbeat at least every 2s; silence this long means the socket is dead (ms). */
const DEAD_TIMEOUT = 10_000;
const MAX_RECONNECT_DELAY = 15_000;

export function useWatchParty({roomId, onMessage, getStatus}: UseWatchPartyOptions): UseWatchPartyReturn {
    const [connected, setConnected] = useState(false);
    const wsRef = useRef<WebSocket | null>(null);
    const reconnectTimeoutRef = useRef<number | null>(null);
    const reconnectAttemptsRef = useRef(0);
    const onMessageRef = useRef(onMessage);
    onMessageRef.current = onMessage;
    const getStatusRef = useRef(getStatus);
    getStatusRef.current = getStatus;
    const roomIdRef = useRef(roomId);
    roomIdRef.current = roomId;

    const pingIntervalRef = useRef<number | null>(null);
    const lastMessageRef = useRef<number>(0);

    const clearTimers = useCallback(() => {
        if (pingIntervalRef.current) {
            clearInterval(pingIntervalRef.current);
            pingIntervalRef.current = null;
        }
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
        }
    }, []);

    /** Close a socket without letting its handlers touch hook state. */
    const retire = useCallback((ws: WebSocket) => {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
            ws.close();
        } catch {
            // already closed
        }
    }, []);

    const connectRef = useRef<() => void>(() => {});

    const scheduleReconnect = useCallback((immediate = false) => {
        if (!roomIdRef.current || reconnectTimeoutRef.current) return;
        const delay = immediate ? 0 : Math.min(1000 * 2 ** reconnectAttemptsRef.current, MAX_RECONNECT_DELAY);
        reconnectAttemptsRef.current++;
        reconnectTimeoutRef.current = window.setTimeout(() => {
            reconnectTimeoutRef.current = null;
            connectRef.current();
        }, delay);
    }, []);

    const connect = useCallback(() => {
        if (!roomIdRef.current) return;
        clearTimers();
        if (wsRef.current) retire(wsRef.current);

        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const url = `${protocol}//${window.location.host}/api/watch-party/rooms/${roomIdRef.current}/ws`;

        const ws = new WebSocket(url);
        wsRef.current = ws;
        lastMessageRef.current = Date.now();

        // Every handler ignores events from sockets that have been replaced.
        const isCurrent = () => wsRef.current === ws;

        const dropAndReconnect = (immediate: boolean) => {
            if (!isCurrent()) return;
            retire(ws);
            wsRef.current = null;
            clearTimers();
            setConnected(false);
            scheduleReconnect(immediate);
        };

        ws.onopen = () => {
            if (!isCurrent()) return;
            setConnected(true);
            reconnectAttemptsRef.current = 0;
            lastMessageRef.current = Date.now();

            pingIntervalRef.current = window.setInterval(() => {
                if (!isCurrent()) return;
                if (Date.now() - lastMessageRef.current > DEAD_TIMEOUT) {
                    console.warn("[WatchParty] No message received in", DEAD_TIMEOUT, "ms, reconnecting");
                    dropAndReconnect(true);
                    return;
                }
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({type: "ping", ...getStatusRef.current?.()}));
                }
            }, PING_INTERVAL);
        };

        ws.onmessage = (event) => {
            if (!isCurrent()) return;
            lastMessageRef.current = Date.now();
            try {
                const msg = JSON.parse(event.data) as WsMessage;
                onMessageRef.current(msg);
            } catch {
                // ignore malformed messages
            }
        };

        ws.onclose = () => dropAndReconnect(false);
        ws.onerror = () => dropAndReconnect(false);
    }, [clearTimers, retire, scheduleReconnect]);
    connectRef.current = connect;

    const disconnect = useCallback(() => {
        clearTimers();
        reconnectAttemptsRef.current = 0;
        if (wsRef.current) {
            retire(wsRef.current);
            wsRef.current = null;
        }
        setConnected(false);
    }, [clearTimers, retire]);

    const send = useCallback((msg: WsMessage) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify(msg));
        }
    }, []);

    useEffect(() => {
        if (roomId) {
            connect();
        } else {
            disconnect();
        }
        return () => {
            disconnect();
        };
    }, [roomId, connect, disconnect]);

    // Reconnect right away when the network comes back or the tab becomes
    // visible, instead of waiting out the backoff.
    useEffect(() => {
        if (!roomId) return;
        const wake = () => {
            if (document.visibilityState === "hidden") return;
            if (!wsRef.current || wsRef.current.readyState > WebSocket.OPEN) {
                if (reconnectTimeoutRef.current) {
                    clearTimeout(reconnectTimeoutRef.current);
                    reconnectTimeoutRef.current = null;
                }
                reconnectAttemptsRef.current = 0;
                connectRef.current();
            }
        };
        window.addEventListener("online", wake);
        document.addEventListener("visibilitychange", wake);
        return () => {
            window.removeEventListener("online", wake);
            document.removeEventListener("visibilitychange", wake);
        };
    }, [roomId]);

    return {connected, send, disconnect};
}
