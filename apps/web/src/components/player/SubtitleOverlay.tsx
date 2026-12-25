import {memo, useEffect, useState} from "react";
import type {RefObject} from "react";
import {cueLines, subtitleCss, useSubtitleStyle} from "../../lib/subtitles.ts";
import type {SubtitleCue, SubtitleStyle} from "../../lib/subtitles.ts";

/** The lines of one cue, styled. Also used for the preview in Settings. */
export function SubtitleText({text, style, unit}: { text: string; style: SubtitleStyle; unit: string }) {
    const {lines} = cueLines(text);
    return (
        <div className="text-center" style={subtitleCss({...style, background: 0}, unit)}>
            {lines.map((line, i) => (
                <div key={i}>
                    <span dir="auto" className="box-decoration-clone px-[.35em]" style={{...subtitleCss(style, unit), fontSize: undefined, textShadow: style.background ? "none" : undefined}}>
                        {line.map((run, j) => (
                            <span key={j} style={{
                                fontStyle: run.italic ? "italic" : undefined,
                                fontWeight: run.bold ? 800 : undefined,
                                textDecoration: run.underline ? "underline" : undefined,
                            }}>{run.text}</span>
                        ))}
                    </span>
                </div>
            ))}
        </div>
    );
}

interface SubtitleOverlayProps {
    videoRef: RefObject<HTMLVideoElement | null>;
    /** Every cue loaded so far, filled as the stream plays. */
    cuesRef: RefObject<Map<string, SubtitleCue>>;
    /** Seconds to show them later. */
    offset: number;
    /** Keep clear of the player's controls. */
    controlsVisible: boolean;
}

/**
 * Draws text subtitles over the video. It looks at the clock on its own, so
 * the rest of the player doesn't render for every line.
 */
export default memo(function SubtitleOverlay({videoRef, cuesRef, offset, controlsVisible}: SubtitleOverlayProps) {
    const [style] = useSubtitleStyle();
    const [shown, setShown] = useState<string[]>([]);

    useEffect(() => {
        const update = () => {
            const time = (videoRef.current?.currentTime ?? 0) - offset;
            const now = [...cuesRef.current?.values() ?? []]
                .filter(c => c.start <= time && time < c.end)
                .sort((a, b) => a.start - b.start)
                .map(c => c.text);
            setShown(prev => prev.length === now.length && prev.every((t, i) => t === now[i]) ? prev : now);
        };
        update();
        const id = window.setInterval(update, 100);
        return () => clearInterval(id);
    }, [videoRef, cuesRef, offset]);

    const atTop = (text: string) => style.position === "top" || cueLines(text).top;
    // Sized from the video's box (the player's stage), which is not always the whole window
    const unit = "min(4.6cqh, 2.9cqw)";
    const render = (texts: string[]) => texts.map((text, i) => <SubtitleText key={`${i}${text}`} text={text} style={style} unit={unit}/>);
    const top = shown.filter(atTop);
    const bottom = shown.filter(t => !atTop(t));

    return (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-[5] px-[6%]" data-testid="subtitles">
            {top.length > 0 && (
                <div className="absolute inset-x-[6%] transition-[top] duration-200" style={{top: controlsVisible ? "max(6cqh, 88px)" : "6cqh"}}>{render(top)}</div>
            )}
            {bottom.length > 0 && (
                <div className="absolute inset-x-[6%] transition-[bottom] duration-200"
                     style={{bottom: `max(${style.position === "raised" ? "16cqh" : "6cqh"}, ${controlsVisible ? "120px" : "0px"})`}}>{render(bottom)}</div>
            )}
        </div>
    );
});
