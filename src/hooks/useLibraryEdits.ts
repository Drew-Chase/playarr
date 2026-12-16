import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {plexApi} from "../lib/plex.ts";
import type {ArtworkKind, MetadataEdit, PlexMediaItem} from "../lib/types.ts";

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/* Playlists ─────────────────────────────────────────────────────────────── */

/** Mutations for the signed-in user's playlists. Each refreshes the playlist queries it touches. */
export function usePlaylistEdits() {
    const qc = useQueryClient();
    const refreshList = () => qc.invalidateQueries({queryKey: ["plex", "playlists"]});
    const refreshOne = (id: string) => Promise.all([
        qc.invalidateQueries({queryKey: ["plex", "playlist", id]}),
        refreshList(),
    ]);

    const create = useMutation({
        mutationFn: ({title, ratingKeys, kind}: { title: string; ratingKeys: string[]; kind?: "video" | "audio" }) =>
            plexApi.createPlaylist(title, ratingKeys, kind),
        onSuccess: (playlist) => {
            refreshList();
            toast.success(`Created "${playlist.title}"`);
        },
        onError: (err) => toast.error(`Could not create the playlist: ${errorMessage(err)}`),
    });

    const add = useMutation({
        mutationFn: ({id, ratingKeys}: { id: string; title: string; ratingKeys: string[] }) =>
            plexApi.addToPlaylist(id, ratingKeys),
        onSuccess: (_, {id, title}) => {
            refreshOne(id);
            toast.success(`Added to "${title}"`);
        },
        onError: (err) => toast.error(`Could not add to the playlist: ${errorMessage(err)}`),
    });

    const edit = useMutation({
        mutationFn: ({id, changes}: { id: string; changes: { title?: string; summary?: string } }) =>
            plexApi.editPlaylist(id, changes),
        onSuccess: (_, {id}) => {
            refreshOne(id);
            toast.success("Playlist updated");
        },
        onError: (err) => toast.error(`Could not update the playlist: ${errorMessage(err)}`),
    });

    const remove = useMutation({
        mutationFn: (id: string) => plexApi.deletePlaylist(id),
        onSuccess: (_, id) => {
            qc.removeQueries({queryKey: ["plex", "playlist", id]});
            refreshList();
            toast.success("Playlist deleted");
        },
        onError: (err) => toast.error(`Could not delete the playlist: ${errorMessage(err)}`),
    });

    /** Remove one entry. The list updates at once and rolls back if Plex refuses. */
    const removeItem = useMutation({
        mutationFn: ({id, playlistItemId}: { id: string; playlistItemId: number }) =>
            plexApi.removeFromPlaylist(id, playlistItemId),
        onMutate: async ({id, playlistItemId}) => {
            const key = ["plex", "playlist", id, "items"];
            await qc.cancelQueries({queryKey: key});
            const previous = qc.getQueryData<PlexMediaItem[]>(key);
            qc.setQueryData<PlexMediaItem[]>(key, (items) => items?.filter(i => i.playlistItemID !== playlistItemId));
            return {previous};
        },
        onError: (err, {id}, ctx) => {
            if (ctx?.previous) qc.setQueryData(["plex", "playlist", id, "items"], ctx.previous);
            toast.error(`Could not remove the item: ${errorMessage(err)}`);
        },
        onSettled: (_, __, {id}) => refreshOne(id),
    });

    /** Save a new order after a drag. `order` is the full list as the user left it. */
    const move = useMutation({
        mutationFn: ({id, playlistItemId, after}: { id: string; playlistItemId: number; after?: number; order: PlexMediaItem[] }) =>
            plexApi.movePlaylistItem(id, playlistItemId, after),
        onMutate: async ({id, order}) => {
            const key = ["plex", "playlist", id, "items"];
            await qc.cancelQueries({queryKey: key});
            const previous = qc.getQueryData<PlexMediaItem[]>(key);
            qc.setQueryData(key, order);
            return {previous};
        },
        onError: (err, {id}, ctx) => {
            if (ctx?.previous) qc.setQueryData(["plex", "playlist", id, "items"], ctx.previous);
            toast.error(`Could not move the item: ${errorMessage(err)}`);
        },
        onSettled: (_, __, {id}) => qc.invalidateQueries({queryKey: ["plex", "playlist", id, "items"]}),
    });

    return {create, add, edit, remove, removeItem, move};
}

