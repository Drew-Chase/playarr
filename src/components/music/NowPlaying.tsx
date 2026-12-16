import {type ReactNode, useEffect, useRef} from "react";
import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {motion, MotionConfig, PresenceContext, Reorder, useDragControls, useReducedMotion} from "framer-motion";
import {useEdgeAutoScroll} from "../../hooks/useEdgeAutoScroll.ts";
import {coverUrl, music, type QueueEntry, trackArtist, useMusic} from "../../lib/music.ts";
import {formatDuration, formatTimestamp} from "../../lib/utils.ts";
import Cover from "./Cover.tsx";
import {MusicButtons, MusicSeek, MusicVolume, TrackText} from "./MusicControls.tsx";

function QueueRow({entry, current, playing, grip, onPlay}: { entry: QueueEntry; current: boolean; playing: boolean; grip: (start: (e: React.PointerEvent) => void) => ReactNode; onPlay: () => void }) {
    const controls = useDragControls();
    const {track} = entry;
    return (
        <Reorder.Item value={entry} dragListener={false} dragControls={controls} whileDrag={{scale: 1.01, zIndex: 20}}
                      style={{contentVisibility: "auto", containIntrinsicSize: "auto 56px"}}
                      className={`group relative list-none flex items-center gap-3 h-14 px-2 rounded-lg ${current ? "bg-primary/10" : "hover:bg-white/5"}`}>
            {grip(e => controls.start(e))}
            <button type="button" onClick={onPlay} aria-label={current && playing ? `Pause ${track.title}` : `Play ${track.title}`} aria-current={current || undefined}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left rounded focus-visible:outline-2 focus-visible:outline-primary">
                <span className="relative w-10 shrink-0">
                    <Cover item={track} size={80}/>
                    <span className={`absolute inset-0 flex items-center justify-center rounded-md bg-black/50 ${current ? "" : "opacity-0 group-hover:opacity-100"}`}>
                        <Icon icon={current && playing ? "mdi:volume-high" : "mdi:play"} width="20" className={current ? "text-primary" : "text-white"}/>
                    </span>
                </span>
                <span className="min-w-0">
                    <span className={`block truncate text-sm font-medium ${current ? "text-primary" : ""}`}>{track.title}</span>
                    <span className="block truncate text-xs text-default-500">{trackArtist(track)}</span>
                </span>
            </button>
            <span className="text-xs text-default-500 tabular-nums">{formatTimestamp(track.duration || 0)}</span>
            <Button isIconOnly size="sm" radius="full" variant="light" aria-label={`Remove ${track.title} from the queue`} className="text-default-500"
                    onPress={() => music.remove(entry.id)}>
                <Icon icon="mdi:close" width="16"/>
            </Button>
        </Reorder.Item>
    );
}

/** Rows drawn at once: a shuffled artist or library can queue thousands. */
const ROWS = 100;

function Queue() {
    const queue = useMusic(s => s.queue);
    const index = useMusic(s => s.index);
    const playing = useMusic(s => s.playing);
    const list = useRef<HTMLDivElement>(null);
    const autoScroll = useEdgeAutoScroll({container: list, zone: 56});
    const first = Math.max(0, index - 10);
    const rows = queue.slice(first, first + ROWS);
    const left = queue.slice(index).reduce((sum, e) => sum + (e.track.duration || 0), 0);

    // Open at the current track, also when it's far down
    useEffect(() => {
        const el = list.current?.querySelector<HTMLElement>("[aria-current]")?.closest("li");
        if (el && list.current) list.current.scrollTop = el.offsetTop - 64;
    }, []);

    return (
        <section aria-label="Queue" className="flex flex-col min-h-0 h-full">
            <div className="flex items-center gap-3 px-2 pb-3">
                <div>
                    <h2 className="text-lg font-semibold">Queue</h2>
                    <p className="text-xs text-default-500">{(index + 1).toLocaleString()} of {queue.length.toLocaleString()} · {formatDuration(left)} left</p>
                </div>
                <Button size="sm" radius="full" variant="flat" className="ml-auto" onPress={music.clear}>Clear</Button>
            </div>
            <MotionConfig transformPagePoint={autoScroll.transformPagePoint}>
                <div ref={list} className="relative flex-1 min-h-0 overflow-y-auto">
                    <Reorder.Group axis="y" values={rows} onReorder={(next: QueueEntry[]) => music.reorder([...queue.slice(0, first), ...next, ...queue.slice(first + ROWS)])} className="flex flex-col m-0 p-0">
                        {rows.map((entry, row) => {
                            const i = first + row;
                            return <QueueRow key={entry.id} entry={entry} current={i === index} playing={playing}
                                      onPlay={() => i === index ? music.toggle() : music.jump(i)}
                                      grip={start => (
                                          <button type="button" aria-label={`Move ${entry.track.title}; arrow keys move it up or down`}
                                                  className="w-5 h-full shrink-0 flex items-center justify-center text-default-400 hover:text-foreground cursor-grab active:cursor-grabbing touch-none rounded focus-visible:outline-2 focus-visible:outline-primary"
                                                  onPointerDown={e => {
                                                      start(e);
                                                      autoScroll.start(e);
                                                  }}
                                                  onKeyDown={e => {
                                                      const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
                                                      if (to < 0 || to >= queue.length) return;
                                                      e.preventDefault();
                                                      const next = queue.filter(q => q !== entry);
                                                      next.splice(to, 0, entry);
                                                      music.reorder(next);
                                                  }}>
                                              <Icon icon="mdi:drag-vertical" width="18"/>
                                          </button>
                                      )}/>;
                        })}
                    </Reorder.Group>
                    {queue.length > first + ROWS && <p className="py-4 text-center text-xs text-default-500">and {(queue.length - first - ROWS).toLocaleString()} more</p>}
                </div>
            </MotionConfig>
        </section>
    );
}

