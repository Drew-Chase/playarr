import {type ReactNode, useEffect, useMemo, useState} from "react";
import {useNavigate, useParams} from "react-router-dom";
import {
    Button,
    Dropdown,
    DropdownItem,
    DropdownMenu,
    DropdownTrigger,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Spinner,
    Textarea,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Reorder, useDragControls} from "framer-motion";
import {useEdgeAutoScroll} from "../hooks/useEdgeAutoScroll.ts";
import {toast} from "sonner";
import {usePlaylistItems, usePlaylistMetadata} from "../hooks/usePlex.ts";
import {usePlaylistEdits} from "../hooks/useLibraryEdits.ts";
import Cover from "../components/music/Cover.tsx";
import {isMusic, music, musicPath, trackArtist, useMusic} from "../lib/music.ts";
import {formatDuration, formatTimestamp, plexImage, shuffleArray} from "../lib/utils.ts";
import {usePlayer} from "../providers/PlayerProvider.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";
import type {PlexMediaItem, PlexPlaylist} from "../lib/types.ts";
import SmartListModal from "../components/media/SmartListModal.tsx";
import {parseSmartContent} from "../lib/smart.ts";

/* Dialogs ───────────────────────────────────────────────────────────────── */

function EditPlaylistModal({playlist, onClose}: { playlist: PlexPlaylist; onClose: () => void }) {
    const {edit} = usePlaylistEdits();
    const [title, setTitle] = useState(playlist.title);
    const [summary, setSummary] = useState(playlist.summary ?? "");
    const changed = title.trim() !== playlist.title || summary !== (playlist.summary ?? "");

    const save = () => {
        if (!changed) return onClose();
        edit.mutate({
            id: playlist.ratingKey,
            changes: {
                ...(title.trim() !== playlist.title ? {title: title.trim()} : {}),
                ...(summary !== (playlist.summary ?? "") ? {summary} : {}),
            },
        }, {onSuccess: onClose});
    };

    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur">
            <ModalContent>
                <form onSubmit={(e) => {
                    e.preventDefault();
                    save();
                }}>
                    <ModalHeader>Edit playlist</ModalHeader>
                    <ModalBody className="gap-4">
                        <Input
                            id="playlist-title"
                            label="Name"
                            labelPlacement="outside"
                            placeholder="Playlist name"
                            value={title}
                            onValueChange={setTitle}
                            maxLength={200}
                            isRequired
                            autoFocus
                        />
                        <Textarea
                            id="playlist-summary"
                            label="Description"
                            labelPlacement="outside"
                            placeholder="What's this playlist for?"
                            value={summary}
                            onValueChange={setSummary}
                            minRows={3}
                        />
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button type="submit" color="primary" isLoading={edit.isPending} isDisabled={!title.trim()}>Save</Button>
                    </ModalFooter>
                </form>
            </ModalContent>
        </Modal>
    );
}

