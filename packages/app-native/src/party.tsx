// Watch Together: the room this device is in, its socket and the latest room
// state, like the web's WatchPartyProvider. The player subscribes through
// `onPlayerEvent` and reports its state through `playerStatusRef`; screens
// read `room` and call the actions.
import {createContext, type MutableRefObject, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {AppState} from "react-native";
import {useQueryClient} from "@tanstack/react-query";
import {
    authHeaders, type ClientStatus, type CreateWatchPartyRequest, now, PartySocket, type PartyPlayback, type SocketLike,
    watchPartyApi, type WatchPartyStatus, type WatchRoom, type WsMessage,
} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useSession} from "./session";

interface PendingMedia {
    mediaId: string;
    /** The version asked for; null is the first. */
    version: number | null;
    at: number;
}

interface Party {
    room: WatchRoom | null;
    isHost: boolean;
    connected: boolean;
    /** Users buffering right now, from the server. */
    bufferingUserIds: number[];
    create: (req: CreateWatchPartyRequest) => Promise<WatchRoom>;
    join: (roomId: string) => Promise<void>;
    joinByCode: (code: string) => Promise<void>;
    leave: () => void;
    /** Ends the party for everyone (host only). */
    close: () => Promise<void>;
    sendPlay: (positionMs: number) => void;
    sendPause: (positionMs: number) => void;
    sendSeek: (positionMs: number) => void;
    /** Switch the room to an item, or to another version of it (null: the first). */
    sendMediaChange: (mediaId: string, version: number | null, title: string | undefined, durationMs: number | undefined, startMs: number) => void;
    sendBuffering: () => void;
    sendBufferingEnd: () => void;
    sendReady: (mediaId: string) => void;
    nextInQueue: () => void;
    /** The player's subscription to playback messages. */
    onPlayerEvent: MutableRefObject<((msg: WsMessage) => void) | null>;
    /** The room's latest playback state; updated every 500 ms without re-rendering. */
    playbackRef: MutableRefObject<PartyPlayback | null>;
    /** Media this device asked the room to switch to and hasn't seen confirmed yet. */
    pendingMediaRef: MutableRefObject<PendingMedia | null>;
    /** The player installs a function reporting its state for keepalive pings. */
    playerStatusRef: MutableRefObject<(() => ClientStatus) | null>;
}

const PartyContext = createContext<Party | null>(null);

export function useParty(): Party {
    const p = useContext(PartyContext);
    if (!p) throw new Error("useParty outside PartyProvider");
    return p;
}

