import {type RefObject, useEffect, useLayoutEffect, useState} from "react";

/**
 * True once `ref` has come within `margin` px of the viewport; it stays true after that.
 *
 * Elements already on screen are found before the first paint, so they never flash
 * their placeholder. The rest are watched with an IntersectionObserver.
 */
export function useNearViewport(ref: RefObject<Element | null>, margin = 600): boolean {
    const [near, setNear] = useState(false);

    useLayoutEffect(() => {
        const rect = ref.current?.getBoundingClientRect();
        if (rect && rect.top < window.innerHeight && rect.bottom > 0) setNear(true);
    }, [ref]);

    useEffect(() => {
        const el = ref.current;
        if (near || !el) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some(e => e.isIntersecting)) setNear(true);
            },
            {rootMargin: `${margin}px 0px`},
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref, near, margin]);

    return near;
}
