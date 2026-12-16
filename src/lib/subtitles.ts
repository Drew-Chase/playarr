import type {CSSProperties} from "react";
import {useSyncExternalStore} from "react";

export type SubtitleFont = "sans" | "rounded" | "serif" | "mono";
export type SubtitlePosition = "bottom" | "raised" | "top";

/** How subtitles look in this browser. */
export interface SubtitleStyle {
    /** Percent of the normal size. */
    size: number;
    font: SubtitleFont;
    color: string;
    /** Opacity of the box behind the text in percent; outlined text at 0. */
    background: number;
    position: SubtitlePosition;
}

export const DEFAULT_STYLE: SubtitleStyle = {size: 100, font: "sans", color: "#ffffff", background: 0, position: "bottom"};

export const SIZES = [75, 100, 125, 150, 200];
export const BACKGROUNDS: { value: number; label: string }[] = [
    {value: 0, label: "Outline"}, {value: 50, label: "Light"}, {value: 75, label: "Dark"}, {value: 100, label: "Solid"},
];
export const COLORS: { value: string; label: string }[] = [
    {value: "#ffffff", label: "White"}, {value: "#ffe14d", label: "Yellow"}, {value: "#7ee8fa", label: "Cyan"},
    {value: "#8ef58a", label: "Green"}, {value: "#ffb3d1", label: "Pink"}, {value: "#b8b8b8", label: "Gray"},
];
export const FONTS: { value: SubtitleFont; label: string; family: string }[] = [
    {value: "sans", label: "Sans", family: "'Plus Jakarta Sans', system-ui, sans-serif"},
    {value: "rounded", label: "Rounded", family: "ui-rounded, 'SF Pro Rounded', 'Arial Rounded MT Bold', Nunito, 'Trebuchet MS', sans-serif"},
    {value: "serif", label: "Serif", family: "Georgia, 'Times New Roman', serif"},
    {value: "mono", label: "Mono", family: "ui-monospace, 'Cascadia Mono', Consolas, monospace"},
];
export const POSITIONS: { value: SubtitlePosition; label: string }[] = [
    {value: "bottom", label: "Bottom"}, {value: "raised", label: "Higher"}, {value: "top", label: "Top"},
];

const KEY = "playarr-subtitle-style";
const EVENT = "playarr-subtitle-style";

function parse(raw: string | null): SubtitleStyle {
    try {
        const saved = JSON.parse(raw ?? "{}") as Partial<SubtitleStyle>;
        return {
            size: SIZES.includes(saved.size!) ? saved.size! : DEFAULT_STYLE.size,
            font: FONTS.some(f => f.value === saved.font) ? saved.font! : DEFAULT_STYLE.font,
            color: COLORS.some(c => c.value === saved.color) ? saved.color! : DEFAULT_STYLE.color,
            background: BACKGROUNDS.some(b => b.value === saved.background) ? saved.background! : DEFAULT_STYLE.background,
            position: POSITIONS.some(p => p.value === saved.position) ? saved.position! : DEFAULT_STYLE.position,
        };
    } catch {
        return DEFAULT_STYLE;
    }
}

const read = () => {
    try {
        return localStorage.getItem(KEY);
    } catch {
        return null;
    }
};
const subscribe = (listener: () => void) => {
    window.addEventListener(EVENT, listener);
    window.addEventListener("storage", listener);
    return () => {
        window.removeEventListener(EVENT, listener);
        window.removeEventListener("storage", listener);
    };
};

/** This browser's subtitle style; every place showing it stays in sync. */
export function useSubtitleStyle(): [SubtitleStyle, (patch: Partial<SubtitleStyle>) => void] {
    const raw = useSyncExternalStore(subscribe, read);
    return [parse(raw), patch => {
        localStorage.setItem(KEY, JSON.stringify({...parse(read()), ...patch}));
        window.dispatchEvent(new Event(EVENT));
    }];
}

/** CSS of the text itself. `unit` is the normal font size, as a CSS length. */
export function subtitleCss(style: SubtitleStyle, unit: string): CSSProperties {
    return {
        color: style.color,
        fontFamily: FONTS.find(f => f.value === style.font)!.family,
        fontSize: `calc(${unit} * ${style.size / 100})`,
        lineHeight: 1.35,
        fontWeight: 600,
        backgroundColor: style.background ? `rgba(0,0,0,${style.background / 100})` : undefined,
        textShadow: style.background ? undefined : "0 0 .12em #000, 0 0 .12em #000, .05em .05em .1em #000, -.05em -.05em .1em #000, .05em -.05em .1em #000, -.05em .05em .1em #000",
    };
}

/** Seconds a subtitle track is shown later (or, below 0, earlier). */
const offsetKey = (streamId: number) => `playarr-subtitle-offset:${streamId}`;

export function readOffset(streamId: number | undefined): number {
    const value = streamId ? Number(localStorage.getItem(offsetKey(streamId))) : 0;
    return Number.isFinite(value) ? value : 0;
}

export function saveOffset(streamId: number, seconds: number) {
    if (seconds) localStorage.setItem(offsetKey(streamId), String(seconds));
    else localStorage.removeItem(offsetKey(streamId));
}

export interface SubtitleCue {
    start: number;
    end: number;
    text: string;
}

export interface TextRun {
    text: string;
    italic: boolean;
    bold: boolean;
    underline: boolean;
}

const ENTITIES: Record<string, string> = {"&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&quot;": "\"", "&lrm;": "", "&rlm;": ""};

/**
 * The lines of a cue as runs of styled text. Only italic, bold and underline
 * are kept; any other tag is dropped, so a file can't put markup in the page.
 */
export function cueLines(raw: string): { lines: TextRun[][]; top: boolean } {
    // SubRip files borrow "{\an8}" from ASS to move a line to the top
    const top = /\{\\an[789]\}/.test(raw);
    const open = {i: 0, b: 0, u: 0};
    const lines: TextRun[][] = [[]];
    for (const part of raw.replace(/\{\\[^}]*\}/g, "").split(/(<[^>]*>|\n)/)) {
        if (part === "\n") lines.push([]);
        else if (part.startsWith("<") && part.endsWith(">")) {
            const tag = /^<(\/?)([ibu])[\s.>]/i.exec(part);
            if (!tag) continue;
            const name = tag[2].toLowerCase() as keyof typeof open;
            open[name] = Math.max(0, open[name] + (tag[1] ? -1 : 1));
        } else if (part) {
            lines[lines.length - 1].push({
                text: part.replace(/&(amp|lt|gt|nbsp|quot|lrm|rlm);/g, e => ENTITIES[e]),
                italic: open.i > 0, bold: open.b > 0, underline: open.u > 0,
            });
        }
    }
    return {lines: lines.filter(l => l.some(r => r.text.trim())), top};
}
