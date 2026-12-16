import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {headerIndexApi, type HeaderIndexSettings} from "../lib/headerIndex.ts";

const KEY = ["header-index"];

export function useHeaderIndex() {
    return useQuery({queryKey: KEY, queryFn: headerIndexApi.overview, refetchInterval: 10_000});
}

export function useHeaderReleases(q: string, category: number | null, page: number) {
    return useQuery({
        queryKey: [...KEY, "releases", q, category, page],
        queryFn: () => headerIndexApi.releases(q, category, page),
        placeholderData: keepPreviousData,
    });
}

/** Settings, newsgroups and releases; each refreshes the page. */
export function useHeaderIndexActions() {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: KEY});
    const onError = (e: Error) => void toast.error(e.message);
    return {
        saveSettings: useMutation({
            mutationFn: (s: HeaderIndexSettings) => headerIndexApi.saveSettings(s), onError,
            onSuccess: refresh,
        }),
        addGroup: useMutation({
            mutationFn: headerIndexApi.addGroup, onError,
            onSuccess: g => {
                toast.success(`Reading ${g.name} from the next run`);
                return refresh();
            },
        }),
        setGroup: useMutation({
            mutationFn: ({name, enabled}: { name: string; enabled: boolean }) => headerIndexApi.setGroup(name, enabled),
            onError, onSuccess: refresh,
        }),
        removeGroup: useMutation({mutationFn: headerIndexApi.removeGroup, onError, onSuccess: refresh}),
        grab: useMutation({
            mutationFn: headerIndexApi.grab, onError,
            onSuccess: r => {
                toast.success(r.message);
                return refresh();
            },
        }),
        removeRelease: useMutation({mutationFn: headerIndexApi.removeRelease, onError, onSuccess: refresh}),
    };
}
