import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {useNavigate, useLocation} from "react-router-dom";
import {useDisclosure} from "@heroui/react";
import {toast} from "sonner";
import {useAuth} from "./AuthProvider.tsx";
import {useWatchParty, type ClientStatus} from "../hooks/useWatchParty.ts";
import {api} from "../lib/api.ts";
import {clearPartyActivity, pushPartyActivity, type PartyActivityKind} from "../lib/partyActivity.ts";
import type {
    WatchRoom,
    WsMessage,
    CreateWatchPartyRequest,
    WatchPartyParticipant,
    WatchPartyStatus,
} from "../lib/types.ts";
import CreatePartyModal from "../components/watch-party/CreatePartyModal.tsx";
import JoinPartyModal from "../components/watch-party/JoinPartyModal.tsx";
import WatchPartyOverlay from "../components/watch-party/WatchPartyOverlay.tsx";
import PartyActivityFeed from "../components/watch-party/PartyActivityFeed.tsx";

/**
 * Latest authoritative playback state from the server. Kept in a ref (not
 * React state) because heartbeats arrive every 500ms; re-rendering the app
 * on each one is wasteful.
 */
export interface PartyPlayback {
    media_id: string;
    /** Version of the media, or null for the first one. */
    media_version: number | null;
    position_ms: number;
    is_paused: boolean;
    status: WatchPartyStatus;
    seq: number;
    /** performance.now() when this state was received. */
    receivedAt: number;
}

/** Expected room position (seconds) right now, accounting for elapsed playback time. */
export function expectedPartyPosition(p: PartyPlayback): number {
    const elapsed = p.status === "watching" ? performance.now() - p.receivedAt : 0;
    return (p.position_ms + elapsed) / 1000;
}

interface PendingMedia {
    mediaId: string;
    version: number | null;
    at: number;
}

interface WatchPartyContextType {
    activeRoom: WatchRoom | null;
    isInParty: boolean;
    isHost: boolean;
    connected: boolean;
    /** Users currently buffering, from the server's authoritative set. */
    bufferingUserIds: number[];
    createParty: (req: CreateWatchPartyRequest) => Promise<WatchRoom>;
    joinParty: (roomId: string) => Promise<void>;
    leaveParty: () => void;
    closeParty: () => void;
    sendPlay: (positionMs: number) => void;
    sendPause: (positionMs: number) => void;
    sendSeek: (positionMs: number) => void;
    sendNavigate: (mediaId: string) => void;
    sendMediaChange: (mediaId: string, version: number | null, title: string | undefined, durationMs: number | undefined, startMs: number) => void;
    sendSyncRequest: () => void;
    sendBuffering: () => void;
    sendBufferingEnd: () => void;
    sendReady: (mediaId: string) => void;
    addToQueue: (mediaId: string) => void;
    removeFromQueue: (index: number) => void;
    nextInQueue: () => void;
    openCreateModal: () => void;
    openJoinModal: () => void;
    // For player sync
    onPlayerEvent: React.MutableRefObject<((msg: WsMessage) => void) | null>;
    playbackRef: React.MutableRefObject<PartyPlayback | null>;
    /** Media this client asked the room to switch to and is awaiting the echo of. */
    pendingMediaRef: React.MutableRefObject<PendingMedia | null>;
    /** The player installs a callback reporting its state for keepalive pings. */
    playerStatusRef: React.MutableRefObject<(() => ClientStatus) | null>;
}

const WatchPartyContext = createContext<WatchPartyContextType | null>(null);

export function useWatchPartyContext() {
    return useContext(WatchPartyContext);
}