function DeletePlaylistModal({playlist, onClose, onDeleted}: { playlist: PlexPlaylist; onClose: () => void; onDeleted: () => void }) {
    const {remove} = usePlaylistEdits();
    return (
        <Modal isOpen onClose={onClose} size="sm" backdrop="blur">
            <ModalContent>
                <ModalHeader>Delete "{playlist.title}"?</ModalHeader>
                <ModalBody>
                    <p className="text-sm text-default-500">
                        The playlist is removed from Plex for good. What's in it stays in your library.
                    </p>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="danger" isLoading={remove.isPending} onPress={() => remove.mutate(playlist.ratingKey, {onSuccess: onDeleted})}>
                        Delete playlist
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/* Rows ──────────────────────────────────────────────────────────────────── */

function rowText(item: PlexMediaItem): { title: string; sub: string } {
    if (item.type === "episode") {
        const code = `S${String(item.parentIndex ?? 0).padStart(2, "0")}E${String(item.index ?? 0).padStart(2, "0")}`;
        return {title: item.grandparentTitle ?? item.title, sub: `${code} · ${item.title}`};
    }
    if (item.type === "track") return {title: item.title, sub: [trackArtist(item), item.parentTitle].filter(Boolean).join(" · ")};
    return {title: item.title, sub: item.year ? String(item.year) : item.type};
}

function PlaylistRow({item, position, handle, actions, onOpen, onPlay}: {
    item: PlexMediaItem;
    position: number;
    handle?: ReactNode;
    actions?: ReactNode;
    onOpen: () => void;
    onPlay: () => void;
}) {
    const {title, sub} = rowText(item);
    const track = item.type === "track";
    const current = useMusic(s => track && s.queue[s.index]?.track.ratingKey === item.ratingKey);
    const art = item.type === "episode" ? (item.thumb || item.art) : (item.art || item.thumb);
    const progress = item.viewOffset && item.duration ? (item.viewOffset / item.duration) * 100 : 0;

    return (
        <div className="group flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5 transition-colors">
            {handle}
            <span className="w-7 shrink-0 text-right text-sm tabular-nums text-default-500">{position}</span>
            <button
                type="button"
                onClick={onPlay}
                aria-label={`Play ${title}`}
                className={`relative ${track ? "w-12 aspect-square" : "w-28 sm:w-36 aspect-video"} shrink-0 rounded-lg overflow-hidden bg-content2 ring-1 ring-white/5 focus-visible:outline-2 focus-visible:outline-primary`}
            >
                {track ? <Cover item={item} size={96}/> : art && <img src={plexImage(art, 288, 162)} alt="" loading="lazy" className="w-full h-full object-cover"/>}
                <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/40 transition-colors">
                    <Icon noobserver icon="mdi:play-circle" width={track ? 24 : 32} className="text-white opacity-0 group-hover:opacity-100 transition-opacity"/>
                </span>
                {progress > 0 && (
                    <span className="absolute bottom-0 left-0 h-1 bg-primary" style={{width: `${progress}%`}}/>
                )}
            </button>
            <button type="button" onClick={onOpen} className="flex-1 min-w-0 text-left focus-visible:outline-2 focus-visible:outline-primary rounded">
                <span className="flex items-center gap-1.5">
                    <span className={`block truncate font-semibold ${current ? "text-primary" : ""}`}>{title}</span>
                    {!track && !!item.viewCount && !progress && <Icon noobserver icon="mdi:check-circle" width="16" className="text-primary shrink-0" aria-label="Watched"/>}
                </span>
                <span className="block truncate text-sm text-default-500">{sub}</span>
            </button>
            {item.duration > 0 && (
                <span className="hidden sm:block text-sm tabular-nums text-default-500 shrink-0">{track ? formatTimestamp(item.duration) : formatDuration(item.duration)}</span>
            )}
            {actions}
        </div>
    );
}

function DraggableRow({item, onDragEnd, children}: {
    item: PlexMediaItem;
    onDragEnd: () => void;
    children: (handle: ReactNode) => ReactNode;
}) {
    const controls = useDragControls();
    // Scroll the page while the row is held near the top (below the nav bar) or bottom
    const autoScroll = useEdgeAutoScroll({insetTop: 64});
    const {title} = rowText(item);
    return (
        <Reorder.Item
            value={item}
            dragListener={false}
            dragControls={controls}
            onDragEnd={onDragEnd}
            className="relative list-none rounded-xl bg-background"
            whileDrag={{scale: 1.01, zIndex: 20, boxShadow: "0 24px 48px -16px rgba(0,0,0,0.8), 0 0 0 1px rgba(28,231,131,0.45)"}}
        >
            {children(
                <button
                    type="button"
                    aria-label={`Drag to reorder ${title}`}
                    onPointerDown={(e) => {
                        controls.start(e);
                        autoScroll.start(e);
                    }}
                    className="self-stretch w-6 shrink-0 flex items-center justify-center rounded-lg text-default-400 hover:text-foreground hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none"
                >
                    <Icon noobserver icon="mdi:drag-vertical" width="20"/>
                </button>,
            )}
        </Reorder.Item>
    );
}

/* Page ──────────────────────────────────────────────────────────────────── */

export default function Playlist() {
    const {id = ""} = useParams<{ id: string }>();
    const navigate = useNavigate();
    const {isGuest} = useAuth();
    const {addToQueue, clearQueue} = usePlayer();
    const {data: playlist, isLoading: metaLoading} = usePlaylistMetadata(id);
    const {data: items, isLoading: itemsLoading} = usePlaylistItems(id);
    const {removeItem, move} = usePlaylistEdits();
    const [dialog, setDialog] = useState<"edit" | "rules" | "delete" | null>(null);

    // Local order while dragging; follows the server list otherwise.
    const [order, setOrder] = useState<PlexMediaItem[]>([]);
    useEffect(() => setOrder(items ?? []), [items]);

    const canEdit = !isGuest && !!playlist && !playlist.smart;
    const totalDuration = useMemo(() => (items ?? []).reduce((sum, i) => sum + (i.duration || 0), 0), [items]);

    const audio = playlist?.playlistType === "audio";
    const open = (item: PlexMediaItem) => navigate(isMusic(item) ? musicPath(item) : `/detail/${item.ratingKey}`);

    const play = (list: PlexMediaItem[], start = 0, label?: string) => {
        if (list.length === 0) return;
        // The bar shows what's on, and the whole list stays in reach
        if (audio) return music.play(list, start);
        clearQueue();
        const queue = list.slice(start);
        addToQueue(queue);
        navigate(`/player/${queue[0].ratingKey}?from=${encodeURIComponent(`/playlist/${id}`)}`);
        if (label) toast.success(label);
    };

    /** Persist a move of `item` to its place in `next` (the list as now shown). */
    const commitMove = (item: PlexMediaItem, next: PlexMediaItem[]) => {
        if (item.playlistItemID == null) return;
        const before = (items ?? []).findIndex(i => i.playlistItemID === item.playlistItemID);
        const after = next.findIndex(i => i.playlistItemID === item.playlistItemID);
        if (before === after) return;
        move.mutate({id, playlistItemId: item.playlistItemID, after: after > 0 ? next[after - 1].playlistItemID : undefined, order: next});
    };

    const moveBy = (item: PlexMediaItem, to: number) => {
        const next = order.filter(i => i !== item);
        next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
        setOrder(next);
        commitMove(item, next);
    };

    if (metaLoading || itemsLoading) {
        return <div className="flex justify-center items-center h-64"><Spinner size="lg"/></div>;
    }
    if (!playlist) {
        return <p className="text-center text-default-400 py-12">Playlist not found</p>;
    }

    const artSource = playlist.composite || playlist.thumb;

    const rowActions = (item: PlexMediaItem, index: number) => canEdit && item.playlistItemID != null ? (
        <Dropdown placement="bottom-end">
            <DropdownTrigger>
                <Button isIconOnly variant="light" radius="full" size="sm" aria-label={`Options for ${rowText(item).title}`} className="shrink-0">
                    <Icon noobserver icon="mdi:dots-vertical" width="20"/>
                </Button>
            </DropdownTrigger>
            <DropdownMenu
                aria-label="Playlist item actions"
                disabledKeys={[...(index === 0 ? ["top", "up"] : []), ...(index === order.length - 1 ? ["down"] : [])]}
                onAction={(key) => {
                    if (key === "play-from") play(order, index);
                    if (key === "top") moveBy(item, 0);
                    if (key === "up") moveBy(item, index - 1);
                    if (key === "down") moveBy(item, index + 1);
                    if (key === "remove") removeItem.mutate({id, playlistItemId: item.playlistItemID!});
                }}
            >
                <DropdownItem key="play-from" startContent={<Icon icon="mdi:play" width="18"/>}>Play from here</DropdownItem>
                <DropdownItem key="top" startContent={<Icon icon="mdi:arrow-collapse-up" width="18"/>}>Move to top</DropdownItem>
                <DropdownItem key="up" startContent={<Icon icon="mdi:arrow-up" width="18"/>}>Move up</DropdownItem>
                <DropdownItem key="down" startContent={<Icon icon="mdi:arrow-down" width="18"/>}>Move down</DropdownItem>
                <DropdownItem key="remove" className="text-danger" color="danger" startContent={<Icon icon="mdi:playlist-remove" width="18"/>}>
                    Remove from playlist
                </DropdownItem>
            </DropdownMenu>
        </Dropdown>
    ) : null;

    return (
        <div>
            {/* Hero background */}
            <div className="relative w-full h-[40vh] -mt-16 min-h-[400px]">
                {artSource ? (
                    <div className="absolute inset-0 bg-cover bg-center" style={{backgroundImage: `url(${plexImage(artSource, 1920, 1080)})`}}/>
                ) : (
                    <div className="absolute inset-0 bg-content2"/>
                )}
                <div className="absolute inset-x-0 top-0 h-48 hero-gradient-top"/>
                <div className="absolute inset-0 hero-gradient-bottom"/>
                <div className="absolute inset-0 hero-gradient-left opacity-40"/>
            </div>

            <div className="relative z-10 -mt-48 px-6 md:px-12 lg:px-16 max-w-6xl">
                <div className="flex items-center gap-3 mb-2">
                    <Icon icon={playlist.smart ? "mdi:playlist-star" : "mdi:playlist-play"} width="32" className="text-primary shrink-0"/>
                    <h1 className="text-3xl font-bold min-w-0 break-words">{playlist.title}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-default-400 text-sm mb-3">
                    <span>{items?.length ?? 0} {items?.length === 1 ? "item" : "items"}</span>
                    {totalDuration > 0 && <span>{formatDuration(totalDuration)}</span>}
                    {playlist.smart && <span>Smart playlist</span>}
                </div>
                {playlist.summary && <p className="text-default-500 max-w-2xl mb-4 whitespace-pre-line">{playlist.summary}</p>}

                <div className="flex flex-wrap gap-3 mb-8">
                    {order.length > 0 && (
                        <>
                            <Button color="primary" startContent={<Icon icon="mdi:play" width="18"/>} onPress={() => play(order, 0, `Playing ${order.length} items`)}>
                                Play All
                            </Button>
                            <Button variant="flat" startContent={<Icon icon="mdi:shuffle-variant" width="18"/>} onPress={() => audio ? music.play(order, 0, true) : play(shuffleArray(order), 0, `Shuffling ${order.length} items`)}>
                                Shuffle
                            </Button>
                        </>
                    )}
                    {!isGuest && (
                        <>
                            <Button variant="flat" startContent={<Icon icon="mdi:pencil" width="18"/>} onPress={() => setDialog("edit")}>
                                Edit
                            </Button>
                            {playlist.smart && (
                                <Button variant="flat" startContent={<Icon icon="mdi:filter-cog-outline" width="18"/>} onPress={() => setDialog("rules")}>
                                    Edit rules
                                </Button>
                            )}
                            <Button variant="flat" color="danger" startContent={<Icon icon="mdi:trash-can-outline" width="18"/>} onPress={() => setDialog("delete")}>
                                Delete
                            </Button>
                        </>
                    )}
                </div>

                {order.length === 0 ? (
                    <div className="flex flex-col items-center text-center py-16 gap-2">
                        <Icon icon="mdi:playlist-plus" width="40" className="text-default-400"/>
                        <p className="font-semibold">This playlist is empty</p>
                        <p className="text-sm text-default-500">Use "Add to Playlist…" on {audio ? "any artist, album or track" : "any movie or episode"} to add it here.</p>
                    </div>
                ) : canEdit ? (
                    <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-1 m-0 p-0">
                        {order.map((item, index) => (
                            <DraggableRow key={item.playlistItemID ?? item.ratingKey} item={item} onDragEnd={() => commitMove(item, order)}>
                                {(handle) => (
                                    <PlaylistRow
                                        item={item}
                                        position={index + 1}
                                        handle={handle}
                                        actions={rowActions(item, index)}
                                        onOpen={() => open(item)}
                                        onPlay={() => play(order, index)}
                                    />
                                )}
                            </DraggableRow>
                        ))}
                    </Reorder.Group>
                ) : (
                    <div className="flex flex-col gap-1">
                        {order.map((item, index) => (
                            <PlaylistRow
                                key={item.playlistItemID ?? item.ratingKey}
                                item={item}
                                position={index + 1}
                                onOpen={() => open(item)}
                                onPlay={() => play(order, index)}
                            />
                        ))}
                    </div>
                )}

                <div className="h-8"/>
            </div>

            {dialog === "edit" && <EditPlaylistModal playlist={playlist} onClose={() => setDialog(null)}/>}
            {dialog === "rules" && (
                <SmartListModal kind="playlist" onClose={() => setDialog(null)}
                                existing={{id: playlist.ratingKey, title: playlist.title, filter: parseSmartContent(playlist.content)}}/>
            )}
            {dialog === "delete" && (
                <DeletePlaylistModal playlist={playlist} onClose={() => setDialog(null)} onDeleted={() => navigate("/")}/>
            )}
        </div>
    );
}
