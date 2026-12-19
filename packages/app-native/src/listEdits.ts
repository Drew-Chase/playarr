// Editing playlists and collections without their screens, as the web's
// hooks/useLibraryEdits.ts and its Playlist and Collection pages do it:
// rename a playlist and change its description, move and remove its items
// (both shown at once and put back if Plex says no), delete it; take titles
// out of a collection, delete it, and read and save its settings (how the
// library shows it, how its titles are sorted, where Plex features it).
// Each app draws the controls; the phone can build on these too.
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type CollectionSettings, plexApi, type PlexMediaItem, smartApi} from "@playarr/core";
import {toast} from "@playarr/ui-native";

const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/* Playlists ─────────────────────────────────────────────────────────────── */

const itemsKey = (id: string) => ["plex", "playlist", id, "items"];

/**
 * `list` with `item` moved to `to` (its index in the new list), and the
 * playlist item it now follows (undefined at the top), which is what Plex's
 * move takes.
 */
export function movePlaylistOrder(list: PlexMediaItem[], item: PlexMediaItem, to: number): { order: PlexMediaItem[]; after?: number } {
    // By its place in the playlist: `item` may be an older copy than the list's (a refetch came in)
    const same = (i: PlexMediaItem) => item.playlistItemID != null ? i.playlistItemID === item.playlistItemID : i === item;
    const order = list.filter(i => !same(i));
    const at = Math.max(0, Math.min(to, order.length));
    order.splice(at, 0, item);
    return {order, after: at > 0 ? order[at - 1].playlistItemID : undefined};
}

/** Changes to one of the signed-in user's playlists. Each refreshes what it touches. */
export function usePlaylistEdits() {
    const qc = useQueryClient();
    const refreshList = () => qc.invalidateQueries({queryKey: ["plex", "playlists"]});
    const refreshOne = (id: string) => Promise.all([qc.invalidateQueries({queryKey: ["plex", "playlist", id]}), refreshList()]);

    /** A new name or description. */
    const edit = useMutation({
        mutationFn: ({id, changes}: { id: string; changes: { title?: string; summary?: string } }) => plexApi.editPlaylist(id, changes),
        onSuccess: (_, {id}) => {
            void refreshOne(id);
            toast.success("Playlist updated");
        },
        onError: e => toast.error(`Could not update the playlist: ${message(e)}`),
    });

    /**
     * Delete the playlist. Its own queries are left to expire: removing them
     * while its screen still shows refetches the deleted playlist (a 404).
     */
    const remove = useMutation({
        mutationFn: (id: string) => plexApi.deletePlaylist(id),
        onSuccess: () => {
            void refreshList();
            toast.success("Playlist deleted");
        },
        onError: e => toast.error(`Could not delete the playlist: ${message(e)}`),
    });

    /** Take one entry out. The list changes at once and comes back if Plex refuses. */
    const removeItem = useMutation({
        mutationFn: ({id, playlistItemId}: { id: string; playlistItemId: number; title?: string }) => plexApi.removeFromPlaylist(id, playlistItemId),
        onMutate: async ({id, playlistItemId}) => {
            await qc.cancelQueries({queryKey: itemsKey(id)});
            const previous = qc.getQueryData<PlexMediaItem[]>(itemsKey(id));
            qc.setQueryData<PlexMediaItem[]>(itemsKey(id), items => items?.filter(i => i.playlistItemID !== playlistItemId));
            return {previous};
        },
        onSuccess: (_, {title}) => toast.success(title ? `Removed ${title}` : "Removed from the playlist"),
        onError: (e, {id}, ctx) => {
            if (ctx?.previous) qc.setQueryData(itemsKey(id), ctx.previous);
            toast.error(`Could not remove the item: ${message(e)}`);
        },
        onSettled: (_, __, {id}) => refreshOne(id),
    });

    /** Save a new place for one entry; `order` is the whole list as it now stands (movePlaylistOrder). */
    const move = useMutation({
        mutationFn: ({id, playlistItemId, after}: { id: string; playlistItemId: number; after?: number; order: PlexMediaItem[] }) =>
            plexApi.movePlaylistItem(id, playlistItemId, after),
        onMutate: async ({id, order}) => {
            await qc.cancelQueries({queryKey: itemsKey(id)});
            const previous = qc.getQueryData<PlexMediaItem[]>(itemsKey(id));
            qc.setQueryData(itemsKey(id), order);
            return {previous};
        },
        onError: (e, {id}, ctx) => {
            if (ctx?.previous) qc.setQueryData(itemsKey(id), ctx.previous);
            toast.error(`Could not move the item: ${message(e)}`);
        },
        // The playlist too: Plex draws its artwork from the first items, so a new first item changes it
        onSettled: (_, __, {id}) => refreshOne(id),
    });

    return {edit, remove, removeItem, move};
}

