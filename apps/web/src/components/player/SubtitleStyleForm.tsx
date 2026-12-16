import type {ReactNode} from "react";
import {BACKGROUNDS, COLORS, DEFAULT_STYLE, FONTS, POSITIONS, SIZES, useSubtitleStyle} from "../../lib/subtitles.ts";

function Group({label, hint, children}: { label: string; hint?: string; children: ReactNode }) {
    return (
        <fieldset className="min-w-0">
            <legend className="text-xs text-default-500 mb-1.5">{label}{hint && <span className="text-foreground"> · {hint}</span>}</legend>
            <div className="flex flex-wrap gap-1.5">{children}</div>
        </fieldset>
    );
}

function Choice({selected, onClick, children, fontFamily}: { selected: boolean; onClick: () => void; children: ReactNode; fontFamily?: string }) {
    return (
        <button type="button" aria-pressed={selected} onClick={onClick} style={{fontFamily}}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${selected ? "bg-primary text-primary-foreground" : "bg-default-100 hover:bg-default-200"}`}>
            {children}
        </button>
    );
}

/**
 * Subtitle size, font, color, background and position. Changes apply at once.
 * With `sizeOnly`, the rest is left out: subtitles that are part of the
 * picture can only be scaled.
 */
export default function SubtitleStyleForm({sizeOnly}: { sizeOnly?: boolean }) {
    const [style, setStyle] = useSubtitleStyle();
    const changed = (Object.keys(DEFAULT_STYLE) as (keyof typeof DEFAULT_STYLE)[]).some(k => style[k] !== DEFAULT_STYLE[k]);
    return (
        <div className="flex flex-col gap-3">
            <Group label="Size">
                {SIZES.map(s => <Choice key={s} selected={style.size === s} onClick={() => setStyle({size: s})}>{s}%</Choice>)}
            </Group>
            {!sizeOnly && <>
                <Group label="Font">
                    {FONTS.map(f => <Choice key={f.value} fontFamily={f.family} selected={style.font === f.value} onClick={() => setStyle({font: f.value})}>{f.label}</Choice>)}
                </Group>
                <Group label="Color" hint={COLORS.find(c => c.value === style.color)?.label}>
                    {COLORS.map(c => (
                        <button key={c.value} type="button" aria-label={c.label} aria-pressed={style.color === c.value} onClick={() => setStyle({color: c.value})}
                                className={`w-7 h-7 rounded-full border-2 border-content1 transition-shadow ${style.color === c.value ? "ring-2 ring-primary" : "hover:ring-2 hover:ring-default-400"}`}
                                style={{backgroundColor: c.value}}/>
                    ))}
                </Group>
                <Group label="Background">
                    {BACKGROUNDS.map(b => <Choice key={b.value} selected={style.background === b.value} onClick={() => setStyle({background: b.value})}>{b.label}</Choice>)}
                </Group>
                <Group label="Position">
                    {POSITIONS.map(p => <Choice key={p.value} selected={style.position === p.value} onClick={() => setStyle({position: p.value})}>{p.label}</Choice>)}
                </Group>
            </>}
            {changed && (
                <button type="button" className="self-start text-xs text-default-500 hover:text-foreground underline underline-offset-2" onClick={() => setStyle(DEFAULT_STYLE)}>
                    Back to the defaults
                </button>
            )}
        </div>
    );
}