/** The full view: the cover, every control and the queue. On phones, `queue` picks which of the two shows. */
export default function NowPlaying({queue, onQueue, onClose}: { queue: boolean; onQueue: (shown: boolean) => void; onClose: () => void }) {
    const track = useMusic(s => s.queue[s.index]?.track);
    const still = useReducedMotion();
    const dialog = useRef<HTMLDivElement>(null);

    // On the window: removing a row leaves the focus on nothing
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        dialog.current?.focus();
        const overflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = overflow;
            before?.focus();
        };
    }, []);

    if (!track) return null;
    return (
        <motion.div ref={dialog} role="dialog" aria-modal aria-label="Now playing" tabIndex={-1}
                    initial={still ? {opacity: 0} : {y: "100%"}} animate={still ? {opacity: 1} : {y: 0}} exit={still ? {opacity: 0} : {y: "100%"}}
                    transition={{duration: 0.28, ease: [0.32, 0.72, 0, 1]}}
                    onKeyDown={e => {
                        // Keep Tab inside while the page is covered
                        if (e.key !== "Tab") return;
                        const all = [...e.currentTarget.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled])")].filter(el => el.offsetParent);
                        const end = e.shiftKey ? all[0] : all[all.length - 1];
                        if (document.activeElement !== end && !(e.shiftKey && document.activeElement === e.currentTarget)) return;
                        e.preventDefault();
                        (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
                    }}
                    className="fixed inset-0 z-[60] bg-background outline-none overflow-hidden">
            <div className="absolute inset-0 bg-cover bg-center blur-3xl scale-125 opacity-30" style={{backgroundImage: `url("${coverUrl(track, 160)}")`}} aria-hidden/>
            <div className="relative h-full flex flex-col p-4 md:px-12 md:py-8">
                <div className="flex items-center justify-between gap-3">
                    <Button isIconOnly radius="full" variant="light" aria-label="Close now playing" onPress={onClose}>
                        <Icon icon="mdi:chevron-down" width="28"/>
                    </Button>
                    <p className="text-sm text-default-500 truncate">{track.parentTitle}</p>
                    <Button isIconOnly radius="full" variant="light" aria-label="Queue" aria-pressed={queue} className={`lg:invisible ${queue ? "text-primary" : ""}`}
                            onPress={() => onQueue(!queue)}>
                        <Icon icon="mdi:playlist-music" width="24"/>
                    </Button>
                </div>
                <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] xl:grid-cols-[minmax(0,1fr)_30rem] gap-12 pt-4">
                    <div className={`${queue ? "hidden lg:flex" : "flex"} flex-col items-center justify-center gap-6 min-h-0`}>
                        <div className="w-full max-w-[min(32rem,48vh)] shadow-2xl rounded-xl"><Cover item={track} size={800}/></div>
                        <div className="w-full max-w-xl flex flex-col gap-5">
                            <TrackText track={track} large onNavigate={onClose}/>
                            <MusicSeek/>
                            <MusicButtons large/>
                            <MusicVolume className="justify-center hidden md:flex"/>
                        </div>
                    </div>
                    <div className={`${queue ? "block" : "hidden lg:block"} min-h-0`}>
                        {/* Otherwise closing the view waits forever for rows that were removed */}
                        <PresenceContext.Provider value={null}><Queue/></PresenceContext.Provider>
                    </div>
                </div>
            </div>
        </motion.div>
    );
}
