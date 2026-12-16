import {useCallback, useEffect, useRef, useState} from "react";
import {Button, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence, motion} from "framer-motion";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {plexApi} from "../../lib/plex.ts";
import {isMusic} from "../../lib/music.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import type {ListSource} from "../../hooks/useLibraryBrowse.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {MergeModal} from "./VersionsModal.tsx";
import {AddToCollectionModal, AddToPlaylistModal} from "./SaveToListModal.tsx";

/**
 * Which items are selected, with click and shift-click range selection over
 * `source` (the list as shown). Only part of the list may be loaded; a range
 * or "select all" reads the rest.
 */
export function useSelection(source: ListSource) {
    const [active, setActive] = useState(false);
    const [selected, setSelected] = useState<Map<string, PlexMediaItem>>(new Map());
    const [loading, setLoading] = useState(false);
    // The last item clicked, where a shift-click range starts.
    const anchor = useRef<number | null>(null);
    // Leaving selection while items load drops what comes in late.
    const session = useRef(0);

    const exit = useCallback(() => {
        session.current++;
        setActive(false);
        setSelected(new Map());
        setLoading(false);
        anchor.current = null;
    }, []);

    useEffect(() => {
        if (!active) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !document.querySelector("[role=dialog]")) exit();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [active, exit]);

    const addRange = async (from: number, to: number) => {
        const mine = session.current;
        setLoading(true);
        try {
            const items = await source.load(from, to);
            if (mine === session.current) setSelected(prev => new Map([...prev, ...items.map(i => [i.ratingKey, i] as const)]));
        } catch (e) {
            if (mine === session.current) toast.error("Couldn't select everything", {description: e instanceof Error ? e.message : undefined});
        } finally {
            if (mine === session.current) setLoading(false);
        }
    };

    const toggle = (index: number, range: boolean) => {
        const item = source.itemAt(index);
        if (!item) return;
        const from = anchor.current;
        anchor.current = index;
        if (range && from != null) {
            void addRange(Math.min(from, index), Math.max(from, index));
            return;
        }
        setSelected(prev => {
            const next = new Map(prev);
            if (!next.delete(item.ratingKey)) next.set(item.ratingKey, item);
            return next;
        });
    };

    return {
        active,
        loading,
        start: () => setActive(true),
        exit,
        toggle,
        isSelected: (key: string) => selected.has(key),
        selectAll: () => void addRange(0, source.total - 1),
        clear: () => setSelected(new Map()),
        chosen: [...selected.values()],
    };
}

export type Selection = ReturnType<typeof useSelection>;

/** Checkbox layer over a card while selecting; a click toggles instead of opening. */
export function SelectOverlay({selection, index, item}: { selection: Selection; index: number; item: PlexMediaItem }) {
    if (!selection.active) return null;
    const on = selection.isSelected(item.ratingKey);
    return (
        <button type="button" role="checkbox" aria-checked={on} aria-label={`Select ${item.title}`}
                onClick={(e) => selection.toggle(index, e.shiftKey)}
                className={`absolute inset-x-0 top-0 z-10 rounded-xl ${item.type === "track" ? "bottom-0" : isMusic(item) ? "aspect-square" : "aspect-[2/3]"} transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    on ? "ring-2 ring-primary bg-primary/15" : "hover:bg-white/5"}`}>
            <span className={`absolute top-2 ${item.type === "track" ? "right-2" : "left-2"} w-6 h-6 rounded-md flex items-center justify-center ring-1 transition-colors ${
                on ? "bg-primary ring-primary text-black" : "bg-black/60 ring-white/40 text-transparent"}`}>
                <Icon icon="mdi:check-bold" width="16"/>
            </span>
        </button>
    );
}

