import {useCallback, useEffect, useRef, useState} from "react";
import {AnimatePresence, motion} from "framer-motion";
import {Modal, ModalContent} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {tmdbImage} from "../../lib/utils.ts";
import type {TmdbImage} from "../../lib/types.ts";

const ROW_HEIGHT = 220;

interface PhotoGalleryProps {
    images: TmdbImage[];
    name: string;
}

/** Scrolling strip of photos; a click opens a full-screen lightbox. */
export default function PhotoGallery({images, name}: PhotoGalleryProps) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const [openIndex, setOpenIndex] = useState<number | null>(null);
    const [direction, setDirection] = useState(0);

    const step = useCallback((delta: number) => {
        setDirection(delta);
        setOpenIndex(i => i === null ? i : (i + delta + images.length) % images.length);
    }, [images.length]);

    useEffect(() => {
        if (openIndex === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "ArrowRight") step(1);
            if (e.key === "ArrowLeft") step(-1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [openIndex, step]);

    if (images.length === 0) return null;

    const scroll = (dir: "left" | "right") => {
        if (!scrollRef.current) return;
        const amount = scrollRef.current.clientWidth * 0.8;
        scrollRef.current.scrollBy({left: dir === "left" ? -amount : amount, behavior: "smooth"});
    };

    const current = openIndex !== null ? images[openIndex] : null;

    return (
        <section className="mt-12">
            <div className="flex items-baseline gap-3 mb-4">
                <h2 className="text-xl font-semibold">Photos</h2>
                <span className="text-sm text-default-400">{images.length}</span>
            </div>

            <div className="relative group/gallery">
                <button
                    onClick={() => scroll("left")}
                    aria-label="Scroll photos left"
                    className="absolute -left-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/gallery:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-left" width="28" className="text-white"/>
                </button>

                <div ref={scrollRef} className="flex gap-3 overflow-x-auto py-2 -my-2" style={{scrollbarWidth: "none"}}>
                    {images.map((img, i) => (
                        <motion.button
                            key={img.file_path}
                            type="button"
                            initial={{opacity: 0, x: 24}}
                            whileInView={{opacity: 1, x: 0}}
                            viewport={{once: true, margin: "0px 200px 0px 0px"}}
                            transition={{duration: 0.4, ease: [0.22, 1, 0.36, 1], delay: Math.min(i, 8) * 0.04}}
                            onClick={() => {
                                setDirection(0);
                                setOpenIndex(i);
                            }}
                            aria-label={`Open photo ${i + 1} of ${images.length}`}
                            className="group relative shrink-0 rounded-xl overflow-hidden bg-content2 shadow-card ring-1 ring-white/5 outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            style={{height: ROW_HEIGHT, width: Math.round(ROW_HEIGHT * (img.aspect_ratio || 0.667))}}
                        >
                            <img
                                src={tmdbImage(img.file_path, img.aspect_ratio > 1 ? "w780" : "w342")}
                                alt={`${name}, photo ${i + 1}`}
                                loading="lazy"
                                className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                            />
                            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                                <Icon icon="mdi:arrow-expand" width="28" className="text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow-lg"/>
                            </div>
                        </motion.button>
                    ))}
                </div>

                <button
                    onClick={() => scroll("right")}
                    aria-label="Scroll photos right"
                    className="absolute -right-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/gallery:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-right" width="28" className="text-white"/>
                </button>
            </div>

            <Modal
                isOpen={openIndex !== null}
                onClose={() => setOpenIndex(null)}
                size="full"
                hideCloseButton
                classNames={{
                    base: "bg-transparent shadow-none",
                    backdrop: "bg-black/90 backdrop-blur-sm",
                }}
            >
                <ModalContent>
                    {(onClose) => (
                        <div className="relative w-full h-full flex items-center justify-center p-4 md:p-16" onClick={onClose}>
                            <AnimatePresence mode="popLayout" initial={false} custom={direction}>
                                {current && (
                                    <motion.img
                                        key={current.file_path}
                                        src={tmdbImage(current.file_path, "original")}
                                        alt={`${name}, photo ${(openIndex ?? 0) + 1}`}
                                        custom={direction}
                                        initial={{opacity: 0, x: direction * 80, scale: direction === 0 ? 0.94 : 1}}
                                        animate={{opacity: 1, x: 0, scale: 1}}
                                        exit={{opacity: 0, x: direction * -80}}
                                        transition={{duration: 0.35, ease: [0.22, 1, 0.36, 1]}}
                                        onClick={(e) => e.stopPropagation()}
                                        className="max-h-full max-w-full object-contain rounded-xl shadow-2xl"
                                    />
                                )}
                            </AnimatePresence>

                            {images.length > 1 && (
                                <>
                                    <button
                                        onClick={(e) => { e.stopPropagation(); step(-1); }}
                                        aria-label="Previous photo"
                                        className="absolute left-4 md:left-8 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center justify-center transition-colors"
                                    >
                                        <Icon icon="mdi:chevron-left" width="32" className="text-white"/>
                                    </button>
                                    <button
                                        onClick={(e) => { e.stopPropagation(); step(1); }}
                                        aria-label="Next photo"
                                        className="absolute right-4 md:right-8 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center justify-center transition-colors"
                                    >
                                        <Icon icon="mdi:chevron-right" width="32" className="text-white"/>
                                    </button>
                                </>
                            )}

                            <div className="absolute top-4 inset-x-4 md:top-6 md:inset-x-8 flex items-center justify-between pointer-events-none">
                                <span className="rounded-full bg-white/10 backdrop-blur-md px-3 py-1 text-sm text-white tabular-nums">
                                    {(openIndex ?? 0) + 1} / {images.length}
                                </span>
                                <button
                                    onClick={onClose}
                                    aria-label="Close photos"
                                    className="pointer-events-auto w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center justify-center transition-colors"
                                >
                                    <Icon icon="mdi:close" width="22" className="text-white"/>
                                </button>
                            </div>
                        </div>
                    )}
                </ModalContent>
            </Modal>
        </section>
    );
}
