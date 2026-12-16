import type {ReactNode} from "react";

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|!?\[([^\]]*)\]\(([^)\s]+)[^)]*\)|(https?:\/\/[^\s)<>]+)/g;

/** Code, bold and links. Anything else stays as it is written. */
function inline(text: string): ReactNode[] {
    const out: ReactNode[] = [];
    let at = 0;
    for (const m of text.matchAll(INLINE)) {
        out.push(text.slice(at, m.index));
        at = m.index! + m[0].length;
        const href = m[4] ?? m[5];
        if (m[1]) out.push(<code key={at} className="rounded bg-white/10 px-1 py-0.5 text-[0.85em] break-words">{m[1]}</code>);
        else if (m[2]) out.push(<strong key={at} className="font-semibold text-foreground">{inline(m[2])}</strong>);
        else if (m[0].startsWith("!")) continue;
        else if (/^https?:\/\//.test(href)) {
            out.push(<a key={at} href={href} target="_blank" rel="noreferrer" className="text-primary hover:underline break-words">{m[3] || href.replace(/^https?:\/\//, "")}</a>);
        } else out.push(m[3]);
    }
    out.push(text.slice(at));
    return out;
}

/**
 * Release notes: headings, lists, paragraphs and code, drawn as elements, so
 * nothing in the text can become markup of its own.
 */
export default function Markdown({text}: { text: string }) {
    const blocks: ReactNode[] = [];
    const lines = text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
    for (let i = 0; i < lines.length;) {
        const line = lines[i];
        const key = i;
        if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line) || /^\s*<[^>]+>\s*$/.test(line)) i++;
        else if (line.startsWith("```")) {
            const code: string[] = [];
            for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
            i++;
            blocks.push(<pre key={key} className="overflow-x-auto rounded-medium bg-black/40 p-3 text-xs">{code.join("\n")}</pre>);
        } else if (/^#{1,6}\s/.test(line)) {
            i++;
            blocks.push(<p key={key} className="pt-2 first:pt-0 font-semibold text-foreground">{inline(line.replace(/^#+\s*/, ""))}</p>);
        } else if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
            const items: { text: string; depth: number }[] = [];
            for (; i < lines.length && lines[i].trim(); i++) {
                const m = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[i]);
                if (m) items.push({text: m[3], depth: Math.min(3, Math.floor(m[1].length / 2))});
                else items[items.length - 1].text += ` ${lines[i].trim()}`;
            }
            blocks.push(
                <ul key={key} className="flex flex-col gap-1.5">
                    {items.map((item, n) => (
                        <li key={n} className="flex gap-2.5" style={{paddingLeft: `${item.depth * 1.25}rem`}}>
                            <span aria-hidden className="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-default-400"/>
                            <span className="min-w-0">{inline(item.text)}</span>
                        </li>
                    ))}
                </ul>,
            );
        } else {
            const words: string[] = [];
            for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*([-*+]|\d+\.)\s)/.test(lines[i]); i++) words.push(lines[i].trim());
            blocks.push(<p key={key}>{inline(words.join(" "))}</p>);
        }
    }
    return <div className="flex flex-col gap-3 text-sm leading-relaxed text-default-600 max-w-[75ch]">{blocks}</div>;
}
