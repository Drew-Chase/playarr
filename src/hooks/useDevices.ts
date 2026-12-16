import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {devicesApi} from "../lib/devices.ts";

/** Your signed-in apps and TVs, or everyone's. */
export function useDevices(all: boolean) {
    return useQuery({queryKey: ["devices", all], queryFn: () => devicesApi.list(all)});
}

export function useRemoveDevice() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: devicesApi.remove,
        onSuccess: () => {
            toast.success("Signed out");
            return qc.invalidateQueries({queryKey: ["devices"]});
        },
        onError: (e: Error) => void toast.error(e.message),
    });
}
