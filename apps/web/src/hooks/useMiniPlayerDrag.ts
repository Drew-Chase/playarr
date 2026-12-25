import {animate, type AnimationPlaybackControls, type MotionStyle, useMotionValue, useReducedMotion} from "framer-motion";
import {type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type RefObject, useCallback, useEffect, useRef} from "react";

/** Space kept to the edges of the window, and to the navigation bar at the top (px). */
const EDGE = 8;
const TOP = 72;
/** The pointer has to move this far before it is a drag and not a click (px). */
const DRAG_START = 5;
/** A throw is as fast as the pointer was over its last moments (ms). */
const VELOCITY_WINDOW = 80;
/** How long the way between the corner and the full player takes, like the stage's CSS (s). */
const MOVE = 0.5;

interface Drag {
    pointerId: number;
    /** Where the pointer and the player were when it went down. */
    pointer: { x: number; y: number };
    from: { x: number; y: number };
    moved: boolean;
    trail: { x: number; y: number; at: number }[];
}

/** Where it was dragged to, from its corner. Kept from one title to the next. */
const place = {x: 0, y: 0};

const clamp = (v: number, min: number, max: number) => Math.max(Math.min(min, max), Math.min(Math.max(min, max), v));

/** How far the stage may move from its own place in the layer. */
function limits(stage: HTMLElement) {
    const layer = stage.offsetParent as HTMLElement | null;
    const width = layer?.clientWidth ?? window.innerWidth;
    const height = layer?.clientHeight ?? window.innerHeight;
    return {
        minX: EDGE - stage.offsetLeft,
        maxX: width - EDGE - stage.offsetWidth - stage.offsetLeft,
        minY: TOP - stage.offsetTop,
        maxY: height - EDGE - stage.offsetHeight - stage.offsetTop,
    };
}

/**
 * Lets the mini player be dragged around the window and thrown: it glides on
 * in the direction it was let go, slows down, and bounces softly off the edges.
 * It moves by motion values, so nothing renders while it does.
 */
export function useMiniPlayerDrag(stageRef: RefObject<HTMLDivElement | null>, isMini: boolean) {
    const x = useMotionValue(0);
    const y = useMotionValue(0);
    const reduceMotion = useReducedMotion();
    const drag = useRef<Drag | null>(null);
    const moving = useRef<AnimationPlaybackControls[]>([]);
    /** The click that ends a drag, or that catches it mid-flight, is not a click on what lies under it. */
    const swallowClick = useRef(false);

    const stop = useCallback(() => {
        const wasMoving = moving.current.some(a => a.state === "running");
        moving.current.forEach(a => a.stop());
        moving.current = [];
        return wasMoving;
    }, []);

    const remember = useCallback(() => {
        place.x = x.get();
        place.y = y.get();
    }, [x, y]);

    // To where it was left when it becomes the mini player, and back to fill the window
    useEffect(() => {
        stop();
        drag.current = null;
        const to = isMini ? place : {x: 0, y: 0};
        if (reduceMotion) {
            x.set(to.x);
            y.set(to.y);
            return;
        }
        const options = {duration: MOVE, ease: "easeInOut"} as const;
        moving.current = [animate(x, to.x, options), animate(y, to.y, options)];
    }, [isMini, reduceMotion, stop, x, y]);

    // A smaller window must not leave it outside
    useEffect(() => {
        if (!isMini) return;
        const onResize = () => {
            const stage = stageRef.current;
            if (!stage || drag.current) return;
            stop();
            const {minX, maxX, minY, maxY} = limits(stage);
            x.set(clamp(x.get(), minX, maxX));
            y.set(clamp(y.get(), minY, maxY));
            remember();
        };
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, [isMini, stageRef, stop, remember, x, y]);

    const onPointerDown = (e: ReactPointerEvent) => {
        if (e.button !== 0 || !e.isPrimary) return;
        swallowClick.current = stop();
        remember();
        drag.current = {
            pointerId: e.pointerId,
            pointer: {x: e.clientX, y: e.clientY},
            from: {x: x.get(), y: y.get()},
            moved: false,
            trail: [{x: e.clientX, y: e.clientY, at: e.timeStamp}],
        };
    };

    const onPointerMove = (e: ReactPointerEvent) => {
        const d = drag.current;
        const stage = stageRef.current;
        if (!d || !stage || e.pointerId !== d.pointerId) return;
        const dx = e.clientX - d.pointer.x;
        const dy = e.clientY - d.pointer.y;
        if (!d.moved) {
            if (Math.hypot(dx, dy) < DRAG_START) return;
            d.moved = true;
            swallowClick.current = true;
            // From here on the moves come here, also when the pointer is ahead of it
            stage.setPointerCapture(e.pointerId);
            stage.style.cursor = "grabbing";
        }
        const {minX, maxX, minY, maxY} = limits(stage);
        x.set(clamp(d.from.x + dx, minX, maxX));
        y.set(clamp(d.from.y + dy, minY, maxY));
        d.trail.push({x: e.clientX, y: e.clientY, at: e.timeStamp});
        while (d.trail.length > 2 && e.timeStamp - d.trail[0].at > VELOCITY_WINDOW) d.trail.shift();
    };

    const endDrag = (e: ReactPointerEvent) => {
        const d = drag.current;
        const stage = stageRef.current;
        if (!d || !stage || e.pointerId !== d.pointerId) return;
        drag.current = null;
        stage.style.cursor = "";
        if (!d.moved) return;
        remember();
        const first = d.trail[0];
        const last = d.trail[d.trail.length - 1];
        // Held still before letting go: put down, not thrown
        const seconds = (last.at - first.at) / 1000;
        if (reduceMotion || e.type === "pointercancel" || seconds <= 0 || e.timeStamp - last.at > VELOCITY_WINDOW) return;
        const {minX, maxX, minY, maxY} = limits(stage);
        const glide = {type: "inertia", power: 0.35, timeConstant: 260, bounceStiffness: 260, bounceDamping: 26, restDelta: 0.5, onUpdate: remember} as const;
        moving.current = [
            animate(x, 0, {...glide, velocity: (last.x - first.x) / seconds, min: minX, max: maxX}),
            animate(y, 0, {...glide, velocity: (last.y - first.y) / seconds, min: minY, max: maxY}),
        ];
    };

    const onClickCapture = (e: ReactMouseEvent) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        // Keyboard presses arrive as clicks too, with no pointer behind them
        if (e.detail === 0) return;
        e.preventDefault();
        e.stopPropagation();
    };

    const style: MotionStyle = {x, y};
    return {
        style,
        handlers: isMini ? {onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onClickCapture} : {},
    };
}
