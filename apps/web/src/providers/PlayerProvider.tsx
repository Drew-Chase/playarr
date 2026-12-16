import {createContext, ReactNode, useCallback, useContext, useMemo, useRef, useState} from "react";
import type {PlexMediaItem, StreamInfo} from "../lib/types.ts";
import {shuffleArray} from "../lib/utils.ts";

interface PlayerState {
    currentItem: PlexMediaItem | null;
    streamInfo: StreamInfo | null;
    isPlaying: boolean;
    position: number;
    duration: number;
    volume: number;
    isMuted: boolean;
    isFullscreen: boolean;
    selectedSubtitleId: number | null;
    selectedAudioId: number | null;
    quality: string;
    isDrawerOpen: boolean;
}

/** A play request that would interrupt an active queue, waiting for the user's choice. */
export interface PendingPlay {
    item: PlexMediaItem;
    /** Runs the original play action (navigate, or open the resume prompt). */
    proceed: () => void;
}

export type QueueConflictChoice = "keep" | "replace" | "cancel";

interface QueueContextType {
    queue: PlexMediaItem[];
    queueIndex: number;
    isQueueActive: boolean;
    addToQueue: (items: PlexMediaItem[]) => void;
    playNext: (items: PlexMediaItem[]) => void;
    removeFromQueue: (index: number) => void;
    clearQueue: () => void;
    playFromQueue: (index: number) => void;
    advanceQueue: () => PlexMediaItem | null;
    retreatQueue: () => PlexMediaItem | null;
    syncQueueIndex: (ratingKey: string) => void;
    isShuffled: boolean;
    toggleShuffle: () => void;
    /** Runs `proceed` immediately, or asks first if an active queue would be interrupted. */
    requestPlay: (item: PlexMediaItem, proceed: () => void) => void;
    pendingQueueConflict: PendingPlay | null;
    resolveQueueConflict: (choice: QueueConflictChoice) => void;
}

interface PlayerContextType extends PlayerState, QueueContextType {
    setCurrentItem: (item: PlexMediaItem | null) => void;
    setStreamInfo: (info: StreamInfo | null) => void;
    setIsPlaying: (playing: boolean) => void;
    setPosition: (pos: number) => void;
    setDuration: (dur: number) => void;
    setVolume: (vol: number) => void;
    setIsMuted: (muted: boolean) => void;
    setIsFullscreen: (fs: boolean) => void;
    setSelectedSubtitleId: (id: number | null) => void;
    setSelectedAudioId: (id: number | null) => void;
    setQuality: (q: string) => void;
    setIsDrawerOpen: (open: boolean) => void;
}

const PlayerContext = createContext<PlayerContextType | undefined>(undefined);

