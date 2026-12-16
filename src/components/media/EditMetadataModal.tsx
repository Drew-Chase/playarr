import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {
    Button,
    Chip,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Spinner,
    Tab,
    Tabs,
    Textarea,
    Tooltip,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMetadata} from "../../hooks/usePlex.ts";
import {type ArtworkChange, useArtworkOptions, useItemSave} from "../../hooks/useLibraryEdits.ts";
import {plexThumb, plexImage} from "../../lib/utils.ts";
import type {ArtworkKind, MetadataEdit, PlexArtwork, PlexMediaItem, PlexTag} from "../../lib/types.ts";

/** Collections share the editor for their title, summary and artwork. */
type ItemType = PlexMediaItem["type"] | "collection";
type EditTab = "details" | "tags" | "artwork";

interface FieldDef {
    key: string;
    label: string | ((t: ItemType) => string);
    kind: "text" | "textarea" | "date";
    types: ItemType[];
}

const FIELDS: FieldDef[] = [
    {key: "title", label: "Title", kind: "text", types: ["movie", "show", "season", "episode", "artist", "album", "track", "collection"]},
    {key: "titleSort", label: "Sort title", kind: "text", types: ["movie", "show", "episode", "artist", "album", "track", "collection"]},
    {key: "originalTitle", label: "Original title", kind: "text", types: ["movie", "show"]},
    {key: "originallyAvailableAt", label: (t) => t === "movie" || t === "album" ? "Release date" : t === "show" ? "First aired" : "Air date", kind: "date", types: ["movie", "show", "episode", "album"]},
    {key: "contentRating", label: "Content rating", kind: "text", types: ["movie", "show", "episode"]},
    {key: "studio", label: (t) => t === "show" ? "Network" : t === "album" ? "Record label" : "Studio", kind: "text", types: ["movie", "show", "album"]},
    {key: "tagline", label: "Tagline", kind: "text", types: ["movie", "show"]},
    {key: "summary", label: "Summary", kind: "textarea", types: ["movie", "show", "season", "episode", "artist", "album", "track", "collection"]},
];

/** Tag fields: API name, label, key in Plex metadata, item types that have it. */
const TAGS: { key: string; label: string; json: keyof PlexMediaItem; types: ItemType[] }[] = [
    {key: "genre", label: "Genres", json: "Genre", types: ["movie", "show", "artist", "album"]},
    {key: "label", label: "Labels", json: "Label", types: ["movie", "show", "season", "episode"]},
    {key: "director", label: "Directors", json: "Director", types: ["movie", "episode"]},
    {key: "writer", label: "Writers", json: "Writer", types: ["movie", "episode"]},
    {key: "producer", label: "Producers", json: "Producer", types: ["movie"]},
    {key: "country", label: "Countries", json: "Country", types: ["movie", "show"]},
];

const ARTWORK: { kind: ArtworkKind; label: string; types: ItemType[] }[] = [
    {kind: "poster", label: "Poster", types: ["movie", "show", "season", "episode", "artist", "album", "collection"]},
    {kind: "art", label: "Background", types: ["movie", "show", "season", "episode", "artist", "album", "collection"]},
    {kind: "logo", label: "Logo", types: ["movie", "show"]},
    {kind: "theme", label: "Theme music", types: ["movie", "show"]},
];

function artworkLabel(kind: ArtworkKind, type: ItemType): string {
    if (kind === "poster" && type === "episode") return "Thumbnail";
    if (kind === "poster" && type === "album") return "Cover";
    if (kind === "poster" && type === "artist") return "Photo";
    return ARTWORK.find(a => a.kind === kind)?.label ?? kind;
}

function fieldValue(item: PlexMediaItem, key: string): string {
    const value = (item as unknown as Record<string, unknown>)[key];
    return value == null ? "" : String(value);
}

function tagValues(item: PlexMediaItem, json: keyof PlexMediaItem): string[] {
    return ((item[json] as PlexTag[] | undefined) ?? []).map(t => t.tag);
}

function lockedFields(item: PlexMediaItem): Record<string, boolean> {
    return Object.fromEntries((item.Field ?? []).map(f => [f.name, !!f.locked]));
}

