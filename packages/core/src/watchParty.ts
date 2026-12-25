// Watch parties: the room API, the room's WebSocket with its keepalive and
// reconnects, and the math that keeps a player on the room's position. Shared
// by the web UI and the apps, so it uses no browser globals: the host passes
// in how to open a socket.
import {api, ApiError} from "./api.ts";
import type {CreateWatchPartyRequest, WatchPartyStatus, WatchRoom, WsMessage} from "./types.ts";

export const watchPartyApi = {
    /** Rooms this user may join. */
    list: () => api.get<WatchRoom[]>("/watch-party/rooms"),
    get: (roomId: string) => api.get<WatchRoom>(`/watch-party/rooms/${roomId}`),
    create: (req: CreateWatchPartyRequest) => api.post<WatchRoom>("/watch-party/rooms", {
        name: req.name || null,
        accessMode: req.accessMode,
        allowedUserIds: req.allowedUserIds || [],
        startPaused: !!req.startPaused,
    }),
    /** Closes the room for everyone; only its host may. */
    close: (roomId: string) => api.delete<unknown>(`/watch-party/rooms/${roomId}`),
    /** Looks a room up by its invite code and lets this user in. */
    joinByCode: (code: string) => api.get<WatchRoom>(`/watch-party/join/${encodeURIComponent(code.trim().toUpperCase())}`),
};

/** The room socket's path under the API, for the host's `openSocket`. */
export function partySocketPath(roomId: string): string {
    return `/watch-party/rooms/${roomId}/ws`;
}

/** What the client reports in each keepalive ping, so the server can reconcile lost messages. */
export interface ClientStatus {
    media_id?: string;
    buffering?: boolean;
    loaded?: boolean;
}

/**
 * Latest authoritative playback state from the server. Players keep it out
 * of render state: heartbeats arrive every 500 ms.
 */
export interface PartyPlayback {
    media_id: string;
    /** Version of the media, or null for the first one. */
    media_version: number | null;
    position_ms: number;
    is_paused: boolean;
    status: WatchPartyStatus;
    seq: number;
    /** A monotonic clock reading (ms) when this state arrived. */
    receivedAt: number;
}

/** A monotonic clock in milliseconds, in browsers and React Native alike. */
export function now(): number {
    const p = (globalThis as { performance?: { now(): number } }).performance;
    return p ? p.now() : Date.now();
}

/** Expected room position (seconds) right now, counting the time played since it arrived. */
export function expectedPartyPosition(p: PartyPlayback): number {
    const elapsed = p.status === "watching" ? now() - p.receivedAt : 0;
    return (p.position_ms + elapsed) / 1000;
}

/**
 * How a player gets back to the room: a jump when it is more than half a
 * second off, otherwise a playback rate within ±5% that closes the gap
 * (nothing under 50 ms).
 */
export function syncCorrection(target: number, current: number, playing: boolean): { seekTo?: number; rate: number } {
    const diff = target - current;
    if (Math.abs(diff) > 0.5) return {seekTo: target, rate: 1};
    if (!playing || Math.abs(diff) < 0.05) return {rate: 1};
    return {rate: Math.max(0.95, Math.min(1.05, 1 + diff * 0.1))};
}