const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export default function WatchPartyProvider({children}: { children: React.ReactNode }) {
    const {user} = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const [activeRoom, setActiveRoom] = useState<WatchRoom | null>(null);
    const [bufferingUserIds, setBufferingUserIds] = useState<number[]>([]);
    const activeRoomRef = useRef<WatchRoom | null>(null);
    activeRoomRef.current = activeRoom;
    const syncedRef = useRef(false);
    const lastSeqRef = useRef(0);

    const {isOpen: isCreateOpen, onOpen: onCreateOpen, onClose: onCreateClose} = useDisclosure();
    const {isOpen: isJoinOpen, onOpen: onJoinOpen, onClose: onJoinClose} = useDisclosure();

    const onPlayerEvent = useRef<((msg: WsMessage) => void) | null>(null);
    const playbackRef = useRef<PartyPlayback | null>(null);
    const pendingMediaRef = useRef<PendingMedia | null>(null);
    const playerStatusRef = useRef<(() => ClientStatus) | null>(null);
    // Ref to access send() inside handleWsMessage without a circular dependency
    const sendRef = useRef<(msg: WsMessage) => void>(() => {});

    const selfId = user?.id ?? null;
    const selfIdRef = useRef(selfId);
    selfIdRef.current = selfId;

    const isInParty = activeRoom !== null;
    const isHost = activeRoom !== null && user !== null && activeRoom.host_user_id === user.id;
    const isHostRef = useRef(false);
    isHostRef.current = isHost;

    const resetSession = useCallback(() => {
        syncedRef.current = false;
        lastSeqRef.current = 0;
        playbackRef.current = null;
        pendingMediaRef.current = null;
        setBufferingUserIds([]);
        clearPartyActivity();
    }, []);

    // Restore session from sessionStorage
    useEffect(() => {
        const savedRoomId = sessionStorage.getItem("watchPartyRoomId");
        if (savedRoomId && !activeRoomRef.current) {
            api.get<WatchRoom>(`/watch-party/rooms/${savedRoomId}`)
                .then(room => {
                    resetSession();
                    setActiveRoom(room);
                })
                .catch(() => {
                    sessionStorage.removeItem("watchPartyRoomId");
                });
        }
    }, [resetSession]);

    const updateBuffering = useCallback((ids: number[]) => {
        setBufferingUserIds(prev => sameIds(prev, ids) ? prev : ids);
    }, []);

    /** Only re-render when structural room fields change (not on every position update). */
    const updateRoom = useCallback((patch: Partial<WatchRoom>) => {
        setActiveRoom(prev => {
            if (!prev) return prev;
            const changed = (Object.keys(patch) as (keyof WatchRoom)[]).some(k => prev[k] !== patch[k]);
            return changed ? {...prev, ...patch} : prev;
        });
    }, []);

    const notify = useCallback((kind: PartyActivityKind, userId: number | undefined, extra: {
        username?: string;
        positionMs?: number;
        title?: string
    } = {}) => {
        // Never notify a user about their own actions.
        if (userId != null && userId === selfIdRef.current) return;
        const participant = userId != null
            ? activeRoomRef.current?.participants.find(p => p.user_id === userId)
            : undefined;
        pushPartyActivity({
            kind,
            userId,
            username: userId != null ? (extra.username || participant?.username || "Someone") : undefined,
            thumb: participant?.thumb,
            positionMs: extra.positionMs,
            title: extra.title,
        });
    }, []);

    /** Drop messages older than the newest state we've applied. */
    const acceptSeq = (seq: number | undefined) => {
        if (seq == null) return true;
        if (seq < lastSeqRef.current) return false;
        lastSeqRef.current = seq;
        return true;
    };

    const setPlayback = (p: Omit<PartyPlayback, "receivedAt">) => {
        playbackRef.current = {...p, receivedAt: performance.now()};
    };

    const handleWsMessage = useCallback((msg: WsMessage) => {
        switch (msg.type) {
            case "room_state":
                // Sent on every fresh connection (initial + reconnect); it is the sync point.
                lastSeqRef.current = msg.seq;
                setPlayback({
                    media_id: msg.media_id,
                    media_version: msg.media_version ?? null,
                    position_ms: msg.position_ms,
                    is_paused: msg.is_paused,
                    status: msg.status,
                    seq: msg.seq,
                });
                setActiveRoom(prev => prev ? {
                    ...prev,
                    media_id: msg.media_id,
                    media_version: msg.media_version ?? null,
                    media_title: msg.media_title ?? null,
                    position_ms: msg.position_ms,
                    status: msg.status,
                    participants: msg.participants.map(p => ({
                        user_id: p.user_id,
                        username: p.username,
                        thumb: p.thumb,
                        joined_at: "",
                    })),
                    episode_queue: msg.episode_queue,
                } : prev);
                updateBuffering(msg.buffering_user_ids);
                syncedRef.current = true;
                if (!isHostRef.current) {
                    sendRef.current({type: "sync_ack"});
                }
                onPlayerEvent.current?.(msg);
                break;
            case "heartbeat":
                if (!acceptSeq(msg.seq)) break;
                setPlayback({
                    media_id: msg.media_id,
                    media_version: msg.media_version ?? null,
                    position_ms: msg.position_ms,
                    is_paused: msg.is_paused,
                    status: msg.status,
                    seq: msg.seq,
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
                const status: WatchPartyStatus = msg.type === "play" ? "watching"
                    : msg.type === "pause" ? "paused"
                        : (prev?.status ?? "paused");
                setPlayback({
                    media_id: prev?.media_id ?? activeRoomRef.current?.media_id ?? "",
                    media_version: prev?.media_version ?? null,
                    position_ms: msg.position_ms,
                    is_paused: status !== "watching",
                    status,
                    seq: msg.seq ?? prev?.seq ?? 0,
                });
                updateRoom({status});
                onPlayerEvent.current?.(msg);

                if (msg.cause === "start") {
                    notify("start", undefined);
                } else if (msg.cause === "buffering_resolved") {
                    notify("resume_after_buffering", undefined);
                } else if (msg.cause === "disconnect") {
                    notify("disconnect", msg.user_id, {username: msg.username});
                } else {
                    notify(msg.type, msg.user_id, {username: msg.username, positionMs: msg.position_ms});
                }
                break;
            }
            case "media_change":
                if (!acceptSeq(msg.seq)) break;
                if (pendingMediaRef.current?.mediaId === msg.media_id && pendingMediaRef.current.version === (msg.media_version ?? null)) {
                    pendingMediaRef.current = null;
                }
                setPlayback({
                    media_id: msg.media_id,
                    media_version: msg.media_version ?? null,
                    position_ms: msg.position_ms ?? 0,
                    is_paused: true,
                    status: "loading",
                    seq: msg.seq ?? lastSeqRef.current,
                });
                updateRoom({
                    media_id: msg.media_id,
                    media_version: msg.media_version ?? null,
                    media_title: msg.title ?? null,
                    duration_ms: msg.duration_ms ?? 0,
                    position_ms: msg.position_ms ?? 0,
                    status: "loading",
                });
                updateBuffering([]);
                onPlayerEvent.current?.(msg);
                notify("media", msg.user_id, {username: msg.username, title: msg.title ?? undefined});
                break;
            case "buffering_state":
                if (!acceptSeq(msg.seq)) break;
                updateBuffering(msg.user_ids);
                onPlayerEvent.current?.(msg);
                break;
            case "join": {
                setActiveRoom(prev => {
                    if (!prev) return prev;
                    if (prev.participants.some(p => p.user_id === msg.user_id)) return prev;
                    const newP: WatchPartyParticipant = {
                        user_id: msg.user_id,
                        username: msg.username,
                        thumb: msg.thumb,
                        joined_at: new Date().toISOString(),
                    };
                    return {...prev, participants: [...prev.participants, newP]};
                });
                pushPartyActivity({kind: "join", userId: msg.user_id, username: msg.username, thumb: msg.thumb});
                break;
            }
            case "leave":
                notify("leave", msg.user_id, {username: msg.username});
                setActiveRoom(prev => prev ? {
                    ...prev,
                    participants: prev.participants.filter(p => p.user_id !== msg.user_id),
                } : prev);
                setBufferingUserIds(prev => prev.includes(msg.user_id) ? prev.filter(id => id !== msg.user_id) : prev);
                break;
            case "navigate":
                navigate(msg.route);
                break;
            case "room_closed":
                setActiveRoom(null);
                resetSession();
                sessionStorage.removeItem("watchPartyRoomId");
                toast.warning("The watch party has ended");
                break;
            case "kicked":
                setActiveRoom(null);
                resetSession();
                sessionStorage.removeItem("watchPartyRoomId");
                toast.error(msg.reason || "You have been removed from the watch party");
                break;
            case "error":
                toast.error(msg.message);
                break;
        }
    }, [navigate, notify, resetSession, updateBuffering, updateRoom]);

    const getStatus = useCallback(() => playerStatusRef.current?.() ?? {}, []);

    const {connected, send, disconnect} = useWatchParty({
        roomId: activeRoom?.id ?? null,
        onMessage: handleWsMessage,
        getStatus,
    });
    sendRef.current = send;

    const createParty = useCallback(async (req: CreateWatchPartyRequest): Promise<WatchRoom> => {
        const room = await api.post<WatchRoom>("/watch-party/rooms", {
            name: req.name || null,
            accessMode: req.accessMode,
            allowedUserIds: req.allowedUserIds || [],
        });
        resetSession();
        setActiveRoom(room);
        sessionStorage.setItem("watchPartyRoomId", room.id);
        toast.success("Watch party created!");
        return room;
    }, [resetSession]);

    const joinParty = useCallback(async (roomId: string) => {
        const room = await api.get<WatchRoom>(`/watch-party/rooms/${roomId}`);
        resetSession();
        setActiveRoom(room);
        sessionStorage.setItem("watchPartyRoomId", room.id);
        toast.success("Joined watch party!");
    }, [resetSession]);

    const leaveParty = useCallback(() => {
        disconnect();
        setActiveRoom(null);
        resetSession();
        sessionStorage.removeItem("watchPartyRoomId");
        toast.info("Left the watch party");
    }, [disconnect, resetSession]);

    const closeParty = useCallback(async () => {
        const room = activeRoomRef.current;
        if (!room) return;
        await api.delete(`/watch-party/rooms/${room.id}`);
        disconnect();
        setActiveRoom(null);
        resetSession();
        sessionStorage.removeItem("watchPartyRoomId");
        toast.success("Watch party closed");
    }, [disconnect, resetSession]);

    const canControl = () => syncedRef.current || isHostRef.current;

    const sendPlay = useCallback((positionMs: number) => {
        if (!canControl()) return;
        send({type: "play", position_ms: positionMs});
    }, [send]);

    const sendPause = useCallback((positionMs: number) => {
        if (!canControl()) return;
        send({type: "pause", position_ms: positionMs});
    }, [send]);

    const sendSeek = useCallback((positionMs: number) => {
        if (!canControl()) return;
        send({type: "seek", position_ms: positionMs});
    }, [send]);

    const sendNavigate = useCallback((mediaId: string) => {
        send({type: "navigate", media_id: mediaId, route: `/player/${mediaId}`});
    }, [send]);

    const sendMediaChange = useCallback((mediaId: string, version: number | null, title: string | undefined, durationMs: number | undefined, startMs: number) => {
        if (!canControl()) return;
        pendingMediaRef.current = {mediaId, version, at: Date.now()};
        send({type: "media_change", media_id: mediaId, media_version: version, title, duration_ms: durationMs ?? 0, position_ms: startMs});
    }, [send]);

    const sendSyncRequest = useCallback(() => send({type: "sync_request"}), [send]);
    const sendBuffering = useCallback(() => {
        if (!syncedRef.current) return;
        send({type: "buffering"});
    }, [send]);
    const sendBufferingEnd = useCallback(() => send({type: "buffering_end"}), [send]);
    const sendReady = useCallback((mediaId: string) => send({type: "ready", media_id: mediaId}), [send]);
    const addToQueue = useCallback((mediaId: string) => send({type: "queue_add", media_id: mediaId}), [send]);
    const removeFromQueue = useCallback((index: number) => send({type: "queue_remove", index}), [send]);
    const nextInQueue = useCallback(() => send({type: "next_episode"}), [send]);

    const showOverlay = isInParty && !location.pathname.startsWith("/player");

    const value = useMemo<WatchPartyContextType>(() => ({
        activeRoom,
        isInParty,
        isHost,
        connected,
        bufferingUserIds,
        createParty,
        joinParty,
        leaveParty,
        closeParty,
        sendPlay,
        sendPause,
        sendSeek,
        sendNavigate,
        sendMediaChange,
        sendSyncRequest,
        sendBuffering,
        sendBufferingEnd,
        sendReady,
        addToQueue,
        removeFromQueue,
        nextInQueue,
        openCreateModal: onCreateOpen,
        openJoinModal: onJoinOpen,
        onPlayerEvent,
        playbackRef,
        pendingMediaRef,
        playerStatusRef,
    }), [
        activeRoom, isInParty, isHost, connected, bufferingUserIds, createParty, joinParty, leaveParty,
        closeParty, sendPlay, sendPause, sendSeek, sendNavigate, sendMediaChange, sendSyncRequest,
        sendBuffering, sendBufferingEnd, sendReady, addToQueue, removeFromQueue, nextInQueue,
        onCreateOpen, onJoinOpen,
    ]);

    return (
        <WatchPartyContext.Provider value={value}>
            {children}
            {showOverlay && <WatchPartyOverlay/>}
            {isInParty && <PartyActivityFeed/>}
            <CreatePartyModal isOpen={isCreateOpen} onClose={onCreateClose}/>
            <JoinPartyModal isOpen={isJoinOpen} onClose={onJoinClose}/>
        </WatchPartyContext.Provider>
    );
}