const sameTags = (a: string[], b: string[]) =>
    a.length === b.length && a.every((t, i) => t.toLowerCase() === b[i].toLowerCase());

/* Small parts ───────────────────────────────────────────────────────────── */

function LockButton({field, locked, onToggle}: { field: string; locked: boolean; onToggle: () => void }) {
    return (
        <Tooltip content={locked ? "Locked: a metadata refresh keeps this" : "Unlocked: a metadata refresh may replace this"} delay={400} closeDelay={0}>
            <Button
                isIconOnly
                size="sm"
                variant="light"
                radius="full"
                aria-label={`${locked ? "Unlock" : "Lock"} ${field}`}
                aria-pressed={locked}
                onPress={onToggle}
                className="min-w-8 w-8 h-8"
            >
                <Icon icon={locked ? "mdi:lock" : "mdi:lock-open-variant-outline"} width="18" className={locked ? "text-primary" : "text-default-400"}/>
            </Button>
        </Tooltip>
    );
}

function TagEditor({id, label, tags, onChange, locked, onToggleLock}: {
    id: string;
    label: string;
    tags: string[];
    onChange: (tags: string[]) => void;
    locked: boolean;
    onToggleLock: () => void;
}) {
    const [text, setText] = useState("");
    const add = (raw: string) => {
        const names = raw.split(",").map(s => s.trim()).filter(Boolean);
        const next = [...tags];
        for (const name of names) {
            if (!next.some(t => t.toLowerCase() === name.toLowerCase())) next.push(name);
        }
        if (next.length !== tags.length) onChange(next);
        setText("");
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
                <label htmlFor={id} className="text-sm font-medium">{label}</label>
                <LockButton field={label} locked={locked} onToggle={onToggleLock}/>
            </div>
            <div className="flex flex-wrap gap-1.5 rounded-medium bg-default-100 p-2 min-h-12 items-center">
                {tags.map(tag => (
                    <Chip key={tag} size="sm" variant="flat" onClose={() => onChange(tags.filter(t => t !== tag))}>
                        {tag}
                    </Chip>
                ))}
                <input
                    id={id}
                    value={text}
                    onChange={(e) => {
                        const value = e.target.value;
                        if (value.includes(",")) add(value);
                        else setText(value);
                    }}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            add(text);
                        } else if (e.key === "Backspace" && !text && tags.length) {
                            onChange(tags.slice(0, -1));
                        }
                    }}
                    onBlur={() => text.trim() && add(text)}
                    placeholder={tags.length ? "Add…" : `Add ${label.toLowerCase()}, press Enter`}
                    className="flex-1 min-w-32 bg-transparent outline-none text-base sm:text-sm px-1 py-1"
                />
            </div>
        </div>
    );
}

/* Artwork ───────────────────────────────────────────────────────────────── */

function previewUrl(item: PlexMediaItem, kind: ArtworkKind, option: PlexArtwork, w: number, h: number): string {
    const key = option.thumb || option.key;
    return `/api/metadata/${item.ratingKey}/artwork/${kind}/preview?key=${encodeURIComponent(key)}&width=${w}&height=${h}`;
}

function providerLabel(provider?: string): string {
    if (!provider) return "Uploaded";
    const known: Record<string, string> = {
        "com.plexapp.agents.localmedia": "Local file",
        "local": "Local file",
        "upload": "Uploaded",
        "tmdb": "TMDB",
        "tvdb": "TVDB",
        "fanarttv": "Fanart.tv",
        "imdb": "IMDb",
    };
    return known[provider] ?? provider.replace(/^com\.plexapp\.agents\./, "").replace(/^tv\.plex\.agents\./, "Plex ");
}

/** An artwork change picked in the editor but not saved yet. */
type PendingArt =
    | { source: "select"; option: PlexArtwork }
    | { source: "upload"; file: File; preview: string }
    | { source: "url"; url: string };

type PendingArtwork = Partial<Record<ArtworkKind, PendingArt>>;

