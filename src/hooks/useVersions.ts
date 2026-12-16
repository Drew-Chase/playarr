import {keepPreviousData, useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {type CleanupKind, plexApi} from "../lib/plex.ts";
import type {PlexMedia, PlexMediaItem} from "../lib/types.ts";

/** Merging items, splitting them and deleting one version. All of them can change any list, so every Plex answer is read again. */
export function useVersionActions(item: PlexMediaItem) {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: ["plex"]});
    const onError = (e: Error) => void toast.error(e.message);
    const merge = useMutation({
        mutationFn: (others: PlexMediaItem[]) => plexApi.mergeItems(item.ratingKey, others.map(i => i.ratingKey)),
        onSuccess: (_, others) => {
            void refresh();
            toast.success(`Merged ${others.length === 1 ? others[0].title : `${others.length} items`} into ${item.title}`);
        }, onError,
    });
    const split = useMutation({
        mutationFn: () => plexApi.splitItem(item.ratingKey),
        onSuccess: () => {
            void refresh();
            toast.success(`Split ${item.title}`, {description: "Every version is an item of its own now."});
        }, onError,
    });
    const remove = useMutation({
        mutationFn: (media: PlexMedia) => plexApi.deleteVersion(item.ratingKey, media.id),
        onSuccess: () => {
            void refresh();
            toast.success(`Deleted a version of ${item.title}`);
        }, onError,
    });
    return {merge, split, remove};
}

const PAGE = 50;

/** The unmatched items or the duplicates of a library, a page at a time. */
export function useCleanup(sectionKey: string, kind: CleanupKind) {
    return useInfiniteQuery({
        queryKey: ["plex", "library", sectionKey, "cleanup", kind],
        queryFn: ({pageParam}) => plexApi.cleanup(sectionKey, kind, pageParam, PAGE),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length && loaded < last.total ? loaded : undefined;
        },
        placeholderData: keepPreviousData,
    });
}
