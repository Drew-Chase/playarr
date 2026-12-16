import {useCallback, useEffect, useRef} from "react";
import type {PointerEvent as ReactPointerEvent, RefObject} from "react";

interface Options {
    /** The scrolling element; the window when left out. */
    container?: RefObject<HTMLElement | null>;
    /** Space covered at the top or bottom (a fixed nav bar, a sticky toolbar). */
    insetTop?: number;
    insetBottom?: number;
    /** Height of each hot zone, in pixels. */
    zone?: number;
    /** Pixels per frame at the very edge. */
    maxSpeed?: number;
}

/**
 * Scrolls while a drag sits near the top or bottom edge, faster the closer it
 * gets. Call `start` from the drag handle's `onPointerDown`, next to
 * `dragControls.start`.
 *
 * framer-motion follows the pointer in page coordinates, so a scroll alone
 * would leave the dragged item behind. After each scroll step the last pointer
 * position is sent again as a `pointermove`, and for a scrolling container
 * `transformPagePoint` (give it to a `MotionConfig` around the list) adds the
 * container's scroll offset to every point.
 */
export function useEdgeAutoScroll({container, insetTop = 0, insetBottom = 0, zone = 96, maxSpeed = 22}: Options = {}) {
    const stopRef = useRef<(() => void) | null>(null);
    useEffect(() => () => stopRef.current?.(), []);

    const transformPagePoint = useCallback((p: { x: number; y: number }) => {
        const el = container?.current;
        return el ? {x: p.x + el.scrollLeft, y: p.y + el.scrollTop} : p;
    }, [container]);

    const start = useCallback((e: ReactPointerEvent | PointerEvent) => {
        stopRef.current?.();
        const {pointerId, pointerType} = e;
        const startY = e.clientY;
        let x = e.clientX;
        let y = e.clientY;
        // Only once the pointer has moved, so grabbing a row near an edge doesn't scroll by itself
        let armed = false;
        let last = performance.now();
        let frame = 0;
        // Set while replaying the pointer position, so the replay isn't read as a real move
        let replaying = false;

        const onMove = (ev: PointerEvent) => {
            if (replaying || ev.pointerId !== pointerId) return;
            x = ev.clientX;
            y = ev.clientY;
            if (Math.abs(y - startY) > 6) armed = true;
        };
        const tick = (now: number) => {
            const steps = Math.min(3, (now - last) / 16.67);
            last = now;
            const el = container?.current;
            const rect = el?.getBoundingClientRect();
            const top = (rect?.top ?? 0) + insetTop;
            const bottom = (rect?.bottom ?? window.innerHeight) - insetBottom;
            let speed = 0;
            if (armed && y < top + zone) speed = -Math.min(1, (top + zone - y) / zone);
            else if (armed && y > bottom - zone) speed = Math.min(1, (y - (bottom - zone)) / zone);
            if (speed !== 0) {
                // Ease in, so the edge of the zone creeps and the very edge races
                const delta = Math.sign(speed) * Math.max(1, Math.round(speed * speed * maxSpeed * steps));
                const before = el ? el.scrollTop : window.scrollY;
                if (el) el.scrollBy({top: delta, behavior: "instant"});
                else window.scrollBy({top: delta, behavior: "instant"});
                if ((el ? el.scrollTop : window.scrollY) !== before) {
                    replaying = true;
                    try {
                        window.dispatchEvent(new PointerEvent("pointermove", {
                            clientX: x, clientY: y, pointerId, pointerType, isPrimary: true, bubbles: true, view: window,
                        }));
                    } finally {
                        replaying = false;
                    }
                }
            }
            frame = requestAnimationFrame(tick);
        };
        const stop = () => {
            cancelAnimationFrame(frame);
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", stop, true);
            window.removeEventListener("pointercancel", stop, true);
            stopRef.current = null;
        };
        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", stop, true);
        window.addEventListener("pointercancel", stop, true);
        frame = requestAnimationFrame(tick);
        stopRef.current = stop;
    }, [container, insetTop, insetBottom, zone, maxSpeed]);

    return {start, transformPagePoint};
}
