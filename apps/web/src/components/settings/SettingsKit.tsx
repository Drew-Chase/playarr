import {Button, Card, CardBody, Input, Select, SelectItem, Spinner, Switch, Textarea} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState} from "react";
import type {PlexServerSetting} from "@playarr/core";

/** Whether settings show as list rows (label left, control right) or stacked in a grid. */
const Stacked = createContext(false);

/* Layout ─────────────────────────────────────────────────────────────────── */

export type PageSection = { id: string; title: string };

/**
 * A long settings page: the sections stacked, with an "On this page" list
 * beside them on wide screens that follows the scroll.
 */
export function SettingsPage({sections, children}: { sections: PageSection[]; children: ReactNode }) {
    const [active, setActive] = useState(sections[0]?.id);
    useEffect(() => {
        const observer = new IntersectionObserver(entries => {
            const visible = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
            if (visible[0]) setActive(visible[0].target.id);
        }, {rootMargin: "-96px 0px -60% 0px"});
        sections.forEach(s => {
            const el = document.getElementById(s.id);
            if (el) observer.observe(el);
        });
        return () => observer.disconnect();
    }, [sections]);
    return (
        <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_13rem] gap-8 items-start">
            <div className="flex flex-col gap-6 min-w-0">{children}</div>
            <nav aria-label="On this page" className="hidden 2xl:block sticky top-24">
                <p className="px-3 mb-2 text-xs font-semibold uppercase tracking-wider text-default-400">On this page</p>
                {sections.map(s => (
                    <a key={s.id} href={`#${s.id}`}
                       onClick={e => {
                           e.preventDefault();
                           document.getElementById(s.id)?.scrollIntoView({behavior: "smooth", block: "start"});
                       }}
                       className={`block px-3 py-1.5 text-sm rounded-md border-l-2 transition-colors ${
                           active === s.id ? "border-primary text-foreground" : "border-transparent text-default-500 hover:text-foreground"}`}>
                        {s.title}
                    </a>
                ))}
            </nav>
        </div>
    );
}