/** Run `fn` over every item, a few at a time, and report how many failed. */
async function forEach(items: PlexMediaItem[], fn: (i: PlexMediaItem) => Promise<unknown>): Promise<number> {
    let failed = 0;
    for (let i = 0; i < items.length; i += 6) {
        const results = await Promise.allSettled(items.slice(i, i + 6).map(fn));
        failed += results.filter(r => r.status === "rejected").length;
    }
    return failed;
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : one + "s"}`;

/** The floating bar shown while selecting: count, select all, and bulk actions. */
export default function SelectionBar({selection, total}: { selection: Selection; total: number }) {
    const qc = useQueryClient();
    const {can, isGuest} = useAuth();
    const [dialog, setDialog] = useState<"playlist" | "collection" | "merge" | null>(null);
    const [busy, setBusy] = useState(false);
    const items = selection.chosen;
    const count = items.length;
    const collectable = items.length > 0 && items.every(i => i.type === "movie" || i.type === "show")
        && new Set(items.map(i => i.librarySectionID)).size <= 1;

    const mergeable = can("metadata.edit") && count > 1 && count <= 51 && ["movie", "show", "artist", "album"].includes(items[0].type)
        && items.every(i => i.type === items[0].type && i.librarySectionID === items[0].librarySectionID);

    const run = async (label: string, done: string, fn: (i: PlexMediaItem) => Promise<unknown>, refresh = true) => {
        setBusy(true);
        const id = toast.loading(`${label} ${plural(count, "item")}…`);
        const failed = await forEach(items, fn);
        setBusy(false);
        if (failed) toast.error(`${done} ${plural(count - failed, "item")}; ${failed} failed`, {id});
        else toast.success(`${done} ${plural(count, "item")}`, {id});
        if (refresh) qc.invalidateQueries({queryKey: ["plex"]});
    };

    const onAction = (key: string) => {
        switch (key) {
            case "watched":
                return run("Marking", "Marked watched:", i => plexApi.scrobble(i.ratingKey));
            case "unwatched":
                return run("Marking", "Marked unwatched:", i => plexApi.unscrobble(i.ratingKey));
            case "refresh":
                return run("Refreshing", "Refreshing", i => plexApi.refreshItem(i.ratingKey), false);
            case "merge":
                return setDialog("merge");
            case "analyze":
                return run("Analyzing", "Analyzing", i => plexApi.analyzeItem(i.ratingKey), false);
        }
    };

    return (
        <>
            <AnimatePresence>
                {selection.active && (
                    <motion.div initial={{y: 40, opacity: 0}} animate={{y: 0, opacity: 1}} exit={{y: 40, opacity: 0}} transition={{duration: 0.18}}
                                role="toolbar" aria-label="Selected items"
                                className="fixed bottom-[calc(1.5rem+var(--music-bar))] left-1/2 -translate-x-1/2 z-40 flex items-center gap-1 rounded-full glass ring-1 ring-white/10 shadow-2xl px-2 py-1.5 max-w-[calc(100vw-2rem)]">
                        <Tooltip content="Stop selecting (Esc)" delay={500} closeDelay={0}>
                            <Button isIconOnly size="sm" radius="full" variant="light" aria-label="Stop selecting" onPress={selection.exit}>
                                <Icon icon="mdi:close" width="18"/>
                            </Button>
                        </Tooltip>
                        <span className="px-2 text-sm font-semibold tabular-nums whitespace-nowrap" aria-live="polite">
                            {count.toLocaleString()} selected
                        </span>
                        <Button size="sm" radius="full" variant="light" className="text-default-500 hidden sm:inline-flex" isLoading={selection.loading}
                                onPress={count === total ? selection.clear : selection.selectAll}>
                            {count === total ? "Clear" : `Select all ${total.toLocaleString()}`}
                        </Button>
                        <span className="w-px h-5 bg-white/10 mx-1"/>
                        {!isGuest && (
                            <Button size="sm" radius="full" variant="flat" isDisabled={!count || busy}
                                    startContent={<Icon icon="mdi:playlist-plus" width="16"/>} onPress={() => setDialog("playlist")}>
                                <span className="hidden sm:inline">Playlist</span>
                            </Button>
                        )}
                        {can("collections.manage") && (
                            <Tooltip content={collectable || !count ? "Add to a collection" : "Pick movies or shows from one library"} delay={400} closeDelay={0}>
                                <span>
                                    <Button size="sm" radius="full" variant="flat" isDisabled={!collectable || busy}
                                            startContent={<Icon icon="mdi:folder-multiple-image" width="16"/>} onPress={() => setDialog("collection")}>
                                        <span className="hidden sm:inline">Collection</span>
                                    </Button>
                                </span>
                            </Tooltip>
                        )}
                        <Dropdown placement="top-end">
                            <DropdownTrigger>
                                <Button isIconOnly size="sm" radius="full" variant="flat" aria-label="More actions" isDisabled={!count || busy || isGuest}
                                        isLoading={busy}>
                                    <Icon icon="mdi:dots-horizontal" width="18"/>
                                </Button>
                            </DropdownTrigger>
                            <DropdownMenu aria-label="Bulk actions" onAction={k => void onAction(String(k))}
                                          disabledKeys={[...(can("metadata.edit") ? [] : ["refresh", "analyze"]), ...(mergeable ? [] : ["merge"]), ...(items.some(isMusic) ? ["watched", "unwatched"] : [])]}>
                                <DropdownSection title="Your watch status" showDivider>
                                    <DropdownItem key="watched" startContent={<Icon icon="mdi:eye-check-outline" width="18"/>}>Mark as watched</DropdownItem>
                                    <DropdownItem key="unwatched" startContent={<Icon icon="mdi:eye-off-outline" width="18"/>}>Mark as unwatched</DropdownItem>
                                </DropdownSection>
                                <DropdownSection title="Plex">
                                    <DropdownItem key="refresh" startContent={<Icon icon="mdi:database-refresh-outline" width="18"/>}
                                                  description="Fetch details and artwork again">
                                        Refresh metadata
                                    </DropdownItem>
                                    <DropdownItem key="analyze" startContent={<Icon icon="mdi:chart-timeline-variant" width="18"/>}
                                                  description="Read the files' streams and bitrate">
                                        Analyze
                                    </DropdownItem>
                                    <DropdownItem key="merge" startContent={<Icon icon="mdi:call-merge" width="18"/>}
                                                  description={mergeable ? "Make them versions of one item" : "Pick two or more of the same kind"}>
                                        Merge
                                    </DropdownItem>
                                </DropdownSection>
                            </DropdownMenu>
                        </Dropdown>
                    </motion.div>
                )}
            </AnimatePresence>
            {dialog === "playlist" && <AddToPlaylistModal isOpen onClose={() => setDialog(null)} items={items}/>}
            {dialog === "merge" && items.length > 1 && <MergeModal items={items} onClose={() => setDialog(null)} onDone={() => {
                setDialog(null);
                selection.exit();
            }}/>}
            {dialog === "collection" && <AddToCollectionModal isOpen onClose={() => setDialog(null)} items={items}/>}
        </>
    );
}
