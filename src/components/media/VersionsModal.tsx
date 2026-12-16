import {Button, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {type ReactNode, useState} from "react";
import {useSearch} from "../../hooks/usePlex.ts";
import {useVersionActions} from "../../hooks/useVersions.ts";
import type {PlexMedia, PlexMediaItem} from "../../lib/types.ts";
import {formatFileSize, plexThumb} from "../../lib/utils.ts";
import {isOptimized, versionDetail, versionName} from "../../lib/versions.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {useDebounced} from "./RuleRow.tsx";

const sizeOf = (media: PlexMedia) => media.Part?.reduce((sum, p) => sum + (p.size || 0), 0) ?? 0;

/** One version with its files, and deleting it after a second look. */
export function VersionRow({media, onDelete, isDeleting}: { media: PlexMedia; onDelete?: () => void; isDeleting: boolean }) {
    const [asking, setAsking] = useState(false);
    const size = sizeOf(media);
    return (
        <li className="flex flex-col gap-2 px-4 py-3">
            <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                        {versionName(media)}
                        {isOptimized(media) && <Chip size="sm" variant="flat" className="h-5 text-xs">Optimized by Plex</Chip>}
                        <span className="text-default-500 font-normal tabular-nums">{versionDetail(media)}</span>
                    </div>
                    {media.Part?.map(p => <p key={p.id} className="text-xs text-default-500 font-mono break-all mt-1">{p.file}</p>)}
                </div>
                {onDelete && !asking && (
                    <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${versionName(media)}`} isLoading={isDeleting}
                            onPress={() => setAsking(true)}>
                        <Icon icon="mdi:trash-can-outline" width="18"/>
                    </Button>
                )}
            </div>
            {asking && (
                <div role="alert" className="flex flex-wrap items-center gap-2 rounded-medium bg-danger/10 px-3 py-2">
                    <p className="text-sm flex-1 min-w-48">Delete {media.Part?.length > 1 ? "these files" : "this file"} from disk? This can't be undone.</p>
                    <Button size="sm" variant="light" onPress={() => setAsking(false)}>Keep</Button>
                    <Button size="sm" color="danger" onPress={() => {
                        setAsking(false);
                        onDelete!();
                    }}>Delete{size ? ` ${formatFileSize(size)}` : ""}</Button>
                </div>
            )}
        </li>
    );
}

/** A title to pick, with its poster. */
function PickRow({item, isSelected, role, onPress, hint}: {
    item: PlexMediaItem; isSelected: boolean; role: "checkbox" | "radio"; onPress: () => void; hint?: ReactNode;
}) {
    return (
        <button type="button" role={role} aria-checked={isSelected} onClick={onPress}
                className={`flex items-center gap-3 rounded-medium px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                    isSelected ? "bg-primary/10" : "hover:bg-content2"}`}>
            <Icon icon={role === "radio" ? (isSelected ? "mdi:radiobox-marked" : "mdi:radiobox-blank") : (isSelected ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline")}
                  width="20" className={isSelected ? "text-primary" : "text-default-400"}/>
            <span className="w-9 h-[54px] rounded-small overflow-hidden bg-content3 shrink-0">
                {item.thumb && <img src={plexThumb(item.ratingKey, item.thumb)} alt="" className="w-full h-full object-cover"/>}
            </span>
            <span className="min-w-0">
                <span className="block text-sm font-medium truncate">{item.title}{item.editionTitle ? ` · ${item.editionTitle}` : ""}</span>
                <span className="block text-xs text-default-500 truncate">{hint}</span>
            </span>
        </button>
    );
}

const about = (item: PlexMediaItem) =>
    [item.year, item.parentTitle, ...(item.Media ?? []).map(versionName)].filter(Boolean).join(" · ") || item.type;

const MERGEABLE = ["movie", "show", "artist", "album"];
const NOUN: Record<string, string> = {movie: "movie", show: "show", artist: "artist", album: "album"};

function MergeSection({item, onDone}: { item: PlexMediaItem; onDone: () => void }) {
    const [query, setQuery] = useState(item.title);
    const [picked, setPicked] = useState<Map<string, PlexMediaItem>>(new Map());
    const search = useSearch(useDebounced(query.trim(), 300));
    const {merge} = useVersionActions(item);
    const found = (search.data ?? []).flatMap(h => h.Metadata ?? [])
        .filter(i => i.type === item.type && i.ratingKey !== item.ratingKey && String(i.librarySectionID) === String(item.librarySectionID) && !picked.has(i.ratingKey));
    const toggle = (i: PlexMediaItem) => setPicked(old => {
        const next = new Map(old);
        if (!next.delete(i.ratingKey)) next.set(i.ratingKey, i);
        return next;
    });
    return (
        <section className="flex flex-col gap-3">
            <div>
                <h3 className="text-sm font-semibold">Merge with another {NOUN[item.type]}</h3>
                <p className="text-sm text-default-500">What you pick becomes part of {item.title}, which keeps its title and artwork.</p>
            </div>
            <Input aria-label="Find in this library" placeholder="Find in this library" value={query} onValueChange={setQuery} isClearable
                   startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}/>
            <div className="flex flex-col gap-1 max-h-64 overflow-y-auto">
                {[...picked.values(), ...found].map(i => (
                    <PickRow key={i.ratingKey} item={i} role="checkbox" isSelected={picked.has(i.ratingKey)} onPress={() => toggle(i)} hint={about(i)}/>
                ))}
                {!picked.size && !found.length && (
                    search.isFetching ? <Spinner size="sm" className="py-4"/>
                        : <p className="text-sm text-default-500 py-3">No other {NOUN[item.type]} in this library matches.</p>
                )}
            </div>
            <Button color="primary" variant="flat" className="self-start" isDisabled={!picked.size} isLoading={merge.isPending}
                    startContent={merge.isPending ? undefined : <Icon icon="mdi:call-merge" width="18"/>}
                    onPress={() => merge.mutate([...picked.values()], {onSuccess: onDone})}>
                {picked.size > 1 ? `Merge ${picked.size} in` : "Merge in"}
            </Button>
        </section>
    );
}

/** An item's versions: deleting one, splitting them into items, and merging other items in. */
export default function VersionsModal({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const {can} = useAuth();
    const {split, remove} = useVersionActions(item);
    const versions = item.Media ?? [];
    // A merged show keeps the folders of all its parts
    const folders = item.type === "show" ? item.Location?.length ?? 0 : 0;
    const edits = can("metadata.edit");
    const splits = edits && (versions.length > 1 || folders > 1);
    return (
        <Modal isOpen onClose={onClose} size="xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5 pr-12">
                    Versions
                    <span className="text-sm font-normal text-default-500 truncate">{item.grandparentTitle ? `${item.grandparentTitle} · ` : ""}{item.title}</span>
                </ModalHeader>
                <ModalBody className="gap-6 pb-6">
                    {versions.length > 0 && (
                        <ul className="rounded-large bg-content2/60 divide-y divide-white/[0.06]">
                            {versions.map(m => (
                                <VersionRow key={m.id} media={m} isDeleting={remove.isPending && remove.variables?.id === m.id}
                                            onDelete={can("media.delete") && versions.length > 1 ? () => remove.mutate(m) : undefined}/>
                            ))}
                        </ul>
                    )}
                    {folders > 1 && (
                        <ul className="rounded-large bg-content2/60 px-4 py-3 flex flex-col gap-1.5">
                            {item.Location!.map(l => <li key={l.path} className="text-xs font-mono break-all text-default-600">{l.path}</li>)}
                        </ul>
                    )}
                    {splits && (
                        <section className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-semibold">Split apart</h3>
                                <p className="text-sm text-default-500">Makes every {folders > 1 ? "folder" : "version"} an item of its own. No files change.</p>
                            </div>
                            <Button variant="flat" isLoading={split.isPending} startContent={split.isPending ? undefined : <Icon icon="mdi:call-split" width="18"/>}
                                    onPress={() => split.mutate(undefined, {onSuccess: onClose})}>Split apart</Button>
                        </section>
                    )}
                    {edits && MERGEABLE.includes(item.type) && <MergeSection item={item} onDone={onClose}/>}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}

/** Merge the selected items: which one keeps its title and artwork. */
export function MergeModal({items, onClose, onDone}: { items: PlexMediaItem[]; onClose: () => void; onDone: () => void }) {
    const [keep, setKeep] = useState(items[0]);
    const {merge} = useVersionActions(keep);
    return (
        <Modal isOpen onClose={onClose} backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>Merge {items.length} {NOUN[keep.type]}s into one?</ModalHeader>
                <ModalBody>
                    <p className="text-sm text-default-500">They become versions of a single item. Choose whose title and artwork stay.</p>
                    <div role="radiogroup" aria-label="Keep the title and artwork of" className="flex flex-col gap-1">
                        {items.map(i => <PickRow key={i.ratingKey} item={i} role="radio" isSelected={i === keep} onPress={() => setKeep(i)} hint={about(i)}/>)}
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isLoading={merge.isPending} onPress={() => merge.mutate(items.filter(i => i !== keep), {onSuccess: onDone})}>Merge</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
