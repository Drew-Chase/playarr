/**
 * The player's video lives in one box, the stage, which moves and resizes
 * instead of the video being mounted again:
 *
 * - full: the whole player
 * - credits: the small video on the end credits screen
 * - mini: the corner of whatever page is open
 */
export type Placement = "full" | "credits" | "mini";

/** Width of the small video on the credits screen: 16:9, and never more than 45% of the height. */
export const CREDITS_VIDEO_WIDTH = "min(clamp(360px, 30vw, 640px), 80vh)";
/** Space around the credits screen, and so where its video starts. */
export const CREDITS_PADDING = 32;

interface StageBox {
    top: string | number;
    left: string | number;
    width: string;
    height: string;
    borderRadius: number;
}

/** The stage's box for a placement, always as top, left, width and height so it can animate. */
export function stageBox(placement: Placement): StageBox {
    switch (placement) {
        case "credits":
            return {
                top: CREDITS_PADDING, left: CREDITS_PADDING,
                width: CREDITS_VIDEO_WIDTH, height: `calc(${CREDITS_VIDEO_WIDTH} * 9 / 16)`,
                borderRadius: 8,
            };
        case "mini":
            // Its size is in index.css: the pages leave room for it
            return {
                top: "calc(100% - var(--mini-player-height) - var(--mini-player-margin))",
                left: "calc(100% - var(--mini-player-width) - var(--mini-player-right))",
                width: "var(--mini-player-width)",
                height: "var(--mini-player-height)",
                borderRadius: 12,
            };
        default:
            return {top: 0, left: 0, width: "100%", height: "100%", borderRadius: 0};
    }
}
