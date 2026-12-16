import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {arrApi} from "../lib/arr.ts";
import type {RadarrCollection, RadarrCollectionChange} from "../lib/types.ts";

const KEY = ["radarr", "collections"];
const message = (err: unknown) => err instanceof Error ? err.message : String(err);

export function useRadarrCollections() {
    return useQuery({queryKey: KEY, queryFn: arrApi.collections.list, retry: false, staleTime: 60_000});
}

/**
 * Change a collection's settings. The list is updated at once; when
 * monitoring starts Radarr adds the movies in the background, so the list is
 * read again a little later to show them.
 */
export function useUpdateCollection() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({id, change}: { id: number; title: string; change: RadarrCollectionChange }) => arrApi.collections.update(id, change),
        onMutate: ({id, change}) => {
            qc.setQueryData<RadarrCollection[]>(KEY, list => list?.map(c => c.id === id ? {...c, ...change} : c));
        },
        onSuccess: (_, {title, change}) => {
            if (change.monitored === true) {
                toast.success(`Monitoring ${title}`, {description: "Radarr is adding its movies."});
                setTimeout(() => qc.invalidateQueries({queryKey: KEY}), 8000);
            } else if (change.monitored === false) {
                toast.success(`Stopped monitoring ${title}`);
            } else {
                toast.success(`${title} saved`);
            }
        },
        onError: (err) => {
            toast.error(message(err));
            qc.invalidateQueries({queryKey: KEY});
        },
    });
}

export function useSearchCollection() {
    return useMutation({
        mutationFn: ({id}: { id: number; title: string; count: number }) => arrApi.collections.search(id),
        onSuccess: (_, {title, count}) => toast.success(`Searching for ${count === 1 ? "1 movie" : `${count} movies`} of ${title}`),
        onError: (err) => toast.error(message(err)),
    });
}

export function useRefreshCollections() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: arrApi.collections.refresh,
        onSuccess: () => {
            toast.success("Refreshing collections", {description: "Radarr is looking them up on TMDB again."});
            setTimeout(() => qc.invalidateQueries({queryKey: KEY}), 10_000);
        },
        onError: (err) => toast.error(message(err)),
    });
}
