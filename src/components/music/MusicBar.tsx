import {useEffect, useState} from "react";
import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence} from "framer-motion";
import {createPortal} from "react-dom";
import {useLocation} from "react-router-dom";
import {toast} from "sonner";
import {music, useMusic} from "../../lib/music.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import Cover from "./Cover.tsx";
import {MusicButtons, MusicSeek, MusicVolume, PlayPause, TrackText} from "./MusicControls.tsx";
import NowPlaying from "./NowPlaying.tsx";

/** Ties the player to who is signed in, and gives way to videos. */
export function MusicSession() {
    const {user} = useAuth();
    const watching = useLocation().pathname.startsWith("/player/");
    const id = user ? String(user.id) : "";
    const guest = !!user?.isGuest;
    useEffect(() => {
        if (id) music.start(id, guest);
    }, [id, guest]);
    useEffect(() => {
        if (watching) music.pause();
    }, [watching]);
    useEffect(() => {
        music.onError = message => toast.error(message);
        return music.pause;
    }, []);
    return null;
}

/** What's playing, at the bottom of every page while there is a queue. */
export default function MusicBar() {
    const track = useMusic(s => s.queue[s.index]?.track);
    const playing = useMusic(s => s.playing);
    const loading = useMusic(s => s.loading);
    const [full, setFull] = useState<"player" | "queue" | null>(null);
    const {pathname} = useLocation();
    useEffect(() => setFull(null), [pathname]);
    const shown = !!track;

    // Pages, toasts and floating bars leave room for it (index.css)
    useEffect(() => {
        if (!shown) return;
        document.documentElement.dataset.music = "";
        return () => {
            delete document.documentElement.dataset.music;
        };
    }, [shown]);
    useEffect(() => {
        if (!shown) setFull(null);
    }, [shown]);

    if (!track) return null;
    return (
        <>
            <section aria-label="Music player"
                     className="fixed inset-x-0 bottom-0 z-30 h-[var(--music-bar)] glass border-t border-white/5 px-3 md:px-6 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-4">
                <div className="absolute inset-x-0 top-0 md:hidden"><MusicSeek thin/></div>
                <div className="flex items-center gap-3 min-w-0">
                    <button type="button" onClick={() => setFull("player")} aria-label="Open now playing"
                            className="relative group/cover w-11 md:w-14 shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-primary">
                        <Cover item={track} size={120}/>
                        <span className="absolute inset-0 flex items-center justify-center rounded-md bg-black/50 text-white opacity-0 group-hover/cover:opacity-100 transition-opacity">
                            <Icon icon="mdi:chevron-up" width="24"/>
                        </span>
                    </button>
                    <TrackText track={track}/>
                </div>
                <div className="hidden md:flex flex-col items-center gap-1 min-w-0">
                    <MusicButtons/>
                    <MusicSeek/>
                </div>
                <div className="flex items-center justify-end gap-1">
                    <div className="md:hidden flex items-center gap-1">
                        <PlayPause playing={playing} loading={loading}/>
                        <Button isIconOnly size="sm" radius="full" variant="light" aria-label="Next track" onPress={music.next}><Icon icon="mdi:skip-next" width="24"/></Button>
                    </div>
                    <MusicVolume className="hidden lg:flex"/>
                    <Tooltip content="Queue" delay={600} closeDelay={0}>
                        <Button isIconOnly size="sm" radius="full" variant="light" aria-label="Open the queue" onPress={() => setFull("queue")}>
                            <Icon icon="mdi:playlist-music" width="22"/>
                        </Button>
                    </Tooltip>
                    <Tooltip content="Stop and close" delay={600} closeDelay={0}>
                        <Button isIconOnly size="sm" radius="full" variant="light" aria-label="Stop the music" className="hidden md:inline-flex text-default-500" onPress={music.clear}>
                            <Icon icon="mdi:close" width="20"/>
                        </Button>
                    </Tooltip>
                </div>
            </section>
            {createPortal(
                <AnimatePresence>
                    {full && <NowPlaying queue={full === "queue"} onQueue={q => setFull(q ? "queue" : "player")} onClose={() => setFull(null)}/>}
                </AnimatePresence>, document.body)}
        </>
    );
}