/** The parts of a WebSocket the party socket uses; browsers' and React Native's both fit. */
// Handlers take any event: browsers pass Event and MessageEvent, React Native its own.
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface SocketLike {
    readyState: number;
    onopen: ((ev: any) => void) | null;
    onmessage: ((ev: any) => void) | null;
    onclose: ((ev: any) => void) | null;
    onerror: ((ev: any) => void) | null;
    send(data: string): void;
    close(): void;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const OPEN = 1;
/** How often to send a keepalive/status ping (ms). The server drops connections silent for 20 s. */
const PING_INTERVAL = 5_000;
/** The server sends a heartbeat at least every 2 s; silence this long means the socket is dead (ms). */
const DEAD_TIMEOUT = 10_000;
const MAX_RECONNECT_DELAY = 15_000;
/** The server's close code when this user connected from somewhere else (src-actix/watch_party/websocket.rs). */
const CLOSE_REPLACED = 4001;

export interface PartySocketOptions {
    /** Opens a socket to an API path such as `partySocketPath(id)`, signed for this user. */
    openSocket: (path: string) => SocketLike;
    /**
     * The room's messages. When this connection is over for good the socket
     * disconnects and passes one of its own: "kicked" if the user connected
     * from somewhere else or lost access, "room_closed" if the room is gone.
     */
    onMessage: (msg: WsMessage) => void;
    onConnectedChange: (connected: boolean) => void;
    /** Called on every keepalive ping to attach the client's current state. */
    getStatus?: () => ClientStatus;
    /** For diagnostics. */
    log?: (message: string) => void;
}

/**
 * One room's connection. Reconnects with backoff when the socket closes or
 * goes quiet, and right away on `wake()` (network back, app or tab visible),
 * until the room is gone or this user's connection was replaced.
 */
export class PartySocket {
    private ws: SocketLike | null = null;
    private roomId: string | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private attempts = 0;
    private lastMessage = 0;

    constructor(private readonly options: PartySocketOptions) {
    }

    /** Connects to a room, or disconnects with null. */
    setRoom(roomId: string | null) {
        if (roomId === this.roomId) return;
        this.disconnect();
        this.roomId = roomId;
        if (roomId) this.connect();
    }

    get isOpen(): boolean {
        return this.ws?.readyState === OPEN;
    }

    send(msg: WsMessage) {
        if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg));
    }

    /** Reconnect now if the socket is gone, instead of waiting out the backoff. */
    wake() {
        if (!this.roomId) return;
        if (!this.ws || this.ws.readyState > OPEN) {
            this.clearReconnect();
            this.attempts = 0;
            this.connect();
        }
    }

    disconnect() {
        this.clearTimers();
        this.attempts = 0;
        if (this.ws) {
            this.retire(this.ws);
            this.ws = null;
            this.options.onConnectedChange(false);
        }
        this.roomId = null;
    }

    private clearReconnect() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    private clearTimers() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
        this.clearReconnect();
    }

    /** Close a socket without letting its handlers act. */
    private retire(ws: SocketLike) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
            ws.close();
        } catch {
            // already closed
        }
    }

    private scheduleReconnect(immediate: boolean) {
        if (!this.roomId || this.reconnectTimer) return;
        const delay = immediate ? 0 : Math.min(1000 * 2 ** this.attempts, MAX_RECONNECT_DELAY);
        this.attempts++;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
        }, delay);
    }

    /** Stop for good, and tell the owner why as the server would. */
    private end(msg: WsMessage) {
        this.disconnect();
        this.options.onMessage(msg);
    }

    /**
     * A socket that never opened doesn't say why, so ask the API whether the
     * room still exists and lets this user in. Other errors keep reconnecting.
     */
    private async checkRoom(roomId: string) {
        try {
            await watchPartyApi.get(roomId);
        } catch (e) {
            if (!(e instanceof ApiError) || this.roomId !== roomId || this.isOpen) return;
            if (e.status === 404) this.end({type: "room_closed"});
            else if (e.status === 403) this.end({type: "kicked", reason: "You no longer have access to this watch party"});
        }
    }

    private connect() {
        const roomId = this.roomId;
        if (!roomId) return;
        this.clearTimers();
        if (this.ws) this.retire(this.ws);

        let ws: SocketLike;
        try {
            ws = this.options.openSocket(partySocketPath(roomId));
        } catch (e) {
            this.options.log?.(`Couldn't open the party socket: ${String(e)}`);
            this.scheduleReconnect(false);
            return;
        }
        this.ws = ws;
        this.lastMessage = Date.now();

        // Every handler ignores events from sockets that have been replaced.
        const isCurrent = () => this.ws === ws;
        let opened = false;
        const dropAndReconnect = (immediate: boolean) => {
            if (!isCurrent()) return;
            this.retire(ws);
            this.ws = null;
            this.clearTimers();
            this.options.onConnectedChange(false);
            this.scheduleReconnect(immediate);
            if (!opened) void this.checkRoom(roomId);
        };

        ws.onopen = () => {
            if (!isCurrent()) return;
            opened = true;
            this.options.onConnectedChange(true);
            this.attempts = 0;
            this.lastMessage = Date.now();
            this.pingTimer = setInterval(() => {
                if (!isCurrent()) return;
                if (Date.now() - this.lastMessage > DEAD_TIMEOUT) {
                    this.options.log?.(`No party message in ${DEAD_TIMEOUT} ms, reconnecting`);
                    dropAndReconnect(true);
                    return;
                }
                if (ws.readyState === OPEN) ws.send(JSON.stringify({type: "ping", ...this.options.getStatus?.()}));
            }, PING_INTERVAL);
        };
        ws.onmessage = (event: { data: unknown }) => {
            if (!isCurrent()) return;
            this.lastMessage = Date.now();
            let msg: WsMessage;
            try {
                msg = JSON.parse(String(event.data)) as WsMessage;
            } catch {
                return; // ignore malformed messages
            }
            this.options.onMessage(msg);
        };
        ws.onclose = (event?: { code?: number }) => {
            if (isCurrent() && event?.code === CLOSE_REPLACED) {
                this.end({type: "kicked", reason: "You joined this watch party from another tab or device"});
                return;
            }
            dropAndReconnect(false);
        };
        ws.onerror = () => dropAndReconnect(false);
    }
}