interface TileShape {
    aspect: string;
    cols: string;
    /** Thumbnail size requested for the grid. */
    w: number;
    h: number;
    /** Size requested for the full-size viewer. */
    full: [number, number];
}

/** Episode thumbnails and backgrounds are 16:9, logos 2:1, other posters 2:3. */
function tileShape(kind: ArtworkKind, type: ItemType): TileShape {
    if (kind === "poster" && (type === "album" || type === "artist")) {
        return {aspect: "aspect-square", cols: "grid-cols-[repeat(auto-fill,minmax(130px,1fr))]", w: 300, h: 300, full: [1200, 1200]};
    }
    if (kind === "poster" && type !== "episode") {
        return {aspect: "aspect-[2/3]", cols: "grid-cols-[repeat(auto-fill,minmax(110px,1fr))]", w: 220, h: 330, full: [1000, 1500]};
    }
    if (kind === "logo") {
        return {aspect: "aspect-[2/1]", cols: "grid-cols-[repeat(auto-fill,minmax(160px,1fr))]", w: 320, h: 160, full: [1600, 800]};
    }
    return {aspect: "aspect-video", cols: "grid-cols-[repeat(auto-fill,minmax(200px,1fr))]", w: 400, h: 225, full: [1920, 1080]};
}

function pendingSrc(item: PlexMediaItem, kind: ArtworkKind, p: PendingArt, w: number, h: number): string {
    switch (p.source) {
        case "select": return previewUrl(item, kind, p.option, w, h);
        case "upload": return p.preview;
        case "url": return p.url;
    }
}

function toChange(kind: ArtworkKind, p: PendingArt): ArtworkChange {
    switch (p.source) {
        case "select": return {kind, source: "select", key: p.option.key};
        case "upload": return {kind, source: "upload", file: p.file};
        case "url": return {kind, source: "url", url: p.url};
    }
}

const LOGO_BACKDROP = "bg-[radial-gradient(circle,#3f3f46,#18181b)]";

/* Full-size viewer ──────────────────────────────────────────────────────── */

interface ViewerEntry {
    id: string;
    src: string;
    label: string;
    selected: boolean;
    pick: () => void;
}