/* Collections ───────────────────────────────────────────────────────────── */

/** Changes to a library's collection (collections.manage). */
export function useCollectionEdits() {
    const qc = useQueryClient();
    const refresh = (sectionId: string | undefined, collectionId?: string, itemKeys: string[] = []) => Promise.all([
        sectionId
            ? qc.invalidateQueries({queryKey: ["plex", "library", sectionId, "collections"]})
            : qc.invalidateQueries({queryKey: ["plex", "library"]}),
        // The item menu's Collections panel and the Select bar read this one
        qc.invalidateQueries({queryKey: ["plex", "collections"]}),
        collectionId ? qc.invalidateQueries({queryKey: ["plex", "children", collectionId]}) : null,
        collectionId ? qc.invalidateQueries({queryKey: ["plex", "metadata", collectionId]}) : null,
        // Titles list their collections in their metadata
        ...itemKeys.map(k => qc.invalidateQueries({queryKey: ["plex", "metadata", k]})),
    ]);

    /** Take one title out of the collection. */
    const removeItem = useMutation({
        mutationFn: ({id, ratingKey}: { id: string; sectionId?: string; ratingKey: string; title: string }) => plexApi.removeFromCollection(id, ratingKey),
        onSuccess: (_, {id, sectionId, ratingKey, title}) => {
            void refresh(sectionId, id, [ratingKey]);
            toast.success(`Removed ${title}`);
        },
        onError: e => toast.error(`Could not remove it from the collection: ${message(e)}`),
    });

    /** Delete the collection; its titles stay in the library. */
    const remove = useMutation({
        mutationFn: ({id}: { id: string; sectionId?: string }) => plexApi.deleteCollection(id),
        onSuccess: (_, {sectionId}) => {
            void refresh(sectionId);
            toast.success("Collection deleted");
        },
        onError: e => toast.error(`Could not delete the collection: ${message(e)}`),
    });

    return {removeItem, remove};
}

/** How the library shows a collection, as Plex's collectionMode. */
export const COLLECTION_MODES: { value: number; label: string; detail: string }[] = [
    {value: -1, label: "Library default", detail: "Follow the library's own setting"},
    {value: 0, label: "Hide collection", detail: "Show the items in the library, not the collection"},
    {value: 1, label: "Hide items in this collection", detail: "Show the collection in place of its items"},
    {value: 2, label: "Show collection and its items", detail: "Show both in the library"},
];

/** How a collection's titles are ordered, as Plex's collectionSort. */
export const COLLECTION_SORTS: { value: number; label: string }[] = [
    {value: 0, label: "Release date"},
    {value: 1, label: "Alphabetical"},
    {value: 2, label: "Custom"},
];

/** The switches of where Plex features a collection. */
export const COLLECTION_PROMOTIONS: { key: "promotedToRecommended" | "promotedToOwnHome" | "promotedToSharedHome"; label: string; detail: string }[] = [
    {key: "promotedToRecommended", label: "Feature in library recommendations", detail: "A row on the library's Recommended tab"},
    {key: "promotedToOwnHome", label: "Feature on your Home", detail: "A row on the server owner's Home screen"},
    {key: "promotedToSharedHome", label: "Feature on friends' Home", detail: "A row on Home for people you share with"},
];

/** A collection's settings as Plex has them, and saving only what changed. */
export function useCollectionSettings(id: string, onSaved?: () => void) {
    const qc = useQueryClient();
    const query = useQuery({queryKey: ["plex", "collection-settings", id], queryFn: () => smartApi.collectionSettings(id), enabled: !!id, staleTime: 0});
    const save = useMutation({
        mutationFn: (draft: CollectionSettings) => {
            const saved = query.data ?? {};
            const diff = Object.fromEntries(Object.entries(draft).filter(([k, v]) => saved[k as keyof CollectionSettings] !== v));
            return smartApi.saveCollectionSettings(id, diff);
        },
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success("Collection settings saved");
            onSaved?.();
        },
        onError: e => toast.error(`Could not save: ${message(e)}`),
    });
    return {...query, save};
}