export function PlayerProvider({children}: { children: ReactNode }) {
    const [currentItem, setCurrentItem] = useState<PlexMediaItem | null>(null);
    const [streamInfo, setStreamInfo] = useState<StreamInfo | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [position, setPosition] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [selectedSubtitleId, setSelectedSubtitleId] = useState<number | null>(null);
    const [selectedAudioId, setSelectedAudioId] = useState<number | null>(null);
    const [quality, setQuality] = useState("original");
    const [isDrawerOpen, setIsDrawerOpen] = useState(false);

    // Queue state
    const [queue, setQueue] = useState<PlexMediaItem[]>([]);
    const [queueIndex, setQueueIndex] = useState(-1);
    const [isShuffled, setIsShuffled] = useState(false);
    const originalQueueRef = useRef<PlexMediaItem[]>([]);

    const isQueueActive = useMemo(() => queue.length > 0, [queue.length]);

    const addToQueue = useCallback((items: PlexMediaItem[]) => {
        setQueue(prev => [...prev, ...items]);
    }, []);

    const playNext = useCallback((items: PlexMediaItem[]) => {
        setQueue(prev => {
            const insertAt = queueIndex >= 0 ? queueIndex + 1 : 0;
            return [...prev.slice(0, insertAt), ...items, ...prev.slice(insertAt)];
        });
    }, [queueIndex]);

    const removeFromQueue = useCallback((index: number) => {
        setQueue(prev => prev.filter((_, i) => i !== index));
        setQueueIndex(prev => {
            if (index < prev) return prev - 1;
            if (index === prev && prev >= queue.length - 1) return prev - 1;
            return prev;
        });
    }, [queue.length]);

    const clearQueue = useCallback(() => {
        setQueue([]);
        setQueueIndex(-1);
        setIsShuffled(false);
        originalQueueRef.current = [];
    }, []);

    const playFromQueue = useCallback((index: number) => {
        setQueueIndex(index);
    }, []);

    const advanceQueue = useCallback((): PlexMediaItem | null => {
        const nextIdx = queueIndex + 1;
        if (nextIdx < queue.length) {
            setQueueIndex(nextIdx);
            return queue[nextIdx];
        }
        return null;
    }, [queue, queueIndex]);

    const retreatQueue = useCallback((): PlexMediaItem | null => {
        const prevIdx = queueIndex - 1;
        if (prevIdx >= 0) {
            setQueueIndex(prevIdx);
            return queue[prevIdx];
        }
        return null;
    }, [queue, queueIndex]);

    const syncQueueIndex = useCallback((ratingKey: string) => {
        if (queue.length === 0) return;
        const idx = queue.findIndex(item => item.ratingKey === ratingKey);
        if (idx >= 0) setQueueIndex(idx);
    }, [queue]);

    const toggleShuffle = useCallback(() => {
        if (isShuffled) {
            // Unshuffle: restore original order
            const currentItem = queue[queueIndex];
            setQueue(originalQueueRef.current);
            if (currentItem) {
                const newIdx = originalQueueRef.current.findIndex(i => i.ratingKey === currentItem.ratingKey);
                setQueueIndex(newIdx >= 0 ? newIdx : 0);
            }
            originalQueueRef.current = [];
            setIsShuffled(false);
        } else {
            // Shuffle: save original, shuffle items after current
            originalQueueRef.current = queue;
            const currentItem = queue[queueIndex];
            const before = queue.slice(0, queueIndex + 1);
            const after = shuffleArray(queue.slice(queueIndex + 1));
            const newQueue = [...before, ...after];
            // Also shuffle items before current for when they go back
            if (queueIndex > 0) {
                const shuffledBefore = shuffleArray(queue.slice(0, queueIndex));
                newQueue.splice(0, queueIndex, ...shuffledBefore);
            }
            setQueue(newQueue);
            if (currentItem) {
                const newIdx = newQueue.findIndex(i => i.ratingKey === currentItem.ratingKey);
                setQueueIndex(newIdx >= 0 ? newIdx : queueIndex);
            }
            setIsShuffled(true);
        }
    }, [isShuffled, queue, queueIndex]);

    const [pendingPlay, setPendingPlay] = useState<PendingPlay | null>(null);

    const requestPlay = useCallback((item: PlexMediaItem, proceed: () => void) => {
        const inQueue = queue.some(q => q.ratingKey === item.ratingKey);
        if (queue.length === 0 || inQueue) {
            proceed();
            return;
        }
        setPendingPlay({item, proceed});
    }, [queue]);

    const resolveQueueConflict = useCallback((choice: QueueConflictChoice) => {
        const pending = pendingPlay;
        setPendingPlay(null);
        if (!pending || choice === "cancel") return;

        if (choice === "replace") {
            clearQueue();
        } else {
            // Play it now; when it ends the queue resumes with the item after the one being left.
            const insertAt = queueIndex >= 0 ? queueIndex + 1 : 0;
            setQueue(prev => [...prev.slice(0, insertAt), pending.item, ...prev.slice(insertAt)]);
            setQueueIndex(insertAt);
            // Keep the unshuffle snapshot in step, so unshuffling doesn't drop the new item
            if (originalQueueRef.current.length > 0) {
                const orig = originalQueueRef.current;
                const currentKey = queue[queueIndex]?.ratingKey;
                const origIdx = orig.findIndex(i => i.ratingKey === currentKey);
                const origInsertAt = origIdx >= 0 ? origIdx + 1 : orig.length;
                originalQueueRef.current = [...orig.slice(0, origInsertAt), pending.item, ...orig.slice(origInsertAt)];
            }
        }
        pending.proceed();
    }, [pendingPlay, queue, queueIndex, clearQueue]);

    const contextValue = useMemo<PlayerContextType>(() => ({
        currentItem,
        streamInfo,
        isPlaying,
        position,
        duration,
        volume,
        isMuted,
        isFullscreen,
        selectedSubtitleId,
        selectedAudioId,
        quality,
        isDrawerOpen,
        setCurrentItem,
        setStreamInfo,
        setIsPlaying,
        setPosition,
        setDuration,
        setVolume,
        setIsMuted,
        setIsFullscreen,
        setSelectedSubtitleId,
        setSelectedAudioId,
        setQuality,
        setIsDrawerOpen,
        queue,
        queueIndex,
        isQueueActive,
        addToQueue,
        playNext,
        removeFromQueue,
        clearQueue,
        playFromQueue,
        advanceQueue,
        retreatQueue,
        syncQueueIndex,
        isShuffled,
        toggleShuffle,
        requestPlay,
        pendingQueueConflict: pendingPlay,
        resolveQueueConflict,
    }), [
        currentItem, streamInfo, isPlaying, position, duration, volume,
        isMuted, isFullscreen, selectedSubtitleId, selectedAudioId, quality, isDrawerOpen,
        queue, queueIndex, isQueueActive, isShuffled,
        addToQueue, playNext, removeFromQueue, clearQueue, playFromQueue,
        advanceQueue, retreatQueue, syncQueueIndex, toggleShuffle,
        requestPlay, pendingPlay, resolveQueueConflict,
    ]);

    return (
        <PlayerContext.Provider value={contextValue}>
            {children}
        </PlayerContext.Provider>
    );
}

export function usePlayer(): PlayerContextType {
    const context = useContext(PlayerContext);
    if (!context) {
        throw new Error("usePlayer must be used within a PlayerProvider");
    }
    return context;
}
