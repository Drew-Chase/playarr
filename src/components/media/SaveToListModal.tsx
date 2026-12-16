import {useMemo, useState} from "react";
import {Button, Input, Modal, ModalBody, ModalContent, ModalHeader, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useLibraryCollections, useMetadata, usePlaylists} from "../../hooks/usePlex.ts";
import {useCollectionEdits, usePlaylistEdits} from "../../hooks/useLibraryEdits.ts";
import {isMusic} from "../../lib/music.ts";
import {plexImage} from "../../lib/utils.ts";
import type {PlexMediaItem} from "../../lib/types.ts";

interface ListEntry {
    id: string;
    title: string;
    thumb?: string;
    count?: number;
    /** The items are already in this list (collections only; Plex does not report playlist membership). */
    contains?: boolean;
}

/**
 * The shared body of the playlist and collection pickers: a search box, a
 * "New …" row that turns into a name field, and the lists to choose from.
 */
function ListPicker({noun, entries, isLoading, busyId, isCreating, onPick, onCreate}: {
    noun: "playlist" | "collection";
    entries: ListEntry[];
    isLoading: boolean;
    busyId: string | null;
    isCreating: boolean;
    onPick: (entry: ListEntry) => void;
    onCreate: (title: string) => void;
}) {
    const [query, setQuery] = useState("");
    const [newTitle, setNewTitle] = useState<string | null>(null);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? entries.filter(e => e.title.toLowerCase().includes(q)) : entries;
    }, [entries, query]);

    const submitNew = () => {
        const title = newTitle?.trim();
        if (title) onCreate(title);
    };

    return (
        <div className="flex flex-col gap-3 pb-4">
            {entries.length > 6 && (
                <Input
                    id={`${noun}-picker-search`}
                    aria-label={`Search ${noun}s`}
                    placeholder={`Search your ${noun}s`}
                    value={query}
                    onValueChange={setQuery}
                    startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}
                    isClearable
                    onClear={() => setQuery("")}
                />
            )}

            {newTitle === null ? (
                <button
                    type="button"
                    onClick={() => setNewTitle(query.trim())}
                    className="flex items-center gap-3 rounded-medium px-2 py-2 min-h-11 text-left hover:bg-content2 focus-visible:outline-2 focus-visible:outline-primary transition-colors"
                >
                    <span className="w-11 h-11 rounded-small bg-primary/15 text-primary flex items-center justify-center shrink-0">
                        <Icon icon="mdi:plus" width="22"/>
                    </span>
                    <span className="font-medium">New {noun}</span>
                </button>
            ) : (
                <form
                    className="flex items-center gap-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        submitNew();
                    }}
                >
                    <Input
                        id={`${noun}-picker-new-title`}
                        autoFocus
                        aria-label={`New ${noun} name`}
                        placeholder={`Name the ${noun}`}
                        value={newTitle}
                        onValueChange={setNewTitle}
                        maxLength={200}
                        onKeyDown={(e) => {
                            if (e.key === "Escape") {
                                e.stopPropagation();
                                setNewTitle(null);
                            }
                        }}
                    />
                    <Button type="submit" color="primary" isLoading={isCreating} isDisabled={!newTitle.trim()}>
                        Create
                    </Button>
                </form>
            )}

            <div className="flex flex-col max-h-[50vh] overflow-y-auto -mx-1 px-1">
                {isLoading ? (
                    <div className="flex justify-center py-6"><Spinner size="sm"/></div>
                ) : shown.length === 0 ? (
                    <p className="text-sm text-default-500 py-4 text-center">
                        {entries.length === 0 ? `You have no ${noun}s yet.` : `No ${noun}s match "${query}".`}
                    </p>
                ) : shown.map(entry => (
                    <button
                        key={entry.id}
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => onPick(entry)}
                        className="flex items-center gap-3 rounded-medium px-2 py-2 min-h-11 text-left hover:bg-content2 focus-visible:outline-2 focus-visible:outline-primary transition-colors disabled:opacity-60"
                    >
                        <span className="w-11 h-11 rounded-small bg-content3 overflow-hidden shrink-0 flex items-center justify-center">
                            {entry.thumb
                                ? <img src={plexImage(entry.thumb, 88, 88)} alt="" className="w-full h-full object-cover" loading="lazy"/>
                                : <Icon icon={noun === "playlist" ? "mdi:playlist-play" : "mdi:folder-multiple-image"} width="20" className="text-default-400"/>}
                        </span>
                        <span className="flex-1 min-w-0">
                            <span className="block truncate font-medium">{entry.title}</span>
                            {entry.count != null && (
                                <span className="block text-xs text-default-500">{entry.count} {entry.count === 1 ? "item" : "items"}</span>
                            )}
                        </span>
                        {busyId === entry.id ? (
                            <Spinner size="sm"/>
                        ) : entry.contains ? (
                            <Icon icon="mdi:check-circle" width="22" className="text-primary" aria-label="Already added"/>
                        ) : (
                            <Icon icon="mdi:plus-circle-outline" width="22" className="text-default-400"/>
                        )}
                    </button>
                ))}
            </div>
        </div>
    );
}

