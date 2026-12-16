import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {type BackupSettings, backupsApi} from "../lib/backups.ts";

const KEY = ["backups"];

export function useBackups() {
    return useQuery({queryKey: KEY, queryFn: backupsApi.overview});
}

/** Back up now, upload, delete and save the schedule; each refreshes the list. */
export function useBackupActions() {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: KEY});
    const onError = (e: Error) => void toast.error(e.message);
    return {
        create: useMutation({
            mutationFn: backupsApi.create, onError,
            onSuccess: () => {
                toast.success("Backed up");
                return refresh();
            },
        }),
        upload: useMutation({
            mutationFn: backupsApi.upload, onError,
            onSuccess: () => {
                toast.success("Backup added");
                return refresh();
            },
        }),
        remove: useMutation({mutationFn: backupsApi.remove, onError, onSuccess: refresh}),
        saveSettings: useMutation({
            mutationFn: (s: BackupSettings) => backupsApi.saveSettings(s), onError,
            onSuccess: () => {
                toast.success("Backup schedule saved");
                return refresh();
            },
        }),
    };
}
