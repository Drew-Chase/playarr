import {motion} from "framer-motion";
import {type ReactNode, useRef} from "react";
import {useMiniPlayerDrag} from "../../hooks/useMiniPlayerDrag.ts";
import {type Placement, stageBox} from "../../lib/playerStage.ts";

/**
 * The layer the player lies in, over the page. Full size it covers the page
 * (its dialogs and menus open above it); as a mini player only the video's
 * box takes the mouse and the rest of the layer is not there.
 */
export function playerLayer(isMini: boolean): string {
    return `fixed inset-0 z-[45] overflow-clip transition-colors duration-500 motion-reduce:transition-none ${
        isMini ? "pointer-events-none bg-transparent" : "bg-black"
    }`;
}

/**
 * The stage: one black box that holds the video wherever it is shown, so the
 * video is never mounted again and any picture shape sits centred in it. As a
 * mini player it can be dragged and thrown around the window.
 */
export function PlayerStage({placement, children}: { placement: Placement; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const {style, handlers} = useMiniPlayerDrag(ref, placement === "mini");
    return (
        <motion.div
            ref={ref}
            className={`group/stage pointer-events-auto absolute overflow-hidden bg-black [container-type:size] transition-[top,left,width,height,border-radius] duration-500 ease-in-out motion-reduce:transition-none ${
                placement === "credits" ? "z-[35] shadow-2xl ring-1 ring-white/15"
                    : placement === "mini" ? "z-[25] cursor-pointer touch-none select-none shadow-2xl ring-1 ring-white/15"
                    : ""
            }`}
            style={{...stageBox(placement), ...style}}
            {...handlers}
        >
            {children}
        </motion.div>
    );
}

/** The player's layer and stage for what isn't a title yet: loading, trailers, an error. */
export default function PlayerFrame({isMini, children}: { isMini: boolean; children: ReactNode }) {
    return (
        <div className={playerLayer(isMini)}>
            <PlayerStage placement={isMini ? "mini" : "full"}>{children}</PlayerStage>
        </div>
    );
}
