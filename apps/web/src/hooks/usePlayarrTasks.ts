import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {type PlayarrTask, tasksApi} from "@playarr/core";

export type {PlayarrTask} from "@playarr/core";

const KEY = ["playarr", "tasks"];

export function usePlayarrTasks(enabled = true) {
    return useQuery({queryKey: KEY, queryFn: tasksApi.list, refetchInterval: 5000, enabled});
}

export function useRunPlayarrTask() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (t: PlayarrTask) => tasksApi.run(t.key),
        onSuccess: (_, t) => {
            toast.success(`${t.name} started`);
            setTimeout(() => qc.invalidateQueries({queryKey: KEY}), 800);
        },
        onError: (e: Error) => toast.error(e.message),
    });
}
