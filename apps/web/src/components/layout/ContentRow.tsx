import {Children, isValidElement, ReactNode, useEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence, motion, type TargetAndTransition} from "framer-motion";
import {useNearViewport} from "../../hooks/useNearViewport.ts";

/** gap-4 between cards: the leaving card takes its gap with it. */
// The fade and shrink run as long as the collapse (done by 40%, then held): if
// they ended first, the browser shows the card at full opacity for a frame
// before framer writes the final value.
const CARD_EXIT: TargetAndTransition = {
    opacity: [1, 0, 0],
    scale: [1, 0.85, 0.85],
    width: 0,
    marginRight: -16,
    // The card inside keeps its width; clip it to the collapsing gap.
    overflow: "hidden",
    transition: {
        opacity: {duration: 0.42, times: [0, 0.4, 1]},
        scale: {duration: 0.42, times: [0, 0.4, 1], ease: "easeIn"},
        width: {duration: 0.3, delay: 0.12, ease: [0.4, 0, 0.2, 1]},
        marginRight: {duration: 0.3, delay: 0.12, ease: [0.4, 0, 0.2, 1]},
    },
};

interface ContentRowProps {
    title: string;
    children: ReactNode;
    onSeeAll?: () => void;
    headerAction?: ReactNode;
    /** Card width in px, used to work out how many cards fill the row. */
    itemWidth?: number;
}

/**
 * A titled, horizontally scrolling row of cards.
 *
 * Cards are costly to mount, so only the ones near the screen are: a row far down
 * the page mounts just its first card (which gives the row its height), and a row
 * near the screen mounts what fits plus a bit, then more as it scrolls sideways.
 */
export default function ContentRow({title, children, onSeeAll, headerAction, itemWidth = 250}: ContentRowProps) {
    const sectionRef = useRef<HTMLElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const sentinelRef = useRef<HTMLDivElement>(null);
    const near = useNearViewport(sectionRef);
    const items = Children.toArray(children);

    // One and a half screens of cards; scrolling sideways adds the same again
    const batch = Math.ceil(window.innerWidth * 1.5 / itemWidth);
    const [extra, setExtra] = useState(0);
    const shown = near ? Math.min(items.length, batch + extra) : 1;

    useEffect(() => {
        const sentinel = sentinelRef.current;
        if (!sentinel) return;
        // Re-created after every batch, so it fires again if the end is still close
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some(e => e.isIntersecting)) setExtra(n => n + batch);
            },
            {root: scrollRef.current, rootMargin: "0px 40% 0px 0px"},
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [near, shown, items.length, batch]);

    const scroll = (direction: "left" | "right") => {
        if (!scrollRef.current) return;
        // The browser stops at the last mounted card, so mount the next ones first
        if (direction === "right" && shown < items.length) flushSync(() => setExtra(n => n + batch));
        const amount = scrollRef.current.clientWidth * 0.8;
        scrollRef.current.scrollBy({
            left: direction === "left" ? -amount : amount,
            behavior: "smooth",
        });
    };

    return (
        <section ref={sectionRef} className="mb-8 group/row px-6 md:px-12 lg:px-16">
            <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                    <h2 className="text-xl font-semibold">{title}</h2>
                    {onSeeAll && (
                        <button
                            onClick={onSeeAll}
                            className="text-sm text-primary hover:text-primary/80 flex items-center gap-1 transition-colors"
                        >
                            MORE <Icon icon="mdi:chevron-right" width="16"/>
                        </button>
                    )}
                </div>
                {headerAction && (
                    <div className="flex items-center">
                        {headerAction}
                    </div>
                )}
            </div>
            <div className="relative">
                {/* Left scroll button */}
                <button
                    onClick={() => scroll("left")}
                    className="absolute -left-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/row:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-left" width="28" className="text-white"/>
                </button>

                <div
                    ref={scrollRef}
                    className="flex gap-4 overflow-x-auto scrollbar-hide pb-2 scroll-snap-x py-8 pl-4 overflow-y-hidden"
                    style={{scrollbarWidth: "none"}}
                >
                    {/* A card that leaves (say, taken off Continue Watching) fades, then
                        closes its gap so the ones after it slide over. */}
                    <AnimatePresence initial={false}>
                        {items.slice(0, shown).map((child, i) => (
                            <motion.div
                                key={isValidElement(child) ? child.key : i}
                                className="shrink-0 animate-card-in"
                                exit={CARD_EXIT}
                            >
                                {child}
                            </motion.div>
                        ))}
                    </AnimatePresence>
                    {near && shown < items.length && <div ref={sentinelRef} className="shrink-0 w-px" aria-hidden/>}
                </div>

                {/* Right scroll button */}
                <button
                    onClick={() => scroll("right")}
                    className="absolute -right-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/row:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-right" width="28" className="text-white"/>
                </button>
            </div>
        </section>
    );
}
