import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {api} from "../lib/api.ts";
import {ARR_NAME, arrApi, type ArrService} from "../lib/arr.ts";
import {useAuth} from "../providers/AuthProvider.tsx";

const message = (err: unknown) => err instanceof Error ? err.message : String(err);

/** One of an arr's system lists; refreshed now and then while the page is open. */
function useSystem<T>(svc: ArrService, what: string, fn: () => Promise<T>, refetchInterval: number | false = false) {
    return useQuery({queryKey: [svc, "system", what], queryFn: fn, retry: false, refetchInterval});
}

export const useArrStatus = (svc: ArrService) => useSystem(svc, "status", () => arrApi.system.status(svc));
export const useArrHealth = (svc: ArrService) => useSystem(svc, "health", () => arrApi.system.health(svc), 60_000);
export const useArrDisks = (svc: ArrService) => useSystem(svc, "disks", () => arrApi.system.disks(svc), 60_000);
export const useArrTasks = (svc: ArrService) => useSystem(svc, "tasks", () => arrApi.system.tasks(svc), 15_000);
export const useArrBackups = (svc: ArrService) => useSystem(svc, "backups", () => arrApi.system.backups(svc));
export const useArrUpdates = (svc: ArrService) => useSystem(svc, "updates", () => arrApi.system.updates(svc));

export function useArrLogs(svc: ArrService, page: number, pageSize: number, level: string) {
    return useQuery({
        queryKey: [svc, "system", "logs", page, pageSize, level],
        queryFn: () => arrApi.system.logs(svc, page, pageSize, level),
        placeholderData: keepPreviousData,
        retry: false,
    });
}

/**
 * Start one of the arr's commands: a scheduled task, a backup, a health
 * check or an update. The arr runs it in the background, so what it changes
 * is read again a few seconds later.
 */
export function useArrSystemCommand(svc: ArrService) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({run}: { run: () => Promise<unknown>; label: string; refresh: string[] }) => run(),
        onSuccess: (_, {label, refresh}) => {
            toast.success(label, {description: `${ARR_NAME[svc]} is working on it.`});
            const again = () => refresh.forEach(what => qc.invalidateQueries({queryKey: [svc, "system", what]}));
            again();
            setTimeout(again, 4000);
        },
        onError: (err) => toast.error(message(err)),
    });
}

interface ServiceHealth {
    configured: boolean;
    reachable?: boolean | null;
    issues?: number;
}

/** Warnings and errors Sonarr and Radarr report, for the Server sidebar. Only for people who may see them. */
export function useArrIssueCount(): number {
    const {can} = useAuth();
    const {data} = useQuery({
        queryKey: ["status"],
        queryFn: () => api.get<{ services: { sonarr: ServiceHealth; radarr: ServiceHealth } }>("/status"),
        enabled: can("arr.manage"),
        staleTime: 60_000,
        refetchInterval: 120_000,
    });
    return (data?.services.sonarr.issues ?? 0) + (data?.services.radarr.issues ?? 0);
}
