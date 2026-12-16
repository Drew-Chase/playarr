import {Avatar, Spinner} from "@heroui/react";
import {AnimatePresence, motion} from "framer-motion";
import type {WatchPartyParticipant} from "../../lib/types.ts";

interface BufferingCardProps {
    /** Participants currently buffering (excluding the local user). */
    buffering: WatchPartyParticipant[];
    /** The room is waiting for everyone to load new media. */
    loading?: boolean;
}

/**
 * Small card above the participant avatars (bottom-right of the player)
 * telling the user who the room is waiting on. Never blocks the player.
 */
export default function BufferingCard({buffering, loading}: BufferingCardProps) {
    const visible = buffering.length > 0 || loading;
    const title = buffering.length === 0
        ? "Waiting for everyone to load…"
        : buffering.length === 1
            ? `${buffering[0].username} is buffering…`
            : `${buffering.length} people are buffering…`;

    return (
        <div className="pointer-events-none absolute bottom-24 right-4 z-30 flex justify-end">
            <AnimatePresence>
                {visible && (
                    <motion.div
                        layout
                        initial={{opacity: 0, y: 12, scale: 0.95}}
                        animate={{opacity: 1, y: 0, scale: 1}}
                        exit={{opacity: 0, y: 12, scale: 0.95}}
                        transition={{duration: 0.18}}
                        className="pointer-events-auto min-w-52 max-w-72 rounded-xl border border-white/10 bg-black/75 px-3 py-2 text-white shadow-lg backdrop-blur-md"
                        role="status"
                        aria-live="polite"
                    >
                        <motion.div layout="position" className="flex items-center gap-2">
                            <Spinner size="sm" color="warning"/>
                            <span className="text-sm">{title}</span>
                        </motion.div>
                        <AnimatePresence initial={false}>
                            {buffering.length > 1 && (
                                <motion.ul
                                    key="list"
                                    initial={{height: 0, opacity: 0}}
                                    animate={{height: "auto", opacity: 1}}
                                    exit={{height: 0, opacity: 0}}
                                    className="mt-2 space-y-1.5 overflow-hidden border-t border-white/10 pt-2"
                                >
                                    {buffering.map(p => (
                                        <li key={p.user_id} className="flex items-center gap-2">
                                            <Avatar src={p.thumb || undefined} name={p.username} size="sm" className="h-6 w-6"/>
                                            <span className="truncate text-xs text-white/80">{p.username}</span>
                                        </li>
                                    ))}
                                </motion.ul>
                            )}
                        </AnimatePresence>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