function describe(items: PlexMediaItem[]): string {
    if (items.length !== 1) return `${items.length} items`;
    const item = items[0];
    if (item.type === "episode" && item.grandparentTitle) return `${item.grandparentTitle}: ${item.title}`;
    if ((item.type === "season" || item.type === "album") && item.parentTitle) return `${item.parentTitle}: ${item.title}`;
    return item.title;
}

interface PickerProps {
    isOpen: boolean;
    onClose: () => void;
    items: PlexMediaItem[];
}

/** Add one or more items to one of the user's playlists, or to a new one. */
export function AddToPlaylistModal({isOpen, onClose, items}: PickerProps) {
    // Plex keeps music and video apart
    const kind = isMusic(items[0]) ? "audio" : "video";
    const {data: playlists, isLoading} = usePlaylists(kind);
    const {create, add} = usePlaylistEdits();
    const [busyId, setBusyId] = useState<string | null>(null);
    const ratingKeys = items.map(i => i.ratingKey);

    const entries: ListEntry[] = (playlists ?? [])
        .filter(p => !p.playlistType || p.playlistType === kind)
        .map(p => ({id: p.ratingKey, title: p.title, thumb: p.composite || p.thumb, count: p.leafCount}));

    return (
        <Modal isOpen={isOpen} onClose={onClose} size="md" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5 pr-10">
                    <span>Add to playlist</span>
                    <span className="text-sm font-normal text-default-500 truncate">{describe(items)}</span>
                </ModalHeader>
                <ModalBody>
                    <ListPicker
                        noun="playlist"
                        entries={entries}
                        isLoading={isLoading}
                        busyId={busyId}
                        isCreating={create.isPending}
                        onCreate={(title) => create.mutate({title, ratingKeys, kind}, {onSuccess: onClose})}
                        onPick={(entry) => {
                            setBusyId(entry.id);
                            add.mutate({id: entry.id, title: entry.title, ratingKeys}, {
                                onSuccess: onClose,
                                onSettled: () => setBusyId(null),
                            });
                        }}
                    />
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}

/**
 * Add a movie or show to a collection in its library, or take it out of one.
 * Admin only: collections are shared by everyone who can see the library.
 */
export function AddToCollectionModal({isOpen, onClose, items}: PickerProps) {
    const first = items[0];
    // Cards from hubs may lack the section id and collection tags; the full metadata has both.
    const {data: full} = useMetadata(isOpen && items.length === 1 && first ? first.ratingKey : "");
    const sectionId = String(full?.librarySectionID ?? first?.librarySectionID ?? "");
    const {data: collections, isLoading} = useLibraryCollections(isOpen ? sectionId : "");
    const {create, add, removeItem} = useCollectionEdits();
    const [busyId, setBusyId] = useState<string | null>(null);
    const ratingKeys = items.map(i => i.ratingKey);
    const itemType = first?.type === "show" ? "show" : "movie";

    const memberOf = new Set(items.length === 1 ? (full?.Collection ?? first?.Collection ?? []).map(c => c.tag.toLowerCase()) : []);
    const entries: ListEntry[] = (collections ?? []).map(c => ({
        id: c.ratingKey,
        title: c.title,
        thumb: c.thumb,
        count: c.childCount,
        contains: memberOf.has(c.title.toLowerCase()),
    }));

    return (
        <Modal isOpen={isOpen} onClose={onClose} size="md" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5 pr-10">
                    <span>Collections</span>
                    <span className="text-sm font-normal text-default-500 truncate">{describe(items)}</span>
                </ModalHeader>
                <ModalBody>
                    {!sectionId ? (
                        <div className="flex justify-center py-6"><Spinner size="sm"/></div>
                    ) : (
                        <ListPicker
                            noun="collection"
                            entries={entries}
                            isLoading={isLoading}
                            busyId={busyId}
                            isCreating={create.isPending}
                            onCreate={(title) => create.mutate({sectionId, title, itemType, ratingKeys}, {onSuccess: onClose})}
                            onPick={(entry) => {
                                setBusyId(entry.id);
                                const done = {onSettled: () => setBusyId(null)};
                                if (entry.contains && first) {
                                    removeItem.mutate({id: entry.id, title: entry.title, sectionId, ratingKey: first.ratingKey}, done);
                                } else {
                                    add.mutate({id: entry.id, title: entry.title, sectionId, ratingKeys}, done);
                                }
                            }}
                        />
                    )}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