const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export function PartyProvider({children}: { children: ReactNode }) {
    const {state} = useSession();
    const server = state.status === "signed-in" ? state.server.url : null;
    const selfId = state.status === "signed-in" ? state.user.id : null;
    const selfIdRef = useRef(selfId);
    selfIdRef.current = selfId;

    const qc = useQueryClient();
    /**
     * Home's and the party screen's lists of open parties: one that ended
     * goes from them at once (the next fetch could be 15 s away), and the
     * rest are fetched again.
     */
    const refreshRooms = useCallback((endedId?: string) => {
        const key = ["watch-party", "rooms"];
        if (endedId) qc.setQueryData<WatchRoom[]>(key, list => list?.filter(r => r.id !== endedId));
        void qc.invalidateQueries({queryKey: key});
    }, [qc]);

    const [room, setRoom] = useState<WatchRoom | null>(null);
    const roomRef = useRef(room);
    roomRef.current = room;
    const [connected, setConnected] = useState(false);
    const [bufferingUserIds, setBufferingUserIds] = useState<number[]>([]);

    const onPlayerEvent = useRef<((msg: WsMessage) => void) | null>(null);
    const playbackRef = useRef<PartyPlayback | null>(null);
    const pendingMediaRef = useRef<PendingMedia | null>(null);
    const playerStatusRef = useRef<(() => ClientStatus) | null>(null);
    const syncedRef = useRef(false);
    const lastSeqRef = useRef(0);

    const isHost = !!room && selfId !== null && room.host_user_id === selfId;
    const isHostRef = useRef(isHost);
    isHostRef.current = isHost;

    const reset = useCallback(() => {
        syncedRef.current = false;
        lastSeqRef.current = 0;
        playbackRef.current = null;
        pendingMediaRef.current = null;
        setBufferingUserIds([]);
    }, []);

    const updateBuffering = useCallback((ids: number[]) => setBufferingUserIds(prev => sameIds(prev, ids) ? prev : ids), []);
    /** Re-render only when a field changes, not on every position update. */
    const updateRoom = useCallback((patch: Partial<WatchRoom>) => {
        setRoom(prev => {
            if (!prev) return prev;
            const changed = (Object.keys(patch) as (keyof WatchRoom)[]).some(k => prev[k] !== patch[k]);
            return changed ? {...prev, ...patch} : prev;
        });
    }, []);

    /** A short note about what someone else did. */
    const notify = useCallback((userId: number | undefined, text: string) => {
        if (userId != null && userId === selfIdRef.current) return;
        toast(text);
    }, []);
    const nameOf = (userId: number | undefined, fallback?: string) =>
        fallback || roomRef.current?.participants.find(p => p.user_id === userId)?.username || "Someone";

    const acceptSeq = (seq: number | undefined) => {
        if (seq == null) return true;
        if (seq < lastSeqRef.current) return false;
        lastSeqRef.current = seq;
        return true;
    };
    const setPlayback = (p: Omit<PartyPlayback, "receivedAt">) => {
        playbackRef.current = {...p, receivedAt: now()};
    };

    const socketRef = useRef<PartySocket | null>(null);
    /** The room this viewer is ending: its "room closed" is no news to them. */
    const closingRef = useRef<string | null>(null);
    const ended = useCallback((text: string) => {
        const id = roomRef.current?.id;
        refreshRooms(id);
        socketRef.current?.setRoom(null);
        setRoom(null);
        reset();
        if (!id || closingRef.current !== id) toast(text);
    }, [reset, refreshRooms]);

    const handle = useCallback((msg: WsMessage) => {
        switch (msg.type) {
            case "room_state":
                // Sent on every fresh connection: the sync point
                lastSeqRef.current = msg.seq;
                setPlayback({
                    media_id: msg.media_id, media_version: msg.media_version ?? null, position_ms: msg.position_ms,
                    is_paused: msg.is_paused, status: msg.status, seq: msg.seq,
                });
                setRoom(prev => prev ? {
                    ...prev,
                    media_id: msg.media_id,
                    media_version: msg.media_version ?? null,
                    media_title: msg.media_title ?? null,
                    position_ms: msg.position_ms,
                    status: msg.status,
                    participants: msg.participants.map(p => ({user_id: p.user_id, username: p.username, thumb: p.thumb, joined_at: ""})),
                    episode_queue: msg.episode_queue,
                } : prev);
                updateBuffering(msg.buffering_user_ids);
                syncedRef.current = true;
                if (!isHostRef.current) socketRef.current?.send({type: "sync_ack"});
                onPlayerEvent.current?.(msg);
                break;
            case "heartbeat":
                if (!acceptSeq(msg.seq)) break;
                setPlayback({
                    media_id: msg.media_id, media_version: msg.media_version ?? null, position_ms: msg.position_ms,
                    is_paused: msg.is_paused, status: msg.status, seq: msg.seq,
                });
                updateRoom({media_id: msg.media_id, media_version: msg.media_version ?? null, status: msg.status});
                updateBuffering(msg.buffering_user_ids);
                onPlayerEvent.current?.(msg);
                break;
            case "play":
            case "pause":
            case "seek": {
                if (!acceptSeq(msg.seq)) break;
                const prev = playbackRef.current;
                const status: WatchPartyStatus = msg.type === "play" ? "watching" : msg.type === "pause" ? "paused" : (prev?.status ?? "paused");
                setPlayback({
                    media_id: prev?.media_id ?? roomRef.current?.media_id ?? "",
                    media_version: prev?.media_version ?? null,
                    position_ms: msg.position_ms,
                    is_paused: status !== "watching",
                    status,
                    seq: msg.seq ?? prev?.seq ?? 0,
                });
                updateRoom({status});
                onPlayerEvent.current?.(msg);
                if (msg.cause === "disconnect") notify(msg.user_id, `Paused: ${nameOf(msg.user_id, msg.username)} lost the connection`);
                else if (!msg.cause || msg.cause === "user") {
                    const verb = msg.type === "play" ? "resumed" : msg.type === "pause" ? "paused" : "skipped";
                    notify(msg.user_id, `${nameOf(msg.user_id, msg.username)} ${verb}`);
                }
                break;
            }
            case "media_change":
                if (!acceptSeq(msg.seq)) break;
                const pending = pendingMediaRef.current;
                if (pending?.mediaId === msg.media_id && pending.version === (msg.media_version ?? null)) pendingMediaRef.current = null;
                setPlayback({
                    media_id: msg.media_id, media_version: msg.media_version ?? null, position_ms: msg.position_ms ?? 0,
                    is_paused: true, status: "loading", seq: msg.seq ?? lastSeqRef.current,
                });
                updateRoom({
                    media_id: msg.media_id, media_version: msg.media_version ?? null, media_title: msg.title ?? null,
                    duration_ms: msg.duration_ms ?? 0, position_ms: msg.position_ms ?? 0, status: "loading",
                });
                updateBuffering([]);
                onPlayerEvent.current?.(msg);
                if (msg.title) notify(msg.user_id, `${nameOf(msg.user_id, msg.username)} started ${msg.title}`);
                break;
            case "buffering_state":
                if (!acceptSeq(msg.seq)) break;
                updateBuffering(msg.user_ids);
                onPlayerEvent.current?.(msg);
                break;
            case "join":
                setRoom(prev => !prev || prev.participants.some(p => p.user_id === msg.user_id) ? prev : {
                    ...prev,
                    participants: [...prev.participants, {user_id: msg.user_id, username: msg.username, thumb: msg.thumb, joined_at: new Date().toISOString()}],
                });
                notify(msg.user_id, `${msg.username || "Someone"} joined`);
                break;
            case "leave":
                notify(msg.user_id, `${nameOf(msg.user_id, msg.username)} left`);
                setRoom(prev => prev ? {...prev, participants: prev.participants.filter(p => p.user_id !== msg.user_id)} : prev);
                setBufferingUserIds(prev => prev.includes(msg.user_id) ? prev.filter(id => id !== msg.user_id) : prev);
                break;
            case "room_closed":
                ended("The watch party has ended");
                break;
            case "kicked":
                ended(msg.reason || "You were removed from the watch party");
                break;
            case "error":
                toast.error(msg.message);
                break;
        }
    }, [ended, notify, updateBuffering, updateRoom]); // eslint-disable-line react-hooks/exhaustive-deps
    const handleRef = useRef(handle);
    handleRef.current = handle;

    // One socket for the app's lifetime, signed with the device token
    const serverRef = useRef(server);
    serverRef.current = server;
    socketRef.current ??= new PartySocket({
        openSocket: path => {
            const base = (serverRef.current ?? "").replace(/^http/, "ws");
            // React Native's WebSocket takes headers as a third argument
            const Socket = WebSocket as unknown as new (url: string, protocols: undefined, options: { headers: Record<string, string> }) => SocketLike;
            return new Socket(`${base}/api${path}`, undefined, {headers: authHeaders()});
        },
        onMessage: msg => handleRef.current(msg),
        onConnectedChange: setConnected,
        getStatus: () => playerStatusRef.current?.() ?? {},
        log: message => console.warn("[WatchParty]", message),
    });

    useEffect(() => {
        socketRef.current?.setRoom(room?.id ?? null);
    }, [room?.id]);

    // Signing out or switching servers leaves the party
    useEffect(() => {
        if (!server && roomRef.current) {
            socketRef.current?.setRoom(null);
            setRoom(null);
            reset();
        }
    }, [server, reset]);

    // Back in the foreground: reconnect at once instead of waiting out the backoff
    useEffect(() => {
        const sub = AppState.addEventListener("change", s => {
            if (s === "active") socketRef.current?.wake();
        });
        return () => sub.remove();
    }, []);

    const enter = useCallback((r: WatchRoom) => {
        reset();
        setRoom(r);
    }, [reset]);

    const create = useCallback(async (req: CreateWatchPartyRequest) => {
        const r = await watchPartyApi.create(req);
        enter(r);
        return r;
    }, [enter]);
    const join = useCallback(async (roomId: string) => enter(await watchPartyApi.get(roomId)), [enter]);
    const joinByCode = useCallback(async (code: string) => enter(await watchPartyApi.joinByCode(code)), [enter]);
    const leave = useCallback(() => {
        socketRef.current?.setRoom(null);
        setRoom(null);
        reset();
        refreshRooms();
    }, [reset, refreshRooms]);
    const close = useCallback(async () => {
        const r = roomRef.current;
        if (!r) return;
        closingRef.current = r.id;
        try {
            await watchPartyApi.close(r.id);
        } catch (e) {
            closingRef.current = null;
            throw e;
        }
        leave();
        refreshRooms(r.id);
    }, [leave, refreshRooms]);

    // Until the room state has arrived, only the host may steer
    const canControl = () => syncedRef.current || isHostRef.current;
    const send = (msg: WsMessage) => socketRef.current?.send(msg);
    const actions = useMemo(() => ({
        sendPlay: (positionMs: number) => {
            if (canControl()) send({type: "play", position_ms: positionMs});
        },
        sendPause: (positionMs: number) => {
            if (canControl()) send({type: "pause", position_ms: positionMs});
        },
        sendSeek: (positionMs: number) => {
            if (canControl()) send({type: "seek", position_ms: positionMs});
        },
        sendMediaChange: (mediaId: string, version: number | null, title: string | undefined, durationMs: number | undefined, startMs: number) => {
            if (!canControl()) return;
            pendingMediaRef.current = {mediaId, version, at: Date.now()};
            send({type: "media_change", media_id: mediaId, media_version: version, title, duration_ms: durationMs ?? 0, position_ms: startMs});
        },
        sendBuffering: () => {
            if (syncedRef.current) send({type: "buffering"});
        },
        sendBufferingEnd: () => send({type: "buffering_end"}),
        sendReady: (mediaId: string) => send({type: "ready", media_id: mediaId}),
        nextInQueue: () => send({type: "next_episode"}),
    }), []); // eslint-disable-line react-hooks/exhaustive-deps

    const value = useMemo<Party>(() => ({
        room, isHost, connected, bufferingUserIds, create, join, joinByCode, leave, close, ...actions,
        onPlayerEvent, playbackRef, pendingMediaRef, playerStatusRef,
    }), [room, isHost, connected, bufferingUserIds, create, join, joinByCode, leave, close, actions]);

    return <PartyContext.Provider value={value}>{children}</PartyContext.Provider>;
}
