import {type ReactNode, useRef} from "react";
import {useNearViewport} from "../../hooks/useNearViewport.ts";

/** Shows `fallback` until it comes near the screen, then mounts `children` (and starts their queries). */
export default function WhenNear({fallback, children}: { fallback: ReactNode; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const near = useNearViewport(ref);
    // No wrapper once shown: the Home editor detects rows that render nothing with :empty
    return near ? <>{children}</> : <div ref={ref}>{fallback}</div>;
}