function ArtworkViewer({entries, index, onIndex, onClose, logo}: {
    entries: ViewerEntry[];
    index: number | null;
    onIndex: (index: number) => void;
    onClose: () => void;
    logo: boolean;
}) {
    const entry = index !== null ? entries[index] : undefined;
    const count = entries.length;
    const step = useCallback((delta: number) => {
        if (index !== null && count > 1) onIndex((index + delta + count) % count);
    }, [index, count, onIndex]);

    useEffect(() => {
        if (!entry) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "ArrowLeft") step(-1);
            if (e.key === "ArrowRight") step(1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [entry, step]);

    return (
        <Modal
            isOpen={!!entry}
            onClose={onClose}
            size="full"
            backdrop="opaque"
            classNames={{base: "bg-black/95", closeButton: "z-20 text-white text-xl top-3 right-3 hover:bg-white/10"}}
        >
            <ModalContent>
                {entry && index !== null && (
                    <>
                        <ModalBody className="relative flex items-center justify-center p-4 sm:p-12 min-h-0">
                            <img
                                key={entry.src}
                                src={entry.src}
                                alt={entry.label}
                                className={`max-w-full max-h-[calc(100dvh-10rem)] object-contain rounded-medium shadow-2xl ${logo ? `${LOGO_BACKDROP} p-10` : ""}`}
                            />
                            {count > 1 && (
                                <>
                                    <Button
                                        isIconOnly
                                        radius="full"
                                        variant="flat"
                                        aria-label="Previous artwork"
                                        className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 bg-black/60 text-white w-12 h-12"
                                        onPress={() => step(-1)}
                                    >
                                        <Icon icon="mdi:chevron-left" width="30"/>
                                    </Button>
                                    <Button
                                        isIconOnly
                                        radius="full"
                                        variant="flat"
                                        aria-label="Next artwork"
                                        className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 bg-black/60 text-white w-12 h-12"
                                        onPress={() => step(1)}
                                    >
                                        <Icon icon="mdi:chevron-right" width="30"/>
                                    </Button>
                                </>
                            )}
                        </ModalBody>
                        <ModalFooter className="items-center justify-between gap-4 border-t border-white/10">
                            <p className="text-sm text-white/80 truncate min-w-0">
                                {entry.label}
                                {count > 1 && <span className="text-white/50"> · {index + 1} of {count}</span>}
                            </p>
                            {entry.selected ? (
                                <Chip color="primary" variant="flat" startContent={<Icon icon="mdi:check" width="16"/>}>Selected</Chip>
                            ) : (
                                <Button color="primary" startContent={<Icon icon="mdi:check" width="18"/>} onPress={entry.pick}>
                                    Use this
                                </Button>
                            )}
                        </ModalFooter>
                    </>
                )}
            </ModalContent>
        </Modal>
    );
}

/* Artwork tab ───────────────────────────────────────────────────────────── */

function ArtworkPanel({item, pending, onPick}: {
    item: PlexMediaItem;
    pending: PendingArtwork;
    onPick: (kind: ArtworkKind, art: PendingArt | null) => void;
}) {
    const kinds = ARTWORK.filter(a => a.types.includes(item.type));
    const [kind, setKind] = useState<ArtworkKind>("poster");
    const {data: options, isLoading, isError} = useArtworkOptions(item.ratingKey, kind, true);
    const [url, setUrl] = useState("");
    const [urlError, setUrlError] = useState("");
    const fileInput = useRef<HTMLInputElement>(null);
    const [viewIndex, setViewIndex] = useState<number | null>(null);

    const shape = tileShape(kind, item.type);
    const isTheme = kind === "theme";
    const isLogo = kind === "logo";
    const label = artworkLabel(kind, item.type);
    const current = pending[kind];
    // A new upload or address is shown first, as a tile of its own.
    const fresh = current && current.source !== "select" ? current : null;

    const isChosen = (o: PlexArtwork) => current ? current.source === "select" && current.option.key === o.key : !!o.selected;
    // Picking the artwork already in use just drops the unsaved choice.
    const choose = (o: PlexArtwork) => onPick(kind, o.selected ? null : {source: "select", option: o});

    const switchKind = (k: ArtworkKind) => {
        setKind(k);
        setViewIndex(null);
        setUrlError("");
    };

    const addAddress = () => {
        const value = url.trim();
        try {
            const parsed = new URL(value);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error();
        } catch {
            setUrlError("Enter an http:// or https:// address");
            return;
        }
        onPick(kind, {source: "url", url: value});
        setUrl("");
        setUrlError("");
    };

    const freshName = fresh?.source === "upload" ? fresh.file.name : fresh?.source === "url" ? fresh.url : "";
    const entries: ViewerEntry[] = [
        ...(fresh ? [{
            id: "fresh",
            src: pendingSrc(item, kind, fresh, ...shape.full),
            label: `${freshName} (not saved yet)`,
            selected: true,
            pick: () => undefined,
        }] : []),
        ...(options ?? []).map(o => ({
            id: o.key,
            src: previewUrl(item, kind, o, ...shape.full),
            label: providerLabel(o.provider),
            selected: isChosen(o),
            pick: () => choose(o),
        })),
    ];
    const offset = fresh ? 1 : 0;

    const tile = (key: string, src: string, caption: string, chosen: boolean, onSelect: () => void, viewAt: number, isFresh = false) => (
        <div key={key} className="group relative">
            <button
                type="button"
                onClick={onSelect}
                onDoubleClick={() => setViewIndex(viewAt)}
                aria-pressed={chosen}
                aria-label={`${caption}${chosen ? ", selected" : ""}`}
                className="group/tile block w-full text-left focus-visible:outline-none"
            >
                <span className={`relative block ${shape.aspect} rounded-medium overflow-hidden bg-content2 ring-2 transition ${chosen ? "ring-primary" : "ring-transparent group-hover:ring-white/30 group-focus-visible/tile:ring-primary/70"} ${isLogo ? LOGO_BACKDROP : ""}`}>
                    <span className="absolute inset-0 flex items-center justify-center text-default-400">
                        <Icon icon="mdi:image-off-outline" width="24"/>
                    </span>
                    <img
                        src={src}
                        alt=""
                        loading="lazy"
                        onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
                        className={`absolute inset-0 w-full h-full ${isLogo ? "object-contain p-3" : "object-cover"}`}
                    />
                    {chosen && !isFresh && (
                        <span className="absolute top-1.5 right-1.5 rounded-full bg-black/60">
                            <Icon icon="mdi:check-circle" width="22" className="text-primary block"/>
                        </span>
                    )}
                    {isFresh && (
                        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-primary text-black text-[11px] font-semibold px-2 py-0.5">New</span>
                    )}
                </span>
                <span className="block mt-1 text-xs text-default-500 truncate">{caption}</span>
            </button>
            <button
                type="button"
                aria-label={`View ${caption} full size`}
                onClick={() => setViewIndex(viewAt)}
                className="absolute top-1.5 left-1.5 w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-opacity md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary"
            >
                <Icon icon="mdi:arrow-expand" width="16"/>
            </button>
            {isFresh && (
                <button
                    type="button"
                    aria-label={`Discard ${caption}`}
                    onClick={() => onPick(kind, null)}
                    className="absolute top-1.5 right-1.5 w-8 h-8 rounded-full bg-black/60 hover:bg-danger text-white flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-primary"
                >
                    <Icon icon="mdi:close" width="16"/>
                </button>
            )}
        </div>
    );

    return (
        <div className="flex flex-col gap-4 h-full min-h-0">
            <Tabs
                aria-label="Artwork type"
                size="sm"
                radius="full"
                selectedKey={kind}
                onSelectionChange={(k) => switchKind(k as ArtworkKind)}
                classNames={{base: "shrink-0"}}
            >
                {kinds.map(k => (
                    <Tab
                        key={k.kind}
                        title={
                            <span className="flex items-center gap-1.5">
                                {artworkLabel(k.kind, item.type)}
                                {pending[k.kind] && <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-label="(unsaved change)"/>}
                            </span>
                        }
                    />
                ))}
            </Tabs>

            <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                <input
                    ref={fileInput}
                    type="file"
                    accept={isTheme ? "audio/*" : "image/*"}
                    className="hidden"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) onPick(kind, {source: "upload", file, preview: URL.createObjectURL(file)});
                    }}
                />
                <Button
                    variant="flat"
                    startContent={<Icon icon="mdi:upload" width="18"/>}
                    onPress={() => fileInput.current?.click()}
                    className="shrink-0"
                >
                    Upload file
                </Button>
                <form
                    className="flex gap-2 flex-1 items-start"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (url.trim()) addAddress();
                    }}
                >
                    <Input
                        id="artwork-url"
                        aria-label="Image address"
                        placeholder={isTheme ? "https://… (MP3)" : "https://… image address"}
                        value={url}
                        onValueChange={(v) => {
                            setUrl(v);
                            setUrlError("");
                        }}
                        type="url"
                        isInvalid={!!urlError}
                        errorMessage={urlError}
                        startContent={<Icon icon="mdi:link-variant" width="18" className="text-default-400"/>}
                    />
                    <Button type="submit" variant="flat" isDisabled={!url.trim()}>Add</Button>
                </form>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain -mx-1 px-1 pt-1 pb-3">
                {isTheme ? (
                    <div className="flex flex-col gap-1">
                        {fresh && (
                            <div className="flex items-center gap-3 rounded-medium px-3 min-h-11 bg-primary/10">
                                <Icon icon="mdi:music-note-plus" width="20" className="text-primary"/>
                                <span className="flex-1 min-w-0 truncate">{freshName} <span className="text-default-500 text-sm">· not saved yet</span></span>
                                <Button isIconOnly size="sm" variant="light" radius="full" aria-label="Discard new theme" onPress={() => onPick(kind, null)}>
                                    <Icon icon="mdi:close" width="18"/>
                                </Button>
                            </div>
                        )}
                        {(options ?? []).map((option, i) => (
                            <button
                                key={option.key}
                                type="button"
                                onClick={() => choose(option)}
                                aria-pressed={isChosen(option)}
                                className={`flex items-center gap-3 rounded-medium px-3 min-h-11 text-left transition-colors hover:bg-content2 focus-visible:outline-2 focus-visible:outline-primary ${isChosen(option) ? "bg-primary/10" : ""}`}
                            >
                                <Icon icon="mdi:music-note" width="20" className="text-default-400"/>
                                <span className="flex-1">Theme {i + 1} <span className="text-default-500 text-sm">· {providerLabel(option.provider)}</span></span>
                                {isChosen(option) && <Icon icon="mdi:check-circle" width="20" className="text-primary"/>}
                            </button>
                        ))}
                    </div>
                ) : (fresh || options?.length) ? (
                    <div className={`grid gap-3 ${shape.cols}`}>
                        {fresh && tile("fresh", pendingSrc(item, kind, fresh, shape.w, shape.h), freshName, true, () => undefined, 0, true)}
                        {(options ?? []).map((o, i) => tile(o.key, previewUrl(item, kind, o, shape.w, shape.h), providerLabel(o.provider), isChosen(o), () => choose(o), i + offset))}
                    </div>
                ) : null}

                {isLoading ? (
                    <div className="flex justify-center py-10"><Spinner/></div>
                ) : isError ? (
                    <p className="text-sm text-danger py-6 text-center">Could not load the artwork from Plex.</p>
                ) : !options?.length && !fresh ? (
                    <p className="text-sm text-default-500 py-6 text-center">
                        Plex has no {label.toLowerCase()} options for this item. Upload one or add an address.
                    </p>
                ) : null}
            </div>

            {!isTheme && (
                <ArtworkViewer
                    entries={entries}
                    index={viewIndex !== null && viewIndex < entries.length ? viewIndex : null}
                    onIndex={setViewIndex}
                    onClose={() => setViewIndex(null)}
                    logo={isLogo}
                />
            )}
        </div>
    );
}