/** One titled card of a settings page; `id` is its scroll target. */
export function SettingsCard({id, title, description, actions, children}: {
    id: string; title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
    return (
        <section id={id} className="scroll-mt-24">
            <Card className="bg-content1/60 border border-white/5" shadow="none">
                <CardBody className="p-5 md:p-6 gap-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <h2 className="text-lg font-semibold">{title}</h2>
                            {description && <p className="text-sm text-default-500 mt-0.5">{description}</p>}
                        </div>
                        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
                    </div>
                    {children}
                </CardBody>
            </Card>
        </section>
    );
}

export function Loading() {
    return <div className="flex justify-center py-10"><Spinner/></div>;
}

export function Problem({text}: { text: string }) {
    return (
        <div className="flex items-center gap-2 text-sm text-warning py-2">
            <Icon icon="mdi:alert-circle-outline" width="18"/>
            <span>{text}</span>
        </div>
    );
}

/** Settings stacked in two columns, for dialogs. */
export function SettingsGrid({children}: { children: ReactNode }) {
    return (
        <Stacked.Provider value={true}>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-5">{children}</div>
        </Stacked.Provider>
    );
}

/** Settings as rows divided by rules: easy to scan top to bottom. */
export function SettingsList({children}: { children: ReactNode }) {
    return <div className="flex flex-col divide-y divide-white/[0.06] -my-2">{children}</div>;
}

/** A small heading inside a card's list, for grouping a long run of rows. */
export function SettingsSubheading({children}: { children: ReactNode }) {
    return <p className="pt-5 pb-1 text-xs font-semibold uppercase tracking-wider text-default-400">{children}</p>;
}

/* Values ─────────────────────────────────────────────────────────────────── */

export type Kind = "bool" | "number" | "text" | "longtext" | "select" | "password";

export type Field = {
    key: string;
    label: string;
    kind: Kind;
    help?: string;
    options?: { value: string; label: string }[];
    unit?: string;
    readOnly?: boolean;
    /** Give the control more room (long formats and paths). */
    wide?: boolean;
    /** Something to press beside the value. */
    action?: ReactNode;
};

const ACRONYMS: Record<string, string> = {
    url: "URL", api: "API", rss: "RSS", ui: "UI", id: "ID", ids: "IDs", tv: "TV", ssl: "SSL", nzb: "NZB", imdb: "IMDb", tmdb: "TMDb",
    tvdb: "TVDB", utc: "UTC", mb: "MB", gb: "GB", kb: "KB", dht: "DHT", ip: "IP", http: "HTTP", https: "HTTPS",
};

/** `downloadPropersAndRepacks` or `max_active_downloads` as a sentence. */
export function humanize(key: string): string {
    const words = key
        .replace(/[_\-.]+/g, " ")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .trim()
        .split(/\s+/)
        .map(w => w.toLowerCase());
    return words
        .map((w, i) => ACRONYMS[w] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
        .join(" ");
}

const sentence = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/**
 * One setting. In a list: label and help on the left, the control in a
 * fixed column on the right. In a grid: label above its control.
 */
export function SettingControl({field, value, onChange}: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
    const stacked = useContext(Stacked);
    const label = (
        <div className="min-w-0 max-w-2xl">
            <p className="text-sm font-medium text-foreground">{field.label}</p>
            {field.help && <p className="text-xs leading-relaxed text-default-500 mt-0.5">{field.help}</p>}
        </div>
    );
    if (field.kind === "bool") {
        return (
            <div className={`flex items-center justify-between gap-6 ${stacked ? "" : "py-3.5"}`}>
                {label}
                <Switch size="sm" aria-label={field.label} isSelected={!!value} isDisabled={field.readOnly}
                        onValueChange={onChange} className="shrink-0"/>
            </div>
        );
    }
    let control: ReactNode;
    if (field.kind === "select") {
        const current = value == null ? "" : String(value);
        const options = field.options ?? [];
        const all = options.some(o => o.value === current) || current === "" ? options : [{value: current, label: current}, ...options];
        control = (
            <Select aria-label={field.label} size="sm" selectedKeys={current ? [current] : []} isDisabled={field.readOnly}
                    onSelectionChange={keys => {
                        const next = Array.from(keys)[0];
                        if (next == null) return;
                        const raw = String(next);
                        onChange(typeof value === "number" && raw.trim() !== "" && !isNaN(Number(raw)) ? Number(raw) : raw);
                    }}>
                {all.map(o => <SelectItem key={o.value}>{sentence(o.label)}</SelectItem>)}
            </Select>
        );
    } else if (field.kind === "longtext") {
        control = <Textarea aria-label={field.label} size="sm" minRows={2} value={value == null ? "" : String(value)}
                            isReadOnly={field.readOnly} onValueChange={onChange}/>;
    } else {
        control = (
            <Input aria-label={field.label} size="sm" isReadOnly={field.readOnly}
                   type={field.kind === "number" ? "number" : field.kind === "password" ? "password" : "text"}
                   value={value == null ? "" : String(value)}
                   endContent={field.action ?? (field.unit ? <span className="text-xs text-default-400 whitespace-nowrap">{field.unit}</span> : undefined)}
                   autoComplete="off"
                   onValueChange={v => onChange(field.kind === "number" ? (v === "" ? null : Number(v)) : v)}/>
        );
    }
    if (stacked) return <div className="flex flex-col gap-1.5">{label}{control}</div>;
    // One width for every control, so the column lines up.
    const width = "md:w-96";
    return (
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-8 py-3.5">
            {label}
            <div className={`w-full ${width} shrink-0`}>{control}</div>
        </div>
    );
}

/* Editing ────────────────────────────────────────────────────────────────── */

/**
 * An edit buffer over a server object: what changed and a way to reset. A new
 * answer from the server keeps unsaved edits; call `commit` with what was
 * saved so those values follow the server again.
 */
export function useDraft<T extends Record<string, unknown>>(source: T | undefined) {
    const [draft, setDraft] = useState<T | undefined>(source);
    const base = useRef(source);
    useEffect(() => {
        const previous = base.current;
        base.current = source;
        setDraft(d => {
            if (!d || !previous || !source) return source;
            const next: T = {...source};
            for (const k of Object.keys(d) as (keyof T)[]) {
                if (JSON.stringify(d[k]) !== JSON.stringify(previous[k])) next[k] = d[k];
            }
            return next;
        });
    }, [source]);
    const commit = (saved: Partial<T>) => {
        if (base.current) base.current = {...base.current, ...saved};
    };
    const changes = useMemo(() => {
        if (!source || !draft) return {} as Partial<T>;
        const out: Partial<T> = {};
        for (const k of Object.keys(draft) as (keyof T)[]) {
            if (JSON.stringify(draft[k]) !== JSON.stringify(source[k])) out[k] = draft[k];
        }
        return out;
    }, [source, draft]);
    const set = (key: keyof T, value: unknown) => setDraft(d => (d ? {...d, [key]: value} : d));
    return {draft, set, changes, dirty: Object.keys(changes).length > 0, reset: () => setDraft(source), commit};
}

export function SaveBar({dirty, saving, onSave, onReset}: { dirty: boolean; saving?: boolean; onSave: () => void; onReset: () => void }) {
    if (!dirty && !saving) return null;
    return (
        <>
            <span className="text-xs text-warning mr-1">Unsaved changes</span>
            <Button size="sm" variant="light" onPress={onReset}>Discard</Button>
            <Button size="sm" color="primary" isLoading={saving} onPress={onSave}
                    startContent={!saving ? <Icon icon="mdi:content-save-outline" width="16"/> : undefined}>
                Save
            </Button>
        </>
    );
}

/** A field description for a plain value, from its key and type. */
export function inferField(key: string, value: unknown, overrides: Partial<Field> = {}): Field {
    const kind: Kind = typeof value === "boolean" ? "bool" : typeof value === "number" ? "number"
        : typeof value === "string" && value.length > 80 ? "longtext" : "text";
    return {key, label: humanize(key), kind, ...overrides};
}

/** A Plex setting (server or library) as a form field. */
export function plexSettingField(s: PlexServerSetting): Field {
    return {
        key: s.id,
        label: s.label || humanize(s.id),
        help: s.summary || undefined,
        kind: s.options.length ? "select" : s.type === "bool" ? "bool" : s.type === "text" ? "text" : "number",
        options: s.options,
    };
}

/** A Plex setting's value for a draft: choices as strings, flags as booleans. */
export function plexSettingValue(s: PlexServerSetting): unknown {
    if (s.options.length) return s.value == null ? "" : String(s.value);
    if (s.type === "bool") return s.value === true || s.value === "1" || s.value === "true";
    return s.value;
}
