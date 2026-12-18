// What the Downloads screens share that draws nothing: the apps' version of
// the web's useUsenetAction (toast on failure, refresh the queue), formatting,
// the status tones, and the shape of a choice in a list of options. Each app
// draws its own screens, tiles and sheets with them.
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {formatBytes} from "./media";

export const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
export const formatSpeed = (bytes: number) => `${formatBytes(bytes)}/s`;
export const count = (n: number) => n.toLocaleString();

export interface Option<K extends string = string> {
    key: K;
    label: string;
    detail?: string;
    icon?: string;
    danger?: boolean;
}

/**
 * Run a downloader change, toast its failure and refresh the queue (and the
 * aggregated downloads list, which includes the downloader), as the web does.
 */
export function useUsenetAction<A>(fn: (arg: A) => Promise<unknown>, success?: (arg: A) => string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: (_d, arg) => {
            if (success) toast.success(success(arg));
        },
        onError: e => toast.error(errorText(e)),
        onSettled: () => {
            void qc.invalidateQueries({queryKey: ["usenet"]});
            void qc.invalidateQueries({queryKey: ["downloads"]});
        },
    });
}

/** "Mar 4, 14:05" (or "14:05" today) for Unix seconds. */
export function when(at: number): string {
    const d = new Date(at * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString(undefined, today ? {hour: "numeric", minute: "2-digit"} : {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
}

/* Status tones, as the web's TONE_STYLE (components/downloads/DownloadsModal.tsx) */

export type Tone = "active" | "paused" | "waiting" | "processing" | "done" | "failed";

export const TONE: Record<Tone, { icon: string; color: string }> = {
    active: {icon: "mdi:arrow-down-bold", color: colors.primary.DEFAULT},
    paused: {icon: "mdi:pause", color: "#fcd34d"},
    waiting: {icon: "mdi:clock-outline", color: colors.default[500]},
    processing: {icon: "mdi:cog-sync-outline", color: "#7dd3fc"},
    done: {icon: "mdi:check-bold", color: "#6ee7b7"},
    failed: {icon: "mdi:close-thick", color: "#fda4af"},
};

export function toneOf(status: string): Tone {
    const s = status.toLowerCase();
    if (/(fail|error|missing)/.test(s)) return "failed";
    if (/(complete|success|finished)/.test(s)) return "done";
    if (/pause|stopped/.test(s)) return "paused";
    if (/(extract|verif|repair|check|mov|unpack|post|script|rename)/.test(s)) return "processing";
    if (/(queue|stalled|wait|idle)/.test(s)) return "waiting";
    return "active";
}