/* Collections ───────────────────────────────────────────────────────────── */

/** Admin mutations for library collections. */
export function useCollectionEdits() {
    const qc = useQueryClient();
    const refresh = (sectionId?: string, collectionId?: string, itemKeys: string[] = []) => Promise.all([
        sectionId
            ? qc.invalidateQueries({queryKey: ["plex", "library", sectionId, "collections"]})
            : qc.invalidateQueries({queryKey: ["plex", "library"]}),
        collectionId ? qc.invalidateQueries({queryKey: ["plex", "children", collectionId]}) : null,
        // Items list their collections in metadata (the chips on the detail page)
        ...itemKeys.map(k => qc.invalidateQueries({queryKey: ["plex", "metadata", k]})),
    ]);

    const create = useMutation({
        mutationFn: plexApi.createCollection,
        onSuccess: (collection, vars) => {
            refresh(vars.sectionId, undefined, vars.ratingKeys);
            toast.success(`Created collection "${collection.title}"`);
        },
        onError: (err) => toast.error(`Could not create the collection: ${errorMessage(err)}`),
    });

    const add = useMutation({
        mutationFn: ({id, ratingKeys}: { id: string; title: string; sectionId: string; ratingKeys: string[] }) =>
            plexApi.addToCollection(id, ratingKeys),
        onSuccess: (_, {id, title, sectionId, ratingKeys}) => {
            refresh(sectionId, id, ratingKeys);
            toast.success(`Added to "${title}"`);
        },
        onError: (err) => toast.error(`Could not add to the collection: ${errorMessage(err)}`),
    });

    const removeItem = useMutation({
        mutationFn: ({id, ratingKey}: { id: string; title: string; sectionId: string; ratingKey: string }) =>
            plexApi.removeFromCollection(id, ratingKey),
        onSuccess: (_, {id, title, sectionId, ratingKey}) => {
            refresh(sectionId, id, [ratingKey]);
            toast.success(`Removed from "${title}"`);
        },
        onError: (err) => toast.error(`Could not remove from the collection: ${errorMessage(err)}`),
    });

    const remove = useMutation({
        mutationFn: ({id}: { id: string; sectionId: string }) => plexApi.deleteCollection(id),
        onSuccess: (_, {sectionId}) => {
            refresh(sectionId);
            toast.success("Collection deleted");
        },
        onError: (err) => toast.error(`Could not delete the collection: ${errorMessage(err)}`),
    });

    return {create, add, removeItem, remove};
}

/* Metadata and artwork ──────────────────────────────────────────────────── */

/** Refresh every cached view of an item after an edit (detail page, rows, grids). */
function useRefreshItem() {
    const qc = useQueryClient();
    return (item: PlexMediaItem) => Promise.all([
        qc.invalidateQueries({queryKey: ["plex", "metadata", item.ratingKey]}),
        qc.invalidateQueries({queryKey: ["plex", "children"]}),
        qc.invalidateQueries({queryKey: ["plex", "library"]}),
        qc.invalidateQueries({queryKey: ["plex", "recentlyAdded"]}),
        qc.invalidateQueries({queryKey: ["plex", "continueWatching"]}),
        qc.invalidateQueries({queryKey: ["plex", "onDeck"]}),
    ]);
}

export function useArtworkOptions(ratingKey: string, kind: ArtworkKind, enabled: boolean) {
    return useQuery({
        queryKey: ["plex", "artwork", ratingKey, kind],
        queryFn: () => plexApi.listArtwork(ratingKey, kind),
        enabled,
        staleTime: 0,
    });
}

export type ArtworkChange =
    | { kind: ArtworkKind; source: "select"; key: string }
    | { kind: ArtworkKind; source: "url"; url: string }
    | { kind: ArtworkKind; source: "upload"; file: File };

/**
 * Saves everything the editor holds in one go: the details edit first, then
 * each artwork change in turn. Nothing is sent until Save is pressed.
 */