/* Modal ─────────────────────────────────────────────────────────────────── */

/**
 * Edit an item's details, tags and artwork (admin only). Nothing is sent to
 * Plex until Save: artwork picks, uploads and addresses wait with the rest.
 */
export default function EditMetadataModal({isOpen, onClose, item, initialTab = "details"}: {
    isOpen: boolean;
    onClose: () => void;
    item: PlexMediaItem;
    initialTab?: EditTab;
}) {
    // Cards carry only part of an item's metadata; the editor needs all of it.
    const {data: full, isLoading} = useMetadata(isOpen ? item.ratingKey : "");
    const source = full ?? item;
    const save = useItemSave(item);
    const [tab, setTab] = useState<EditTab>(initialTab);

    const fields = FIELDS.filter(f => f.types.includes(item.type));
    const tags = TAGS.filter(t => t.types.includes(item.type));

    const [draft, setDraft] = useState<Record<string, string>>({});
    const [draftTags, setDraftTags] = useState<Record<string, string[]>>({});
    const [locks, setLocks] = useState<Record<string, boolean>>({});
    const [pendingArt, setPendingArt] = useState<PendingArtwork>({});
    // Load the form once per opening, so the periodic metadata refetch never wipes edits.
    const loadedFor = useRef<string | null>(null);

    // Uploaded files are previewed from object URLs; release them when replaced or closed.
    const pendingRef = useRef(pendingArt);
    pendingRef.current = pendingArt;
    useEffect(() => () => {
        for (const p of Object.values(pendingRef.current)) if (p?.source === "upload") URL.revokeObjectURL(p.preview);
    }, []);

    const pickArt = useCallback((kind: ArtworkKind, art: PendingArt | null) => {
        setPendingArt(prev => {
            const old = prev[kind];
            if (old?.source === "upload" && old !== art) URL.revokeObjectURL(old.preview);
            const next = {...prev};
            if (art) next[kind] = art;
            else delete next[kind];
            return next;
        });
    }, []);

    useEffect(() => {
        if (!isOpen) {
            loadedFor.current = null;
            return;
        }
        if (!full || loadedFor.current === full.ratingKey) return;
        loadedFor.current = full.ratingKey;
        setDraft(Object.fromEntries(fields.map(f => [f.key, fieldValue(full, f.key)])));
        setDraftTags(Object.fromEntries(tags.map(t => [t.key, tagValues(full, t.json)])));
        setLocks(lockedFields(full));
        setPendingArt({});
        setTab(initialTab);
        // fields/tags derive from item.type, which is stable for one item
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, full, initialTab]);

    const edit: MetadataEdit = useMemo(() => {
        if (!full || loadedFor.current !== full.ratingKey) return {};
        const original = lockedFields(full);
        const changedFields = Object.fromEntries(
            fields.filter(f => (draft[f.key] ?? "") !== fieldValue(full, f.key)).map(f => [f.key, (draft[f.key] ?? "").trim()]),
        );
        const changedTags = Object.fromEntries(
            tags.filter(t => !sameTags(draftTags[t.key] ?? [], tagValues(full, t.json))).map(t => [t.key, draftTags[t.key] ?? []]),
        );
        const changedLocks = Object.fromEntries(
            Object.entries(locks).filter(([k, v]) => !!original[k] !== v),
        );
        return {
            ...(Object.keys(changedFields).length ? {fields: changedFields} : {}),
            ...(Object.keys(changedTags).length ? {tags: changedTags} : {}),
            ...(Object.keys(changedLocks).length ? {locks: changedLocks} : {}),
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [full, draft, draftTags, locks]);

    const artworkChanges = (Object.entries(pendingArt) as [ArtworkKind, PendingArt][]).map(([kind, p]) => toChange(kind, p));
    const hasChanges = Object.keys(edit).length > 0 || artworkChanges.length > 0;

    const setField = (key: string, value: string) => {
        setDraft(d => ({...d, [key]: value}));
        setLocks(l => ({...l, [key]: true})); // Plex locks a field you edit by hand
    };
    const setTagList = (key: string, list: string[]) => {
        setDraftTags(d => ({...d, [key]: list}));
        setLocks(l => ({...l, [key]: true}));
    };
    const toggleLock = (key: string) => setLocks(l => ({...l, [key]: !l[key]}));

    const handleSave = () => {
        if (!hasChanges) return onClose();
        save.mutate({edit, artwork: artworkChanges}, {
            onSuccess: () => {
                loadedFor.current = null;
                setPendingArt({});
                onClose();
            },
        });
    };

    const heading = item.type === "episode" && source.grandparentTitle
        ? `${source.grandparentTitle} · S${source.parentIndex}E${source.index}`
        : (item.type === "season" || item.type === "album") && source.parentTitle
            ? source.parentTitle
            : null;

    const posterShape = tileShape("poster", item.type);
    const pendingPoster = pendingArt.poster;
    const sidebarSrc = pendingPoster
        ? pendingSrc(item, "poster", pendingPoster, posterShape.w * 2, posterShape.h * 2)
        : !source.thumb ? ""
            // Collections without a chosen poster show one Plex generates from their items.
            : source.thumb.startsWith("/library/metadata/") ? plexThumb(item.ratingKey, source.thumb)
                : plexImage(source.thumb, posterShape.w * 2, posterShape.h * 2);

    return (
        <Modal isOpen={isOpen} onClose={onClose} size="4xl" backdrop="blur" scrollBehavior="normal" isDismissable={!hasChanges}>
            <ModalContent className="h-[min(88dvh,860px)]">
                <ModalHeader className="flex flex-col gap-0.5 pr-12 shrink-0">
                    <span className="truncate">Edit {source.title}</span>
                    {heading && <span className="text-sm font-normal text-default-500 truncate">{heading}</span>}
                </ModalHeader>
                <ModalBody className="flex-1 min-h-0 overflow-hidden py-0">
                    {isLoading && !full ? (
                        <div className="flex h-full items-center justify-center"><Spinner/></div>
                    ) : (
                        <div className="grid h-full min-h-0 md:grid-cols-[180px_minmax(0,1fr)] gap-6">
                            <div className="hidden md:block self-start">
                                <div className={`relative ${posterShape.aspect} rounded-medium overflow-hidden bg-content2 shadow-card ring-1 ring-white/5`}>
                                    {sidebarSrc && <img src={sidebarSrc} alt="" className="w-full h-full object-cover"/>}
                                    {pendingPoster && (
                                        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-primary text-black text-[11px] font-semibold px-2 py-0.5">Not saved</span>
                                    )}
                                </div>
                                <Button
                                    size="sm"
                                    variant="flat"
                                    fullWidth
                                    className="mt-3"
                                    startContent={<Icon icon="mdi:image-edit-outline" width="16"/>}
                                    onPress={() => setTab("artwork")}
                                >
                                    Change artwork
                                </Button>
                            </div>

                            <div className="min-w-0 min-h-0 flex flex-col">
                                <Tabs
                                    aria-label="Edit sections"
                                    variant="underlined"
                                    selectedKey={tab}
                                    onSelectionChange={(k) => setTab(k as EditTab)}
                                    classNames={{
                                        base: "shrink-0",
                                        // The artwork tab scrolls its own grid; the other tabs scroll as a whole.
                                        panel: tab === "artwork"
                                            ? "flex-1 min-h-0 flex flex-col pt-4 pb-0 px-0"
                                            : "flex-1 min-h-0 overflow-y-auto overscroll-contain pt-4 pb-4 px-1",
                                    }}
                                >
                                    <Tab key="details" title="Details">
                                        <div className="grid sm:grid-cols-2 gap-4">
                                            {fields.map(f => {
                                                const label = typeof f.label === "function" ? f.label(item.type) : f.label;
                                                const lock = <LockButton field={label} locked={!!locks[f.key]} onToggle={() => toggleLock(f.key)}/>;
                                                const common = {
                                                    id: `meta-${f.key}`,
                                                    label,
                                                    labelPlacement: "outside" as const,
                                                    value: draft[f.key] ?? "",
                                                    onValueChange: (v: string) => setField(f.key, v),
                                                    endContent: lock,
                                                };
                                                return f.kind === "textarea" ? (
                                                    <div key={f.key} className="sm:col-span-2 relative">
                                                        <Textarea {...common} endContent={undefined} minRows={4} maxRows={12} placeholder=" "/>
                                                        <div className="absolute right-1 top-0">{lock}</div>
                                                    </div>
                                                ) : (
                                                    <Input
                                                        key={f.key}
                                                        {...common}
                                                        type={f.kind === "date" ? "date" : "text"}
                                                        placeholder=" "
                                                        className={f.key === "title" || f.key === "tagline" ? "sm:col-span-2" : ""}
                                                    />
                                                );
                                            })}
                                        </div>
                                    </Tab>
                                    {tags.length > 0 && (
                                        <Tab key="tags" title="Tags">
                                            <div className="flex flex-col gap-5">
                                                {tags.map(t => (
                                                    <TagEditor
                                                        key={t.key}
                                                        id={`meta-tags-${t.key}`}
                                                        label={t.label}
                                                        tags={draftTags[t.key] ?? []}
                                                        onChange={(list) => setTagList(t.key, list)}
                                                        locked={!!locks[t.key]}
                                                        onToggleLock={() => toggleLock(t.key)}
                                                    />
                                                ))}
                                            </div>
                                        </Tab>
                                    )}
                                    <Tab
                                        key="artwork"
                                        title={
                                            <span className="flex items-center gap-1.5">
                                                Artwork
                                                {artworkChanges.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-label="(unsaved changes)"/>}
                                            </span>
                                        }
                                    >
                                        <ArtworkPanel item={source} pending={pendingArt} onPick={pickArt}/>
                                    </Tab>
                                </Tabs>
                            </div>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter className="items-center shrink-0">
                    {hasChanges && (
                        <p className="text-xs text-default-500 mr-auto">
                            Unsaved changes
                        </p>
                    )}
                    <Button variant="light" onPress={onClose}>{hasChanges ? "Cancel" : "Close"}</Button>
                    <Button color="primary" onPress={handleSave} isLoading={save.isPending} isDisabled={!hasChanges}>
                        Save
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
