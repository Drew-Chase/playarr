import {toast} from "sonner";

/** Where the original file of one part of an item downloads from. */
export const downloadUrl = (ratingKey: string, partId: number | string) => `/api/media/${ratingKey}/download/${partId}`;

/**
 * Download an item's original file. A one-byte request first finds out whether
 * Plex lets this user download, so a refusal shows as a message instead of a
 * failed download in the browser.
 */
export async function startDownload(ratingKey: string, partId: number | string): Promise<void> {
    const url = downloadUrl(ratingKey, partId);
    try {
        const probe = await fetch(url, {headers: {Range: "bytes=0-0"}, credentials: "same-origin"});
        if (!probe.ok) {
            const body = await probe.json().catch(() => null) as { error?: string } | null;
            toast.error("Couldn't download it", {description: body?.error ?? `The server said ${probe.status}`});
            return;
        }
        await probe.body?.cancel().catch(() => {});
    } catch {
        toast.error("Couldn't reach the server to download it");
        return;
    }
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success("Download started", {description: "Your browser shows its progress."});
}
