import {useQuery} from "@tanstack/react-query";
import {isUpdating, updatesApi} from "../lib/updates.ts";
import {useAuth} from "../providers/AuthProvider.tsx";

const HOUR = 3_600_000;

/** Playarr's version and its newer releases, followed closely while one is installed. */
export function usePlayarrUpdate() {
    const {can} = useAuth();
    return useQuery({
        queryKey: ["updates", "playarr"],
        queryFn: updatesApi.get,
        enabled: can("settings.manage"),
        staleTime: 5 * 60_000,
        refetchInterval: q => isUpdating(q.state.data?.progress) ? 1000 : HOUR,
        retry: false,
    });
}

export function usePlexUpdate() {
    const {can} = useAuth();
    return useQuery({
        queryKey: ["updates", "plex"],
        queryFn: updatesApi.plex,
        enabled: can("settings.manage"),
        staleTime: 5 * 60_000,
        // Plex goes away for a while as it installs
        refetchInterval: q => isUpdating(q.state.data?.progress) ? 4000 : HOUR,
        retry: false,
    });
}

/** How many servers have an update waiting. */
export function useUpdateCount(): number {
    return Number(!!usePlayarrUpdate().data?.releases.length) + Number(!!usePlexUpdate().data?.release);
}