export function useItemSave(item: PlexMediaItem) {
    const qc = useQueryClient();
    const refreshItem = useRefreshItem();
    return useMutation({
        mutationFn: async ({edit, artwork}: { edit: MetadataEdit; artwork: ArtworkChange[] }) => {
            if (Object.keys(edit).length) {
                const updated = await plexApi.editMetadata(item.ratingKey, edit);
                qc.setQueryData(["plex", "metadata", item.ratingKey], (old: PlexMediaItem | undefined) => old ? {...old, ...updated} : updated);
            }
            for (const change of artwork) {
                switch (change.source) {
                    case "select": await plexApi.selectArtwork(item.ratingKey, change.kind, change.key); break;
                    case "url": await plexApi.artworkFromUrl(item.ratingKey, change.kind, change.url); break;
                    case "upload": await plexApi.uploadArtwork(item.ratingKey, change.kind, change.file); break;
                }
            }
        },
        // Refresh on failure too: an earlier step may already have been applied.
        onSettled: (_, __, {artwork}) => {
            for (const change of artwork) qc.invalidateQueries({queryKey: ["plex", "artwork", item.ratingKey, change.kind]});
            refreshItem(item);
        },
        onSuccess: () => toast.success("Changes saved"),
        onError: (err) => toast.error(`Could not save: ${errorMessage(err)}`),
    });
}

/* Fix match and advanced settings ───────────────────────────────────────── */

/** Candidate matches; `search` is null until the dialog runs a search. */
export function useMatchSearch(ratingKey: string, search: { title?: string; year?: number } | null) {
    return useQuery({
        queryKey: ["plex", "matches", ratingKey, search],
        queryFn: () => plexApi.searchMatches(ratingKey, search ?? {}),
        enabled: search !== null,
        staleTime: 60_000,
    });
}

/** Apply a match or unmatch. A new match changes the item's TMDB id, so the TMDB lookups are refreshed too. */
export function useMatchActions(item: PlexMediaItem) {
    const qc = useQueryClient();
    const refreshItem = useRefreshItem();
    const refresh = () => Promise.all([
        refreshItem(item),
        qc.invalidateQueries({queryKey: ["plex", "library-tmdb"]}),
        qc.invalidateQueries({queryKey: ["plex", "by-tmdb"]}),
        qc.invalidateQueries({queryKey: ["plex", "matches", item.ratingKey]}),
    ]);
    const apply = useMutation({
        mutationFn: (match: { guid: string; name: string; year?: number }) => plexApi.applyMatch(item.ratingKey, match),
        onSuccess: (_, match) => {
            refresh();
            toast.success(`Matched to ${match.name}${match.year ? ` (${match.year})` : ""}`, {description: "Plex is refreshing the metadata."});
        },
        onError: (err) => toast.error(`Could not apply the match: ${errorMessage(err)}`),
    });
    const unmatch = useMutation({
        mutationFn: () => plexApi.unmatch(item.ratingKey),
        onSuccess: () => {
            refresh();
            toast.success(`Unmatched ${item.title}`);
        },
        onError: (err) => toast.error(`Could not unmatch: ${errorMessage(err)}`),
    });
    return {apply, unmatch};
}

export function useItemSettings(ratingKey: string, enabled: boolean) {
    return useQuery({
        queryKey: ["plex", "item-settings", ratingKey],
        queryFn: () => plexApi.getItemSettings(ratingKey),
        enabled,
        staleTime: 0,
    });
}

export function useSaveItemSettings(item: PlexMediaItem) {
    const qc = useQueryClient();
    const refreshItem = useRefreshItem();
    return useMutation({
        mutationFn: (prefs: Record<string, string>) => plexApi.setItemSettings(item.ratingKey, prefs),
        onSuccess: (settings) => {
            qc.setQueryData(["plex", "item-settings", item.ratingKey], settings);
            // Ordering and season settings renumber episodes and seasons.
            refreshItem(item);
            qc.invalidateQueries({queryKey: ["plex", "allLeaves", item.ratingKey]});
            toast.success("Settings saved");
        },
        onError: (err) => toast.error(`Could not save the settings: ${errorMessage(err)}`),
    });
}
